import type { APIRoute } from 'astro';
import { prisma } from '../../../../../lib/db.ts';
import { emitirTokenRecuperacion, enlaceRecuperacion } from '../../../../../lib/auth/recuperacion.ts';
import { fail, ok } from '../../../../../lib/http.ts';

/**
 * POST /api/admin/users/:id/enlace-recuperacion — el superadmin genera un
 * enlace para que el docente elija una contraseña nueva, y se lo pasa por
 * donde quiera (sirve aunque no haya correo configurado). La autenticación y
 * la frescura de la identidad las exige el middleware en toda mutación de
 * `/api/admin`. El enlace se muestra una sola vez: en la base queda el hash.
 */
export const POST: APIRoute = async ({ params }) => {
  const usuario = await prisma.user.findUnique({ where: { id: params.id! }, select: { id: true, isDemo: true } });
  if (!usuario) return fail('Ese usuario no existe.', 404);
  if (usuario.isDemo) return fail('La cuenta de demo no tiene contraseña propia.', 422);

  const token = await emitirTokenRecuperacion(usuario.id);
  return ok({ enlace: enlaceRecuperacion(token), venceEnMinutos: 60 });
};
