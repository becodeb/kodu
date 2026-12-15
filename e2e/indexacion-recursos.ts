import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.ts';
import { BASE_URL } from './harness.ts';

/**
 * Qué pueden indexar los buscadores de los recursos.
 *
 *  1. Un recurso privado compartido por link responde con X-Robots-Tag: noindex.
 *  2. Uno publicado en la galería no lo lleva.
 *  3. La descarga siempre lleva noindex, y robots.txt la excluye.
 *
 * Ejecutar: KODU_BASE_URL=http://localhost:4322 npx tsx e2e/indexacion-recursos.ts
 */

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });
const SUFIJO = randomUUID().slice(0, 8);

async function main(): Promise<void> {
  const autora = await prisma.user.create({ data: { email: `indexa-${SUFIJO}@kodu.local`, name: 'Inés Index', emailVerifiedAt: new Date() } });
  await prisma.project.create({ data: { userId: autora.id, title: 'Privado', slug: `privado-${SUFIJO}` } });
  await prisma.project.create({ data: { userId: autora.id, title: 'Publicado', slug: `publicado-${SUFIJO}`, isInGallery: true } });
  try {
    const privado = await fetch(`${BASE_URL}/p/privado-${SUFIJO}`);
    assert.equal(privado.status, 200);
    assert.equal(privado.headers.get('x-robots-tag'), 'noindex');
    console.log('✔ 1. el recurso privado no se indexa');

    const publicado = await fetch(`${BASE_URL}/p/publicado-${SUFIJO}`);
    assert.equal(publicado.status, 200);
    assert.equal(publicado.headers.get('x-robots-tag'), null);
    console.log('✔ 2. el publicado en la galería sí');

    const descarga = await fetch(`${BASE_URL}/p/publicado-${SUFIJO}/descargar`);
    assert.equal(descarga.status, 200);
    assert.equal(descarga.headers.get('x-robots-tag'), 'noindex');
    assert.match(await (await fetch(`${BASE_URL}/robots.txt`)).text(), /^Disallow: \/p\/\*\/descargar$/m);
    console.log('✔ 3. la descarga no se indexa y robots.txt la excluye');

    console.log('\n✔ e2e/indexacion-recursos.ts: todos los escenarios pasaron');
  } finally {
    await prisma.project.deleteMany({ where: { userId: autora.id } });
    await prisma.user.delete({ where: { id: autora.id } });
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error('✖ e2e/indexacion-recursos.ts falló:', error);
  process.exit(1);
});
