import type { APIRoute } from 'astro';
import { z } from 'zod';
import { prisma } from '../../../lib/db.ts';
import { verifyPassword } from '../../../lib/auth/password.ts';
import { clearSessionCookie } from '../../../lib/auth/session.ts';
import { borrarCuenta, tienePlanQueSeCobra } from '../../../lib/auth/borrar-cuenta.ts';
import { fail, ok, readBody } from '../../../lib/http.ts';

const schema = z.object({ confirmacion: z.string().max(320) });

/**
 * POST /api/cuenta/borrar — "Borrar mi cuenta" de Mi cuenta. Pide confirmar
 * con la contraseña (o, si la cuenta entra con Google y no tiene, con el
 * email): una sesión olvidada en una compu ajena no alcanza para borrarla.
 */
export const POST: APIRoute = async ({ request, locals, cookies }) => {
  const user = locals.user!;
  if (user.isDemo) return fail('La cuenta de demo no se puede borrar.', 403);
  if (user.role === 'ADMIN') return fail('Una cuenta de administración no se puede borrar desde acá.', 403);

  const parsed = schema.safeParse(await readBody(request));
  if (!parsed.success) return fail('Falta la confirmación.', 422);
  const confirmacion = parsed.data.confirmacion;

  const fila = await prisma.user.findUniqueOrThrow({
    where: { id: user.id },
    select: { email: true, passwordHash: true },
  });
  if (fila.passwordHash) {
    if (!(await verifyPassword(confirmacion, fila.passwordHash))) {
      return fail('La contraseña no es correcta.', 403);
    }
  } else if (confirmacion.trim().toLowerCase() !== fila.email.toLowerCase()) {
    return fail('El email no coincide con el de tu cuenta.', 403);
  }

  if (await tienePlanQueSeCobra(user.id)) {
    return fail('Tenés un plan que se sigue cobrando: cancelalo primero en Mi plan y después borrá la cuenta.', 409);
  }

  await borrarCuenta(user.id);
  clearSessionCookie(cookies);
  return ok({ redirect: '/cuenta-borrada' });
};
