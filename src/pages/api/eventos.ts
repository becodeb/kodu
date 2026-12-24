import type { APIRoute } from 'astro';
import { z } from 'zod';
import { fail, readBody } from '../../lib/http.ts';
import { EVENTOS_DEL_NAVEGADOR } from '../../lib/uso/eventos.ts';
import { registrarEvento } from '../../lib/uso/registrar.ts';

const schema = z.object({
  evento: z.enum(EVENTOS_DEL_NAVEGADOR),
  projectId: z.uuid().optional(),
});

/** POST /api/eventos: usos del editor que sólo ve el navegador (`lib/client/medir.ts`). */
export const POST: APIRoute = async ({ request, locals }) => {
  const parsed = schema.safeParse(await readBody(request));
  if (!parsed.success) return fail('Evento desconocido', 422);
  await registrarEvento(parsed.data.evento, locals.user, { projectId: parsed.data.projectId });
  return new Response(null, { status: 204 });
};
