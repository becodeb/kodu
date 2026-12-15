import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.ts';
import { createSessionToken, SESSION_COOKIE } from '../src/lib/auth/session.ts';
import { BASE_URL } from './harness.ts';

/**
 * Contador de copias de un recurso de la galería.
 *
 *  1. Que otro docente lo copie suma una copia (sin tocar `updatedAt`).
 *  2. Que la autora copie lo suyo no suma.
 *  3. La galería y "Mis recursos" de la autora muestran las copias.
 *
 * Ejecutar: KODU_BASE_URL=http://localhost:4322 npx tsx e2e/contador-copias.ts
 */

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });
const SUFIJO = randomUUID().slice(0, 8);

async function cookieDe(user: { id: string; email: string; name: string }): Promise<string> {
  return `${SESSION_COOKIE}=${await createSessionToken({ id: user.id, email: user.email, name: user.name, role: 'DOCENTE', aiAccessOverride: null, isDemo: false, organizationId: null })}`;
}

async function main(): Promise<void> {
  const autora = await prisma.user.create({ data: { email: `copias-a-${SUFIJO}@kodu.local`, name: 'Ana Autora', emailVerifiedAt: new Date() } });
  const colega = await prisma.user.create({ data: { email: `copias-b-${SUFIJO}@kodu.local`, name: 'Clara Colega', emailVerifiedAt: new Date() } });
  const editado = new Date('2026-12-01T12:00:00Z');
  const recurso = await prisma.project.create({
    data: { userId: autora.id, title: `Quiz copiado ${SUFIJO}`, slug: `quiz-copias-${SUFIJO}`, isInGallery: true, currentHtml: '<p>hola</p>', updatedAt: editado },
  });
  const copiar = async (cookie: string) => {
    const res = await fetch(`${BASE_URL}/api/projects/${recurso.id}/duplicate`, {
      method: 'POST',
      headers: { Cookie: cookie, Origin: BASE_URL, 'Content-Type': 'application/json' },
    });
    assert.ok(res.ok, `copiar dio ${res.status}`);
  };
  const leer = () => prisma.project.findUniqueOrThrow({ where: { id: recurso.id }, select: { copias: true, updatedAt: true } });

  try {
    // 1.
    await copiar(await cookieDe(colega));
    let fila = await leer();
    assert.equal(fila.copias, 1);
    assert.equal(fila.updatedAt.toISOString(), editado.toISOString());
    console.log('✔ 1. la copia de una colega suma y no cambia la fecha de edición');

    // 2.
    const cookieAutora = await cookieDe(autora);
    await copiar(cookieAutora);
    fila = await leer();
    assert.equal(fila.copias, 1);
    console.log('✔ 2. copiar lo propio no suma');

    // 3.
    const galeria = await (await fetch(`${BASE_URL}/gallery`)).text();
    const tarjeta = galeria.slice(galeria.indexOf(`Quiz copiado ${SUFIJO}`));
    assert.match(tarjeta.slice(0, 4000), /data-copias/);
    const app = await (await fetch(`${BASE_URL}/app`, { headers: { Cookie: cookieAutora } })).text();
    assert.match(app, /Otros docentes lo copiaron 1 vez|1 copia\b/);
    console.log('✔ 3. la galería y Mis recursos muestran las copias');

    console.log('\n✔ e2e/contador-copias.ts: todos los escenarios pasaron');
  } finally {
    await prisma.project.deleteMany({ where: { userId: { in: [autora.id, colega.id] } } });
    await prisma.user.deleteMany({ where: { id: { in: [autora.id, colega.id] } } });
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error('✖ e2e/contador-copias.ts falló:', error);
  process.exit(1);
});
