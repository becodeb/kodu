import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { chromium } from 'playwright';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.ts';
import { createSessionToken, SESSION_COOKIE } from '../src/lib/auth/session.ts';
import { normalizarBusqueda } from '../src/lib/format/busqueda.ts';
import { BASE_URL } from './harness.ts';

/**
 * Los buscadores no dependen de los acentos.
 *
 *  1. `normalizarBusqueda` saca tildes y mayúsculas.
 *  2. En "Mis recursos", "celula" encuentra "La célula animal", "FRACCION"
 *     encuentra "Fracción equivalente" y "ríos" sigue encontrando "Mapa de ríos".
 *  3. En la galería, "celula" encuentra el ejemplo de la célula.
 *
 * Ejecutar: KODU_BASE_URL=http://localhost:4322 npx tsx e2e/busqueda-sin-tildes.ts
 */

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });
const SUFIJO = randomUUID().slice(0, 8);

async function main(): Promise<void> {
  // 1.
  assert.equal(normalizarBusqueda('  La CÉLULA Animal '), 'la celula animal');
  assert.equal(normalizarBusqueda('Lucía Núñez'), 'lucia nunez');
  console.log('✔ 1. normalizarBusqueda saca tildes y mayúsculas');

  const docente = await prisma.user.create({ data: { email: `busqueda-${SUFIJO}@kodu.local`, name: 'Bea Búsqueda', emailVerifiedAt: new Date() } });
  await prisma.project.create({ data: { userId: docente.id, title: 'La célula animal', slug: `celula-${SUFIJO}` } });
  await prisma.project.create({ data: { userId: docente.id, title: 'Fracción equivalente', slug: `fraccion-${SUFIJO}` } });
  await prisma.project.create({ data: { userId: docente.id, title: 'Mapa de ríos', slug: `rios-${SUFIJO}` } });
  // El buscador aparece desde los 5 recursos.
  await prisma.project.create({ data: { userId: docente.id, title: 'Sumas y restas', slug: `sumas-${SUFIJO}` } });
  await prisma.project.create({ data: { userId: docente.id, title: 'El sistema solar', slug: `solar-${SUFIJO}` } });
  const token = await createSessionToken({ id: docente.id, email: docente.email, name: docente.name, role: 'DOCENTE', aiAccessOverride: null, isDemo: false, organizationId: null });

  const navegador = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH ?? '/opt/pw-browsers/chromium' });
  try {
    const contexto = await navegador.newContext();
    const url = new URL(BASE_URL);
    await contexto.addCookies([{ name: SESSION_COOKIE, value: token, domain: url.hostname, path: '/', secure: url.protocol === 'https:' || url.hostname === 'localhost' }]);
    const page = await contexto.newPage();

    // 2.
    await page.goto(`${BASE_URL}/app`);
    const visibles = async () =>
      page.locator('[data-recurso]:not([hidden])').evaluateAll((els) => els.map((el) => (el.textContent ?? '').replace(/\s+/g, ' ')));
    await page.locator('[data-buscar]').fill('celula');
    let encontrados = await visibles();
    assert.equal(encontrados.length, 1, `"celula" debería dejar un solo recurso: ${JSON.stringify(encontrados)}`);
    assert.match(encontrados[0], /La célula animal/);
    await page.locator('[data-buscar]').fill('FRACCION');
    encontrados = await visibles();
    assert.equal(encontrados.length, 1);
    assert.match(encontrados[0], /Fracción equivalente/);
    await page.locator('[data-buscar]').fill('ríos');
    encontrados = await visibles();
    assert.equal(encontrados.length, 1);
    assert.match(encontrados[0], /Mapa de ríos/);
    console.log('✔ 2. Mis recursos encuentra con o sin tildes');

    // 3.
    await page.goto(`${BASE_URL}/gallery`);
    await page.locator('[data-buscar]').fill('celula');
    const enGaleria = await page
      .locator('[data-texto]:not([hidden])')
      .evaluateAll((els) => els.map((el) => (el.textContent ?? '').replace(/\s+/g, ' ')));
    assert.ok(enGaleria.length > 0, 'la galería debería encontrar algo con "celula"');
    assert.ok(enGaleria.every((t) => /c[ée]lula/i.test(t)), `todo lo visible habla de la célula: ${JSON.stringify(enGaleria)}`);
    console.log('✔ 3. la galería encuentra "célula" escribiendo "celula"');

    console.log('\n✔ e2e/busqueda-sin-tildes.ts: todos los escenarios pasaron');
  } finally {
    await navegador.close();
    await prisma.project.deleteMany({ where: { userId: docente.id } });
    await prisma.user.delete({ where: { id: docente.id } });
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error('✖ e2e/busqueda-sin-tildes.ts falló:', error);
  process.exit(1);
});
