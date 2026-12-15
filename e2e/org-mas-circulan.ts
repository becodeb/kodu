import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.ts';
import { createSessionToken, SESSION_COOKIE } from '../src/lib/auth/session.ts';
import { BASE_URL } from './harness.ts';

/**
 * "Lo que más circula" en el panel de una institución (/org).
 *
 *  1. Muestra lo publicado en la galería por sus docentes, con visitas y copias.
 *  2. No muestra lo privado de sus docentes, aunque tenga visitas.
 *  3. No muestra recursos de docentes de otra institución.
 *
 * Ejecutar: KODU_BASE_URL=http://localhost:4322 npx tsx e2e/org-mas-circulan.ts
 */

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });
const SUFIJO = randomUUID().slice(0, 8);

async function main(): Promise<void> {
  const escuela = await prisma.organization.create({ data: { name: `Escuela ${SUFIJO}`, kind: 'CAMPUS' } });
  const otra = await prisma.organization.create({ data: { name: `Otra ${SUFIJO}`, kind: 'CAMPUS' } });
  const admin = await prisma.user.create({ data: { email: `org-adm-${SUFIJO}@kodu.local`, name: 'Ada Admin', emailVerifiedAt: new Date(), organizationId: escuela.id } });
  await prisma.organizationAdmin.create({ data: { userId: admin.id, organizationId: escuela.id } });
  const docente = await prisma.user.create({ data: { email: `org-doc-${SUFIJO}@kodu.local`, name: 'Dora Docente', emailVerifiedAt: new Date(), organizationId: escuela.id } });
  const ajeno = await prisma.user.create({ data: { email: `org-aje-${SUFIJO}@kodu.local`, name: 'Ajeno', emailVerifiedAt: new Date(), organizationId: otra.id } });
  await prisma.project.create({ data: { userId: docente.id, title: `Publicado ${SUFIJO}`, slug: `pub-${SUFIJO}`, isInGallery: true, visitas: 40, copias: 3 } });
  await prisma.project.create({ data: { userId: docente.id, title: `Privado ${SUFIJO}`, slug: `priv-${SUFIJO}`, visitas: 99 } });
  await prisma.project.create({ data: { userId: ajeno.id, title: `Ajeno ${SUFIJO}`, slug: `aje-${SUFIJO}`, isInGallery: true, visitas: 500 } });
  const cookie = `${SESSION_COOKIE}=${await createSessionToken({ id: admin.id, email: admin.email, name: admin.name, role: 'DOCENTE', aiAccessOverride: null, isDemo: false, organizationId: escuela.id })}`;

  try {
    const res = await fetch(`${BASE_URL}/org`, { headers: { Cookie: cookie }, redirect: 'manual' });
    assert.equal(res.status, 200);
    const html = await res.text();
    const desde = html.indexOf('data-mas-circulan');
    assert.ok(desde > -1, 'falta la sección');
    const seccion = html.slice(desde, html.indexOf('</section>', desde));
    assert.match(seccion, new RegExp(`Publicado ${SUFIJO}`));
    assert.match(seccion, /Dora Docente · 40 visitas · 3 copias/);
    console.log('✔ 1. muestra lo publicado por sus docentes, con visitas y copias');
    assert.doesNotMatch(seccion, new RegExp(`Privado ${SUFIJO}`));
    console.log('✔ 2. no muestra lo privado');
    assert.doesNotMatch(seccion, new RegExp(`Ajeno ${SUFIJO}`));
    console.log('✔ 3. no muestra lo de otra institución');
    console.log('\n✔ e2e/org-mas-circulan.ts: todos los escenarios pasaron');
  } finally {
    await prisma.project.deleteMany({ where: { userId: { in: [docente.id, ajeno.id] } } });
    await prisma.organizationAdmin.deleteMany({ where: { userId: admin.id } });
    await prisma.user.deleteMany({ where: { id: { in: [admin.id, docente.id, ajeno.id] } } });
    await prisma.organization.deleteMany({ where: { id: { in: [escuela.id, otra.id] } } });
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error('✖ e2e/org-mas-circulan.ts falló:', error);
  process.exit(1);
});
