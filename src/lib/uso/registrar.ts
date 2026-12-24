import type { APIContext } from 'astro';
import { prisma } from '../db.ts';
import type { SessionUser } from '../auth/session.ts';
import { eventoDeAccion, eventoDePagina, puntoDeBloqueo, type Evento } from './eventos.ts';

/**
 * Guarda eventos de uso (`UsageEvent`). Nunca demora ni rompe un pedido: se
 * llama sin `await` y, si la base falla, el evento se pierde y listo.
 *
 * No se registra a los administradores: son quienes miran el informe, y sus
 * recorridos lo ensuciarían.
 */

type Quien = Pick<SessionUser, 'id' | 'role'> | null | undefined;

interface Extra {
  projectId?: string | null;
  detalle?: string | null;
}

/** Recargar la página o tocar tres veces "Copiar" cuenta una sola vez. */
const VENTANA_REPETIDO_MS = 60_000;
const MAX_RECORDADOS = 5_000;
const recientes = new Map<string, number>();

function esRepetido(clave: string, ahora: number): boolean {
  const anterior = recientes.get(clave);
  if (anterior !== undefined && ahora - anterior < VENTANA_REPETIDO_MS) return true;
  if (recientes.size >= MAX_RECORDADOS) {
    for (const [otra, cuando] of recientes) if (ahora - cuando >= VENTANA_REPETIDO_MS) recientes.delete(otra);
    if (recientes.size >= MAX_RECORDADOS) recientes.clear();
  }
  recientes.set(clave, ahora);
  return false;
}

export async function registrarEvento(evento: Evento, quien: Quien, extra: Extra = {}): Promise<void> {
  if (quien?.role === 'ADMIN') return;
  const projectId = extra.projectId ?? null;
  const detail = extra.detalle?.slice(0, 80) ?? null;
  // Sin sesión no hay forma (a propósito) de saber si es la misma persona.
  if (quien && esRepetido(`${quien.id}|${evento}|${projectId}|${detail}`, Date.now())) return;
  try {
    await prisma.usageEvent.create({ data: { name: evento, userId: quien?.id ?? null, projectId, detail } });
  } catch {
    // sin medición antes que sin Kodu
  }
}

/**
 * ¿Es una persona abriendo la página? Los navegadores mandan `Sec-Fetch-Dest:
 * document` sólo al navegar de verdad; quedan afuera robots, precargas, el
 * chequeo de salud de Docker (`curl` cada 15 segundos) y los iframes.
 */
export function esNavegacion(request: Request): boolean {
  if (request.method !== 'GET' || request.headers.get('sec-fetch-dest') !== 'document') return false;
  if (request.headers.get('sec-purpose')?.includes('prefetch')) return false;
  return !/bot|crawl|spider|headless|lighthouse/i.test(request.headers.get('user-agent') ?? '');
}

async function motivoDelRechazo(respuesta: Response): Promise<string> {
  try {
    const cuerpo = (await respuesta.json()) as { reason?: unknown };
    if (typeof cuerpo.reason === 'string') return cuerpo.reason;
  } catch {
    // sin JSON: alcanza con el código
  }
  return String(respuesta.status);
}

/** Lo llama el middleware con cada respuesta ya resuelta. */
export function medirPedido(context: APIContext, respuesta: Response): void {
  const { request, locals, url } = context;
  const ruta = url.pathname;

  if (respuesta.status === 200 && esNavegacion(request)) {
    const pagina = eventoDePagina(ruta);
    if (pagina) void registrarEvento(pagina.evento, locals.user, { projectId: pagina.projectId });
    return;
  }

  if (!locals.user) return;

  if (respuesta.ok) {
    const accion = eventoDeAccion(request.method, ruta);
    if (accion) void registrarEvento(accion.evento, locals.user, { projectId: accion.projectId });
    return;
  }

  const punto = puntoDeBloqueo(request.method, ruta);
  if (punto) {
    const usuario = locals.user;
    void motivoDelRechazo(respuesta.clone()).then((motivo) =>
      registrarEvento('bloqueado', usuario, { detalle: `${punto}:${motivo}` }),
    );
  }
}
