import type { APIRoute } from 'astro';
import { z } from 'zod';
import { prisma } from '../../../../lib/db.ts';
import { hasResendApiKey } from '../../../../lib/env.ts';
import { fail, ok, readBody } from '../../../../lib/http.ts';
import { pedirAviso } from '../../../../lib/ai/turnos-en-curso.ts';

const schema = z.object({ threadId: z.string().min(1) });

/**
 * POST /api/projects/:id/avisar: "avisame por mail cuando esté". Sólo para el
 * dueño y sólo a su propio email. `avisara: false` = el recurso ya terminó.
 */
export const POST: APIRoute = async ({ params, request, locals }) => {
  const user = locals.user!;
  // La demo es una cuenta compartida: su casilla no es de quien la está usando.
  if (user.isDemo || !hasResendApiKey()) return fail('El aviso por mail no está disponible.', 403);

  const parsed = schema.safeParse(await readBody(request));
  if (!parsed.success) return fail('Datos inválidos.', 422);

  const hilo = await prisma.chatThread.findFirst({
    where: { id: parsed.data.threadId, project: { id: params.id!, userId: user.id } },
    select: { id: true },
  });
  if (!hilo) return fail('El recurso no existe o no es tuyo.', 404);

  return ok({ avisara: pedirAviso(hilo.id, { email: user.email, nombre: user.name }) });
};
