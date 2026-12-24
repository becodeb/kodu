import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.ts';
import { createSessionToken, SESSION_COOKIE } from '../src/lib/auth/session.ts';
import { BASE_URL } from './harness.ts';

/**
 * "¿Qué tema sigue?" en Mis recursos.
 *
 *  1. Con un solo recurso aparece el formulario para crear el siguiente.
 *  2. Con dos o más recursos no aparece (ya está la lista).
 *
 * Ejecutar: KODU_BASE_URL=http://localhost:4322 npx tsx e2e/proximo-recurso.ts
 */

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });
const SUFIJO = randomUUID().slice(0, 8);

async function main(): Promise<void> {
  const docente = await prisma.user.create({ data: { email: `proximo-${SUFIJO}@kodu.local`, name: 'Pablo Próximo', emailVerifiedAt: new Date() } });
  const cookie = `${SESSION_COOKIE}=${await createSessionToken({ id: docente.id, email: docente.email, name: docente.name, role: 'DOCENTE', aiAccessOverride: null, isDemo: false, organizationId: null })}`;
  const app = async () => (await fetch(`${BASE_URL}/app`, { headers: { Cookie: cookie } })).text();
  const seccion = (html: string) => {
    const desde = html.indexOf('data-proximo-recurso');
    return desde === -1 ? null : html.slice(desde, html.indexOf('</section>', desde));
  };

  try {
    // 1.
    await prisma.project.create({ data: { userId: docente.id, title: 'Mapa de ríos', slug: `rios-${SUFIJO}`, currentHtml: '<h1>Ríos</h1>' } });
    const parte = seccion(await app());
    assert.ok(parte, 'con un recurso debería aparecer la sección');
    assert.match(parte!, /¿Qué tema sigue\?/);
    assert.match(parte!, /Crear mi recurso/);
    console.log('✔ 1. con un recurso, aparece el formulario para el siguiente');

    // 2.
    await prisma.project.create({ data: { userId: docente.id, title: 'Otro', slug: `otro-${SUFIJO}` } });
    assert.equal(seccion(await app()), null);
    console.log('✔ 2. con dos recursos no aparece');

    console.log('\n✔ e2e/proximo-recurso.ts: todos los escenarios pasaron');
  } finally {
    await prisma.project.deleteMany({ where: { userId: docente.id } });
    await prisma.user.delete({ where: { id: docente.id } });
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error('✖ e2e/proximo-recurso.ts falló:', error);
  process.exit(1);
});
