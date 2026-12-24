import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.ts';
import { abrirNavegador, BASE_URL } from './harness.ts';
import { MATERIAS, NIVELES } from '../src/lib/clasificacion.ts';

/**
 * Galería con muchos recursos: se muestran de a 24 y "Ver más" suma la
 * siguiente tanda; la búsqueda encuentra también los que todavía no se ven.
 *
 *  1. Con más de 24 publicados, se ven 24 y el botón dice cuántos quedan.
 *  2. "Ver más" suma otra tanda y pasa el foco a la primera tarjeta nueva.
 *  3. Buscar un recurso que estaba fuera de la primera tanda lo encuentra, y
 *     sin texto se vuelve a la primera tanda.
 *  4. Elegir materia y nivel deja sólo los que coinciden, y "Borrar filtros"
 *     vuelve a la primera tanda.
 *
 * Ejecutar: KODU_BASE_URL=http://localhost:4322 npx tsx e2e/galeria-ver-mas.ts
 */

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });
const SUFIJO = randomUUID().slice(0, 8);
const CANTIDAD = 60;

async function main(): Promise<void> {
  const autora = await prisma.user.create({
    data: { email: `galeria-mas-${SUFIJO}@kodu.local`, name: 'Gala Galería', emailVerifiedAt: new Date() },
  });
  // El más viejo queda último en el orden (a igual cantidad de likes, el más
  // reciente primero): es el que hay que encontrar buscando.
  const base = Date.now() - 60_000;
  for (let i = 0; i < CANTIDAD; i++) {
    await prisma.project.create({
      data: {
        userId: autora.id,
        title: i === 0 ? `Escondido ${SUFIJO}` : `Tanda ${SUFIJO} ${i}`,
        slug: `tanda-${SUFIJO}-${i}`,
        isInGallery: true,
        // El escondido es el único de su materia y su nivel entre los de esta prueba.
        subject: i === 0 ? MATERIAS.at(-1) : MATERIAS[0],
        level: i === 0 ? NIVELES.at(-1) : NIVELES[0],
        updatedAt: new Date(base - (CANTIDAD - i) * 1000 * (i === 0 ? 1000 : 1)),
      },
    });
  }
  const total = await prisma.project.count({ where: { isInGallery: true } });
  assert.ok(total > 48, `hacen falta más de 48 publicados (hay ${total})`);

  const navegador = await abrirNavegador();
  try {
    const page = await (await navegador.newContext()).newPage();
    await page.goto(`${BASE_URL}/gallery`);
    const visibles = () => page.locator('[data-comunidad]:not([hidden])').count();
    const verMas = page.locator('[data-ver-mas]');

    // 1.
    assert.equal(await visibles(), 24);
    assert.match((await verMas.textContent()) ?? '', new RegExp(`quedan ${Math.min(total, 400) - 24}`));
    console.log('✔ 1. se ven 24 y el botón dice cuántos quedan');

    // 2.
    await verMas.click();
    assert.equal(await visibles(), 48);
    const enfocada = await page.evaluate(() => {
      const visibles = [...document.querySelectorAll('[data-comunidad]:not([hidden])')];
      return visibles.indexOf(document.activeElement?.closest('[data-comunidad]') as Element);
    });
    assert.equal(enfocada, 24);
    console.log('✔ 2. "Ver más" suma 24 y enfoca la primera nueva');

    // 3.
    await page.locator('[data-buscar]').fill(`escondido ${SUFIJO}`);
    assert.equal(await visibles(), 1);
    assert.equal(await verMas.isHidden(), true);
    await page.locator('[data-buscar]').fill('');
    assert.equal(await visibles(), 24);
    console.log('✔ 3. la búsqueda encuentra lo que no se veía; sin texto vuelve a la primera tanda');

    // 4.
    await page.getByLabel('Filtrar por materia').selectOption(MATERIAS.at(-1)!);
    await page.getByLabel('Filtrar por nivel').selectOption(NIVELES.at(-1)!);
    const titulos = await page.locator('[data-comunidad]:not([hidden]) h3').allTextContents();
    assert.ok(titulos.some((t) => t.trim() === `Escondido ${SUFIJO}`));
    assert.ok(!titulos.some((t) => t.includes(`Tanda ${SUFIJO}`)));
    await page.getByLabel('Filtrar por materia').selectOption('');
    await page.getByLabel('Filtrar por nivel').selectOption('');
    assert.equal(await visibles(), 24);
    console.log('✔ 4. materia y nivel filtran, y sin elegir nada vuelve la primera tanda');

    console.log('\n✔ e2e/galeria-ver-mas.ts: todos los escenarios pasaron');
  } finally {
    await navegador.close();
    await prisma.project.deleteMany({ where: { userId: autora.id } });
    await prisma.user.delete({ where: { id: autora.id } });
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error('✖ e2e/galeria-ver-mas.ts falló:', error);
  process.exit(1);
});
