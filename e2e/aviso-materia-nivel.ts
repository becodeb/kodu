import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { chromium } from 'playwright';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.ts';
import { createSessionToken, SESSION_COOKIE } from '../src/lib/auth/session.ts';
import { abrirCompartir, BASE_URL } from './harness.ts';

/**
 * Recurso publicado sin materia o nivel: "Compartir" avisa, porque sin esos
 * datos los filtros de la galería no lo encuentran.
 *
 *  1. Publicado sin nivel: aparece el aviso "Elegí el nivel…".
 *  2. Al elegir el nivel, el aviso se va (y queda guardado).
 *  3. Un recurso privado sin materia ni nivel no muestra aviso.
 *
 * Ejecutar: KODU_BASE_URL=http://localhost:4322 npx tsx e2e/aviso-materia-nivel.ts
 */

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });
const SUFIJO = randomUUID().slice(0, 8);

async function main(): Promise<void> {
  const docente = await prisma.user.create({ data: { email: `aviso-mn-${SUFIJO}@kodu.local`, name: 'Ana Aviso', emailVerifiedAt: new Date() } });
  const publicado = await prisma.project.create({
    data: { userId: docente.id, title: 'Publicado sin nivel', slug: `pub-${SUFIJO}`, isInGallery: true, subject: 'Matemática' },
  });
  const privado = await prisma.project.create({ data: { userId: docente.id, title: 'Privado', slug: `priv-${SUFIJO}` } });
  const token = await createSessionToken({ id: docente.id, email: docente.email, name: docente.name, role: 'DOCENTE', aiAccessOverride: null, isDemo: false, organizationId: null });

  const navegador = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH ?? '/opt/pw-browsers/chromium' });
  try {
    const contexto = await navegador.newContext();
    const url = new URL(BASE_URL);
    await contexto.addCookies([{ name: SESSION_COOKIE, value: token, domain: url.hostname, path: '/', secure: true }]);
    const page = await contexto.newPage();
    const aviso = page.locator('[data-falta-materia-nivel]');

    // 1.
    await page.goto(`${BASE_URL}/app/project/${publicado.id}`);
    await abrirCompartir(page);
    await aviso.waitFor({ timeout: 15_000 });
    assert.match((await aviso.textContent()) ?? '', /Elegí el nivel/);
    console.log('✔ 1. publicado sin nivel: el editor avisa');

    // 2.
    await page.getByLabel('Nivel del recurso').selectOption('Secundaria');
    await aviso.waitFor({ state: 'detached', timeout: 5_000 });
    let guardado = '';
    for (let i = 0; i < 20 && guardado !== 'Secundaria'; i++) {
      await new Promise((r) => setTimeout(r, 300));
      guardado = (await prisma.project.findUniqueOrThrow({ where: { id: publicado.id }, select: { level: true } })).level ?? '';
    }
    assert.equal(guardado, 'Secundaria');
    console.log('✔ 2. al elegir el nivel el aviso se va y queda guardado');

    // 3.
    await page.goto(`${BASE_URL}/app/project/${privado.id}`);
    await abrirCompartir(page);
    assert.equal(await page.getByLabel('Nivel del recurso').count(), 0, 'sin publicar no se piden datos de la galería');
    assert.equal(await aviso.count(), 0);
    console.log('✔ 3. un recurso privado no muestra el aviso');

    console.log('\n✔ e2e/aviso-materia-nivel.ts: todos los escenarios pasaron');
  } finally {
    await navegador.close();
    await prisma.project.deleteMany({ where: { userId: docente.id } });
    await prisma.user.delete({ where: { id: docente.id } });
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error('✖ e2e/aviso-materia-nivel.ts falló:', error);
  process.exit(1);
});
