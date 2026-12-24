import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.ts';
import { createSessionToken, SESSION_COOKIE } from '../src/lib/auth/session.ts';
import { abrirNavegador, BASE_URL } from './harness.ts';

/**
 * "Hacer una copia" de un recurso propio desde Mis recursos.
 *
 *  1. El dueño copia su recurso privado: 200, la copia es suya, privada, con
 *     el mismo HTML, materia y portada, y el título termina en "(copia)".
 *  2. Copiar la copia no apila "(copia) (copia)".
 *  3. Otro docente NO puede copiar ese recurso privado (404).
 *  4. En Mis recursos, el recurso destacado (el último editado) también tiene
 *     "Hacer una copia": al tocarlo se abre la copia en el editor.
 *
 * Ejecutar: KODU_BASE_URL=http://localhost:4322 npx tsx e2e/copiar-recurso-propio.ts
 */

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });
const SUFIJO = randomUUID().slice(0, 8);

async function cookieDe(user: { id: string; email: string; name: string }): Promise<string> {
  const token = await createSessionToken({ ...user, role: 'DOCENTE', aiAccessOverride: null, isDemo: false, organizationId: null });
  return `${SESSION_COOKIE}=${token}`;
}

async function copiar(id: string, cookie: string) {
  return fetch(`${BASE_URL}/api/projects/${id}/duplicate`, { method: 'POST', headers: { Cookie: cookie, Origin: BASE_URL, 'Content-Type': 'application/json' }, redirect: 'manual' });
}

async function main(): Promise<void> {
  const duena = await prisma.user.create({
    data: { email: `copia-${SUFIJO}@kodu.local`, name: 'Dora Dueña', emailVerifiedAt: new Date() },
    select: { id: true, email: true, name: true },
  });
  const otra = await prisma.user.create({
    data: { email: `copia-otra-${SUFIJO}@kodu.local`, name: 'Olga Otra', emailVerifiedAt: new Date() },
    select: { id: true, email: true, name: true },
  });
  const original = await prisma.project.create({
    data: {
      userId: duena.id,
      title: 'Fracciones para 3.º A',
      subject: 'matematica',
      slug: `fracciones-${SUFIJO}`,
      currentHtml: '<!DOCTYPE html><html><body><h1>Fracciones</h1></body></html>',
      screenshotUrl: '/demos/assets/celula-preview.webp',
    },
  });

  try {
    const cookie = await cookieDe(duena);

    // 1.
    const r = await copiar(original.id, cookie);
    assert.equal(r.status, 200, await r.clone().text());
    const { project } = (await r.json()) as { project: { id: string } };
    const copia = await prisma.project.findUniqueOrThrow({ where: { id: project.id } });
    assert.equal(copia.userId, duena.id);
    assert.equal(copia.isInGallery, false);
    assert.equal(copia.title, 'Fracciones para 3.º A (copia)');
    assert.equal(copia.currentHtml, original.currentHtml);
    assert.equal(copia.subject, 'matematica');
    assert.equal(copia.screenshotUrl, original.screenshotUrl);
    assert.notEqual(copia.slug, original.slug);
    console.log('✔ 1. el dueño copia su recurso privado');

    // 2.
    const r2 = await copiar(copia.id, cookie);
    assert.equal(r2.status, 200);
    const { project: p2 } = (await r2.json()) as { project: { id: string; title: string } };
    assert.equal(p2.title, 'Fracciones para 3.º A (copia)');
    console.log('✔ 2. copiar la copia no apila "(copia)"');

    // 3.
    assert.equal((await copiar(original.id, await cookieDe(otra))).status, 404);
    console.log('✔ 3. otro docente no copia un recurso privado ajeno');

    // 4.
    const navegador = await abrirNavegador();
    try {
      const contexto = await navegador.newContext();
      const [nombre, valor] = cookie.split('=');
      await contexto.addCookies([{ name: nombre, value: valor, url: BASE_URL }]);
      const page = await contexto.newPage();
      await page.goto(`${BASE_URL}/app`);
      // Las tarjetas de abajo hidratan al verse (client:visible): sólo
      // esperamos la isla del destacado.
      await page.locator('[data-destacado] astro-island:not([ssr])').waitFor({ state: 'attached' });
      await page.locator('[data-destacado]').getByRole('button', { name: /^Opciones de/ }).click();
      await page.getByRole('menuitem', { name: 'Hacer una copia' }).click();
      await page.waitForURL(/\/app\/project\/[0-9a-f-]+$/);
      const idNuevo = page.url().split('/').pop()!;
      assert.ok(![original.id, copia.id, p2.id].includes(idNuevo));
      assert.equal(await prisma.project.count({ where: { userId: duena.id } }), 4);
    } finally {
      await navegador.close();
    }
    console.log('✔ 4. el recurso destacado de Mis recursos también se copia');

    console.log('\n✔ e2e/copiar-recurso-propio.ts: todos los escenarios pasaron');
  } finally {
    await prisma.project.deleteMany({ where: { userId: { in: [duena.id, otra.id] } } });
    await prisma.user.deleteMany({ where: { id: { in: [duena.id, otra.id] } } });
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error('✖ e2e/copiar-recurso-propio.ts falló:', error);
  process.exit(1);
});
