import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.ts';
import { createSessionToken, SESSION_COOKIE } from '../src/lib/auth/session.ts';
import { BASE_URL } from './harness.ts';

/**
 * "Lo que más circula" en el resumen de /admin.
 *
 *  1. El recurso con más visitas aparece primero, con visitas y copias.
 *  2. Un recurso sin visitas ni copias no aparece.
 *
 * Ejecutar: KODU_BASE_URL=http://localhost:4322 npx tsx e2e/admin-mas-circulan.ts
 */

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });
const SUFIJO = randomUUID().slice(0, 8);

async function main(): Promise<void> {
  const admin = await prisma.user.findFirstOrThrow({ where: { role: 'ADMIN' } });
  const docente = await prisma.user.create({ data: { email: `circula-${SUFIJO}@kodu.local`, name: 'Cira Circula', emailVerifiedAt: new Date() } });
  // Más que cualquier otro de la base, para que quede primero.
  const maximo = (await prisma.project.aggregate({ _max: { visitas: true } }))._max.visitas ?? 0;
  await prisma.project.create({ data: { userId: docente.id, title: `Estrella ${SUFIJO}`, slug: `estrella-${SUFIJO}`, visitas: maximo + 1000, copias: 2 } });
  await prisma.project.create({ data: { userId: docente.id, title: `Quieto ${SUFIJO}`, slug: `quieto-${SUFIJO}` } });
  const cookie = `${SESSION_COOKIE}=${await createSessionToken({ id: admin.id, email: admin.email, name: admin.name, role: admin.role, aiAccessOverride: null, isDemo: false, organizationId: admin.organizationId })}`;

  try {
    const html = await (await fetch(`${BASE_URL}/admin`, { headers: { Cookie: cookie } })).text();
    const desde = html.indexOf('data-mas-circulan');
    assert.ok(desde > -1, 'falta la tarjeta');
    const tarjeta = html.slice(desde, html.indexOf('</ol>', desde));
    const primero = tarjeta.indexOf('<li');
    const segundo = tarjeta.indexOf('<li', primero + 1);
    const posicion = tarjeta.indexOf(`Estrella ${SUFIJO}`);
    assert.ok(posicion > primero && (segundo === -1 || posicion < segundo), 'debería ser el primero');
    assert.match(tarjeta, new RegExp(`${(maximo + 1000).toLocaleString('es-AR').replace('.', '\\.')} visitas · 2 copias`));
    console.log('✔ 1. el más visitado aparece primero, con visitas y copias');
    assert.doesNotMatch(tarjeta, new RegExp(`Quieto ${SUFIJO}`));
    console.log('✔ 2. un recurso sin visitas ni copias no aparece');
    console.log('\n✔ e2e/admin-mas-circulan.ts: todos los escenarios pasaron');
  } finally {
    await prisma.project.deleteMany({ where: { userId: docente.id } });
    await prisma.user.delete({ where: { id: docente.id } });
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error('✖ e2e/admin-mas-circulan.ts falló:', error);
  process.exit(1);
});
