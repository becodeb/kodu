import type { AstroCookies } from 'astro';
import { prisma } from '../db.ts';
import { createSessionToken, inicioDeSesionesValidas, setSessionCookie, type SessionUser } from './session.ts';

/**
 * Cierra todas las sesiones de la cuenta menos la de este navegador.
 *
 * Las sesiones son JWT sin tabla (ver `session.ts`), así que "cerrar" es
 * correr `User.sessionsValidFrom` a ahora: el middleware rechaza en las rutas
 * gateadas todo token emitido antes. Enseguida se firma un token nuevo para
 * la cookie actual, que queda del lado válido.
 */
export async function cerrarOtrasSesiones(user: SessionUser, cookies: AstroCookies): Promise<void> {
  await prisma.user.update({ where: { id: user.id }, data: { sessionsValidFrom: inicioDeSesionesValidas() } });
  const { issuedAt: _viejo, ...identidad } = user;
  setSessionCookie(cookies, await createSessionToken(identidad));
}
