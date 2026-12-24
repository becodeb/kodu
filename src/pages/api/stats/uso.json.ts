import type { APIRoute } from 'astro';
import { tokenDeEstadisticasValido } from '../../../lib/auth/token-estadisticas.ts';
import { leerAppSettings } from '../../../lib/settings.ts';
import { parsearRangoQuery, resumenUso } from '../../../lib/admin/uso.ts';

/**
 * GET /api/stats/uso.json?desde=&hasta= — odd/tasks/motor-claude.md (T11):
 * el ÚNICO acceso de sólo lectura a las estadísticas de uso que NO pasa por
 * una sesión de admin — pensado para el dueño, desde afuera de la app
 * (un script propio, un dashboard). Fuera del middleware de sesión a
 * propósito (`/api/stats` no está en `PROTECTED_API_PREFIXES`, mismo
 * criterio que `/api/internal/recordatorios-renovacion`), gateado por un
 * secreto compartido en el header `Authorization: Bearer <token>` en vez de
 * un rol.
 *
 * Fail-closed por diseño: sin `STATS_API_TOKEN` configurado, o uno más
 * corto de 32 caracteres (demasiado débil para un secreto de acceso), el
 * endpoint devuelve 404 — ni siquiera confirma que existe (a diferencia de
 * `recordatorios-renovacion`, que devuelve 503/401: ESTE endpoint expone
 * datos, aunque sean agregados y sin PII, así que un atacante no gana nada
 * sabiendo "está pero mal configurado"). Un header ausente o un token que no
 * coincide (comparación en tiempo constante) dan el MISMO 404 — nunca un 401
 * que confirme que el secreto existe y sólo está mal.
 *
 * Mismo agregado que `/api/admin/uso.json` — nunca texto de pedidos, nunca
 * emails/nombres (sólo pseudónimos los exports que los llevan; este
 * endpoint ni eso: todo lo que devuelve son números agregados).
 */
export const GET: APIRoute = async ({ request, url }) => {
  if (!tokenDeEstadisticasValido(request)) return new Response(null, { status: 404 });

  const settings = await leerAppSettings();
  const rango = parsearRangoQuery(url.searchParams, settings.billingCycleDay);
  const resumen = await resumenUso(rango);

  return new Response(JSON.stringify({ ok: true, resumen }), {
    status: 200,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
};
