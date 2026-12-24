import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.ts';
import { hashPassword } from '../src/lib/auth/password.ts';
import { abrirNavegador, BASE_URL } from './harness.ts';

/**
 * "Hacer mi copia" en la galería sin sesión: el pedido no se pierde en el login.
 *
 *  1. Sin sesión, "Hacer mi copia" lleva a /login con next=/gallery?copiar=<id>, y
 *     el link "Registrate" conserva ese next.
 *  2. Al ingresar, vuelve a la galería, la copia se hace sola y se abre en el
 *     editor: una sola copia, del recurso elegido.
 *  3. Volver atrás desde el editor no hace una segunda copia.
 *
 * Ejecutar: KODU_BASE_URL=http://localhost:4322 npx tsx e2e/copiar-desde-galeria-sin-sesion.ts
 */

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });
const SUFIJO = randomUUID().slice(0, 8);
const CLAVE = 'Galeria.Copia.2026';
const TITULO = `Mapa de ríos ${SUFIJO}`;

async function main(): Promise<void> {
  const autora = await prisma.user.create({
    data: { email: `galeria-autora-${SUFIJO}@kodu.local`, name: 'Ana Autora', emailVerifiedAt: new Date() },
  });
  const visitante = await prisma.user.create({
    data: { email: `galeria-visita-${SUFIJO}@kodu.local`, name: 'Vera Visita', passwordHash: await hashPassword(CLAVE), emailVerifiedAt: new Date() },
  });
  const publicado = await prisma.project.create({
    data: {
      userId: autora.id,
      title: TITULO,
      slug: `mapa-${SUFIJO}`,
      isInGallery: true,
      currentHtml: '<!DOCTYPE html><html><body><h1>Ríos</h1></body></html>',
      screenshotUrl: '/demos/assets/celula-preview.webp',
    },
  });

  const navegador = await abrirNavegador();
  try {
    const page = await (await navegador.newContext()).newPage();

    // 1.
    await page.goto(`${BASE_URL}/gallery`);
    const tarjeta = page.locator('li', { has: page.getByRole('heading', { name: TITULO }) });
    const duplicar = tarjeta.getByRole('button', { name: 'Hacer mi copia' });
    await duplicar.scrollIntoViewIfNeeded();
    // Hidrata al verse (client:visible): antes de eso el clic no hace nada.
    await tarjeta.locator('astro-island:not([ssr])', { has: page.getByRole('button', { name: 'Hacer mi copia' }) }).waitFor({ state: 'attached' });
    await duplicar.click();
    await page.waitForURL(/\/login\?next=/);
    assert.equal(new URL(page.url()).searchParams.get('next'), `/gallery?copiar=${publicado.id}`);
    const registrate = await page.getByRole('link', { name: 'Registrate' }).getAttribute('href');
    assert.equal(registrate, `/register?next=${encodeURIComponent(`/gallery?copiar=${publicado.id}`)}`);
    console.log('✔ 1. sin sesión, copiar lleva al login sin perder el recurso elegido');

    // 2.
    await page.locator('#email').fill(visitante.email);
    await page.locator('#password').fill(CLAVE);
    await page.locator('button[type="submit"]').click();
    await page.waitForURL(/\/app\/project\/[0-9a-f-]+$/, { timeout: 20_000 });
    const copias = await prisma.project.findMany({ where: { userId: visitante.id } });
    assert.equal(copias.length, 1);
    assert.equal(copias[0].title, `${TITULO} (copia)`);
    assert.equal(page.url().split('/').pop(), copias[0].id);
    console.log('✔ 2. al ingresar, la copia se hace sola y se abre en el editor');

    // 3.
    await page.goBack();
    await page.waitForURL(/\/gallery/);
    assert.equal(new URL(page.url()).searchParams.get('copiar'), null);
    await page.waitForTimeout(1500);
    assert.equal(await prisma.project.count({ where: { userId: visitante.id } }), 1);
    console.log('✔ 3. volver atrás no hace otra copia');

    console.log('\n✔ e2e/copiar-desde-galeria-sin-sesion.ts: todos los escenarios pasaron');
  } finally {
    await navegador.close();
    await prisma.project.deleteMany({ where: { userId: { in: [autora.id, visitante.id] } } });
    await prisma.user.deleteMany({ where: { id: { in: [autora.id, visitante.id] } } });
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error('✖ e2e/copiar-desde-galeria-sin-sesion.ts falló:', error);
  process.exit(1);
});
