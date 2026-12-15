import type { APIRoute } from 'astro';
import { z } from 'zod';
import { restablecerContrasena } from '../../../lib/auth/recuperacion.ts';
import { fail, ok, readBody } from '../../../lib/http.ts';

const schema = z.object({
  token: z.string().min(16).max(200),
  password: z
    .string()
    .min(8, 'La contraseña debe tener al menos 8 caracteres')
    .max(200, 'La contraseña es demasiado larga'),
});

const MENSAJES = {
  invalido: 'Este enlace no es válido. Pedí uno nuevo desde "¿Te olvidaste la contraseña?".',
  vencido: 'Este enlace venció. Pedí uno nuevo desde "¿Te olvidaste la contraseña?".',
  usado: 'Este enlace ya se usó. Si necesitás cambiarla otra vez, pedí uno nuevo.',
} as const;

/** POST /api/auth/restablecer — elige la contraseña nueva con el enlace. */
export const POST: APIRoute = async ({ request }) => {
  const parsed = schema.safeParse(await readBody(request));
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Datos inválidos', 422);

  const resultado = await restablecerContrasena(parsed.data.token, parsed.data.password);
  if (!resultado.ok) return fail(MENSAJES[resultado.motivo], 410, { motivo: resultado.motivo });
  return ok({ email: resultado.email });
};
