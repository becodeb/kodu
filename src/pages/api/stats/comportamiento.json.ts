import type { APIRoute } from 'astro';
import { tokenDeEstadisticasValido } from '../../../lib/auth/token-estadisticas.ts';
import { informeDeComportamiento, parsearRangoComportamiento } from '../../../lib/admin/comportamiento.ts';

/**
 * GET /api/stats/comportamiento.json?rango=7|30|90|0 — el mismo informe que
 * `/admin/comportamiento`, para leerlo desde afuera con `STATS_API_TOKEN`
 * (mismo gateo que `uso.json.ts`). Sólo números: sin nombres, emails ni lo que
 * escribieron los docentes.
 */
export const GET: APIRoute = async ({ request, url }) => {
  if (!tokenDeEstadisticasValido(request)) return new Response(null, { status: 404 });

  const { informe } = await informeDeComportamiento(parsearRangoComportamiento(url.searchParams.get('rango')));
  return new Response(JSON.stringify({ ok: true, informe }), {
    status: 200,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
};
