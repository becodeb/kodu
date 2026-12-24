import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.ts';
import { createSessionToken, SESSION_COOKIE } from '../src/lib/auth/session.ts';
import { abrirNavegador, BASE_URL } from './harness.ts';

/**
 * "Precios" lleva a cada uno a lo suyo.
 *
 *  1. Para un docente con cuenta personal, el link de la barra va a
 *     /precios#docentes y abre esa pestaña.
 *  2. Sin sesión, va a /precios (instituciones primero).
 *  3. Cambiar de pestaña actualiza la dirección (#docentes o nada).
 *
 * Ejecutar: KODU_BASE_URL=http://localhost:4322 npx tsx e2e/precios-docentes.ts
 */

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });
const SUFIJO = randomUUID().slice(0, 8);

async function main(): Promise<void> {
  const docente = await prisma.user.create({ data: { email: `precios-${SUFIJO}@kodu.local`, name: 'Pía Precios', emailVerifiedAt: new Date() } });
  const token = await createSessionToken({ id: docente.id, email: docente.email, name: docente.name, role: 'DOCENTE', aiAccessOverride: null, isDemo: false, organizationId: null });
  const navegador = await abrirNavegador();
  try {
    // 1.
    const conSesion = await navegador.newContext({ viewport: { width: 1280, height: 800 } });
    await conSesion.addCookies([{ name: SESSION_COOKIE, value: token, url: BASE_URL }]);
    const page = await conSesion.newPage();
    await page.goto(`${BASE_URL}/app`);
    // Con sesión, "Precios" vive en el menú de la cuenta (barra lateral).
    await page.locator('aside [data-menu] summary').click();
    const link = page.locator('aside [data-menu] a', { hasText: 'Precios' });
    assert.equal(await link.getAttribute('href'), '/precios#docentes');
    await link.click();
    await page.waitForURL(/\/precios#docentes$/);
    await page.waitForFunction(() => !document.getElementById('panel-docentes')?.classList.contains('hidden'));
    assert.equal(await page.locator('#tab-docentes').getAttribute('aria-selected'), 'true');
    console.log('✔ 1. el docente entra directo a la pestaña de docentes');

    // 3.
    await page.locator('#tab-instituciones').click();
    assert.equal(new URL(page.url()).hash, '');
    await page.locator('#tab-docentes').click();
    assert.equal(new URL(page.url()).hash, '#docentes');
    console.log('✔ 3. la pestaña queda en la dirección');

    // 2.
    const sinSesion = await (await navegador.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
    await sinSesion.goto(`${BASE_URL}/gallery`);
    assert.equal(await sinSesion.locator('a.kodu-nav-link', { hasText: 'Precios' }).getAttribute('href'), '/precios');
    console.log('✔ 2. sin sesión, /precios');

    console.log('\n✔ e2e/precios-docentes.ts: todos los escenarios pasaron');
  } finally {
    await navegador.close();
    await prisma.user.delete({ where: { id: docente.id } });
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error('✖ e2e/precios-docentes.ts falló:', error);
  process.exit(1);
});
