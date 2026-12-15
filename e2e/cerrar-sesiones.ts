import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.ts';
import { hashPassword } from '../src/lib/auth/password.ts';
import { emitirTokenRecuperacion } from '../src/lib/auth/recuperacion.ts';
import { createSessionToken, SESSION_COOKIE } from '../src/lib/auth/session.ts';
import { abrirNavegador, BASE_URL } from './harness.ts';

/**
 * Cerrar las sesiones de otros dispositivos.
 *
 *  1. "Cerrar sesión en los otros dispositivos" (POST /api/cuenta/sesiones):
 *     las cookies emitidas antes dejan de entrar a /app; la de quien lo pidió
 *     se renueva y sigue adentro.
 *  2. Cambiar la contraseña desde Mi cuenta hace lo mismo.
 *  3. Restablecer la contraseña con el enlace cierra TODAS las sesiones.
 *  4. La cuenta de demo no puede cerrar sesiones (403).
 *  5. En /app/cuenta el botón avisa que se cerraron y la página sigue andando.
 *  6. El superadmin cierra todas las sesiones de un docente desde su ficha
 *     (POST /api/admin/users/:id/sesiones); un docente no puede, y el admin
 *     no se cierra las propias desde ahí.
 *
 * Ejecutar: KODU_BASE_URL=http://localhost:4322 npx tsx e2e/cerrar-sesiones.ts
 */

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });
const SUFIJO = randomUUID().slice(0, 8);
const CLAVE = 'Clave.Inicial.2026';

type Usuario = { id: string; email: string; name: string };
const esperarUnSegundo = () => new Promise((r) => setTimeout(r, 1_100));

async function cookieDe(user: Usuario, isDemo = false, role: 'DOCENTE' | 'ADMIN' = 'DOCENTE'): Promise<string> {
  const token = await createSessionToken({ ...user, role, aiAccessOverride: null, isDemo, organizationId: null });
  return `${SESSION_COOKIE}=${token}`;
}

/** ¿Esta cookie entra a /app? (si no, el middleware redirige a /login). */
async function entra(cookie: string): Promise<boolean> {
  const r = await fetch(`${BASE_URL}/app`, { headers: { Cookie: cookie }, redirect: 'manual' });
  return r.status === 200;
}

async function post(ruta: string, cookie: string | null, body?: unknown): Promise<{ status: number; cookie: string | null }> {
  const r = await fetch(`${BASE_URL}${ruta}`, {
    method: 'POST',
    headers: { ...(cookie ? { Cookie: cookie } : {}), Origin: BASE_URL, 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  });
  const nueva = r.headers.getSetCookie().find((c) => c.startsWith(`${SESSION_COOKIE}=`));
  return { status: r.status, cookie: nueva ? nueva.split(';')[0] : null };
}

async function main(): Promise<void> {
  const docente = await prisma.user.create({
    data: { email: `sesiones-${SUFIJO}@kodu.local`, name: 'Sesi Ones', emailVerifiedAt: new Date(), passwordHash: await hashPassword(CLAVE) },
    select: { id: true, email: true, name: true },
  });
  // Hay una sola cuenta de demo (índice único): se usa la existente si ya está.
  const demoExistente = await prisma.user.findFirst({ where: { isDemo: true }, select: { id: true, email: true, name: true } });
  const demo =
    demoExistente ??
    (await prisma.user.create({
      data: { email: `sesiones-demo-${SUFIJO}@kodu.local`, name: 'Demo', emailVerifiedAt: new Date(), isDemo: true },
      select: { id: true, email: true, name: true },
    }));

  try {
    // 1.
    const otraCompu = await cookieDe(docente);
    const estaCompu = await cookieDe(docente);
    assert.ok(await entra(otraCompu));
    await esperarUnSegundo();
    const cierre = await post('/api/cuenta/sesiones', estaCompu);
    assert.equal(cierre.status, 200);
    assert.ok(cierre.cookie, 'la sesión actual debería renovarse');
    assert.equal(await entra(otraCompu), false, 'la otra compu debería quedar afuera');
    assert.equal(await entra(estaCompu), false, 'la cookie vieja de esta compu también vence');
    assert.ok(await entra(cierre.cookie!), 'con la cookie renovada sigue adentro');
    console.log('✔ 1. cerrar las otras sesiones deja adentro sólo a esta');

    // 2.
    const celular = await cookieDe(docente);
    await esperarUnSegundo();
    const cambio = await post('/api/cuenta/contrasena', cierre.cookie, { actual: CLAVE, nueva: 'Clave.Nueva.2026' });
    assert.equal(cambio.status, 200);
    assert.equal(await entra(celular), false, 'cambiar la contraseña cierra las otras sesiones');
    assert.ok(cambio.cookie && (await entra(cambio.cookie)));
    console.log('✔ 2. cambiar la contraseña cierra las otras sesiones');

    // 3.
    const sigueAbierta = cambio.cookie!;
    await esperarUnSegundo();
    const enlace = await emitirTokenRecuperacion(docente.id);
    const reset = await post('/api/auth/restablecer', null, { token: enlace, password: 'Clave.Reset.2026' });
    assert.equal(reset.status, 200);
    assert.equal(await entra(sigueAbierta), false, 'restablecer cierra todas las sesiones');
    console.log('✔ 3. restablecer la contraseña cierra todas las sesiones');

    // 4.
    assert.equal((await post('/api/cuenta/sesiones', await cookieDe(demo, true))).status, 403);
    console.log('✔ 4. la demo no cierra sesiones');

    // 5.
    const navegador = await abrirNavegador();
    try {
      const contexto = await navegador.newContext();
      const [nombre, valor] = (await cookieDe(docente)).split('=');
      await contexto.addCookies([{ name: nombre, value: valor, url: BASE_URL }]);
      const page = await contexto.newPage();
      await page.goto(`${BASE_URL}/app/cuenta`);
      await page.locator('[data-sesiones] [data-cerrar-otras-sesiones]').click();
      await page.getByText('en los otros dispositivos te va a pedir que ingreses de nuevo').waitFor();
      await page.goto(`${BASE_URL}/app`);
      assert.match(page.url(), /\/app$/, 'quien cerró las otras sesiones sigue adentro');
    } finally {
      await navegador.close();
    }
    console.log('✔ 5. el botón de Mi cuenta avisa y deja adentro');

    // 6.
    const admin = await prisma.user.findFirstOrThrow({ where: { role: 'ADMIN', isDemo: false }, select: { id: true, email: true, name: true } });
    const comoAdmin = await cookieDe(admin, false, 'ADMIN');
    const delDocente = await cookieDe(docente);
    assert.equal((await post(`/api/admin/users/${docente.id}/sesiones`, delDocente)).status, 403);
    await esperarUnSegundo();
    assert.equal((await post(`/api/admin/users/${docente.id}/sesiones`, comoAdmin)).status, 200);
    assert.equal(await entra(delDocente), false, 'el docente queda afuera');
    assert.equal((await post(`/api/admin/users/${admin.id}/sesiones`, comoAdmin)).status, 422);
    assert.ok(await entra(comoAdmin), 'el admin sigue adentro');
    console.log('✔ 6. el admin cierra las sesiones de un docente desde su ficha');

    console.log('\n✔ e2e/cerrar-sesiones.ts: todos los escenarios pasaron');
  } finally {
    await prisma.passwordResetToken.deleteMany({ where: { userId: docente.id } });
    await prisma.user.deleteMany({ where: { id: { in: demoExistente ? [docente.id] : [docente.id, demo.id] } } });
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error('✖ e2e/cerrar-sesiones.ts falló:', error);
  process.exit(1);
});
