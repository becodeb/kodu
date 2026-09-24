import 'dotenv/config';
import { mkdir, readFile, writeFile, appendFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../src/generated/prisma/client.ts';
import { hashPassword } from '../../src/lib/auth/password.ts';

/**
 * Runner del experimento "nivel de razonamiento" (odd/tasks/prueba-razonamiento-deepseek.md).
 *
 * Maneja UN motor (DeepSeek V4.1 Flash, u otro con el mismo dialecto OpenAI)
 * en varios niveles de razonamiento, cada uno como un `AiModel` propio del
 * catálogo real de Kodu, y manda cada prompt como PRIMER turno de un
 * proyecto nuevo, por la API real (`POST /api/chat/stream`), como una cuenta
 * DOCENTE común (no-prime, sin `speed`, sin auto-revisión) — exactamente el
 * camino que recorre un docente real.
 *
 * No hay test runner en este repo (openspec/context.md): se corre con
 * `npx tsx experimentos/razonamiento/correr.ts --etiqueta <etiqueta> ...`.
 * Ver LEEME.md para el detalle de variables de entorno y ejemplos.
 */

// ─────────────────────────────────────────────────────────────
// Rutas y tipos
// ─────────────────────────────────────────────────────────────

const DIR_EXPERIMENTO = path.dirname(fileURLToPath(import.meta.url));
const RESULTADOS_DIR = path.join(DIR_EXPERIMENTO, 'resultados');

type Nivel = 'none' | 'low' | 'high' | 'max';
const NIVELES_VALIDOS: Nivel[] = ['none', 'low', 'high', 'max'];
/** Alias para proveedores con dialecto "thinking" (sin niveles propios, ver
 *  `razonamiento()`/`razonamientoEfectivo()` en src/lib/ai/provider.ts): se
 *  guardan igual como uno de los cuatro niveles canónicos — el server ya
 *  sabe traducir "distinto de none" a `{type:"enabled"}`. */
const ALIAS_NIVEL: Record<string, Nivel> = { disabled: 'none', enabled: 'high' };

interface Prompt {
  id: string;
  tipo: string;
  materia: string;
  logica: boolean;
  texto: string;
  checklist: string[];
}

interface Config {
  providerKind: string;
  providerBaseUrl: string;
  providerApiKey: string;
  providerModel: string;
  reasoningParam: 'reasoning_effort' | 'thinking';
  priceInput: number;
  priceCached: number | null;
  priceOutput: number;
  balanceUrl: string | null;
  budgetUsd: number | null;
}

interface Opciones {
  etiqueta: string;
  niveles: Nivel[];
  prompts: 'all' | string[];
  forzar: boolean;
  limpiar: boolean;
}

// ─────────────────────────────────────────────────────────────
// CLI
// ─────────────────────────────────────────────────────────────

function normalizarNiveles(csv: string): Nivel[] {
  const tokens = csv
    .split(',')
    .map((token) => token.trim())
    .filter(Boolean);
  if (tokens.length === 0) throw new Error('--niveles no puede ir vacío');

  return tokens.map((token) => {
    if ((NIVELES_VALIDOS as string[]).includes(token)) return token as Nivel;
    if (token in ALIAS_NIVEL) return ALIAS_NIVEL[token]!;
    throw new Error(
      `Nivel desconocido: "${token}" (válidos: none, low, high, max — o disabled/enabled para el dialecto "thinking")`,
    );
  });
}

function parseArgs(argv: string[]): Opciones {
  let etiqueta: string | null = null;
  let niveles: Nivel[] = NIVELES_VALIDOS;
  let prompts: 'all' | string[] = 'all';
  let forzar = false;
  let limpiar = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--etiqueta') etiqueta = argv[++i] ?? null;
    else if (arg === '--niveles') niveles = normalizarNiveles(argv[++i] ?? '');
    else if (arg === '--prompts') {
      const valor = argv[++i] ?? 'all';
      prompts = valor === 'all' ? 'all' : valor.split(',').map((s) => s.trim()).filter(Boolean);
    } else if (arg === '--forzar') forzar = true;
    else if (arg === '--limpiar') limpiar = true;
    else throw new Error(`Argumento desconocido: "${arg}"`);
  }

  if (!etiqueta) throw new Error('Falta --etiqueta <nombre>');
  // Nombre de carpeta: nada de separadores raros.
  if (!/^[a-zA-Z0-9._-]+$/.test(etiqueta)) {
    throw new Error('--etiqueta sólo puede usar letras, números, ".", "_" y "-" (es nombre de carpeta)');
  }

  return { etiqueta, niveles, prompts, forzar, limpiar };
}

function requerido(nombre: string): string {
  const valor = process.env[nombre];
  if (!valor) throw new Error(`Falta la variable de entorno ${nombre}`);
  return valor;
}

function leerConfig(): Config {
  const reasoningParamCrudo = process.env.REASONING_PARAM ?? 'reasoning_effort';
  if (reasoningParamCrudo !== 'reasoning_effort' && reasoningParamCrudo !== 'thinking') {
    throw new Error('REASONING_PARAM tiene que ser "reasoning_effort" o "thinking"');
  }

  return {
    providerKind: requerido('PROVIDER_KIND'),
    providerBaseUrl: requerido('PROVIDER_BASE_URL'),
    providerApiKey: requerido('PROVIDER_API_KEY'),
    providerModel: requerido('PROVIDER_MODEL'),
    reasoningParam: reasoningParamCrudo,
    priceInput: Number(requerido('PRICE_INPUT')),
    priceCached: process.env.PRICE_CACHED !== undefined ? Number(process.env.PRICE_CACHED) : null,
    priceOutput: Number(requerido('PRICE_OUTPUT')),
    balanceUrl: process.env.BALANCE_URL || null,
    budgetUsd: process.env.BUDGET_USD !== undefined ? Number(process.env.BUDGET_USD) : null,
  };
}

async function cargarPrompts(filtro: 'all' | string[]): Promise<Prompt[]> {
  const crudo = await readFile(path.join(DIR_EXPERIMENTO, 'prompts.json'), 'utf8');
  const todos = JSON.parse(crudo) as Prompt[];
  if (filtro === 'all') return todos;

  const faltantes = filtro.filter((id) => !todos.some((p) => p.id === id));
  if (faltantes.length > 0) throw new Error(`No existen estos ids de prompt: ${faltantes.join(', ')}`);

  return todos.filter((p) => filtro.includes(p.id));
}

// ─────────────────────────────────────────────────────────────
// Cliente HTTP mínimo con cookie de sesión (sin Playwright: este runner no
// necesita navegador, sólo la API real).
// ─────────────────────────────────────────────────────────────

async function iniciarSesion(baseUrl: string, email: string, password: string): Promise<string> {
  const resp = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!resp.ok) {
    const texto = await resp.text().catch(() => '');
    throw new Error(`No se pudo iniciar sesión con ${email} (${resp.status}): ${texto}`);
  }

  const headersConGetSetCookie = resp.headers as Headers & { getSetCookie?: () => string[] };
  const crudas =
    typeof headersConGetSetCookie.getSetCookie === 'function'
      ? headersConGetSetCookie.getSetCookie()
      : [resp.headers.get('set-cookie')].filter((v): v is string => Boolean(v));

  if (crudas.length === 0) throw new Error(`El login de ${email} no devolvió cookie de sesión.`);
  return crudas.map((c) => c.split(';')[0]).join('; ');
}

async function getJson(url: string, cookie: string): Promise<any> {
  const resp = await fetch(url, { headers: { Cookie: cookie } });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(`GET ${url} → ${resp.status}: ${JSON.stringify(data)}`);
  return data;
}

async function postJson(url: string, cookie: string, body: unknown): Promise<any> {
  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify(body),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(`POST ${url} → ${resp.status}: ${JSON.stringify(data)}`);
  return data;
}

async function patchJson(url: string, cookie: string, body: unknown): Promise<any> {
  const resp = await fetch(url, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify(body),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(`PATCH ${url} → ${resp.status}: ${JSON.stringify(data)}`);
  return data;
}

// ─────────────────────────────────────────────────────────────
// Alta/actualización de la cuenta de proveedor y de un AiModel por nivel.
// Idempotente: se identifica por `label`/`displayName`, así correr de nuevo
// con la misma etiqueta reutiliza lo que ya existe (y lo actualiza con la
// config vigente) en vez de duplicar filas.
// ─────────────────────────────────────────────────────────────

/**
 * Un `AiProvider` POR NIVEL, no uno solo para toda la etiqueta.
 *
 * `AiModel` tiene `@@unique([providerId, providerModel])` (prisma/schema.prisma):
 * los cuatro niveles usan el MISMO `providerModel` real (es el mismo motor,
 * sólo cambia `reasoningEffort`) — bajo una sola cuenta de proveedor, el
 * segundo nivel que se intenta crear choca con esa restricción única. Cada
 * nivel bajo su propia cuenta (misma `baseUrl`/clave, así que no hay ningún
 * costo real en duplicarla) evita el choque sin inventarle al proveedor un
 * `providerModel` que no exista de verdad.
 */
function etiquetaProveedor(etiqueta: string, nivel: Nivel): string {
  return `Prueba razonamiento · ${etiqueta} · ${nivel}`;
}

/** El prefijo común de las cuatro cuentas de una etiqueta — para encontrarlas
 *  todas en `--limpiar` sin tener que enumerar los niveles a mano. */
function prefijoProveedor(etiqueta: string): string {
  return `Prueba razonamiento · ${etiqueta} · `;
}

function etiquetaMotor(etiqueta: string, nivel: Nivel): string {
  return `${etiqueta} · ${nivel}`;
}

async function asegurarProveedor(baseUrl: string, cookieAdmin: string, cfg: Config, etiqueta: string, nivel: Nivel): Promise<string> {
  const label = etiquetaProveedor(etiqueta, nivel);
  const { proveedores } = await getJson(`${baseUrl}/api/admin/providers`, cookieAdmin);
  const existente = (proveedores as any[]).find((p) => p.label === label);

  const datos = {
    kind: cfg.providerKind,
    label,
    baseUrl: cfg.providerBaseUrl,
    apiKey: cfg.providerApiKey,
    enabled: true,
  };

  if (existente) {
    await patchJson(`${baseUrl}/api/admin/providers/${existente.id}`, cookieAdmin, datos);
    return existente.id;
  }

  const creado = await postJson(`${baseUrl}/api/admin/providers`, cookieAdmin, datos);
  return creado.proveedor.id;
}

async function asegurarMotorNivel(
  baseUrl: string,
  cookieAdmin: string,
  providerId: string,
  cfg: Config,
  etiqueta: string,
  nivel: Nivel,
): Promise<string> {
  const displayName = etiquetaMotor(etiqueta, nivel);
  const { motores } = await getJson(`${baseUrl}/api/admin/models`, cookieAdmin);
  const existente = (motores as any[]).find((m) => m.displayName === displayName && m.providerId === providerId);

  // Campos que POST no conoce (`enabled`, `isDefault`) se ignoran en el alta
  // (zod los descarta en modo "strip" por default) y quedan en su default de
  // fila (enabled=true, isDefault=false) — exactamente lo que se quiere acá.
  const datos = {
    providerId,
    providerModel: cfg.providerModel,
    displayName,
    description: `Prueba de razonamiento — nivel "${nivel}". No usar con docentes reales.`,
    reasoningEffort: nivel,
    reasoningParam: cfg.reasoningParam,
    priceInputPerMToken: cfg.priceInput,
    priceCachedInputPerMToken: cfg.priceCached,
    priceOutputPerMToken: cfg.priceOutput,
    selectableByTeacher: true,
    enabled: true,
    fallbackModelId: null,
    userTokenLimit: 0,
    primeOnly: false,
    isDefault: false,
  };

  if (existente) {
    await patchJson(`${baseUrl}/api/admin/models/${existente.id}`, cookieAdmin, datos);
    return existente.id;
  }

  const creado = await postJson(`${baseUrl}/api/admin/models`, cookieAdmin, datos);
  return creado.motor.id;
}

// ─────────────────────────────────────────────────────────────
// Cuenta DOCENTE de prueba: no-prime, sin marcar — mismo criterio que
// `asegurarDocente` en e2e/t10-docente-comun.ts. No hay endpoint admin para
// dar de alta usuarios (sólo PATCH /api/admin/users/:id), así que va directo
// por Prisma, igual que el resto de los scripts de e2e/.
// ─────────────────────────────────────────────────────────────

const DOCENTE_EMAIL = 'docente-prueba-razonamiento@kodu.local';
const DOCENTE_PASSWORD = 'Docente.Razonamiento.2026';

async function asegurarDocente(prisma: PrismaClient): Promise<string> {
  const fila = await prisma.user.upsert({
    where: { email: DOCENTE_EMAIL },
    update: { role: 'DOCENTE', primeAccess: false },
    create: {
      email: DOCENTE_EMAIL,
      name: 'Docente prueba razonamiento',
      role: 'DOCENTE',
      passwordHash: await hashPassword(DOCENTE_PASSWORD),
      primeAccess: false,
    },
    select: { id: true },
  });
  return fila.id;
}

// ─────────────────────────────────────────────────────────────
// El turno: SSE crudo, leído incrementalmente (para poder medir "hasta el
// primer code_start"), igual dialecto que consume el navegador
// (src/pages/api/chat/stream.ts).
// ─────────────────────────────────────────────────────────────

interface ResultadoTurno {
  ok: boolean;
  segundosTotal: number;
  segundosHastaCodeStart: number | null;
  notices: string[];
  errores: string[];
  assistantText: string;
  html: string | null;
  eventos: string[];
}

async function leerSse(response: Response, onEvento: (evento: Record<string, unknown>) => void): Promise<void> {
  if (!response.body) throw new Error('La respuesta no trae body (¿no es streaming?).');

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer = (buffer + decoder.decode(value, { stream: true })).replace(/\r\n/g, '\n');

      let separador = buffer.indexOf('\n\n');
      while (separador !== -1) {
        const bloque = buffer.slice(0, separador);
        buffer = buffer.slice(separador + 2);
        separador = buffer.indexOf('\n\n');

        const payload = bloque
          .split('\n')
          .filter((linea) => linea.startsWith('data:'))
          .map((linea) => linea.slice(5).trim())
          .join('');

        // Comentarios SSE (": abierto", ": keepalive") y "[DONE]" no traen
        // "data:" útil o no son JSON — se ignoran en silencio.
        if (!payload || payload === '[DONE]') continue;

        try {
          onEvento(JSON.parse(payload));
        } catch {
          continue;
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
}

async function enviarTurno(
  baseUrl: string,
  cookieDocente: string,
  args: { projectId: string; threadId: string; message: string; modelId: string },
): Promise<ResultadoTurno> {
  const inicio = Date.now();
  let codeStartAt: number | null = null;
  let assistantText = '';
  let html: string | null = null;
  let contenidoDone: string | null = null;
  const notices: string[] = [];
  const errores: string[] = [];
  const eventos: string[] = [];

  const resp = await fetch(`${baseUrl}/api/chat/stream`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookieDocente },
    body: JSON.stringify({
      projectId: args.projectId,
      threadId: args.threadId,
      message: args.message,
      model: args.modelId,
      // Sin `speed` ni `variants`: primer turno liso, como haría un docente
      // común (sin el permiso, igual se ignorarían — ver capacidades.ts).
    }),
  });

  if (!resp.ok) {
    const texto = await resp.text().catch(() => '');
    throw new Error(`POST /api/chat/stream → ${resp.status}: ${texto.slice(0, 500)}`);
  }

  await leerSse(resp, (evento) => {
    const tipo = String(evento.type ?? '?');
    eventos.push(tipo);

    if (tipo === 'code_start' && codeStartAt === null) codeStartAt = Date.now();
    else if (tipo === 'text' && typeof evento.delta === 'string') assistantText += evento.delta;
    else if (tipo === 'code' && typeof evento.html === 'string') html = evento.html;
    else if (tipo === 'notice' && typeof evento.message === 'string') notices.push(evento.message);
    else if (tipo === 'error' && typeof evento.message === 'string') errores.push(evento.message);
    else if (tipo === 'done' && typeof evento.content === 'string') contenidoDone = evento.content;
  });

  const fin = Date.now();

  return {
    ok: errores.length === 0 && html !== null,
    segundosTotal: (fin - inicio) / 1000,
    segundosHastaCodeStart: codeStartAt !== null ? ((codeStartAt as number) - inicio) / 1000 : null,
    notices,
    errores,
    assistantText: assistantText || contenidoDone || '',
    html,
    eventos,
  };
}

async function crearProyecto(baseUrl: string, cookieDocente: string, title: string): Promise<{ id: string; threadId: string }> {
  const data = await postJson(`${baseUrl}/api/projects`, cookieDocente, { title });
  return { id: data.project.id, threadId: data.project.threadId };
}

// ─────────────────────────────────────────────────────────────
// Presupuesto: saldo del proveedor (si hay BALANCE_URL) + estimado
// acumulado a partir de lo que ya quedó registrado en TokenUsage — las dos
// guardas corren siempre que haya BUDGET_USD, la del saldo sólo si además
// hay BALANCE_URL.
// ─────────────────────────────────────────────────────────────

interface SaldoDeepSeek {
  balance_infos?: { currency: string; total_balance: string }[];
}

async function leerBalanceUsd(balanceUrl: string, apiKey: string): Promise<number> {
  const resp = await fetch(balanceUrl, { headers: { Authorization: `Bearer ${apiKey}` } });
  if (!resp.ok) throw new Error(`GET ${balanceUrl} (saldo) → ${resp.status}`);
  const data = (await resp.json()) as SaldoDeepSeek;
  const usd = data.balance_infos?.find((b) => b.currency === 'USD');
  if (!usd) throw new Error(`La respuesta de BALANCE_URL no trae un balance_infos con currency "USD": ${JSON.stringify(data)}`);
  return Number(usd.total_balance);
}

// ─────────────────────────────────────────────────────────────
// Limpieza (--limpiar): deshabilita los motores de esta etiqueta y la
// cuenta, y le saca la clave a la cuenta (PATCH admite `apiKey: null`, que
// borra `apiKeyCipher`/`apiKeyHint` — ver src/pages/api/admin/providers/[id].ts).
// ─────────────────────────────────────────────────────────────

async function limpiar(baseUrl: string, cookieAdmin: string, etiqueta: string): Promise<void> {
  const prefijo = prefijoProveedor(etiqueta);
  const { proveedores } = await getJson(`${baseUrl}/api/admin/providers`, cookieAdmin);
  // Una cuenta por nivel (ver el comentario de `etiquetaProveedor`): se
  // limpian todas las que empiecen con el prefijo de esta etiqueta.
  const propias = (proveedores as any[]).filter((p) => typeof p.label === 'string' && p.label.startsWith(prefijo));

  if (propias.length === 0) {
    console.log(`(--limpiar) no hay ninguna cuenta de proveedor "${prefijo}*" que limpiar; nada que hacer.`);
    return;
  }

  const { motores } = await getJson(`${baseUrl}/api/admin/models`, cookieAdmin);

  for (const proveedor of propias) {
    const propios = (motores as any[]).filter((m) => m.providerId === proveedor.id);
    for (const motor of propios) {
      await patchJson(`${baseUrl}/api/admin/models/${motor.id}`, cookieAdmin, {
        enabled: false,
        selectableByTeacher: false,
      });
      console.log(`✔ motor "${motor.displayName}" deshabilitado`);
    }

    await patchJson(`${baseUrl}/api/admin/providers/${proveedor.id}`, cookieAdmin, { apiKey: null, enabled: false });
    console.log(`✔ cuenta de proveedor "${proveedor.label}" sin clave (apiKeyCipher=null) y deshabilitada`);
  }
}

// ─────────────────────────────────────────────────────────────
// main
// ─────────────────────────────────────────────────────────────

const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL ?? '' });
const prisma = new PrismaClient({ adapter });

async function main(): Promise<void> {
  const opts = parseArgs(process.argv.slice(2));
  const baseUrl = process.env.KODU_BASE_URL ?? 'http://localhost:3000';
  const adminEmail = process.env.SEED_ADMIN_EMAIL ?? 'admin@rededucativa.edu.ar';
  const adminPassword = process.env.SEED_ADMIN_PASSWORD ?? 'Kodu.Admin.2026';

  const cookieAdmin = await iniciarSesion(baseUrl, adminEmail, adminPassword);
  console.log(`✔ sesión admin iniciada (${adminEmail})`);

  if (opts.limpiar) {
    await limpiar(baseUrl, cookieAdmin, opts.etiqueta);
    return;
  }

  const cfg = leerConfig();
  const prompts = await cargarPrompts(opts.prompts);
  console.log(`✔ ${prompts.length} prompt(s) seleccionados, ${opts.niveles.length} nivel(es): ${opts.niveles.join(', ')}`);

  const carpetaEtiqueta = path.join(RESULTADOS_DIR, opts.etiqueta);
  await mkdir(carpetaEtiqueta, { recursive: true });

  // Una cuenta de proveedor POR NIVEL (ver el comentario de `etiquetaProveedor`).
  const modelIdPorNivel = new Map<Nivel, string>();
  for (const nivel of opts.niveles) {
    const providerId = await asegurarProveedor(baseUrl, cookieAdmin, cfg, opts.etiqueta, nivel);
    const modelId = await asegurarMotorNivel(baseUrl, cookieAdmin, providerId, cfg, opts.etiqueta, nivel);
    modelIdPorNivel.set(nivel, modelId);
    console.log(`✔ motor "${etiquetaMotor(opts.etiqueta, nivel)}" listo (proveedor ${providerId}, motor ${modelId})`);
  }

  await asegurarDocente(prisma);
  const cookieDocente = await iniciarSesion(baseUrl, DOCENTE_EMAIL, DOCENTE_PASSWORD);
  console.log(`✔ sesión docente (no-prime) iniciada (${DOCENTE_EMAIL})`);

  // Saldo inicial: se registra UNA sola vez por etiqueta y nunca se pisa —
  // así "spent" siempre se mide contra el saldo de ANTES de la primera
  // corrida, aunque este script se vuelva a invocar más tarde (--forzar o
  // prompts/niveles nuevos).
  const rutaSaldoInicial = path.join(carpetaEtiqueta, 'saldo-inicial.json');
  let saldoInicialUsd: number | null = null;
  if (cfg.balanceUrl) {
    if (existsSync(rutaSaldoInicial)) {
      const previo = JSON.parse(await readFile(rutaSaldoInicial, 'utf8')) as { balanceUsd: number };
      saldoInicialUsd = previo.balanceUsd;
      console.log(`✔ saldo inicial ya registrado: USD ${saldoInicialUsd.toFixed(4)}`);
    } else {
      saldoInicialUsd = await leerBalanceUsd(cfg.balanceUrl, cfg.providerApiKey);
      await writeFile(
        rutaSaldoInicial,
        JSON.stringify({ balanceUsd: saldoInicialUsd, currency: 'USD', checkedAt: new Date().toISOString() }, null, 2),
        'utf8',
      );
      console.log(`✔ saldo inicial registrado: USD ${saldoInicialUsd.toFixed(4)}`);
    }
  }

  let gastoEstimadoAcumulado = 0;
  let agotado = false;

  recorrido: for (const nivel of opts.niveles) {
    for (const prompt of prompts) {
      const carpetaResultado = path.join(carpetaEtiqueta, `${prompt.id}__${nivel}`);
      const rutaMeta = path.join(carpetaResultado, 'meta.json');

      if (!opts.forzar && existsSync(rutaMeta)) {
        console.log(`○ ${prompt.id} · ${nivel} — ya existe, se salta (--forzar para rehacer)`);
        continue;
      }

      if (cfg.budgetUsd !== null) {
        if (cfg.balanceUrl && saldoInicialUsd !== null) {
          const saldoActual = await leerBalanceUsd(cfg.balanceUrl, cfg.providerApiKey);
          const gastadoSegunSaldo = saldoInicialUsd - saldoActual;
          if (gastadoSegunSaldo >= cfg.budgetUsd) {
            console.log(
              `■ presupuesto agotado (saldo): gastado USD ${gastadoSegunSaldo.toFixed(4)} ≥ tope USD ${cfg.budgetUsd.toFixed(4)}. Corte limpio, no se manda nada más.`,
            );
            agotado = true;
            break recorrido;
          }
        }
        if (gastoEstimadoAcumulado >= cfg.budgetUsd) {
          console.log(
            `■ presupuesto agotado (estimado acumulado): USD ${gastoEstimadoAcumulado.toFixed(4)} ≥ tope USD ${cfg.budgetUsd.toFixed(4)}. Corte limpio, no se manda nada más.`,
          );
          agotado = true;
          break recorrido;
        }
      }

      const modelId = modelIdPorNivel.get(nivel)!;
      const proyecto = await crearProyecto(baseUrl, cookieDocente, `Prueba razonamiento — ${prompt.id} — ${nivel}`);
      const inicioISO = new Date().toISOString();

      let resultado: ResultadoTurno;
      try {
        resultado = await enviarTurno(baseUrl, cookieDocente, {
          projectId: proyecto.id,
          threadId: proyecto.threadId,
          message: prompt.texto,
          modelId,
        });
      } catch (error) {
        console.error(`✗ ${prompt.id} · ${nivel} — error de red/servidor: ${(error as Error).message}`);
        resultado = {
          ok: false,
          segundosTotal: 0,
          segundosHastaCodeStart: null,
          notices: [],
          errores: [(error as Error).message],
          assistantText: '',
          html: null,
          eventos: [],
        };
      }

      // Fallback: si por lo que sea no llegó un evento "code" con HTML
      // completo, se lee el estado persistido del proyecto (puede haber
      // quedado aplicado igual, por ejemplo si el turno se cortó después de
      // persistir pero antes de que este cliente terminara de leer el SSE).
      if (resultado.html === null) {
        const proyectoDb = await prisma.project.findUnique({ where: { id: proyecto.id }, select: { currentHtml: true } });
        resultado.html = proyectoDb?.currentHtml ?? null;
      }

      // `recordUsage` (src/lib/ai/usage.ts) se llama sin esperarlo desde
      // `stream.ts` salvo en el camino principal, donde sí se espera antes
      // de que termine `consumir(...)` — pero por las dudas (revisión
      // automática corriendo aparte, versiones, etc.) se da un respiro corto
      // antes de leer TokenUsage.
      await new Promise((resolve) => setTimeout(resolve, 300));

      const filasUso = await prisma.tokenUsage.findMany({
        where: { projectId: proyecto.id },
        orderBy: { createdAt: 'asc' },
      });
      const promptTokens = filasUso.reduce((total, fila) => total + fila.promptTokens, 0);
      const cachedInputTokens = filasUso.reduce((total, fila) => total + fila.cachedInputTokens, 0);
      const completionTokens = filasUso.reduce((total, fila) => total + fila.completionTokens, 0);
      const llamadas = filasUso.length;
      const algunaSinCosto = filasUso.some((fila) => fila.costUsd === null);
      const costUsd = filasUso.length === 0 || algunaSinCosto ? null : filasUso.reduce((total, fila) => total + Number(fila.costUsd), 0);
      if (costUsd !== null) gastoEstimadoAcumulado += costUsd;

      await mkdir(carpetaResultado, { recursive: true });
      await writeFile(path.join(carpetaResultado, 'recurso.html'), resultado.html ?? '', 'utf8');

      const meta = {
        promptId: prompt.id,
        tipo: prompt.tipo,
        materia: prompt.materia,
        logica: prompt.logica,
        etiqueta: opts.etiqueta,
        nivel,
        modelId,
        providerModel: cfg.providerModel,
        projectId: proyecto.id,
        inicioISO,
        finISO: new Date().toISOString(),
        segundosTotal: resultado.segundosTotal,
        segundosHastaCodeStart: resultado.segundosHastaCodeStart,
        ok: resultado.ok,
        notices: resultado.notices,
        errores: resultado.errores,
        assistantText: resultado.assistantText,
        htmlChars: (resultado.html ?? '').length,
        eventos: resultado.eventos,
        tokens: { promptTokens, cachedInputTokens, completionTokens, llamadas },
        costUsd,
      };
      await writeFile(path.join(carpetaResultado, 'meta.json'), JSON.stringify(meta, null, 2), 'utf8');
      await appendFile(
        path.join(carpetaEtiqueta, 'corridas.jsonl'),
        `${JSON.stringify({ ts: new Date().toISOString(), ...meta })}\n`,
        'utf8',
      );

      const costoTxt = costUsd !== null ? `USD ${costUsd.toFixed(4)}` : 'sin precio';
      console.log(
        `✔ ${prompt.id} · ${nivel} — ${llamadas} llamada(s), ${promptTokens + completionTokens} tokens (${completionTokens} de salida), ${costoTxt}, ${resultado.segundosTotal.toFixed(1)}s${resultado.errores.length > 0 ? ` — ⚠ ${resultado.errores.join(' | ')}` : ''}`,
      );
    }
  }

  // Saldo final: se pisa en cada corrida (a diferencia del inicial, que nunca
  // se toca) — así `galeria.ts` puede mostrar el gasto real por diferencia de
  // saldo apenas exista, y no sólo la suma estimada de `TokenUsage.costUsd`.
  if (cfg.balanceUrl) {
    try {
      const saldoFinalUsd = await leerBalanceUsd(cfg.balanceUrl, cfg.providerApiKey);
      await writeFile(
        path.join(carpetaEtiqueta, 'saldo-final.json'),
        JSON.stringify({ balanceUsd: saldoFinalUsd, currency: 'USD', checkedAt: new Date().toISOString() }, null, 2),
        'utf8',
      );
      console.log(`✔ saldo final registrado: USD ${saldoFinalUsd.toFixed(4)}`);
    } catch (error) {
      console.warn(`⚠ no se pudo leer el saldo final: ${(error as Error).message}`);
    }
  }

  if (!agotado) console.log(`\n✔ correr.ts terminado (etiqueta "${opts.etiqueta}")`);
}

main()
  .catch((error) => {
    console.error('[correr] error fatal:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
