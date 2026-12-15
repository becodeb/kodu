import type { APIRoute } from 'astro';
import { z } from 'zod';
import { pedirRecuperacion } from '../../../lib/auth/recuperacion.ts';
import { fail, ok, readBody } from '../../../lib/http.ts';

const schema = z.object({
  email: z.string().trim().toLowerCase().email('Ingresá un email válido'),
});

/**
 * POST /api/auth/recuperar — manda el enlace para elegir una contraseña
 * nueva. Responde igual exista o no la cuenta (ver `pedirRecuperacion`).
 */
export const POST: APIRoute = async ({ request }) => {
  const parsed = schema.safeParse(await readBody(request));
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Ingresá un email válido', 422);

  const resultado = await pedirRecuperacion(parsed.data.email);
  if (!resultado.ok) {
    return fail(
      'Todavía no podemos mandar correos desde Kodu. Pedile a la administración de Kodu (o de tu institución) un enlace para elegir una contraseña nueva.',
      503,
      { motivo: 'sin_correo' },
    );
  }
  return ok({ enviado: true });
};
