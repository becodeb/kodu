import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.ts';
import { hashPassword } from '../src/lib/auth/password.ts';
import { createSessionToken, SESSION_COOKIE } from '../src/lib/auth/session.ts';
import { abrirNavegador, BASE_URL, esperarHidratacion } from './harness.ts';

/**
 * "Borrar mi cuenta" en Mi cuenta (POST /api/cuenta/borrar).
 *
 *  1. Con la contraseña equivocada no borra nada (403).
 *  2. Con la contraseña: se borran recursos y reglas, el usuario queda
 *     anónimo, la cookie vieja ya no entra, el email viejo no inicia sesión
 *     y se puede crear una cuenta nueva con ese email.
 *  3. Una cuenta de Google (sin contraseña) confirma con su email.
 *  4. Demo y administración no se borran (403); un plan que se sigue cobrando
 *     pide cancelarlo primero (409).
 *  5. En /app/cuenta, el formulario borra la cuenta y lleva a /cuenta-borrada.
 *
 * Ejecutar: KODU_BASE_URL=http://localhost:4322 npx tsx e2e/borrar-cuenta.ts
 */

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });
const SUFIJO = randomUUID().slice(0, 8);
const CLAVE = 'Clave.Borrar.2026';
const creados: string[] = [];

type Usuario = { id: string; email: string; name: string };

async function crear(prefijo: string, conClave = true, role: 'DOCENTE' | 'ADMIN' = 'DOCENTE'): Promise<Usuario> {
  const u = await prisma.user.create({
    data: {
      email: `${prefijo}-${SUFIJO}@kodu.local`,
      name: 'Borra Dora',
      role,
      emailVerifiedAt: new Date(),
      passwordHash: conClave ? await hashPassword(CLAVE) : null,
      googleId: conClave ? null : `google-${prefijo}-${SUFIJO}`,
    },
    select: { id: true, email: true, name: true },
  });
  creados.push(u.id);
  return u;
}

async function cookieDe(user: Usuario, isDemo = false, role: 'DOCENTE' | 'ADMIN' = 'DOCENTE'): Promise<string> {
  const token = await createSessionToken({ ...user, role, aiAccessOverride: null, isDemo, organizationId: null });
  return `${SESSION_COOKIE}=${token}`;
}

async function post(ruta: string, cookie: string | null, body: unknown): Promise<{ status: number; data: Record<string, unknown> }> {
  const r = await fetch(`${BASE_URL}${ruta}`, {
    method: 'POST',
    headers: { ...(cookie ? { Cookie: cookie } : {}), Origin: BASE_URL, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: r.status, data: (await r.json().catch(() => ({}))) as Record<string, unknown> };
}

async function entra(cookie: string): Promise<boolean> {
  const r = await fetch(`${BASE_URL}/app`, { headers: { Cookie: cookie }, redirect: 'manual' });
  return r.status === 200;
}

async function main(): Promise<void> {
  try {
    // 1 y 2
    const docente = await crear('borrar');
    await prisma.project.create({ data: { userId: docente.id, title: 'Quiz a borrar', slug: `quiz-borrar-${SUFIJO}` } });
    await prisma.customRule.create({ data: { userId: docente.id, title: 'Regla', content: 'Usar vos' } });
    const cookie = await cookieDe(docente);

    assert.equal((await post('/api/cuenta/borrar', cookie, { confirmacion: 'otra-clave' })).status, 403);
    assert.equal(await prisma.project.count({ where: { userId: docente.id } }), 1);
    console.log('✔ 1. con la contraseña equivocada no borra nada');

    const r = await post('/api/cuenta/borrar', cookie, { confirmacion: CLAVE });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.redirect, '/cuenta-borrada');
    assert.equal(await prisma.project.count({ where: { userId: docente.id } }), 0);
    assert.equal(await prisma.customRule.count({ where: { userId: docente.id } }), 0);
    const fila = await prisma.user.findUniqueOrThrow({ where: { id: docente.id } });
    assert.ok(fila.deletedAt);
    assert.equal(fila.passwordHash, null);
    assert.notEqual(fila.email, docente.email);
    assert.equal(fila.name, 'Cuenta borrada');
    assert.equal(await entra(cookie), false, 'la cookie vieja no debería entrar');
    const login = await post('/api/auth/login', null, { email: docente.email, password: CLAVE });
    assert.notEqual(login.status, 200);
    const registro = await post('/api/auth/register', null, { name: 'Borra Dora', email: docente.email, password: CLAVE });
    assert.equal(registro.status, 200, JSON.stringify(registro.data));
    const nueva = await prisma.user.findUniqueOrThrow({ where: { email: docente.email }, select: { id: true } });
    creados.push(nueva.id);
    assert.notEqual(nueva.id, docente.id);
    const enListado = await fetch(`${BASE_URL}/p/quiz-borrar-${SUFIJO}`);
    assert.equal(enListado.status, 404);
    console.log('✔ 2. borra recursos y reglas, cierra la sesión y libera el email');

    // 3
    const google = await crear('borrar-google', false);
    const cg = await cookieDe(google);
    assert.equal((await post('/api/cuenta/borrar', cg, { confirmacion: 'otro@kodu.local' })).status, 403);
    assert.equal((await post('/api/cuenta/borrar', cg, { confirmacion: google.email.toUpperCase() })).status, 200);
    console.log('✔ 3. una cuenta de Google confirma con su email');

    // 4
    const demo = await prisma.user.findFirst({ where: { isDemo: true }, select: { id: true, email: true, name: true } });
    if (demo) assert.equal((await post('/api/cuenta/borrar', await cookieDe(demo, true), { confirmacion: 'x' })).status, 403);
    const admin = await crear('borrar-admin', true, 'ADMIN');
    assert.equal((await post('/api/cuenta/borrar', await cookieDe(admin, false, 'ADMIN'), { confirmacion: CLAVE })).status, 403);
    const conPlan = await crear('borrar-plan');
    const ahora = new Date();
    await prisma.individualSubscription.create({
      data: { userId: conPlan.id, status: 'ACTIVE', interval: 'MONTHLY', currentPeriodStart: ahora, currentPeriodEnd: new Date(ahora.getTime() + 30 * 864e5) },
    });
    const cp = await cookieDe(conPlan);
    assert.equal((await post('/api/cuenta/borrar', cp, { confirmacion: CLAVE })).status, 409);
    await prisma.individualSubscription.update({ where: { userId: conPlan.id }, data: { cancelAtPeriodEnd: true } });
    assert.equal((await post('/api/cuenta/borrar', cp, { confirmacion: CLAVE })).status, 200);
    console.log('✔ 4. demo y admin no se borran; un plan activo pide cancelarlo primero');

    // 5
    const enPantalla = await crear('borrar-ui');
    const navegador = await abrirNavegador();
    try {
      const contexto = await navegador.newContext();
      const [nombre, valor] = (await cookieDe(enPantalla)).split('=');
      await contexto.addCookies([{ name: nombre, value: valor, url: BASE_URL }]);
      const page = await contexto.newPage();
      await page.goto(`${BASE_URL}/app/cuenta`);
      await esperarHidratacion(page);
      await page.locator('[data-borrar-cuenta] summary').click();
      await page.locator('#cuenta-confirmar-borrado').fill('mal');
      await page.locator('[data-confirmar-borrado]').click();
      await page.getByRole('alert').filter({ hasText: 'La contraseña no es correcta' }).waitFor();
      await page.locator('#cuenta-confirmar-borrado').fill(CLAVE);
      await page.locator('[data-confirmar-borrado]').click();
      await page.waitForURL('**/cuenta-borrada');
      await page.locator('[data-cuenta-borrada]').waitFor();
      await page.goto(`${BASE_URL}/app`);
      assert.ok(page.url().includes('/login'), `esperaba /login, quedó en ${page.url()}`);
    } finally {
      await navegador.close();
    }
    console.log('✔ 5. en Mi cuenta el formulario borra la cuenta y cierra la sesión');
  } finally {
    await prisma.individualSubscription.deleteMany({ where: { userId: { in: creados } } });
    await prisma.user.deleteMany({ where: { id: { in: creados } } });
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
