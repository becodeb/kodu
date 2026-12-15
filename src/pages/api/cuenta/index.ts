import type { APIRoute } from 'astro';
import { z } from 'zod';
import { prisma } from '../../../lib/db.ts';
import { nombreSchema } from '../../../lib/auth/schemas.ts';
import { createSessionToken, setSessionCookie } from '../../../lib/auth/session.ts';
import { fail, ok, readBody } from '../../../lib/http.ts';

const schema = z.object({ name: nombreSchema });

/**
 * PATCH /api/cuenta — el docente cambia su nombre ("Mi cuenta"). El
 * middleware ya exige sesión. La cookie se vuelve a firmar porque el JWT
 * lleva el nombre: sin esto, las páginas públicas (galería, portada) seguían
 * saludando con el nombre viejo hasta el próximo login.
 */
export const PATCH: APIRoute = async ({ request, locals, cookies }) => {
  const user = locals.user!;
  if (user.isDemo) return fail('La cuenta de demo no se puede modificar.', 403);

  const parsed = schema.safeParse(await readBody(request));
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Nombre inválido', 422);

  const actualizado = await prisma.user.update({
    where: { id: user.id },
    data: { name: parsed.data.name },
    select: { name: true },
  });
  setSessionCookie(cookies, await createSessionToken({ ...user, name: actualizado.name }));
  return ok({ name: actualizado.name });
};
