import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../src/generated/prisma/client.ts';
import { hashPassword } from '../../src/lib/auth/password.ts';

/**
 * Piezas COMPARTIDAS por `correr.ts` (turno directo por `/api/chat/stream`,
 * sin navegador) y `correr-ui.ts` (mismo experimento, pero manejando el
 * editor real en Chromium para que corra el ciclo completo de autoprueba +
 * autocorrección de T12/T13 — ver `odd/tasks/prueba-razonamiento-deepseek.md`
 * y el LEEME.md de esta carpeta).
 *
 * Extraído de `correr.ts` tal cual estaba (mismo comportamiento, ahora
 * reutilizable): tipos, CLI de niveles/prompts, cliente HTTP mínimo con
 * cookie de sesión, alta/actualización de `AiProvider`/`AiModel` por nivel,
 * la cuenta DOCENTE de prueba, el guardia de presupuesto y `--limpiar`.
 */

// ─────────────────────────────────────────────────────────────
// Rutas y tipos
// ─────────────────────────────────────────────────────────────

export const DIR_EXPERIMENTO = path.dirname(fileURLToPath(import.meta.url));
export const RESULTADOS_DIR = path.join(DIR_EXPERIMENTO, 'resultados');

export type Nivel = 'none' | 'low' | 'high' | 'max';
export const NIVELES_VALIDOS: Nivel[] = ['none', 'low', 'high', 'max'];
/** Alias para proveedores con dialecto "thinking" (sin niveles propios, ver
 *  `razonamiento()`/`razonamientoEfectivo()` en src/lib/ai/provider.ts): se
 *  guardan igual como uno de los cuatro niveles canónicos — el server ya
 *  sabe traducir "distinto de none" a `{type:"enabled"}`. */
export const ALIAS_NIVEL: Record<string, Nivel> = { disabled: 'none', enabled: 'high' };

export interface Prompt {
  id: string;
  tipo: string;
  materia: string;
  logica: boolean;
  texto: string;
  checklist: string[];
}

export interface Config {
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

export interface OpcionesComunes {
  etiqueta: string;
  niveles: Nivel[];
  prompts: 'all' | string[];
  forzar: boolean;
  limpiar: boolean;
}

// ─────────────────────────────────────────────────────────────
// CLI (compartida por correr.ts y correr-ui.ts: mismos --etiqueta/--niveles/
// --prompts/--forzar/--limpiar; cada script sólo agrega lo que le es propio,
// ej. correr-ui.ts no tiene ningún flag extra: el flag "--ui" quedó resuelto
// en tenerlo como archivo aparte en vez de una bandera sobre correr.ts —
// misma config y setup, cero rama condicional en el core de cada uno).
// ─────────────────────────────────────────────────────────────

export function normalizarNiveles(csv: string): Nivel[] {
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

export function parseArgsComunes(argv: string[], flagsExtra: string[] = []): OpcionesComunes {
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
    else if (flagsExtra.includes(arg)) continue; // el llamador lo vuelve a leer si necesita el valor
    else throw new Error(`Argumento desconocido: "${arg}"`);
  }

  if (!etiqueta) throw new Error('Falta --etiqueta <nombre>');
  // Nombre de carpeta: nada de separadores raros.
  if (!/^[a-zA-Z0-9._-]+$/.test(etiqueta)) {
    throw new Error('--etiqueta sólo puede usar letras, números, ".", "_" y "-" (es nombre de carpeta)');
  }

  return { etiqueta, niveles, prompts, forzar, limpiar };
}

export function requerido(nombre: string): string {
  const valor = process.env[nombre];
  if (!valor) throw new Error(`Falta la variable de entorno ${nombre}`);
  return valor;
}

export function leerConfig(): Config {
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

export async function cargarPrompts(filtro: 'all' | string[]): Promise<Prompt[]> {
  const crudo = await readFile(path.join(DIR_EXPERIMENTO, 'prompts.json'), 'utf8');
  const todos = JSON.parse(crudo) as Prompt[];
  if (filtro === 'all') return todos;

  const faltantes = filtro.filter((id) => !todos.some((p) => p.id === id));
  if (faltantes.length > 0) throw new Error(`No existen estos ids de prompt: ${faltantes.join(', ')}`);

  return todos.filter((p) => filtro.includes(p.id));
}

// ─────────────────────────────────────────────────────────────
// Cliente HTTP mínimo con cookie de sesión (login admin y, para correr.ts,
// el turno mismo — correr-ui.ts sólo usa esto para las llamadas admin/altas,
// el turno del docente lo maneja Playwright con su propio cookie jar).
// ─────────────────────────────────────────────────────────────

export async function iniciarSesion(baseUrl: string, email: string, password: string): Promise<string> {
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

export async function getJson(url: string, cookie: string): Promise<any> {
  const resp = await fetch(url, { headers: { Cookie: cookie } });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(`GET ${url} → ${resp.status}: ${JSON.stringify(data)}`);
  return data;
}

export async function postJson(url: string, cookie: string, body: unknown): Promise<any> {
  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify(body),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(`POST ${url} → ${resp.status}: ${JSON.stringify(data)}`);
  return data;
}

export async function patchJson(url: string, cookie: string, body: unknown): Promise<any> {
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
export function etiquetaProveedor(etiqueta: string, nivel: Nivel): string {
  return `Prueba razonamiento · ${etiqueta} · ${nivel}`;
}

/** El prefijo común de las cuatro cuentas de una etiqueta — para encontrarlas
 *  todas en `--limpiar` sin tener que enumerar los niveles a mano. */
export function prefijoProveedor(etiqueta: string): string {
  return `Prueba razonamiento · ${etiqueta} · `;
}

export function etiquetaMotor(etiqueta: string, nivel: Nivel): string {
  return `${etiqueta} · ${nivel}`;
}

export async function asegurarProveedor(
  baseUrl: string,
  cookieAdmin: string,
  cfg: Config,
  etiqueta: string,
  nivel: Nivel,
): Promise<string> {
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

export async function asegurarMotorNivel(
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
// por Prisma, igual que el resto de los scripts de e2e/. COMPARTIDA por
// correr.ts y correr-ui.ts: mismo docente, sea cual sea el modo que se corra.
// ─────────────────────────────────────────────────────────────

export const DOCENTE_EMAIL = 'docente-prueba-razonamiento@kodu.local';
export const DOCENTE_PASSWORD = 'Docente.Razonamiento.2026';

export async function asegurarDocente(prisma: PrismaClient): Promise<string> {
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

export async function crearProyecto(
  baseUrl: string,
  cookieDocente: string,
  title: string,
): Promise<{ id: string; threadId: string }> {
  const data = await postJson(`${baseUrl}/api/projects`, cookieDocente, { title });
  return { id: data.project.id, threadId: data.project.threadId };
}

// ─────────────────────────────────────────────────────────────
// Presupuesto: saldo del proveedor (si hay BALANCE_URL) + estimado
// acumulado a partir de lo que ya quedó registrado en TokenUsage — las dos
// guardas corren siempre que haya BUDGET_USD, la del saldo sólo si además
// hay BALANCE_URL.
// ─────────────────────────────────────────────────────────────

export interface SaldoDeepSeek {
  balance_infos?: { currency: string; total_balance: string }[];
}

export async function leerBalanceUsd(balanceUrl: string, apiKey: string): Promise<number> {
  const resp = await fetch(balanceUrl, { headers: { Authorization: `Bearer ${apiKey}` } });
  if (!resp.ok) throw new Error(`GET ${balanceUrl} (saldo) → ${resp.status}`);
  const data = (await resp.json()) as SaldoDeepSeek;
  const usd = data.balance_infos?.find((b) => b.currency === 'USD');
  if (!usd) throw new Error(`La respuesta de BALANCE_URL no trae un balance_infos con currency "USD": ${JSON.stringify(data)}`);
  return Number(usd.total_balance);
}

/** `true` si hay que cortar (ya sea por saldo real o por el estimado
 *  acumulado): un solo lugar para la misma guarda que usan correr.ts y
 *  correr-ui.ts antes de cada prompt × nivel. */
export async function presupuestoAgotado(
  cfg: Config,
  saldoInicialUsd: number | null,
  gastoEstimadoAcumulado: number,
): Promise<{ agotado: boolean; motivo: string | null }> {
  if (cfg.budgetUsd === null) return { agotado: false, motivo: null };

  if (cfg.balanceUrl && saldoInicialUsd !== null) {
    const saldoActual = await leerBalanceUsd(cfg.balanceUrl, cfg.providerApiKey);
    const gastadoSegunSaldo = saldoInicialUsd - saldoActual;
    if (gastadoSegunSaldo >= cfg.budgetUsd) {
      return {
        agotado: true,
        motivo: `presupuesto agotado (saldo): gastado USD ${gastadoSegunSaldo.toFixed(4)} ≥ tope USD ${cfg.budgetUsd.toFixed(4)}`,
      };
    }
  }

  if (gastoEstimadoAcumulado >= cfg.budgetUsd) {
    return {
      agotado: true,
      motivo: `presupuesto agotado (estimado acumulado): USD ${gastoEstimadoAcumulado.toFixed(4)} ≥ tope USD ${cfg.budgetUsd.toFixed(4)}`,
    };
  }

  return { agotado: false, motivo: null };
}

// ─────────────────────────────────────────────────────────────
// Limpieza (--limpiar): deshabilita los motores de esta etiqueta y la
// cuenta, y le saca la clave a la cuenta (PATCH admite `apiKey: null`, que
// borra `apiKeyCipher`/`apiKeyHint` — ver src/pages/api/admin/providers/[id].ts).
// COMPARTIDA: da lo mismo si los recursos se generaron con correr.ts o
// correr-ui.ts, la limpieza es idéntica (mismo prefijo de etiqueta).
// ─────────────────────────────────────────────────────────────

export async function limpiar(baseUrl: string, cookieAdmin: string, etiqueta: string): Promise<void> {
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
// Parseo de SSE a partir de un texto YA COMPLETO (a diferencia de la lectura
// incremental de `correr.ts`, que necesita ir viendo los eventos a medida
// que llegan para medir "segundos hasta code_start"): `correr-ui.ts` deja
// que Playwright junte la respuesta entera de `/api/chat/stream`
// (`response.text()`, que espera a que el streaming termine) y sólo
// necesita los eventos ya parseados, en orden — mismo formato `data:
// <json>\n\n` que sirve todo el streaming de Kodu (T3, T8, T12).
// ─────────────────────────────────────────────────────────────

export function parsearEventosSseDesdeTexto(texto: string): Record<string, unknown>[] {
  const eventos: Record<string, unknown>[] = [];
  const bloques = texto.replace(/\r\n/g, '\n').split('\n\n');

  for (const bloque of bloques) {
    const payload = bloque
      .split('\n')
      .filter((linea) => linea.startsWith('data:'))
      .map((linea) => linea.slice(5).trim())
      .join('');

    if (!payload || payload === '[DONE]') continue;

    try {
      eventos.push(JSON.parse(payload));
    } catch {
      continue;
    }
  }

  return eventos;
}

// ─────────────────────────────────────────────────────────────
// Prisma compartido (una sola conexión para todo el proceso, sea cual sea
// el script que importe este módulo).
// ─────────────────────────────────────────────────────────────

const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL ?? '' });
export const prisma = new PrismaClient({ adapter });
