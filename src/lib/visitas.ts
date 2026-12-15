import { prisma } from './db.ts';

/**
 * Contador de visitas del link público (`/p/:slug`), para que el docente vea
 * si sus alumnos entraron. No guarda NADA de quien mira (ni IP, ni hora, ni
 * navegador): sólo suma uno.
 *
 * Qué no cuenta:
 *  - el dueño mirando su propio recurso;
 *  - robots de buscadores y las vistas previas de WhatsApp, Telegram, Slack,
 *    redes, etc. (piden la página para armar la tarjeta del link);
 *  - pedidos que no son una navegación (fetch, prefetch, un iframe ajeno):
 *    el navegador manda `Sec-Fetch-Dest: document` sólo cuando se abre la
 *    página de verdad. Si el encabezado falta (navegador viejo), se cuenta.
 */

const ROBOTS = /bot|crawl|spider|slurp|preview|facebookexternalhit|whatsapp|telegram|slack|discord|skype|embedly|vkshare|pinterest|headless|lighthouse|curl|wget|python|node-fetch|axios|go-http/i;

export function esVisitaContable(request: Request, duenoId: string, quienMiraId: string | undefined): boolean {
  if (quienMiraId === duenoId) return false;
  if (request.method !== 'GET') return false;
  const destino = request.headers.get('sec-fetch-dest');
  if (destino !== null && destino !== 'document') return false;
  if (request.headers.get('purpose') === 'prefetch' || request.headers.get('sec-purpose')?.includes('prefetch')) return false;
  return !ROBOTS.test(request.headers.get('user-agent') ?? '');
}

/**
 * SQL crudo a propósito: `prisma.project.update` pisaría `updatedAt`
 * (`@updatedAt`), y esa fecha es la de la última edición. Nunca rompe la
 * página: si falla, la visita simplemente no se cuenta.
 */
export async function contarVisita(projectId: string): Promise<void> {
  try {
    await prisma.$executeRaw`UPDATE "Project" SET "visitas" = "visitas" + 1 WHERE "id" = ${projectId}`;
  } catch {
    // sin contador antes que sin recurso
  }
}

/** "1 visita", "34 visitas", "1.250 visitas". */
export function textoVisitas(n: number): string {
  return `${n.toLocaleString('es-AR')} ${n === 1 ? 'visita' : 'visitas'}`;
}

/** "1 copia", "12 copias": veces que otros docentes copiaron el recurso. */
export function textoCopias(n: number): string {
  return `${n.toLocaleString('es-AR')} ${n === 1 ? 'copia' : 'copias'}`;
}
