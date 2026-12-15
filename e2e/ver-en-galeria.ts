import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.ts';
import { createSessionToken, SESSION_COOKIE } from '../src/lib/auth/session.ts';
import { abrirNavegador, BASE_URL } from './harness.ts';

/**
 * "Ver en la galería" desde el editor.
 *
 *  1. Un recurso publicado muestra el link (a /gallery?orden=nuevos#recurso-<slug>);
 *     uno privado, no.
 *  2. La galería con ?orden=nuevos aplica "Más nuevos" y marca la tarjeta del hash.
 *  3. Si la tarjeta del hash está más allá de la primera tanda, se abren
 *     tandas hasta mostrarla.
 *
 * Ejecutar: KODU_BASE_URL=http://localhost:4322 npx tsx e2e/ver-en-galeria.ts
 */

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });
const SUFIJO = randomUUID().slice(0, 8);

async function main(): Promise<void> {
  const docente = await prisma.user.create({
    data: { email: `ver-galeria-${SUFIJO}@kodu.local`, name: 'Vera Galería', emailVerifiedAt: new Date() },
    select: { id: true, email: true, name: true },
  });
  const publicado = await prisma.project.create({
    data: { userId: docente.id, title: `Publicado ${SUFIJO}`, slug: `publicado-${SUFIJO}`, isInGallery: true, subject: 'Matemática', level: 'Primaria' },
  });
  const privado = await prisma.project.create({ data: { userId: docente.id, title: `Privado ${SUFIJO}`, slug: `privado-${SUFIJO}` } });
  // Para el 3: más de una tanda, con el más viejo de todos al final del orden por defecto.
  const viejo = await prisma.project.create({
    data: { userId: docente.id, title: `Viejo ${SUFIJO}`, slug: `viejo-${SUFIJO}`, isInGallery: true, updatedAt: new Date(Date.UTC(2000, 0, 1)) },
  });
  for (let i = 0; i < 30; i++) {
    await prisma.project.create({ data: { userId: docente.id, title: `Relleno ${SUFIJO} ${i}`, slug: `relleno-${SUFIJO}-${i}`, isInGallery: true } });
  }

  const token = await createSessionToken({ ...docente, role: 'DOCENTE', aiAccessOverride: null, isDemo: false, organizationId: null });
  const navegador = await abrirNavegador();
  try {
    const contexto = await navegador.newContext({ viewport: { width: 1280, height: 800 } });
    await contexto.addCookies([{ name: SESSION_COOKIE, value: token, url: BASE_URL }]);
    const page = await contexto.newPage();

    // 1.
    await page.goto(`${BASE_URL}/app/project/${publicado.id}`);
    const link = page.locator('[data-ver-en-galeria]');
    await link.waitFor({ timeout: 20_000 });
    assert.equal(await link.getAttribute('href'), `/gallery?orden=nuevos#recurso-${publicado.slug}`);
    await page.goto(`${BASE_URL}/app/project/${privado.id}`);
    await page.getByLabel('Título del recurso').waitFor();
    assert.equal(await page.locator('[data-ver-en-galeria]').count(), 0);
    console.log('✔ 1. el link aparece sólo en un recurso publicado');

    // 2.
    await page.goto(`${BASE_URL}/gallery?orden=nuevos#recurso-${publicado.slug}`);
    assert.equal(await page.locator('[data-orden="nuevos"]').getAttribute('aria-pressed'), 'true');
    const tarjeta = page.locator(`#recurso-${publicado.slug}`);
    await tarjeta.waitFor({ state: 'visible' });
    assert.equal(await tarjeta.getAttribute('data-resaltado'), '');
    console.log('✔ 2. la galería aplica "Más nuevos" y marca la tarjeta');

    // 3.
    await page.goto(`${BASE_URL}/gallery#recurso-${viejo.slug}`);
    const lejana = page.locator(`#recurso-${viejo.slug}`);
    await lejana.waitFor({ state: 'visible' });
    assert.ok((await page.locator('[data-comunidad]:not([hidden])').count()) > 24, 'tuvo que abrir más de una tanda');
    assert.ok(await lejana.isVisible());
    console.log('✔ 3. si está más allá de la primera tanda, se abren tandas hasta mostrarla');

    console.log('\n✔ e2e/ver-en-galeria.ts: todos los escenarios pasaron');
  } finally {
    await navegador.close();
    await prisma.project.deleteMany({ where: { userId: docente.id } });
    await prisma.user.delete({ where: { id: docente.id } });
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error('✖ e2e/ver-en-galeria.ts falló:', error);
  process.exit(1);
});
