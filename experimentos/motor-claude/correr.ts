import 'dotenv/config';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { Request as PwRequest } from 'playwright';
import { BASE_URL, abrirNavegador, iniciarSesion as iniciarSesionNavegador } from '../../e2e/harness.ts';
import {
  getJson,
  postJson,
  patchJson,
  iniciarSesion,
  asegurarDocente,
  requerido,
  prisma,
  DOCENTE_EMAIL,
  DOCENTE_PASSWORD,
} from '../razonamiento/comun.ts';

/**
 * Runner del experimento "motor-claude" (odd/tasks/motor-claude.md, T2):
 * corre el set de pedidos docentes (prompts.json, acá: H1-H5 "duros" + 3
 * casos de experimentos/razonamiento/prompts.json con dos pedidos de
 * seguimiento agregados) contra el editor REAL en Chromium (Playwright),
 * como haría un docente — mismo criterio que `experimentos/razonamiento/
 * correr-ui.ts`: el ciclo de autoprueba/autocorrección de T12/T13 es
 * enteramente del cliente, así que sólo se ejercita pasando por la UI de
 * verdad, nunca pegándole directo a `/api/chat/stream`.
 *
 * Diferencias con `correr-ui.ts`:
 * - Proveedor nativo Anthropic (`apiFormat: "anthropic"`, `reasoningParam:
 *   "effort"`), no el dialecto OpenAI de DeepSeek/MiMo.
 * - Cada caso manda 3 turnos EN EL MISMO CHAT (pedido inicial + 2
 *   seguimientos), no un solo turno por nivel.
 * - Se mide cada turno por separado: tiempo, HTML, capturas en dos
 *   resoluciones (notebook y proyector), errores de consola y costo real
 *   (TokenUsage.costUsd de las filas que aparecieron durante ESE turno).
 * - Guardia de presupuesto propia: ledger `gasto.json` con tope duro GLOBAL
 *   (todas las corridas de este experimento, para siempre) además del tope
 *   `--tope` de esta corrida puntual.
 *
 * No hay test runner en este repo (openspec/context.md). Se corre con:
 *   npx tsx experimentos/motor-claude/correr.ts --help
 * (ver README.md de esta carpeta para los comandos reales).
 *
 * IMPORTANTE — puerto: la app bajo prueba corre en el worktree
 * `~/projects/kodu-wt/claude` (branch feat/motor-claude), puerto 3400, NO en
 * el 3000 por default de `e2e/harness.ts`. Hay que exportar
 * `KODU_BASE_URL=http://localhost:3400` antes de correr nada real (el
 * `BASE_URL` de abajo viene del harness para que la sesión del navegador y
 * las llamadas admin de este archivo apunten SIEMPRE al mismo puerto — dos
 * constantes con defaults distintos hubiera sido una fuente de bugs tonta).
 */

// ─────────────────────────────────────────────────────────────
// Rutas, tipos y catálogo de motores
// ─────────────────────────────────────────────────────────────

const DIR_EXPERIMENTO = path.dirname(fileURLToPath(import.meta.url));
const RESULTADOS_DIR = path.join(DIR_EXPERIMENTO, 'resultados');
const LEDGER_PATH = path.join(DIR_EXPERIMENTO, 'gasto.json');

type Esfuerzo = 'none' | 'low' | 'medium' | 'high';
const ESFUERZOS_VALIDOS: Esfuerzo[] = ['none', 'low', 'medium', 'high'];

interface Caso {
  id: string;
  materia: string;
  logica: boolean;
  duro: boolean;
  turnos: [string, string, string];
  checklist?: string[];
}

interface PreciosMotor {
  input: number;
  cached: number;
  cacheWrite: number;
  output: number;
}

/** USD por millón de tokens — ver odd/tasks/motor-claude.md § Why. */
const PRECIOS_POR_MOTOR: Record<string, PreciosMotor> = {
  'claude-haiku-5-5': { input: 0.1, cached: 0.01, cacheWrite: 0.125, output: 0.5 },
  'claude-sonnet-5-5': { input: 2, cached: 0.1, cacheWrite: 2.5, output: 10 },
  'claude-opus-5-5': { input: 4, cached: 0.2, cacheWrite: 5, output: 20 },
};

/** Estimado a precio de lista por UNA corrida de caso (los 3 turnos juntos),
 *  SÓLO para el guardia de presupuesto antes de correr — nunca el costo real
 *  (ese sale siempre de `TokenUsage.costUsd`, ver `correrUnCaso`). */
const ESTIMADO_USD_POR_CASO: Record<string, number> = {
  'claude-haiku-5-5': 0.05,
  'claude-sonnet-5-5': 0.8,
  'claude-opus-5-5': 1.6,
};

/**
 * T7 (motor-claude): estimado por corrida de caso bajo `--modo` — a
 * diferencia de `ESTIMADO_USD_POR_CASO` (toda la corrida en el MISMO
 * motor), un modo mezcla roles distintos (ej. "crea-sonnet": sólo el turno
 * de creación va por Sonnet, los dos ajustes van por Haiku), así que usar
 * `ESTIMADO_USD_POR_CASO[roles.creation]` a secas sobrestima por mucho
 * (asumiría los 3 turnos en Sonnet/Opus). Números de
 * `odd/tasks/motor-claude.md` §T7 (medidos en rondas reales), redondeados
 * para arriba — sigue siendo sólo para el guardia de presupuesto ANTES de
 * correr, nunca el costo real (ese siempre sale de `TokenUsage.costUsd`).
 */
const ESTIMADO_USD_POR_CASO_MODO: Record<string, number> = {
  base: 0.05,
  'revisor-sonnet': 0.06,
  'crea-sonnet': 0.25,
  'crea-opus': 0.7,
  'todo-sonnet': 0.35,
  'todo-opus': 0.8,
  /** T15 (pulido): el turno de creación va por Haiku (igual que "base") MÁS
   *  una pasada extra a Sonnet 5.5 effort "low" (el pulido) — número de
   *  `odd/tasks/motor-claude.md` §T15 ("haiku-pulido ≈ 0.08 per case"). */
  'haiku-pulido': 0.08,
  /**
   * T14 ("automático"): no hay un único rol fijo — cada turno puede caer en
   * haiku, sonnet u opus según `decidirTierAutomatico` (pacing del ciclo de
   * crédito) — este número es sólo una cota PARA EL GUARDIA de presupuesto,
   * no una medición: a mitad de ciclo con crédito de sobra, el tier casi
   * siempre resuelve a haiku (ver `modos-generacion.ts`), así que se usa un
   * punto medio entre "base" y "crea-sonnet" en vez del peor caso (opus),
   * que ahogaría de más al guardia en la corrida común.
   */
  automatico: 0.15,
};

/**
 * T7 (motor-claude, odd/tasks/motor-claude.md): espejo LOCAL de
 * `src/lib/ai/modos-generacion.ts#MODES` en el worktree `claude`
 * (branch `feat/motor-claude`) — no se puede importar directo porque
 * `exp/motor-claude` es una rama separada que nunca se mergea con la de
 * feature (regla del plan: "Experiment code and results live on
 * exp/motor-claude, not on the feature branch"). Sólo los roles que este
 * runner necesita para APROVISIONAR motores (creación/ajuste — el rol de
 * revisor es informativo del lado de la app, nunca se reencamina solo).
 * Mantener en sync a mano si `modos-generacion.ts` cambia.
 */
const ROLES_POR_MODO: Record<string, { creation: string; adjustment: string }> = {
  base: { creation: 'claude-haiku-5-5', adjustment: 'claude-haiku-5-5' },
  'revisor-sonnet': { creation: 'claude-haiku-5-5', adjustment: 'claude-haiku-5-5' },
  'crea-sonnet': { creation: 'claude-sonnet-5-5', adjustment: 'claude-haiku-5-5' },
  'crea-opus': { creation: 'claude-opus-5-5', adjustment: 'claude-haiku-5-5' },
  'todo-sonnet': { creation: 'claude-sonnet-5-5', adjustment: 'claude-sonnet-5-5' },
  'todo-opus': { creation: 'claude-opus-5-5', adjustment: 'claude-opus-5-5' },
  /** T15: mismos roles que "base" — la pasada extra de pulido (Sonnet 5.5)
   *  no es un ROL de creación/ajuste, así que no entra acá; se provisiona
   *  aparte, ver el `if (opts.modo === 'haiku-pulido')` en `correr()`. */
  'haiku-pulido': { creation: 'claude-haiku-5-5', adjustment: 'claude-haiku-5-5' },
  /**
   * T14 ("automático"): entrada SÓLO para que las validaciones de arriba
   * (`modo in ROLES_POR_MODO`, el listado de `--help`) reconozcan la clave
   * — nunca se lee de acá para provisionar ni para rutear: el modo
   * `automatico` no fija un rol fijo de creación/ajuste, los tres motores
   * (haiku/sonnet/opus) se provisionan explícitamente en `correr()` para
   * que `decidirTierAutomatico` tenga TODOS los tiers disponibles, pase lo
   * que pase con el pacing real del ciclo.
   */
  automatico: { creation: 'claude-haiku-5-5', adjustment: 'claude-haiku-5-5' },
};

/** Tope duro ABSOLUTO: la suma de TODO el ledger (todas las etiquetas, todos
 *  los motores, desde siempre) nunca puede superar esto. Pedido explícito del
 *  plan (odd/tasks/motor-claude.md § Constraints). */
const TOPE_DURO_GLOBAL_USD = 15.0;

const MAX_OUTPUT_TOKENS = 32_000;

/** Generoso a propósito, igual criterio que correr-ui.ts: el ciclo completo
 *  (turno + autoprueba + hasta 2 correcciones) puede tardar varios minutos. */
const TIMEOUT_CICLO_MS = 12 * 60 * 1000;
const AVISO_AUTOPRUEBA_TEXTO = 'Probamos el recurso y algo puede no funcionar bien.';

function adminEmail(): string {
  return process.env.SEED_ADMIN_EMAIL ?? 'admin@rededucativa.edu.ar';
}
function adminPassword(): string {
  return process.env.SEED_ADMIN_PASSWORD ?? 'Kodu.Admin.2026';
}

async function cargarCasos(): Promise<Caso[]> {
  const crudo = await readFile(path.join(DIR_EXPERIMENTO, 'prompts.json'), 'utf8');
  return JSON.parse(crudo) as Caso[];
}

function filtrarCasos(casos: Caso[], seleccion: 'all' | 'duros' | string[]): Caso[] {
  if (seleccion === 'all') return casos;
  if (seleccion === 'duros') return casos.filter((c) => c.duro);
  const faltantes = seleccion.filter((id) => !casos.some((c) => c.id === id));
  if (faltantes.length > 0) throw new Error(`No existen estos ids de caso: ${faltantes.join(', ')}`);
  return casos.filter((c) => seleccion.includes(c.id));
}

// ─────────────────────────────────────────────────────────────
// CLI
// ─────────────────────────────────────────────────────────────

interface OpcionesCli {
  ayuda: boolean;
  etiqueta: string | null;
  motor: string | null;
  esfuerzo: Esfuerzo;
  casos: 'all' | 'duros' | string[];
  repeticiones: number;
  asesor: string | null;
  limpiar: boolean;
  tope: number | null;
  simular: boolean;
  /** T7 (motor-claude, feat/motor-claude): clave de un modo de generación
   *  (ver ROLES_POR_MODO más abajo) — alternativa a `--motor`/`--esfuerzo`:
   *  en vez de fijar un motor puntual en el proyecto, deja que
   *  `AppSettings.generationMode` reencamine cada turno según el rol
   *  (creación/ajuste). Mutuamente excluyente con `--motor`. */
  modo: string | null;
}

function parseArgs(argv: string[]): OpcionesCli {
  let ayuda = false;
  let etiqueta: string | null = null;
  let motor: string | null = null;
  let esfuerzo: Esfuerzo = 'none';
  let casos: 'all' | 'duros' | string[] = 'all';
  let repeticiones = 1;
  let asesor: string | null = null;
  let limpiar = false;
  let tope: number | null = null;
  let simular = false;
  let modo: string | null = null;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') ayuda = true;
    else if (arg === '--etiqueta') etiqueta = argv[++i] ?? null;
    else if (arg === '--motor') motor = argv[++i] ?? null;
    else if (arg === '--esfuerzo') {
      const valor = argv[++i] ?? '';
      if (!(ESFUERZOS_VALIDOS as string[]).includes(valor)) {
        throw new Error(`--esfuerzo tiene que ser uno de: ${ESFUERZOS_VALIDOS.join(', ')} (recibido "${valor}")`);
      }
      esfuerzo = valor as Esfuerzo;
    } else if (arg === '--casos') {
      const valor = argv[++i] ?? 'all';
      casos = valor === 'all' || valor === 'duros' ? valor : valor.split(',').map((s) => s.trim()).filter(Boolean);
    } else if (arg === '--repeticiones') repeticiones = Number(argv[++i] ?? '1');
    else if (arg === '--asesor') asesor = argv[++i] ?? null;
    else if (arg === '--limpiar') limpiar = true;
    else if (arg === '--tope') tope = Number(argv[++i] ?? '');
    else if (arg === '--simular') simular = true;
    else if (arg === '--modo') modo = argv[++i] ?? null;
    else throw new Error(`Argumento desconocido: "${arg}" (ver --help)`);
  }

  if (!Number.isFinite(repeticiones) || repeticiones < 1) throw new Error('--repeticiones tiene que ser un entero ≥ 1');
  if (tope !== null && (!Number.isFinite(tope) || tope <= 0)) throw new Error('--tope tiene que ser un número positivo');
  if (modo !== null && motor !== null) throw new Error('--modo y --motor son mutuamente excluyentes (ver --help)');
  if (modo !== null && !(modo in ROLES_POR_MODO)) {
    throw new Error(`--modo desconocido "${modo}" — válidos: ${Object.keys(ROLES_POR_MODO).join(', ')}`);
  }

  return { ayuda, etiqueta, motor, esfuerzo, casos, repeticiones, asesor, limpiar, tope, simular, modo };
}

const TEXTO_AYUDA = `motor-claude/correr.ts — corre el set de pedidos docentes contra el editor
real (Chromium/Playwright) usando el proveedor nativo Anthropic.

Uso:
  npx tsx experimentos/motor-claude/correr.ts \\
    --etiqueta <nombre> --motor <providerModel> [--esfuerzo <none|low|medium|high>] \\
    --casos <all|duros|id1,id2,...> --repeticiones <N> [--asesor <providerModel>] [--limpiar] [--tope <usd>]

  npx tsx experimentos/motor-claude/correr.ts \\
    --etiqueta <nombre> --modo <clave> \\
    --casos <all|duros|id1,id2,...> --repeticiones <N> [--tope <usd>]
    (T7: en vez de fijar un motor puntual, deja que AppSettings.generationMode
    reencamine cada turno según el rol — crea los motores que ese modo
    necesita, enlazados a preset, y restaura el modo anterior al terminar.
    Mutuamente excluyente con --motor.)

  npx tsx experimentos/motor-claude/correr.ts --simular --motor <providerModel> \\
    [--casos <all|duros|id1,id2,...>] [--repeticiones <N>] [--tope <usd>]
    (camino de sólo lectura: ni red ni base de datos, imprime el plan y el estimado;
    --modo no tiene equivalente acá todavía)

Motores válidos: ${Object.keys(PRECIOS_POR_MOTOR).join(', ')}
Modos válidos (--modo): ${Object.keys(ROLES_POR_MODO).join(', ')}

Variables de entorno:
  KODU_BASE_URL             base de la app bajo prueba (ver e2e/harness.ts).
                            La app de este experimento corre en
                            http://localhost:3400 (worktree feat/motor-claude),
                            no en el 3000 por default — exportalo siempre.
  ANTHROPIC_KODU_API_KEY    clave de la cuenta de prueba (nunca en el repo,
                            ver ~/.credentials/anthropic-kodu.env).

Presupuesto: ledger acumulado en gasto.json, tope duro GLOBAL de
USD ${TOPE_DURO_GLOBAL_USD.toFixed(2)} (todas las corridas, para siempre) — ver README.md.
`;

// ─────────────────────────────────────────────────────────────
// Ledger de gasto (gasto.json) — acumula TODAS las corridas, de cualquier
// etiqueta o motor, desde que existe este archivo. Es la única fuente de
// verdad para el tope duro global.
// ─────────────────────────────────────────────────────────────

interface EntradaGasto {
  etiqueta: string;
  motor: string;
  usd: number;
  timestamp: string;
}

async function leerLedger(): Promise<EntradaGasto[]> {
  if (!existsSync(LEDGER_PATH)) return [];
  try {
    return JSON.parse(await readFile(LEDGER_PATH, 'utf8')) as EntradaGasto[];
  } catch {
    return [];
  }
}

async function agregarAlLedger(entrada: EntradaGasto): Promise<void> {
  const actual = await leerLedger();
  actual.push(entrada);
  await writeFile(LEDGER_PATH, JSON.stringify(actual, null, 2), 'utf8');
}

function totalLedger(entradas: EntradaGasto[]): number {
  return entradas.reduce((total, e) => total + e.usd, 0);
}

// ─────────────────────────────────────────────────────────────
// Prisma: columnas que todavía no existen en este worktree (las agrega
// feat/motor-claude, T1, en paralelo) — aisladas acá con un chequeo de
// existencia, para que `npm run check` siga pasando en este worktree Y las
// lecturas/escrituras reales funcionen una vez que la app corra con el
// esquema de la otra rama (misma base de datos, ver README.md).
// ─────────────────────────────────────────────────────────────

async function columnaExiste(tabla: string, columna: string): Promise<boolean> {
  const filas = await prisma.$queryRaw<{ exists: boolean }[]>`
    SELECT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_name = ${tabla} AND column_name = ${columna}
    ) AS exists
  `;
  return Boolean(filas[0]?.exists);
}

/**
 * TODO(feat/motor-claude T1): una vez que `AiModel.priceCacheWritePerMToken`
 * esté en el cliente de Prisma generado, borrar esta función y escribir el
 * precio en el mismo `prisma.aiModel.update(...)` normal (o, si se sigue
 * prefiriendo la API admin, mandarlo en el body de `asegurarMotorClaude` sin
 * reserva). Hasta entonces: UPDATE crudo, guardado por el chequeo de
 * existencia de arriba — nunca falla si la columna no está.
 */
async function escribirPrecioCacheWriteSiExiste(aiModelId: string, precioUsd: number): Promise<void> {
  if (!(await columnaExiste('AiModel', 'priceCacheWritePerMToken'))) {
    console.warn(
      `⚠ AiModel.priceCacheWritePerMToken no existe todavía en este esquema — se omite (TODO T1, ver comentario de escribirPrecioCacheWriteSiExiste).`,
    );
    return;
  }
  await prisma.$executeRaw`
    UPDATE "AiModel" SET "priceCacheWritePerMToken" = ${precioUsd} WHERE id = ${aiModelId}
  `;
}

/**
 * TODO(feat/motor-claude T1): una vez que `TokenUsage.cacheWriteTokens` esté
 * en el cliente de Prisma generado, borrar esta función y leerlo con un
 * `select` normal en `prisma.tokenUsage.findMany` (correrUnCaso). Hasta
 * entonces: SELECT crudo por los ids ya leídos, guardado igual que arriba.
 */
async function sumaCacheWriteTokensPorIds(ids: string[]): Promise<number> {
  if (ids.length === 0) return 0;
  if (!(await columnaExiste('TokenUsage', 'cacheWriteTokens'))) return 0;
  const filas = await prisma.$queryRaw<{ total: string | null }[]>`
    SELECT COALESCE(SUM("cacheWriteTokens"), 0)::text AS total
    FROM "TokenUsage"
    WHERE id = ANY(${ids}::text[])
  `;
  return Number(filas[0]?.total ?? 0);
}

// ─────────────────────────────────────────────────────────────
// Alta/actualización de la cuenta de proveedor y del AiModel — un proveedor
// por (motor, esfuerzo), mismo motivo que `etiquetaProveedor` en
// experimentos/razonamiento/comun.ts: AiModel es único por
// (providerId, providerModel), y los distintos esfuerzos de un mismo motor
// comparten providerModel.
// ─────────────────────────────────────────────────────────────

function etiquetaProveedorMotorClaude(etiqueta: string, motor: string, esfuerzo: Esfuerzo): string {
  return `Motor Claude · ${etiqueta} · ${motor} · ${esfuerzo}`;
}
function prefijoProveedorMotorClaude(etiqueta: string): string {
  return `Motor Claude · ${etiqueta} · `;
}

async function asegurarProveedorAnthropic(
  cookieAdmin: string,
  apiKey: string,
  etiqueta: string,
  motor: string,
  esfuerzo: Esfuerzo,
): Promise<string> {
  const label = etiquetaProveedorMotorClaude(etiqueta, motor, esfuerzo);
  const { proveedores } = await getJson(`${BASE_URL}/api/admin/providers`, cookieAdmin);
  const existente = (proveedores as { id: string; label: string }[]).find((p) => p.label === label);

  const datos = {
    kind: 'anthropic',
    label,
    baseUrl: 'https://api.anthropic.com',
    apiFormat: 'anthropic',
    apiKey,
    enabled: true,
  };

  if (existente) {
    await patchJson(`${BASE_URL}/api/admin/providers/${existente.id}`, cookieAdmin, datos);
    return existente.id;
  }
  const creado = await postJson(`${BASE_URL}/api/admin/providers`, cookieAdmin, datos);
  return creado.proveedor.id as string;
}

async function asegurarMotorClaude(
  cookieAdmin: string,
  providerId: string,
  etiqueta: string,
  motor: string,
  esfuerzo: Esfuerzo,
): Promise<string> {
  const precios = PRECIOS_POR_MOTOR[motor]!;
  const displayName = etiquetaProveedorMotorClaude(etiqueta, motor, esfuerzo);
  const { motores } = await getJson(`${BASE_URL}/api/admin/models`, cookieAdmin);
  const existente = (motores as { id: string; displayName: string; providerId: string }[]).find(
    (m) => m.displayName === displayName && m.providerId === providerId,
  );

  const datos = {
    providerId,
    providerModel: motor,
    displayName,
    description: `motor-claude — esfuerzo "${esfuerzo}". No usar con docentes reales.`,
    reasoningEffort: esfuerzo,
    reasoningParam: 'effort',
    priceInputPerMToken: precios.input,
    priceCachedInputPerMToken: precios.cached,
    // Se manda igual aunque la API admin de este worktree todavía no lo
    // conozca (zod en modo "strip" la descarta sin error) — una vez que
    // feat/motor-claude (T1) agregue el campo, este valor ya queda bien
    // puesto sin tocar este archivo. El escrito DE VERDAD, mientras tanto,
    // es `escribirPrecioCacheWriteSiExiste` más abajo.
    priceCacheWritePerMToken: precios.cacheWrite,
    priceOutputPerMToken: precios.output,
    maxOutputTokens: MAX_OUTPUT_TOKENS,
    supportsVision: true,
    selectableByTeacher: true,
    enabled: true,
    fallbackModelId: null,
    userTokenLimit: 0,
    primeOnly: false,
    isDefault: false,
  };

  if (existente) {
    await patchJson(`${BASE_URL}/api/admin/models/${existente.id}`, cookieAdmin, datos);
    return existente.id;
  }
  const creado = await postJson(`${BASE_URL}/api/admin/models`, cookieAdmin, datos);
  return creado.motor.id as string;
}

/**
 * T7 (motor-claude): una cuenta Anthropic COMPARTIDA por todos los presets
 * de una etiqueta bajo `--modo` (a diferencia de `asegurarProveedorAnthropic`,
 * que arma una cuenta por (motor,esfuerzo) — acá un solo modo puede necesitar
 * más de un `providerModel` a la vez, ej. "crea-sonnet" necesita Sonnet Y
 * Haiku, y los dos viven bajo la MISMA clave de prueba).
 */
async function asegurarProveedorAnthropicModo(cookieAdmin: string, apiKey: string, etiqueta: string): Promise<string> {
  const label = `Motor Claude · ${etiqueta} · modo`;
  const { proveedores } = await getJson(`${BASE_URL}/api/admin/providers`, cookieAdmin);
  const existente = (proveedores as { id: string; label: string }[]).find((p) => p.label === label);

  const datos = { kind: 'anthropic', label, baseUrl: 'https://api.anthropic.com', apiFormat: 'anthropic', apiKey, enabled: true };

  if (existente) {
    await patchJson(`${BASE_URL}/api/admin/providers/${existente.id}`, cookieAdmin, datos);
    return existente.id;
  }
  const creado = await postJson(`${BASE_URL}/api/admin/providers`, cookieAdmin, datos);
  return creado.proveedor.id as string;
}

/**
 * T7 (motor-claude): un motor enlazado a `presetKey` (no precios a mano,
 * como `asegurarMotorClaude`) — el servidor (`camposDePreset`,
 * `lib/admin/modelos.ts` en `feat/motor-claude`) pisa
 * providerModel/precios/razonamiento/tokens máx. de salida con lo que tenga
 * cargado `presets.ts` apenas ve un `presetKey` conocido, así que lo que se
 * manda acá abajo es sólo el valor INICIAL (se ignora si el preset existe).
 * `selectableByTeacher: false`: estos motores son del experimento, nunca
 * deberían aparecer en el selector de un docente real. Reusa un motor
 * existente con el MISMO `presetKey` bajo esta cuenta — correr `--modo`
 * varias veces con la misma etiqueta no duplica nada.
 */
async function asegurarMotorPorPreset(
  cookieAdmin: string,
  providerId: string,
  etiqueta: string,
  presetKey: string,
): Promise<string> {
  const displayName = `Motor Claude · ${etiqueta} · preset-${presetKey}`;
  const { motores } = await getJson(`${BASE_URL}/api/admin/models`, cookieAdmin);
  const existente = (motores as { id: string; providerId: string; presetKey: string | null }[]).find(
    (m) => m.providerId === providerId && m.presetKey === presetKey,
  );

  const datos = {
    providerId,
    providerModel: presetKey, // placeholder: el servidor lo pisa con el del preset.
    displayName,
    description: `motor-claude — modo de generación. No usar con docentes reales.`,
    presetKey,
    supportsVision: true,
    selectableByTeacher: false,
    isVerifier: false,
    enabled: true,
    fallbackModelId: null,
    userTokenLimit: 0,
    isDefault: false,
  };

  if (existente) {
    await patchJson(`${BASE_URL}/api/admin/models/${existente.id}`, cookieAdmin, datos);
    return existente.id;
  }
  const creado = await postJson(`${BASE_URL}/api/admin/models`, cookieAdmin, datos);
  return creado.motor.id as string;
}

async function limpiarMotorClaude(cookieAdmin: string, etiqueta: string): Promise<void> {
  const prefijo = prefijoProveedorMotorClaude(etiqueta);
  const { proveedores } = await getJson(`${BASE_URL}/api/admin/providers`, cookieAdmin);
  const propios = (proveedores as { id: string; label: string }[]).filter((p) => p.label.startsWith(prefijo));

  if (propios.length === 0) {
    console.log(`(--limpiar) no hay ninguna cuenta de proveedor "${prefijo}*" que limpiar; nada que hacer.`);
    return;
  }

  const { motores } = await getJson(`${BASE_URL}/api/admin/models`, cookieAdmin);
  for (const proveedor of propios) {
    const propiosModelos = (motores as { id: string; displayName: string; providerId: string }[]).filter(
      (m) => m.providerId === proveedor.id,
    );
    for (const motor of propiosModelos) {
      await patchJson(`${BASE_URL}/api/admin/models/${motor.id}`, cookieAdmin, { enabled: false, selectableByTeacher: false });
      console.log(`✔ motor "${motor.displayName}" deshabilitado`);
    }
    await patchJson(`${BASE_URL}/api/admin/providers/${proveedor.id}`, cookieAdmin, { apiKey: null, enabled: false });
    console.log(`✔ cuenta de proveedor "${proveedor.label}" sin clave y deshabilitada`);
  }
}

// ─────────────────────────────────────────────────────────────
// AppSettings: sólo lectura + aviso — mismo criterio que correr-ui.ts.
// ─────────────────────────────────────────────────────────────

async function avisarSiSettingsAfectanElExperimento(): Promise<void> {
  const settings = await prisma.appSettings.findUnique({ where: { id: 1 } });
  if (!settings) return;
  // Nota: `correr-ui.ts` (experimentos/razonamiento) avisa además sobre
  // `autoReviewForAll`/`deepModeForAll`/`primeEnabled` — esos tres campos ya
  // no existen en `AppSettings` (ver prisma/schema.prisma; quedaron de una
  // baja de modo prime anterior, odd/tasks/generacion-simple-y-reanudable.md)
  // y ese archivo de referencia no se tocó acá. Sólo queda `versionsForAll`
  // como interruptor global relevante para este experimento.
  if (settings.versionsForAll) {
    console.warn(
      `⚠ AppSettings.versionsForAll está prendido. Es un interruptor global de toda la instancia de desarrollo ` +
        `— no se apaga solo acá.`,
    );
  }
}

// ─────────────────────────────────────────────────────────────
// El turno por UI — mismo criterio que enviarTurnoPorUi en correr-ui.ts,
// simplificado porque acá sólo hace falta saber "cuántas correcciones" y
// "quedó el aviso final"; el HTML/tokens/costo de cada turno se leen de la
// base DESPUÉS de esperar el ciclo completo (ver correrUnCaso).
// ─────────────────────────────────────────────────────────────

async function enviarUnTurno(
  page: import('playwright').Page,
  mensaje: string,
): Promise<{ avisoFinal: boolean; rondasCorreccion: number }> {
  let rondas = 0;
  const onRequest = (req: PwRequest) => {
    if (req.method() === 'POST' && req.url().endsWith('/api/chat/autocorreccion')) rondas++;
  };
  page.on('request', onRequest);

  try {
    const campoMensaje = page.locator('textarea[placeholder="Preguntale a Kodu…"]');
    const botonEnviar = page.getByRole('button', { name: 'Enviar' });

    await campoMensaje.click();
    await campoMensaje.pressSequentially(mensaje, { delay: 5 });

    await Promise.all([
      page.waitForResponse((r) => r.url().endsWith('/api/chat/stream') && r.request().method() === 'POST', {
        timeout: TIMEOUT_CICLO_MS,
      }),
      botonEnviar.click(),
    ]);

    // "Enviar" vuelve a aparecer recién en el `finally` de `handleSend`,
    // DESPUÉS de la autoprueba + hasta 2 rondas de corrección (ver el
    // comentario grande de correr-ui.ts).
    await botonEnviar.waitFor({ state: 'visible', timeout: TIMEOUT_CICLO_MS });

    const avisoFinal = (await page.locator(`text=${AVISO_AUTOPRUEBA_TEXTO}`).count()) > 0;
    return { avisoFinal, rondasCorreccion: rondas };
  } finally {
    page.off('request', onRequest);
  }
}

// ─────────────────────────────────────────────────────────────
// Capturas de un turno en dos resoluciones — HTML ya guardado a disco,
// cargado en una página nueva (mismo criterio que evaluar.ts: abrir el
// recurso tal cual quedó, sin pasar por el editor).
// ─────────────────────────────────────────────────────────────

const RESOLUCIONES: { sufijo: string; viewport: { width: number; height: number } }[] = [
  { sufijo: '1280', viewport: { width: 1280, height: 800 } },
  { sufijo: '1920', viewport: { width: 1920, height: 1080 } },
];

async function capturarScreenshots(
  browser: import('playwright').Browser,
  rutaHtml: string,
  prefijoSalida: string,
): Promise<void> {
  const url = pathToFileURL(rutaHtml).href;
  for (const { sufijo, viewport } of RESOLUCIONES) {
    const context = await browser.newContext({ viewport });
    try {
      const page = await context.newPage();
      await page.goto(url, { waitUntil: 'load', timeout: 15_000 });
      await page.waitForTimeout(500).catch(() => {});
      await page.screenshot({ path: `${prefijoSalida}-${sufijo}.png`, fullPage: false });
    } catch (error) {
      console.warn(`⚠ no se pudo capturar ${prefijoSalida}-${sufijo}.png: ${(error as Error).message}`);
    } finally {
      await context.close().catch(() => {});
    }
  }
}

// ─────────────────────────────────────────────────────────────
// Un caso × repetición: proyecto nuevo, 3 turnos en el MISMO chat.
// ─────────────────────────────────────────────────────────────

/**
 * T5 (motor-claude, revisor visual): el verificador corre DESPUÉS de que
 * "Enviar" ya reapareció — `iniciarVerificacion`, del lado del cliente, es
 * `void` a propósito (Workspace.tsx) — así que su `AiTrace`/`TokenUsage`
 * NUNCA está adentro de la ventana de 300ms que ya esperaba este runner.
 * `null` = no corrió (motor sin `isVerifier`, o este turno no calificaba —
 * `decidirTipoVerificacion`/la heurística de "cambio mínimo" de
 * Workspace.tsx) o no se pudo confirmar dentro de `ESPERA_REVISOR_MS`.
 */
interface ResumenRevisor {
  segundos: number;
  problemas: number | null;
  usoVision: boolean | null;
  /** El HTML del proyecto cambió entre el snapshot de este turno y el fin
   *  de la espera del revisor — evidencia de que el arreglo automático
   *  (T5, "una corrección + un self-test, nunca más") de verdad se aplicó. */
  corrigioHtml: boolean;
  tokens: { promptTokens: number; cachedInputTokens: number; cacheWriteTokens: number; completionTokens: number; llamadas: number };
  costUsd: number | null;
}

/**
 * T15 (motor-claude, "haiku-pulido"): resumen de la pasada de pulido visual
 * que sigue a la generación inicial — ver `esperarPulido`. `null` cuando no
 * corresponde (no es un turno de creación, el modo no es "haiku-pulido", o
 * nunca apareció la traza dentro de la espera).
 */
interface ResumenPulido {
  segundos: number;
  /** `true` sólo si Sonnet propuso una edición Y validó contra el documento
   *  real (`AiTrace.editOutcome === 'FRAGMENTS'`, ver `pulido.ts`) — no
   *  dice si el cliente la mantuvo o la revirtió después, ver `revertido`. */
  aplicadoPorElServidor: boolean;
  /** `true` cuando el servidor sí aplicó algo pero el self-test posterior
   *  (del lado del cliente) falló y `POST /api/chat/pulir-revertir` lo
   *  deshizo — detectado comparando `Project.currentHtml` al final de la
   *  espera contra el HTML previo al pulido. */
  revertido: boolean;
  tokens: { promptTokens: number; cachedInputTokens: number; cacheWriteTokens: number; completionTokens: number; llamadas: number };
  costUsd: number | null;
}

interface ResumenTurno {
  numero: 1 | 2 | 3;
  mensaje: string;
  segundos: number;
  htmlChars: number;
  consoleErrors: string[];
  autocorreccionCorrida: boolean;
  rondasCorreccion: number;
  avisoFinal: boolean;
  tokens: { promptTokens: number; cachedInputTokens: number; cacheWriteTokens: number; completionTokens: number; llamadas: number };
  costUsd: number | null;
  /** T5: aparte de `costUsd`/`tokens` de arriba (que son SÓLO de la
   *  generación/autocorrección de este turno) — ver `ResumenRevisor`. */
  revisor: ResumenRevisor | null;
  /** T15: sólo se intenta en el turno 1 (creación) bajo `--modo
   *  haiku-pulido` — `null` en cualquier otro caso. */
  pulido: ResumenPulido | null;
}

interface ResumenCaso {
  modo: 'motor-claude';
  casoId: string;
  repeticion: number;
  materia: string;
  logica: boolean;
  duro: boolean;
  etiqueta: string;
  /** Vacío bajo `--modo` (ver `generationModeCli`). */
  motor: string;
  esfuerzo: Esfuerzo;
  /** `null` bajo `--modo`: el proyecto no tuvo un motor fijo, el modo
   *  reencaminó cada turno — el motor REAL de cada turno vive en
   *  `TokenUsage`/`AiTrace` (`projectId`), no acá. */
  modelId: string | null;
  /** T7 (motor-claude): la clave de `--modo`, cuando se usó esa vía en vez
   *  de `--motor`/`--esfuerzo`. */
  generationModeCli: string | null;
  /** TODO(motor-claude T6): sólo guardado para más adelante — el asesor
   *  (Haiku revisado por Opus) todavía no existe del lado de la app. */
  asesor: string | null;
  projectId: string;
  inicioISO: string;
  finISO: string;
  turnos: ResumenTurno[];
  costoTotalUsd: number | null;
}

/** T5: hasta cuánto se espera a que el `AiTrace` del revisor visual
 *  aparezca para ESTE proyecto antes de dar "no corrió" — generoso contra
 *  el presupuesto de ~25s que pide motor-claude.md T5 (margen para la
 *  pasada de 150s de tope del endpoint, aunque en la práctica con "low" y
 *  un motor Haiku debería ser mucho más rápida), nunca tan largo como para
 *  trabar el runner si de verdad no corrió (motor sin `isVerifier`, turno
 *  sin cambio estructural). */
const ESPERA_REVISOR_MS = 40_000;
const INTERVALO_POLL_REVISOR_MS = 500;

/**
 * T4 round 3 (motor-claude): cuánto más se espera, DESPUÉS de ver la traza
 * de `VERIFICATION`, a que aparezca la `CORRECTION` que el revisor visual
 * dispara en silencio (`Workspace.tsx#iniciarVerificacion`, fire-and-forget
 * respecto de `handleSend` — por diseño de T5, nunca bloquea el turno).
 *
 * Por qué hace falta: sin esto, `esperarRevisor` volvía apenas aparecía la
 * traza de VERIFICATION (que `recordAiTrace` graba ANTES de que el cliente
 * siquiera reciba la respuesta y decida llamar a la corrección) y el runner
 * pasaba al turno SIGUIENTE de inmediato — que sí cambia
 * `project.currentHtml` legítimamente. La corrección en vuelo, cuando por
 * fin llegaba, se encontraba con una huella vieja y el endpoint la
 * rechazaba con 409 ("El recurso cambió después de la autoprueba") — NO
 * por un bug de la corrección en sí, sino porque este runner nunca le dio
 * tiempo de terminar antes de adelantarse. Medido contra Haiku 5.5 real
 * (etiqueta `v3-smoke`, T4 round 3): 8 de 9 turnos revisados dispararon una
 * corrección (gravedad `alta`/`media` tras calibrar el prompt del revisor,
 * ver `verificador.ts`) y CASI TODAS pisaron este 409 antes del fix.
 */
const ESPERA_CORRECCION_MS = 20_000;

/**
 * T5 (motor-claude, revisor visual): espera a que aparezca una fila nueva
 * de `AiTrace` con `turnKind: 'VERIFICATION'` para `projectId` (más allá de
 * `trazasVistas`), y junta el `TokenUsage` que se generó desde
 * `filasVistas` (el revisor Y, si corrigió algo, la corrección — las dos
 * cuentan como "costo del revisor" para este resumen, nunca como costo de
 * generación del turno). Devuelve `null` sin tirar si no aparece nada
 * dentro de `ESPERA_REVISOR_MS` — eso es "no corrió", no un error.
 *
 * Avanza `filasVistas` (por referencia, vía el valor devuelto) hasta el
 * total de filas de `TokenUsage` en ese momento, para que el PRÓXIMO turno
 * no vuelva a contar esas filas como su propia generación.
 */
async function esperarRevisor(
  projectId: string,
  trazasVistas: number,
  filasVistas: number,
  htmlAntes: string,
): Promise<{ resumen: ResumenRevisor | null; trazasVistas: number; filasVistas: number }> {
  const arranque = Date.now();

  for (;;) {
    const trazas = await prisma.aiTrace.findMany({
      where: { projectId, turnKind: 'VERIFICATION' },
      orderBy: { createdAt: 'asc' },
      select: { durationMs: true, verifierFindings: true, createdAt: true },
    });

    if (trazas.length > trazasVistas) {
      const traza = trazas[trazas.length - 1]!;

      // T4 round 3: la corrección (si el revisor encontró algo accionable)
      // todavía puede estar en vuelo acá — ver `ESPERA_CORRECCION_MS`. Se
      // espera a que aparezca una `CORRECTION` más nueva que ESTA traza de
      // VERIFICATION (nunca una de un turno anterior: el self-test de ESTE
      // turno, si corrió, ya grabó la suya ANTES de que la verificación
      // arrancara) antes de leer `project.currentHtml` y el `TokenUsage` —
      // si no, el costo de la corrección se perdía (quedaba fuera de
      // `filasRevisor`) Y `corrigioHtml` podía dar falso negativo contra
      // una corrección que todavía no había terminado de escribir.
      const arranqueCorreccion = Date.now();
      for (;;) {
        const huboCorreccionNueva = await prisma.aiTrace.findFirst({
          where: { projectId, turnKind: 'CORRECTION', createdAt: { gt: traza.createdAt } },
          select: { id: true },
        });
        if (huboCorreccionNueva) {
          // `recordAiTrace` graba ANTES del `prisma.project.update` que
          // persiste el HTML corregido (mismo orden que el turno principal)
          // — un respiro corto para no leer `currentHtml` a mitad del
          // `await` siguiente de ESE mismo handler.
          await new Promise((resolve) => setTimeout(resolve, 500));
          break;
        }
        if (Date.now() - arranqueCorreccion > ESPERA_CORRECCION_MS) break;
        await new Promise((resolve) => setTimeout(resolve, INTERVALO_POLL_REVISOR_MS));
      }

      const filasUso = await prisma.tokenUsage.findMany({ where: { projectId }, orderBy: { createdAt: 'asc' } });
      const filasRevisor = filasUso.slice(filasVistas);

      const promptTokens = filasRevisor.reduce((total, f) => total + f.promptTokens, 0);
      const cachedInputTokens = filasRevisor.reduce((total, f) => total + f.cachedInputTokens, 0);
      const completionTokens = filasRevisor.reduce((total, f) => total + f.completionTokens, 0);
      const algunaSinCosto = filasRevisor.some((f) => f.costUsd === null);
      const costUsd =
        filasRevisor.length === 0 || algunaSinCosto ? null : filasRevisor.reduce((total, f) => total + Number(f.costUsd), 0);
      const cacheWriteTokens = await sumaCacheWriteTokensPorIds(filasRevisor.map((f) => f.id));

      const filaProyecto = await prisma.project.findUniqueOrThrow({ where: { id: projectId }, select: { currentHtml: true } });

      return {
        resumen: {
          // Cuánto tardó ESTE polling en ver la fila nueva — aproxima bien
          // el tiempo de pared del revisor, porque arranca apenas termina
          // el turno (mismo punto que el runner ya usaba para medir
          // `segundos` de generación).
          segundos: (Date.now() - arranque) / 1000,
          problemas: traza.verifierFindings,
          usoVision: null, // el endpoint no persiste esto en AiTrace — ver la nota del smoke test en motor-claude.md.
          corrigioHtml: filaProyecto.currentHtml !== htmlAntes,
          tokens: { promptTokens, cachedInputTokens, cacheWriteTokens, completionTokens, llamadas: filasRevisor.length },
          costUsd,
        },
        trazasVistas: trazas.length,
        filasVistas: filasUso.length,
      };
    }

    if (Date.now() - arranque > ESPERA_REVISOR_MS) {
      return { resumen: null, trazasVistas, filasVistas };
    }
    await new Promise((resolve) => setTimeout(resolve, INTERVALO_POLL_REVISOR_MS));
  }
}

/**
 * T15 (motor-claude, "haiku-pulido"): generoso a propósito, igual criterio
 * que `ESPERA_CORRECCION_MS` dentro de `esperarRevisor` — el self-test que
 * corre UNA vez en el cliente después de aplicar el pulido
 * (`ejecutarAutopruebaEnIframe`, default 50s) puede tardar casi tanto como
 * la propia llamada a Sonnet, y el eventual revert viaja DESPUÉS de eso.
 */
const ESPERA_PULIDO_MS = 90_000;

/**
 * T15: mismo patrón que `esperarRevisor`, para `turnKind: 'POLISH'`. A
 * diferencia del revisor, el pulido nunca dispara una `CORRECTION` propia
 * — lo que puede pasar DESPUÉS de la traza es un `revertirPulido` (nunca
 * graba su propio `AiTrace`, sólo pisa `Project.currentHtml`), así que
 * "aplicado pero revertido" se detecta comparando el HTML final contra
 * `htmlAntesDelPulido` (el que tenía el proyecto ANTES de esta pasada):
 * si el servidor aplicó algo (`editOutcome === 'FRAGMENTS'`) y el HTML
 * final volvió a ser BYTE A BYTE el de antes, el cliente lo deshizo.
 */
async function esperarPulido(
  projectId: string,
  trazasVistasPulido: number,
  filasVistas: number,
  htmlAntesDelPulido: string,
): Promise<{ resumen: ResumenPulido | null; trazasVistasPulido: number; filasVistas: number }> {
  const arranque = Date.now();

  for (;;) {
    const trazas = await prisma.aiTrace.findMany({
      where: { projectId, turnKind: 'POLISH' },
      orderBy: { createdAt: 'asc' },
      select: { editOutcome: true, createdAt: true },
    });

    if (trazas.length > trazasVistasPulido) {
      const traza = trazas[trazas.length - 1]!;
      const aplicadoPorElServidor = traza.editOutcome === 'FRAGMENTS';

      // Mismo respiro que `esperarRevisor` para una corrección en vuelo —
      // acá es para el eventual `pulir-revertir` del cliente, que viaja
      // DESPUÉS del self-test posterior (hasta 50s, ver `ESPERA_PULIDO_MS`).
      // v9-haiku-pulido (motor-claude T14/T15, revert investigation): un
      // chequeo en vivo con un watcher independiente (polling cada 150ms,
      // proceso Node separado) probó que `Project.currentHtml` se quedaba
      // en el valor PULIDO durante los ~85s enteros entre la escritura del
      // servidor y el turno 2, mientras ESTE bucle (una sola lectura antes
      // de concluir) seguía reportando `revertido:true` — un falso
      // positivo, no un revert real del cliente. No se aisló la causa
      // exacta con logging en vivo (se agregó demasiado tarde para la
      // corrida que lo probó), pero la ventana más probable es el orden en
      // `pulir.ts`: `recordAiTrace` corría ANTES de la escritura
      // condicional de `currentHtml`, así que esta función podía ver la
      // traza (y entrar a este bloque) antes de que el HTML pulido
      // estuviera realmente escrito. Esa ventana ya se cerró del lado del
      // servidor (la escritura ahora corre ANTES de `recordAiTrace`), pero
      // esta función queda además con una confirmación por duplicado antes
      // de declarar "revertido": una sola lectura coincidiendo con el HTML
      // de antes nunca alcanza — tiene que seguir igual en una SEGUNDA
      // lectura, separada por un respiro, antes de aceptarlo.
      let vecesSeguidasIgualAlAntes = 0;
      if (aplicadoPorElServidor) {
        const arranqueRevert = Date.now();
        for (;;) {
          const fila = await prisma.project.findUniqueOrThrow({ where: { id: projectId }, select: { currentHtml: true } });
          if (fila.currentHtml !== htmlAntesDelPulido) {
            vecesSeguidasIgualAlAntes = 0;
            break; // sigue pulido: no hubo revert (todavía, o nunca).
          }
          vecesSeguidasIgualAlAntes++;
          if (vecesSeguidasIgualAlAntes >= 2) break; // confirmado dos veces seguidas: sí es un revert real.
          if (Date.now() - arranqueRevert > ESPERA_PULIDO_MS - (Date.now() - arranque)) break;
          await new Promise((resolve) => setTimeout(resolve, INTERVALO_POLL_REVISOR_MS));
        }
      }

      const filaFinal = await prisma.project.findUniqueOrThrow({ where: { id: projectId }, select: { currentHtml: true } });
      const revertido =
        aplicadoPorElServidor && vecesSeguidasIgualAlAntes >= 2 && filaFinal.currentHtml === htmlAntesDelPulido;

      const filasUso = await prisma.tokenUsage.findMany({ where: { projectId }, orderBy: { createdAt: 'asc' } });
      const filasPulido = filasUso.slice(filasVistas);

      const promptTokens = filasPulido.reduce((total, f) => total + f.promptTokens, 0);
      const cachedInputTokens = filasPulido.reduce((total, f) => total + f.cachedInputTokens, 0);
      const completionTokens = filasPulido.reduce((total, f) => total + f.completionTokens, 0);
      const algunaSinCosto = filasPulido.some((f) => f.costUsd === null);
      const costUsd =
        filasPulido.length === 0 || algunaSinCosto ? null : filasPulido.reduce((total, f) => total + Number(f.costUsd), 0);
      const cacheWriteTokens = await sumaCacheWriteTokensPorIds(filasPulido.map((f) => f.id));

      return {
        resumen: {
          segundos: (Date.now() - arranque) / 1000,
          aplicadoPorElServidor,
          revertido,
          tokens: { promptTokens, cachedInputTokens, cacheWriteTokens, completionTokens, llamadas: filasPulido.length },
          costUsd,
        },
        trazasVistasPulido: trazas.length,
        filasVistas: filasUso.length,
      };
    }

    if (Date.now() - arranque > ESPERA_PULIDO_MS) {
      return { resumen: null, trazasVistasPulido, filasVistas };
    }
    await new Promise((resolve) => setTimeout(resolve, INTERVALO_POLL_REVISOR_MS));
  }
}

async function correrUnCaso(
  browser: import('playwright').Browser,
  caso: Caso,
  repeticion: number,
  /** T7 (motor-claude): `null` bajo `--modo` — el proyecto queda SIN motor
   *  fijo a propósito, para que `AppSettings.generationMode` reencamine
   *  cada turno según el rol (ver `motorDeGeneracion` en `feat/motor-claude`). */
  modelId: string | null,
  carpetaCaso: string,
  opts: OpcionesCli,
): Promise<ResumenCaso> {
  await mkdir(carpetaCaso, { recursive: true });
  const inicioISO = new Date().toISOString();

  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();

  let turnoActual = 0;
  const erroresPorTurno: string[][] = [[], [], []];
  page.on('console', (msg) => {
    // TEMP DEBUG (motor-claude T14/T15, revert investigation): relay the
    // client-side [PULIDO_DEBUG] console.debug lines to this process's
    // stdout so the baseline/despues self-test comparison is visible without
    // digging through corrida.json — remove once the issue is confirmed fixed.
    if (msg.text().includes('[PULIDO_DEBUG]')) {
      Promise.all(msg.args().map((a) => a.jsonValue().catch(() => undefined)))
        .then((valores) => console.log('[browser]', ...valores))
        .catch(() => console.log('[browser]', msg.text()));
    }
    if (msg.type() !== 'error' || turnoActual < 1) return;
    erroresPorTurno[turnoActual - 1]!.push(msg.text().slice(0, 500));
  });
  page.on('pageerror', (error) => {
    if (turnoActual < 1) return;
    erroresPorTurno[turnoActual - 1]!.push(String(error.message ?? error).slice(0, 500));
  });

  // T5 (motor-claude, revisor visual): `iniciarVerificacion` (Workspace.tsx)
  // es `void` — este runner no puede "esperar" la llamada desde el lado del
  // navegador, pero SÍ puede escuchar la respuesta real de
  // `POST /api/chat/verificar` para saber si usó visión de verdad
  // (`usoVision`), en el mismo orden en que el cliente la pidió — a lo
  // sumo una por turno que calificó. `esperarRevisor` combina esto con el
  // `AiTrace`/`TokenUsage` de la base.
  const respuestasVerificador: Array<{ usoVision: boolean; problemas: number }> = [];
  page.on('response', (res) => {
    if (res.request().method() !== 'POST' || !res.url().endsWith('/api/chat/verificar')) return;
    res
      .json()
      .then((data: unknown) => {
        const d = data as Record<string, unknown>;
        if (d?.estado === 'ok') {
          respuestasVerificador.push({
            usoVision: d.usoVision === true,
            problemas: Array.isArray(d.problemas) ? d.problemas.length : 0,
          });
        }
      })
      .catch(() => {}); // respuesta no-JSON o conexión cortada: sin esto no hay nada que sumar.
  });

  try {
    await iniciarSesionNavegador(page, { email: DOCENTE_EMAIL, password: DOCENTE_PASSWORD });

    const creado = await page.request.post(`${BASE_URL}/api/projects`, {
      data: {
        title: `motor-claude — ${caso.id} — r${repeticion} — ${opts.modo ? `modo:${opts.modo}` : `${opts.motor}/${opts.esfuerzo}`}`,
      },
    });
    if (!creado.ok()) {
      throw new Error(`no se pudo crear el proyecto: ${creado.status()} ${await creado.text()}`);
    }
    const { project } = (await creado.json()) as { project: { id: string } };

    // T7: bajo `--modo`, `modelId` es `null` a propósito — no se fija nada,
    // el modo de generación activo decide el motor turno a turno.
    if (modelId !== null) {
      const patch = await page.request.patch(`${BASE_URL}/api/projects/${project.id}`, { data: { aiModelId: modelId } });
      if (!patch.ok()) {
        throw new Error(`no se pudo fijar el motor: ${patch.status()} ${await patch.text()}`);
      }
    }

    await page.goto(`${BASE_URL}/app/project/${project.id}`, { waitUntil: 'load', timeout: 120_000 });

    let filasVistas = 0;
    let trazasVistas = 0;
    let trazasVistasPulido = 0;
    const turnos: ResumenTurno[] = [];

    for (let i = 0; i < caso.turnos.length; i++) {
      turnoActual = i + 1;
      const mensaje = caso.turnos[i]!;
      const inicioTurno = Date.now();
      const { avisoFinal, rondasCorreccion } = await enviarUnTurno(page, mensaje);
      const segundos = (Date.now() - inicioTurno) / 1000;

      // Mismo respiro que correr-ui.ts: la última fila de TokenUsage puede
      // tardar unos milisegundos más que "Enviar" en reaparecer.
      await new Promise((resolve) => setTimeout(resolve, 300));

      const filaProyecto = await prisma.project.findUniqueOrThrow({
        where: { id: project.id },
        select: { currentHtml: true },
      });
      const html = filaProyecto.currentHtml;

      const filasUso = await prisma.tokenUsage.findMany({ where: { projectId: project.id }, orderBy: { createdAt: 'asc' } });
      const filasTurno = filasUso.slice(filasVistas);
      filasVistas = filasUso.length;

      const promptTokens = filasTurno.reduce((total, f) => total + f.promptTokens, 0);
      const cachedInputTokens = filasTurno.reduce((total, f) => total + f.cachedInputTokens, 0);
      const completionTokens = filasTurno.reduce((total, f) => total + f.completionTokens, 0);
      const algunaSinCosto = filasTurno.some((f) => f.costUsd === null);
      const costUsd = filasTurno.length === 0 || algunaSinCosto ? null : filasTurno.reduce((total, f) => total + Number(f.costUsd), 0);
      const cacheWriteTokens = await sumaCacheWriteTokensPorIds(filasTurno.map((f) => f.id));

      const rutaHtml = path.join(carpetaCaso, `turno-${turnoActual}.html`);
      await writeFile(rutaHtml, html, 'utf8');
      await capturarScreenshots(browser, rutaHtml, path.join(carpetaCaso, `turno-${turnoActual}`));

      // T5: se espera (best-effort, ver `esperarRevisor`) a que el revisor
      // visual termine SU parte — nunca bloquea el turno en sí (ya terminó,
      // "Enviar" ya volvió), sólo retrasa cuándo este runner pasa al
      // PRÓXIMO turno, para no mezclar el costo del revisor con el de la
      // próxima generación.
      const espera = await esperarRevisor(project.id, trazasVistas, filasVistas, html);
      trazasVistas = espera.trazasVistas;
      filasVistas = espera.filasVistas;
      const respuestaVerificador = espera.resumen ? respuestasVerificador.shift() ?? null : null;
      const revisor: ResumenRevisor | null = espera.resumen
        ? { ...espera.resumen, usoVision: respuestaVerificador?.usoVision ?? null }
        : null;

      // T15 ("haiku-pulido"): sólo en el turno de CREACIÓN (1), y sólo bajo
      // ese modo — mismo criterio que el cliente (`esRecursoInicialAlEmpezar`
      // en `iniciarVerificacion`/`ejecutarPulido`, Workspace.tsx). Se espera
      // DESPUÉS del revisor: si el revisor aplicó un arreglo silencioso, el
      // HTML que el pulido vio es el que dejó ESE arreglo, nunca el de antes.
      let pulido: ResumenPulido | null = null;
      if (turnoActual === 1 && opts.modo === 'haiku-pulido') {
        const filaPrePulido = await prisma.project.findUniqueOrThrow({
          where: { id: project.id },
          select: { currentHtml: true },
        });
        // Honest before/after for the polish itself (as opposed to
        // turno-1-1280.png, which is pre-REVISOR, not pre-polish): the
        // revisor's silent fix — if it ran — already landed in
        // `filaPrePulido.currentHtml`, so THIS is the exact HTML the polish
        // pass is about to see. Only the 1280px width matters for a human
        // before/after read.
        const rutaPrePulido = path.join(carpetaCaso, 'turno-1-prepulido.html');
        await writeFile(rutaPrePulido, filaPrePulido.currentHtml, 'utf8');
        await capturarScreenshots(browser, rutaPrePulido, path.join(carpetaCaso, 'turno-1-prepulido'));

        const esperaPulido = await esperarPulido(project.id, trazasVistasPulido, filasVistas, filaPrePulido.currentHtml);
        trazasVistasPulido = esperaPulido.trazasVistasPulido;
        filasVistas = esperaPulido.filasVistas;
        pulido = esperaPulido.resumen;

        // Honest after, taken HERE — before turn 2 can overwrite
        // `currentHtml` — not reconstructed from `turno-2.html` (which
        // already carries turn 2's own edit on top). Only when the server
        // applied it AND the client kept it: a reverted or non-applied
        // pulido left nothing new to show.
        if (pulido?.aplicadoPorElServidor && !pulido.revertido) {
          const filaPostPulido = await prisma.project.findUniqueOrThrow({
            where: { id: project.id },
            select: { currentHtml: true },
          });
          const rutaPostPulido = path.join(carpetaCaso, 'turno-1-pulido.html');
          await writeFile(rutaPostPulido, filaPostPulido.currentHtml, 'utf8');
          await capturarScreenshots(browser, rutaPostPulido, path.join(carpetaCaso, 'turno-1-pulido'));
        }
      }

      turnos.push({
        numero: turnoActual as 1 | 2 | 3,
        mensaje,
        segundos,
        htmlChars: html.length,
        consoleErrors: erroresPorTurno[i]!,
        autocorreccionCorrida: rondasCorreccion > 0,
        rondasCorreccion,
        avisoFinal,
        tokens: { promptTokens, cachedInputTokens, cacheWriteTokens, completionTokens, llamadas: filasTurno.length },
        costUsd,
        revisor,
        pulido,
      });

      console.log(
        `  ✔ turno ${turnoActual}/3 — ${segundos.toFixed(1)}s, ${costUsd !== null ? `USD ${costUsd.toFixed(4)}` : 'sin precio'}, ` +
          `${erroresPorTurno[i]!.length} error(es) consola${rondasCorreccion > 0 ? `, ${rondasCorreccion} corrección(es)` : ''}` +
          `${avisoFinal ? ' — ⚠ aviso final' : ''}`,
      );
      if (revisor) {
        console.log(
          `    ↳ revisor: ${revisor.segundos.toFixed(1)}s, visión=${revisor.usoVision ?? 'desconocido'}, ` +
            `${revisor.problemas ?? '?'} problema(s), ${revisor.corrigioHtml ? 'corrigió el HTML' : 'sin corrección'}, ` +
            `${revisor.costUsd !== null ? `USD ${revisor.costUsd.toFixed(4)}` : 'sin precio'}`,
        );
      }
      if (pulido) {
        const estado = !pulido.aplicadoPorElServidor ? 'no aplicó nada' : pulido.revertido ? 'revertido' : 'aplicado';
        console.log(
          `    ↳ pulido: ${pulido.segundos.toFixed(1)}s, ${estado}, ` +
            `${pulido.costUsd !== null ? `USD ${pulido.costUsd.toFixed(4)}` : 'sin precio'}`,
        );
      }
    }

    // T5: `costoTotalUsd` (lo que entra al ledger y al guardia de
    // presupuesto) incluye el revisor visual cuando corrió — el ledger
    // tiene que reflejar el gasto REAL de la cuenta, generación + revisor.
    // T15: el pulido (cuando corrió) suma igual que el revisor — mismo
    // criterio, el ledger refleja el gasto REAL de la cuenta.
    const algunTurnoSinCosto = turnos.some(
      (t) => t.costUsd === null || (t.revisor && t.revisor.costUsd === null) || (t.pulido && t.pulido.costUsd === null),
    );
    const costoTotalUsd = algunTurnoSinCosto
      ? null
      : turnos.reduce((total, t) => total + (t.costUsd ?? 0) + (t.revisor?.costUsd ?? 0) + (t.pulido?.costUsd ?? 0), 0);

    return {
      modo: 'motor-claude',
      casoId: caso.id,
      repeticion,
      materia: caso.materia,
      logica: caso.logica,
      duro: caso.duro,
      etiqueta: opts.etiqueta!,
      motor: opts.motor ?? '',
      esfuerzo: opts.esfuerzo,
      modelId,
      generationModeCli: opts.modo,
      asesor: opts.asesor,
      projectId: project.id,
      inicioISO,
      finISO: new Date().toISOString(),
      turnos,
      costoTotalUsd,
    };
  } finally {
    await context.close().catch(() => {});
  }
}

// ─────────────────────────────────────────────────────────────
// resumen.json de la etiqueta — siempre reconstruido leyendo TODOS los
// corrida.json ya existentes en disco (no sólo los de esta invocación), para
// que una corrida reanudada (--forzar implícito por "ya existe, se salta")
// deje un resumen correcto.
// ─────────────────────────────────────────────────────────────

interface ResumenEtiqueta {
  etiqueta: string;
  motor: string;
  esfuerzo: Esfuerzo;
  asesor: string | null;
  generadoEn: string;
  casos: number;
  corridas: number;
  costoTotalUsd: number | null;
  segundosTotales: number;
  porCaso: Record<string, { corridas: number; costoUsd: number | null; segundosPromedio: number }>;
}

async function leerTodosLosCorridaJson(carpetaEtiqueta: string): Promise<ResumenCaso[]> {
  if (!existsSync(carpetaEtiqueta)) return [];
  const entradas = await readdir(carpetaEtiqueta, { withFileTypes: true });
  const resultados: ResumenCaso[] = [];
  for (const entrada of entradas) {
    if (!entrada.isDirectory()) continue;
    const ruta = path.join(carpetaEtiqueta, entrada.name, 'corrida.json');
    if (!existsSync(ruta)) continue;
    try {
      resultados.push(JSON.parse(await readFile(ruta, 'utf8')) as ResumenCaso);
    } catch {
      // carpeta a medias — se ignora, no se inventa un resultado
    }
  }
  return resultados;
}

async function escribirResumenEtiqueta(carpetaEtiqueta: string, opts: OpcionesCli): Promise<void> {
  const resumenes = await leerTodosLosCorridaJson(carpetaEtiqueta);
  const algunoSinCosto = resumenes.some((r) => r.costoTotalUsd === null);
  const costoTotalUsd = algunoSinCosto ? null : resumenes.reduce((total, r) => total + (r.costoTotalUsd ?? 0), 0);
  const segundosTotales = resumenes.reduce((total, r) => total + r.turnos.reduce((t, x) => t + x.segundos, 0), 0);

  const porCaso: ResumenEtiqueta['porCaso'] = {};
  for (const r of resumenes) {
    const previo = porCaso[r.casoId] ?? { corridas: 0, costoUsd: 0, segundosPromedio: 0 };
    const nuevasCorridas = previo.corridas + 1;
    const costoUsd = previo.costoUsd === null || r.costoTotalUsd === null ? null : previo.costoUsd + r.costoTotalUsd;
    const segundosCaso = r.turnos.reduce((t, x) => t + x.segundos, 0);
    porCaso[r.casoId] = {
      corridas: nuevasCorridas,
      costoUsd,
      segundosPromedio: (previo.segundosPromedio * previo.corridas + segundosCaso) / nuevasCorridas,
    };
  }

  const resumen: ResumenEtiqueta = {
    etiqueta: opts.etiqueta!,
    motor: opts.motor ?? `modo:${opts.modo}`,
    esfuerzo: opts.esfuerzo,
    asesor: opts.asesor,
    generadoEn: new Date().toISOString(),
    casos: Object.keys(porCaso).length,
    corridas: resumenes.length,
    costoTotalUsd,
    segundosTotales,
    porCaso,
  };

  await writeFile(path.join(carpetaEtiqueta, 'resumen.json'), JSON.stringify(resumen, null, 2), 'utf8');
}

// ─────────────────────────────────────────────────────────────
// --simular: ningún llamado de red ni de base de datos — sólo lee
// prompts.json y gasto.json (ambos locales) y hace cuentas.
// ─────────────────────────────────────────────────────────────

async function simular(opts: OpcionesCli, todosLosCasos: Caso[]): Promise<void> {
  const motor = opts.motor!;
  const precios = PRECIOS_POR_MOTOR[motor];
  const estimadoPorCaso = ESTIMADO_USD_POR_CASO[motor];
  if (!precios || estimadoPorCaso === undefined) {
    console.log(`[--simular] Motor desconocido "${motor}" — válidos: ${Object.keys(PRECIOS_POR_MOTOR).join(', ')}`);
    return;
  }

  const seleccionados = filtrarCasos(todosLosCasos, opts.casos);
  const totalCorridas = seleccionados.length * opts.repeticiones;
  const estimadoTotalUsd = totalCorridas * estimadoPorCaso;

  const ledger = await leerLedger();
  const gastadoHastaAhora = totalLedger(ledger);

  console.log(`[--simular] motor=${motor} esfuerzo=${opts.esfuerzo}`);
  console.log(`[--simular] casos (${seleccionados.length}): ${seleccionados.map((c) => c.id).join(', ') || '(ninguno)'}`);
  console.log(
    `[--simular] ${seleccionados.length} caso(s) × ${opts.repeticiones} repetición(es) = ${totalCorridas} corrida(s) de caso, ` +
      `${totalCorridas * 3} turno(s) reales en total.`,
  );
  console.log(
    `[--simular] estimado a precio de lista: USD ${estimadoTotalUsd.toFixed(4)} (USD ${estimadoPorCaso.toFixed(4)} por corrida de caso).`,
  );
  console.log(
    `[--simular] ledger acumulado hasta ahora: USD ${gastadoHastaAhora.toFixed(4)} de un tope duro global de USD ${TOPE_DURO_GLOBAL_USD.toFixed(2)}.`,
  );

  const margen = TOPE_DURO_GLOBAL_USD - gastadoHastaAhora - estimadoTotalUsd;
  if (margen < 0) {
    console.log(
      `[--simular] ⚠ esta corrida SOLA excedería el tope duro global en USD ${Math.abs(margen).toFixed(4)} — ` +
        `correr.ts cortaría limpio antes de terminar todos los casos.`,
    );
  } else {
    console.log(`[--simular] quedarían USD ${margen.toFixed(4)} de margen bajo el tope duro global si se corriera de verdad.`);
  }

  if (opts.tope !== null && estimadoTotalUsd > opts.tope) {
    console.log(`[--simular] ⚠ esta corrida SOLA excedería --tope (USD ${opts.tope.toFixed(2)}) de esta corrida puntual.`);
  }
}

// ─────────────────────────────────────────────────────────────
// La corrida real.
// ─────────────────────────────────────────────────────────────

async function correr(opts: OpcionesCli, todosLosCasos: Caso[]): Promise<void> {
  const apiKey = requerido('ANTHROPIC_KODU_API_KEY');
  const casosSeleccionados = filtrarCasos(todosLosCasos, opts.casos);
  if (casosSeleccionados.length === 0) throw new Error('Ningún caso coincide con --casos.');

  const cookieAdmin = await iniciarSesion(BASE_URL, adminEmail(), adminPassword());
  console.log(`✔ sesión admin iniciada`);

  // T7 (motor-claude): `--modo` reemplaza el aprovisionamiento de UN motor
  // puntual por el de los motores (enlazados a preset) que ese modo
  // necesita para los roles de creación/ajuste, y deja el proyecto SIN
  // motor fijo — ver `correrUnCaso`/`motorDeGeneracion` (feat/motor-claude).
  let modelId: string | null;
  let estimadoPorCaso: number;
  let modoAnterior: string | null = null;

  if (opts.modo) {
    const roles = ROLES_POR_MODO[opts.modo]!;
    const providerId = await asegurarProveedorAnthropicModo(cookieAdmin, apiKey, opts.etiqueta!);
    // T14/T15: dos modos necesitan MÁS presets de los que describen sus
    // roles de creación/ajuste — "automatico" porque no tiene un rol fijo
    // (cualquiera de los tres tiers puede resolver en cualquier turno) y
    // "haiku-pulido" porque la pasada de pulido (`pulido.ts`) siempre pide
    // Sonnet 5.5 por preset, al margen de qué rol esté activo.
    const presetKeys =
      opts.modo === 'automatico'
        ? ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5']
        : opts.modo === 'haiku-pulido'
          ? [...new Set([roles.creation, roles.adjustment, 'claude-sonnet-5-5'])]
          : [...new Set([roles.creation, roles.adjustment])];
    for (const presetKey of presetKeys) {
      const id = await asegurarMotorPorPreset(cookieAdmin, providerId, opts.etiqueta!, presetKey);
      console.log(`✔ motor del preset "${presetKey}" listo (modelo ${id})`);
    }
    modelId = null;
    estimadoPorCaso = ESTIMADO_USD_POR_CASO_MODO[opts.modo] ?? 1.6;

    const { resumen: resumenAntes } = await getJson(`${BASE_URL}/api/admin/generacion`, cookieAdmin);
    modoAnterior = (resumenAntes as { generationMode: string }).generationMode;
    await patchJson(`${BASE_URL}/api/admin/settings`, cookieAdmin, { generationMode: opts.modo });
    console.log(`✔ AppSettings.generationMode = "${opts.modo}" (antes: "${modoAnterior}")`);
  } else {
    const providerId = await asegurarProveedorAnthropic(cookieAdmin, apiKey, opts.etiqueta!, opts.motor!, opts.esfuerzo);
    modelId = await asegurarMotorClaude(cookieAdmin, providerId, opts.etiqueta!, opts.motor!, opts.esfuerzo);
    await escribirPrecioCacheWriteSiExiste(modelId, PRECIOS_POR_MOTOR[opts.motor!]!.cacheWrite);
    console.log(`✔ motor "${etiquetaProveedorMotorClaude(opts.etiqueta!, opts.motor!, opts.esfuerzo)}" listo (modelo ${modelId})`);
    estimadoPorCaso = ESTIMADO_USD_POR_CASO[opts.motor!] ?? 1.6;
  }

  await asegurarDocente(prisma);
  await avisarSiSettingsAfectanElExperimento();

  const carpetaEtiqueta = path.join(RESULTADOS_DIR, opts.etiqueta!);
  await mkdir(carpetaEtiqueta, { recursive: true });

  const browser = await abrirNavegador();
  let gastoEstaCorridaUsd = 0;
  let agotado = false;

  try {
    recorrido: for (const caso of casosSeleccionados) {
      for (let repeticion = 1; repeticion <= opts.repeticiones; repeticion++) {
        const carpetaCaso = path.join(carpetaEtiqueta, `${caso.id}-r${repeticion}`);
        const rutaCorrida = path.join(carpetaCaso, 'corrida.json');
        if (existsSync(rutaCorrida)) {
          console.log(`○ ${caso.id} r${repeticion} — ya existe corrida.json, se salta (borrá la carpeta para rehacer)`);
          continue;
        }

        const ledgerActual = await leerLedger();
        const gastadoGlobal = totalLedger(ledgerActual);
        const estimadoCaso = estimadoPorCaso;

        if (gastadoGlobal + estimadoCaso > TOPE_DURO_GLOBAL_USD) {
          console.log(
            `■ corte limpio: tope duro global USD ${TOPE_DURO_GLOBAL_USD.toFixed(2)} alcanzado ` +
              `(ya gastado USD ${gastadoGlobal.toFixed(4)} + estimado USD ${estimadoCaso.toFixed(4)}). No se manda nada más.`,
          );
          agotado = true;
          break recorrido;
        }
        if (opts.tope !== null && gastoEstaCorridaUsd + estimadoCaso > opts.tope) {
          console.log(
            `■ corte limpio: --tope de esta corrida (USD ${opts.tope.toFixed(2)}) alcanzado ` +
              `(ya gastado en esta corrida USD ${gastoEstaCorridaUsd.toFixed(4)} + estimado USD ${estimadoCaso.toFixed(4)}).`,
          );
          agotado = true;
          break recorrido;
        }

        console.log(`→ ${caso.id} r${repeticion} — arrancando (estimado USD ${estimadoCaso.toFixed(4)})`);

        try {
          const resumen = await correrUnCaso(browser, caso, repeticion, modelId, carpetaCaso, opts);
          await writeFile(rutaCorrida, JSON.stringify(resumen, null, 2), 'utf8');

          if (resumen.costoTotalUsd !== null) {
            gastoEstaCorridaUsd += resumen.costoTotalUsd;
            await agregarAlLedger({
              etiqueta: opts.etiqueta!,
              motor: opts.motor ?? `modo:${opts.modo}`,
              usd: resumen.costoTotalUsd,
              timestamp: new Date().toISOString(),
            });
          } else {
            console.warn(`⚠ ${caso.id} r${repeticion} — costo real desconocido, no se pudo sumar al ledger.`);
          }

          console.log(
            `✔ ${caso.id} r${repeticion} — ${resumen.costoTotalUsd !== null ? `USD ${resumen.costoTotalUsd.toFixed(4)}` : 'costo desconocido'}, ` +
              `${resumen.turnos.reduce((t, x) => t + x.segundos, 0).toFixed(1)}s total`,
          );
        } catch (error) {
          console.error(`✗ ${caso.id} r${repeticion} — error: ${(error as Error).message}`);
          // No se escribe corrida.json: una próxima invocación la reintenta.
        }
      }
    }
  } finally {
    await browser.close();
    // T7: restaura el modo que estaba ANTES de esta corrida — nunca deja la
    // instancia de desarrollo en un modo premium por accidente. Pase lo que
    // pase arriba (incluido un corte de presupuesto o un error de caso).
    if (opts.modo && modoAnterior !== null && modoAnterior !== opts.modo) {
      await patchJson(`${BASE_URL}/api/admin/settings`, cookieAdmin, { generationMode: modoAnterior });
      console.log(`✔ AppSettings.generationMode restaurado a "${modoAnterior}"`);
    }
  }

  await escribirResumenEtiqueta(carpetaEtiqueta, opts);
  console.log(agotado ? '\n■ correr.ts terminado por corte de presupuesto.' : '\n✔ correr.ts terminado.');
}

// ─────────────────────────────────────────────────────────────
// Entrada
// ─────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.ayuda) {
    console.log(TEXTO_AYUDA);
    return;
  }

  const todosLosCasos = await cargarCasos();

  if (opts.simular) {
    if (!opts.motor) throw new Error('Falta --motor para --simular (ver --help)');
    await simular(opts, todosLosCasos);
    return;
  }

  if (!opts.etiqueta) throw new Error('Falta --etiqueta <nombre> (ver --help)');

  if (opts.limpiar) {
    const cookieAdmin = await iniciarSesion(BASE_URL, adminEmail(), adminPassword());
    await limpiarMotorClaude(cookieAdmin, opts.etiqueta);
    return;
  }

  if (!opts.modo) {
    if (!opts.motor) throw new Error('Falta --motor <providerModel> (o --modo <clave>, ver --help)');
    if (!(opts.motor in PRECIOS_POR_MOTOR)) {
      throw new Error(`Motor desconocido "${opts.motor}" — válidos: ${Object.keys(PRECIOS_POR_MOTOR).join(', ')}`);
    }
  }

  await correr(opts, todosLosCasos);
}

main()
  .catch((error) => {
    console.error('[motor-claude/correr] error fatal:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
