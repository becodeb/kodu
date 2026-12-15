import { createHash, randomBytes } from 'node:crypto';
import { prisma } from '../db.ts';
import { getEnv, hasResendApiKey } from '../env.ts';
import { enviarEmail } from '../email/resend.ts';
import { hashPassword } from './password.ts';
import { inicioDeSesionesValidas } from './session.ts';
import { unirSiCorresponde } from '../orgs/membresia.ts';

/**
 * Recuperar la contraseña. Fuente única de este flujo: el pedido por correo
 * (`/recuperar` → `POST /api/auth/recuperar`), el enlace que genera un
 * superadmin desde la ficha del docente (para cuando no hay correo
 * configurado) y el cambio en sí (`/restablecer` → `POST /api/auth/restablecer`).
 *
 * Mismo criterio que la verificación de email (`orgs/verificacion.ts`): el
 * token viaja sólo en el enlace, en la base queda su hash; emitir uno nuevo
 * borra los anteriores sin usar.
 */

/** Una hora: lo justo para abrir el correo, y poco para un enlace olvidado. */
const VENCIMIENTO_MINUTOS = 60;
/** Un pedido por minuto y por cuenta: frena que alguien llene una casilla ajena. */
const REENVIO_MIN_SEGUNDOS = 60;

function hashToken(tokenPlano: string): string {
  return createHash('sha256').update(tokenPlano).digest('hex');
}

export function enlaceRecuperacion(tokenPlano: string): string {
  const base = getEnv().PUBLIC_SITE_URL.replace(/\/+$/, '');
  return `${base}/restablecer?token=${encodeURIComponent(tokenPlano)}`;
}

/** Emite un token nuevo e invalida los anteriores sin usar de esa cuenta. */
export async function emitirTokenRecuperacion(userId: string): Promise<string> {
  const tokenPlano = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + VENCIMIENTO_MINUTOS * 60 * 1000);

  await prisma.$transaction([
    prisma.passwordResetToken.deleteMany({ where: { userId, usedAt: null } }),
    prisma.passwordResetToken.create({ data: { userId, tokenHash: hashToken(tokenPlano), expiresAt } }),
  ]);

  return tokenPlano;
}

function textoCorreo(nombre: string, enlace: string): { html: string; text: string } {
  const primerNombre = nombre.trim().split(/\s+/)[0] || 'docente';
  const text = [
    `Hola ${primerNombre},`,
    '',
    'Pediste elegir una contraseña nueva para Kodu. Entrá a este enlace (vence en una hora):',
    enlace,
    '',
    'Si no lo pediste vos, ignorá este correo: tu contraseña sigue siendo la misma.',
  ].join('\n');
  const html = `
    <p>Hola ${primerNombre},</p>
    <p>Pediste elegir una contraseña nueva para Kodu. Entrá a este enlace (vence en una hora):</p>
    <p><a href="${enlace}">${enlace}</a></p>
    <p>Si no lo pediste vos, ignorá este correo: tu contraseña sigue siendo la misma.</p>
  `.trim();
  return { html, text };
}

export type ResultadoPedido = { ok: true } | { ok: false; motivo: 'sin_correo' };

/**
 * Pide el enlace por correo. Responde lo mismo exista o no la cuenta (y
 * aunque el envío falle o esté frenado por el minuto de espera): la pantalla
 * nunca confirma qué emails tienen cuenta. Lo único que sí dice es si el
 * correo está configurado, que es un dato del servidor y no de nadie.
 */
export async function pedirRecuperacion(email: string): Promise<ResultadoPedido> {
  if (!hasResendApiKey()) return { ok: false, motivo: 'sin_correo' };

  const user = await prisma.user.findUnique({
    where: { email: email.trim().toLowerCase() },
    select: { id: true, email: true, name: true, isDemo: true },
  });
  // La cuenta de demo es compartida: nadie puede cambiarle la contraseña.
  if (!user || user.isDemo) return { ok: true };

  const ultimo = await prisma.passwordResetToken.findFirst({
    where: { userId: user.id },
    orderBy: { createdAt: 'desc' },
    select: { createdAt: true },
  });
  if (ultimo && Date.now() - ultimo.createdAt.getTime() < REENVIO_MIN_SEGUNDOS * 1000) return { ok: true };

  const tokenPlano = await emitirTokenRecuperacion(user.id);
  const { html, text } = textoCorreo(user.name, enlaceRecuperacion(tokenPlano));
  const envio = await enviarEmail({ to: user.email, subject: 'Elegí una contraseña nueva para Kodu', html, text });
  if (!envio.ok) console.error('[auth/recuperacion] no se pudo mandar el correo:', envio.motivo);

  return { ok: true };
}

export type EstadoToken = 'valido' | 'invalido' | 'vencido' | 'usado';

async function filaDelToken(tokenPlano: string) {
  return prisma.passwordResetToken.findUnique({ where: { tokenHash: hashToken(tokenPlano) } });
}

function estadoDe(fila: { usedAt: Date | null; expiresAt: Date } | null): EstadoToken {
  if (!fila) return 'invalido';
  if (fila.usedAt !== null) return 'usado';
  if (fila.expiresAt.getTime() < Date.now()) return 'vencido';
  return 'valido';
}

/** Para la página: mostrar el formulario sólo si el enlace sirve. */
export async function estadoTokenRecuperacion(tokenPlano: string): Promise<EstadoToken> {
  return estadoDe(await filaDelToken(tokenPlano));
}

export type ResultadoRestablecer = { ok: true; email: string } | { ok: false; motivo: Exclude<EstadoToken, 'valido'> };

/**
 * Cambia la contraseña y quema el enlace. Entrar al enlace prueba que la
 * casilla es suya, así que una cuenta sin verificar queda verificada (y se
 * une a su organización si corresponde, igual que al confirmar el email).
 */
export async function restablecerContrasena(tokenPlano: string, password: string): Promise<ResultadoRestablecer> {
  const fila = await filaDelToken(tokenPlano);
  const estado = estadoDe(fila);
  if (estado !== 'valido' || !fila) return { ok: false, motivo: estado as Exclude<EstadoToken, 'valido'> };

  // El update condicionado a `usedAt: null` es el candado: dos envíos del
  // mismo enlace a la vez no pueden cambiar la contraseña dos veces.
  const quemado = await prisma.passwordResetToken.updateMany({
    where: { id: fila.id, usedAt: null },
    data: { usedAt: new Date() },
  });
  if (quemado.count === 0) return { ok: false, motivo: 'usado' };

  const actual = await prisma.user.findUniqueOrThrow({
    where: { id: fila.userId },
    select: { emailVerifiedAt: true },
  });
  const user = await prisma.user.update({
    where: { id: fila.userId },
    data: {
      passwordHash: await hashPassword(password),
      // Quien restablece la contraseña puede estar echando a alguien que la
      // sabía: todas las sesiones abiertas dejan de valer.
      sessionsValidFrom: inicioDeSesionesValidas(),
      ...(actual.emailVerifiedAt === null ? { emailVerifiedAt: new Date(), emailVerificationSource: 'EMAIL' as const } : {}),
    },
    select: { email: true },
  });
  await prisma.passwordResetToken.deleteMany({ where: { userId: fila.userId, usedAt: null } });
  if (actual.emailVerifiedAt === null) await unirSiCorresponde(fila.userId);

  return { ok: true, email: user.email };
}
