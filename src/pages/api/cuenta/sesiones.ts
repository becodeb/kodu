import type { APIRoute } from 'astro';
import { cerrarOtrasSesiones } from '../../../lib/auth/cerrar-sesiones.ts';
import { fail, ok } from '../../../lib/http.ts';

/**
 * POST /api/cuenta/sesiones — "Cerrar sesión en los otros dispositivos" de
 * Mi cuenta: para la compu de la sala de profesores que quedó con la sesión
 * abierta. Esta sesión sigue; las demás piden ingresar de nuevo.
 */
export const POST: APIRoute = async ({ locals, cookies }) => {
  const user = locals.user!;
  // La demo es una cuenta compartida: cerrarle la sesión a todos sería sacar
  // de la demo a quien la esté probando en otra compu.
  if (user.isDemo) return fail('La cuenta de demo no se puede modificar.', 403);

  await cerrarOtrasSesiones(user, cookies);
  return ok({});
};
