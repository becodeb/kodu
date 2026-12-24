import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import type { Page } from 'playwright';
import { PrismaClient } from '../src/generated/prisma/client.ts';
import { createSessionToken, SESSION_COOKIE } from '../src/lib/auth/session.ts';
import { abrirNavegador, BASE_URL } from './harness.ts';

/**
 * "Deshacer" después de borrar un recurso en Mis recursos.
 *
 *  1. Al borrar la tarjeta desaparece (también su copia en la
 *     grilla) y aparece "Borraste … · Deshacer"; deshacer la devuelve y el
 *     recurso sigue en la base pasado el plazo.
 *  2. Si nadie deshace, al vencer el plazo se borra y la página se recarga.
 *  3. Si el docente se va de la página con el aviso a la vista, se borra igual.
 *  4. Dos borrados seguidos: el primero se confirma al arrancar el segundo y
 *     ninguno queda a medias.
 *  5. En "Mis ideas" del Taller el mismo gesto deshace el borrado de una charla.
 *
 * Ejecutar: KODU_BASE_URL=http://localhost:4322 npx tsx e2e/deshacer-borrado.ts
 */

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });
const SUFIJO = randomUUID().slice(0, 8);

async function borrarDesde(page: Page, tarjeta: string): Promise<void> {
  const boton = page.locator(`${tarjeta} button[aria-label^="Opciones de"]`);
  await boton.scrollIntoViewIfNeeded();
  await page.locator(`${tarjeta} astro-island:not([ssr])`).first().waitFor({ state: 'attached' });
  await boton.click();
  await page.getByRole('menuitem', { name: 'Borrar' }).click();
}

async function main(): Promise<void> {
  const docente = await prisma.user.create({
    data: { email: `deshacer-${SUFIJO}@kodu.local`, name: 'Delia Deshace', emailVerifiedAt: new Date() },
    select: { id: true, email: true, name: true },
  });
  const crear = (titulo: string, minutos: number) =>
    prisma.project.create({
      data: {
        userId: docente.id,
        title: titulo,
        slug: `deshacer-${randomUUID().slice(0, 8)}`,
        currentHtml: '<!DOCTYPE html><html><body>Hola</body></html>',
        updatedAt: new Date(Date.now() - minutos * 60_000),
      },
    });
  const a = await crear('Recurso A', 1);
  const b = await crear('Recurso B', 2);
  const c = await crear('Recurso C', 3);
  const d = await crear('Recurso D', 4);
  // El Taller pide créditos para entrar.
  await prisma.creditLedgerEntry.create({ data: { userId: docente.id, delta: 100, kind: 'ADJUSTMENT' } });
  const idea = await prisma.ideaSession.create({ data: { userId: docente.id, mode: 'TOPIC', title: 'Idea para deshacer' } });

  const token = await createSessionToken({ ...docente, role: 'DOCENTE', aiAccessOverride: null, isDemo: false, organizationId: null });
  const navegador = await abrirNavegador();
  try {
    const contexto = await navegador.newContext();
    await contexto.addCookies([{ name: SESSION_COOKIE, value: token, url: BASE_URL }]);
    const page = await contexto.newPage();
    await page.goto(`${BASE_URL}/app`);

    // 1.
    await borrarDesde(page, '[data-destacado]');
    const aviso = page.locator('[data-aviso-borrado]');
    await aviso.waitFor();
    assert.match(await aviso.innerText(), /Borraste\s+Recurso A/);
    assert.equal(await page.locator(`[data-recurso-id="${a.id}"]:visible`).count(), 0);
    await page.locator('[data-deshacer-borrado]').click();
    await aviso.waitFor({ state: 'detached' });
    await page.locator(`[data-destacado] [data-recurso-id="${a.id}"]`).waitFor({ state: 'visible' });
    await page.waitForTimeout(7_000);
    assert.ok(await prisma.project.findUnique({ where: { id: a.id } }), 'deshacer no debería borrar');
    console.log('✔ 1. deshacer devuelve la tarjeta y no borra');

    // 2.
    await borrarDesde(page, '[data-destacado]');
    await aviso.waitFor();
    await page.waitForEvent('load', { timeout: 15_000 });
    assert.equal(await prisma.project.findUnique({ where: { id: a.id } }), null);
    assert.equal(await page.getByText('Recurso A', { exact: true }).count(), 0);
    console.log('✔ 2. sin deshacer, se borra al vencer el plazo');

    // 3.
    await borrarDesde(page, '[data-destacado]');
    await aviso.waitFor();
    await page.goto(`${BASE_URL}/app/plan`);
    await page.waitForTimeout(1_000);
    assert.equal(await prisma.project.findUnique({ where: { id: b.id } }), null, 'irse de la página debería borrar');
    console.log('✔ 3. irse de la página con el aviso a la vista borra igual');

    // 4.
    await page.goto(`${BASE_URL}/app`);
    await borrarDesde(page, '[data-destacado]');
    await aviso.waitFor();
    await borrarDesde(page, `li[data-recurso-id="${d.id}"]`);
    await page.waitForTimeout(1_500);
    assert.equal(await prisma.project.findUnique({ where: { id: c.id } }), null, 'el primero se confirma al arrancar el segundo');
    assert.equal(await page.locator('[data-aviso-borrado]').count(), 1);
    await page.waitForEvent('load', { timeout: 15_000 });
    assert.equal(await prisma.project.findUnique({ where: { id: d.id } }), null);
    console.log('✔ 4. dos borrados seguidos no dejan nada a medias');

    // 5.
    await page.goto(`${BASE_URL}/app/taller`);
    await borrarDesde(page, `li[data-recurso-id="${idea.id}"]`);
    await aviso.waitFor();
    await page.locator('[data-deshacer-borrado]').click();
    await page.locator(`li[data-recurso-id="${idea.id}"]`).waitFor({ state: 'visible' });
    await page.waitForTimeout(7_000);
    assert.ok(await prisma.ideaSession.findUnique({ where: { id: idea.id } }));
    console.log('✔ 5. en Mis ideas también se deshace');

    console.log('\n✔ e2e/deshacer-borrado.ts: todos los escenarios pasaron');
  } finally {
    await navegador.close();
    await prisma.project.deleteMany({ where: { userId: docente.id } });
    await prisma.user.delete({ where: { id: docente.id } });
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error('✖ e2e/deshacer-borrado.ts falló:', error);
  process.exit(1);
});
