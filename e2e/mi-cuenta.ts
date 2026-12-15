import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.ts';
import { hashPassword } from '../src/lib/auth/password.ts';
import { createSessionToken, SESSION_COOKIE } from '../src/lib/auth/session.ts';
import { BASE_URL } from './harness.ts';

/**
 * "Mi cuenta" (/app/cuenta): cambiar el nombre y la contraseña.
 *
 *  1. Sin sesión, las APIs responden 401 y la página manda a /login.
 *  2. Nombre corto → 422; uno válido → 200, queda en la base y la cookie se
 *     vuelve a firmar con el nombre nuevo.
 *  3. Contraseña: sin la actual o con una mala → 403; con la buena → 200,
 *     entra con la nueva y no con la vieja.
 *  4. Una cuenta de Google (sin contraseña) crea una sin poner la actual.
 *
 * Ejecutar: KODU_BASE_URL=http://localhost:4322 npx tsx e2e/mi-cuenta.ts
 */

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });
const SUFIJO = randomUUID().slice(0, 8);
const VIEJA = 'Vieja.Clave.2026';
const NUEVA = 'Nueva.Clave.2026';

async function pedir(metodo: string, path: string, body?: unknown, cookie?: string) {
  return fetch(`${BASE_URL}${path}`, {
    method: metodo,
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: 'manual',
  });
}

async function cookieDe(user: { id: string; email: string; name: string }): Promise<string> {
  const token = await createSessionToken({
    ...user,
    role: 'DOCENTE',
    aiAccessOverride: null,
    isDemo: false,
    organizationId: null,
  });
  return `${SESSION_COOKIE}=${token}`;
}

async function main(): Promise<void> {
  const conClave = await prisma.user.create({
    data: { email: `cuenta-${SUFIJO}@kodu.local`, name: 'Marta Cuenta', passwordHash: await hashPassword(VIEJA), emailVerifiedAt: new Date() },
    select: { id: true, email: true, name: true },
  });
  const deGoogle = await prisma.user.create({
    data: { email: `cuenta-g-${SUFIJO}@kodu.local`, name: 'Gabi Google', passwordHash: null, emailVerifiedAt: new Date() },
    select: { id: true, email: true, name: true },
  });

  try {
    // 1. Sin sesión.
    assert.equal((await pedir('PATCH', '/api/cuenta', { name: 'X Y' })).status, 401);
    assert.equal((await pedir('POST', '/api/cuenta/contrasena', { nueva: NUEVA })).status, 401);
    const pagina = await pedir('GET', '/app/cuenta');
    assert.equal(pagina.status, 302);
    assert.match(pagina.headers.get('location') ?? '', /^\/login/);
    console.log('✔ 1. sin sesión: 401 en las APIs y /app/cuenta manda a /login');

    const cookie = await cookieDe(conClave);
    const html = await (await pedir('GET', '/app/cuenta', undefined, cookie)).text();
    assert.match(html, /Mi cuenta/);
    assert.match(html, /Contraseña actual/);

    // 2. Nombre.
    assert.equal((await pedir('PATCH', '/api/cuenta', { name: 'M' }, cookie)).status, 422);
    const renombre = await pedir('PATCH', '/api/cuenta', { name: '  Marta Renombrada  ' }, cookie);
    assert.equal(renombre.status, 200);
    assert.ok(
      (renombre.headers.getSetCookie?.() ?? []).some((c) => c.startsWith(`${SESSION_COOKIE}=`)),
      'tiene que volver a firmar la cookie de sesión',
    );
    const fila = await prisma.user.findUniqueOrThrow({ where: { id: conClave.id }, select: { name: true } });
    assert.equal(fila.name, 'Marta Renombrada');
    console.log('✔ 2. el nombre se valida, se guarda recortado y la cookie se renueva');

    // 3. Contraseña.
    assert.equal((await pedir('POST', '/api/cuenta/contrasena', { nueva: NUEVA }, cookie)).status, 403);
    assert.equal((await pedir('POST', '/api/cuenta/contrasena', { actual: 'mala', nueva: NUEVA }, cookie)).status, 403);
    assert.equal((await pedir('POST', '/api/cuenta/contrasena', { actual: VIEJA, nueva: 'corta' }, cookie)).status, 422);
    const cambio = await pedir('POST', '/api/cuenta/contrasena', { actual: VIEJA, nueva: NUEVA }, cookie);
    assert.equal(cambio.status, 200);
    assert.equal((await pedir('POST', '/api/auth/login', { email: conClave.email, password: NUEVA })).status, 200);
    assert.equal((await pedir('POST', '/api/auth/login', { email: conClave.email, password: VIEJA })).status, 401);
    console.log('✔ 3. cambiar la contraseña pide la actual; después entra con la nueva');

    // 4. Cuenta de Google.
    const cookieG = await cookieDe(deGoogle);
    const htmlG = await (await pedir('GET', '/app/cuenta', undefined, cookieG)).text();
    assert.match(htmlG, /Crear una contraseña/);
    const creada = await pedir('POST', '/api/cuenta/contrasena', { nueva: NUEVA }, cookieG);
    assert.equal(creada.status, 200);
    assert.equal(((await creada.json()) as { creada?: boolean }).creada, true);
    assert.equal((await pedir('POST', '/api/auth/login', { email: deGoogle.email, password: NUEVA })).status, 200);
    console.log('✔ 4. una cuenta de Google crea su contraseña sin la actual');

    console.log('\n✔ e2e/mi-cuenta.ts: todos los escenarios pasaron');
  } finally {
    await prisma.user.deleteMany({ where: { id: { in: [conClave.id, deGoogle.id] } } });
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error('✖ e2e/mi-cuenta.ts falló:', error);
  process.exit(1);
});
