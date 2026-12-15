import type { APIRoute } from 'astro';
import { z } from 'zod';
import { prisma } from '../../../lib/db.ts';
import { hashPassword, verifyPassword } from '../../../lib/auth/password.ts';
import { contrasenaNuevaSchema } from '../../../lib/auth/schemas.ts';
import { cerrarOtrasSesiones } from '../../../lib/auth/cerrar-sesiones.ts';
import { fail, ok, readBody } from '../../../lib/http.ts';

const schema = z.object({
  actual: z.string().max(200).optional(),
  nueva: contrasenaNuevaSchema,
});

/**
 * POST /api/cuenta/contrasena — cambia la contraseña desde "Mi cuenta". Pide
 * la actual (una sesión abierta en una compu ajena no alcanza para quedarse
 * con la cuenta). Una cuenta que entra con Google no tiene contraseña: puede
 * crear una sin la actual, y desde ahí entra también con email.
 *
 * Cambiarla cierra las sesiones abiertas en otros dispositivos (quien la
 * cambia suele hacerlo porque alguien más la sabía); esta sigue abierta.
 */
export const POST: APIRoute = async ({ request, locals, cookies }) => {
  const user = locals.user!;
  if (user.isDemo) return fail('La cuenta de demo no se puede modificar.', 403);

  const parsed = schema.safeParse(await readBody(request));
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Datos inválidos', 422);

  const fila = await prisma.user.findUniqueOrThrow({ where: { id: user.id }, select: { passwordHash: true } });
  if (fila.passwordHash) {
    if (!parsed.data.actual || !(await verifyPassword(parsed.data.actual, fila.passwordHash))) {
      return fail('La contraseña actual no es correcta.', 403);
    }
  }

  await prisma.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword(parsed.data.nueva) } });
  // Si había un enlace de recuperación pendiente, ya no hace falta.
  await prisma.passwordResetToken.deleteMany({ where: { userId: user.id, usedAt: null } });
  await cerrarOtrasSesiones(user, cookies);
  return ok({ creada: !fila.passwordHash });
};
