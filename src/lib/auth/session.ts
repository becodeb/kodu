import type { AstroCookies } from 'astro';
import { SignJWT, jwtVerify } from 'jose';
import { getEnv, isProduction } from '../env.ts';

/**
 * Sesiones por cookie httpOnly con JWT firmado (HS256).
 *
 * El SPEC define "cookies/JWT" y su modelo de datos no incluye tabla `Session`,
 * asi que la sesion es stateless: no hay revocacion server-side, cerrar sesion
 * borra la cookie. Si mas adelante hace falta revocar (expulsar un docente al
 * instante), se agrega un modelo `Session` y se cambia solo este archivo.
 */

export const SESSION_COOKIE = 'kodu_session';

export type SessionRole = 'DOCENTE' | 'ADMIN';

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  role: SessionRole;
  /**
   * null = sin opinión, sigue la regla de dominio; true = acceso a la IA
   * habilitado a mano; false = revocado a mano (design.md §10). Columna real
   * desde M6 (`User.aiAccessOverride`); se relee de la base en cada request
   * a una ruta gateada (middleware.ts), nunca se firma en el JWT.
   */
  aiAccessOverride: boolean | null;
  /** Cuenta compartida de demo (M7; `User.isDemo`, columna real desde la
   *  migración 20260922000000). Se relee de la base en cada request a una
   *  ruta gateada (middleware.ts), nunca se firma en el JWT. */
  isDemo: boolean;
  /**
   * odd/tasks/organizaciones.md (T1/T2): la sede a la que pertenece (`null` =
   * cuenta personal). Se relee de la base en cada request a una ruta gateada
   * (middleware.ts), igual que `aiAccessOverride`/`isDemo` — nunca se firma
   * en el JWT. Arranca en `null` acá (`verifySessionToken` sólo reconstruye
   * identidad, el JWT no la firma) — un valor degradado en `null` nunca
   * AMPLÍA el acceso de nadie, sólo puede negarlo de más hasta que
   * `middleware.ts` lo refresque en la próxima ruta gateada.
   */
  organizationId: string | null;
  /**
   * Segundos Unix en que se emitió el JWT (`iat`). Sólo lo llena
   * `verifySessionToken`; el middleware lo compara con
   * `User.sessionsValidFrom` para dar por cerradas las sesiones viejas.
   */
  issuedAt?: number;
}

function secretKey(): Uint8Array {
  return new TextEncoder().encode(getEnv().AUTH_SECRET);
}

function ttlSeconds(): number {
  return getEnv().SESSION_TTL_HOURS * 60 * 60;
}

/**
 * `ttlSecondsOverride` existe para la sesión de demo (M7): 2 horas fijas,
 * bastante más corto que el `SESSION_TTL_HOURS` de una cuenta real (168h
 * por defecto). Opcional y sin tocar ningún llamador existente.
 */
export async function createSessionToken(
  user: SessionUser,
  ttlSecondsOverride?: number,
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);

  return new SignJWT({ email: user.email, name: user.name, role: user.role })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(user.id)
    .setIssuedAt(now)
    .setIssuer('koduedu')
    .setAudience('koduedu-app')
    .setExpirationTime(now + (ttlSecondsOverride ?? ttlSeconds()))
    .sign(secretKey());
}

export async function verifySessionToken(token: string): Promise<SessionUser | null> {
  try {
    const { payload } = await jwtVerify(token, secretKey(), {
      issuer: 'koduedu',
      audience: 'koduedu-app',
    });

    if (!payload.sub || typeof payload.email !== 'string' || typeof payload.name !== 'string') {
      return null;
    }
    const role = payload.role === 'ADMIN' ? 'ADMIN' : 'DOCENTE';

    // El JWT solo guarda identidad (email/nombre/rol); las banderas de IA se
    // leen de la base en cada request a una ruta protegida (middleware.ts).
    // Acá arrancan degradadas: nadie las usó todavía en este request.
    return {
      id: payload.sub,
      email: payload.email,
      name: payload.name,
      role,
      aiAccessOverride: null,
      isDemo: false,
      organizationId: null,
      issuedAt: typeof payload.iat === 'number' ? payload.iat : undefined,
    };
  } catch {
    // Firma invalida, token expirado o manipulado: sesion inexistente.
    return null;
  }
}

/**
 * Momento desde el que valen las sesiones al revocar las demás: redondeado al
 * segundo, porque el `iat` del JWT viene en segundos. Así el token que se
 * emite enseguida para la sesión actual (mismo segundo o después) sigue vivo.
 */
export function inicioDeSesionesValidas(): Date {
  return new Date(Math.floor(Date.now() / 1000) * 1000);
}

/** ¿Este JWT se emitió antes de que se cerraran las sesiones de la cuenta? */
export function sesionRevocada(issuedAt: number | undefined, validFrom: Date | null): boolean {
  if (!validFrom) return false;
  // Un token sin `iat` no se puede fechar: se lo trata como viejo.
  if (issuedAt === undefined) return true;
  return issuedAt * 1000 < validFrom.getTime();
}

export function setSessionCookie(
  cookies: AstroCookies,
  token: string,
  maxAgeSecondsOverride?: number,
): void {
  cookies.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isProduction(),
    path: '/',
    maxAge: maxAgeSecondsOverride ?? ttlSeconds(),
  });
}

export function clearSessionCookie(cookies: AstroCookies): void {
  cookies.delete(SESSION_COOKIE, { path: '/' });
}

export async function readSessionFromCookies(cookies: AstroCookies): Promise<SessionUser | null> {
  const token = cookies.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  return verifySessionToken(token);
}
