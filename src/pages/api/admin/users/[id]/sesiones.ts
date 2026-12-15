import type { APIRoute } from 'astro';
import { prisma } from '../../../../../lib/db.ts';
import { inicioDeSesionesValidas } from '../../../../../lib/auth/session.ts';
import { fail, ok } from '../../../../../lib/http.ts';

/**
 * POST /api/admin/users/:id/sesiones — el superadmin cierra todas las
 * sesiones abiertas de un docente (por ejemplo, si avisa que alguien más
 * entró a su cuenta). En su próxima página de /app le va a pedir que ingrese
 * de nuevo. La autenticación y la frescura de la identidad las exige el
 * middleware en toda mutación de `/api/admin`.
 */
export const POST: APIRoute = async ({ params, locals }) => {
  const usuario = await prisma.user.findUnique({ where: { id: params.id! }, select: { id: true, isDemo: true } });
  if (!usuario) return fail('Ese usuario no existe.', 404);
  // La demo es compartida: cerrarle la sesión sacaría a quien la esté probando.
  if (usuario.isDemo) return fail('La cuenta de demo no se puede modificar.', 422);
  // Cerrarse las propias desde acá lo sacaría del panel en el acto; para eso está Mi cuenta.
  if (usuario.id === locals.user!.id) return fail('Para cerrar tus propias sesiones usá Mi cuenta.', 422);

  await prisma.user.update({ where: { id: usuario.id }, data: { sessionsValidFrom: inicioDeSesionesValidas() } });
  return ok({});
};
