import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { chromium } from 'playwright';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.ts';
import { createSessionToken, SESSION_COOKIE } from '../src/lib/auth/session.ts';
import { BASE_URL } from './harness.ts';

/**
 * Ordenar "Todos tus recursos".
 *
 *  1. Por defecto: últimos editados, con el más reciente en el destacado.
 *  2. "Más visitados": primero el de más visitas, y el destacado se oculta
 *     para que la lista muestre todos.
 *  3. "Nombre (A–Z)": orden alfabético sin importar tildes ni mayúsculas.
 *  4. Volver a "Últimos editados" restaura el orden y el destacado.
 *  5. El orden elegido se recuerda al volver a entrar (en este navegador), y
 *     elegir "Últimos editados" lo olvida.
 *
 * Ejecutar: KODU_BASE_URL=http://localhost:4322 npx tsx e2e/ordenar-mis-recursos.ts
 */

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });
const SUFIJO = randomUUID().slice(0, 8);

async function main(): Promise<void> {
  const docente = await prisma.user.create({ data: { email: `orden-${SUFIJO}@kodu.local`, name: 'Olga Orden', emailVerifiedAt: new Date() } });
  // updatedAt crece con el índice: el último es el más reciente.
  const datos = [
    ['Zoología básica', 3],
    ['árboles nativos', 40],
    ['Bicicletas y palancas', 0],
    ['Mapa de ríos', 12],
    ['Ecuaciones', 7],
  ] as const;
  for (const [i, [title, visitas]] of datos.entries()) {
    await prisma.project.create({
      data: { userId: docente.id, title, slug: `orden-${i}-${SUFIJO}`, visitas, updatedAt: new Date(Date.UTC(2026, 11, 1 + i)) },
    });
  }
  const token = await createSessionToken({ id: docente.id, email: docente.email, name: docente.name, role: 'DOCENTE', aiAccessOverride: null, isDemo: false, organizationId: null });

  const navegador = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH ?? '/opt/pw-browsers/chromium' });
  try {
    const contexto = await navegador.newContext();
    await contexto.addCookies([{ name: SESSION_COOKIE, value: token, domain: new URL(BASE_URL).hostname, path: '/', secure: true }]);
    const page = await contexto.newPage();
    await page.goto(`${BASE_URL}/app`);
    const lista = () =>
      page.locator('[data-grilla] [data-recurso]:not([hidden])').evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.titulo));
    const destacadoVisible = () => page.locator('[data-destacado]').isVisible();
    const ordenar = (valor: string) => page.locator('[data-orden-recursos]').selectOption(valor);

    // 1.
    assert.deepEqual(await lista(), ['Mapa de ríos', 'Bicicletas y palancas', 'árboles nativos', 'Zoología básica']);
    assert.equal(await destacadoVisible(), true);
    console.log('✔ 1. por defecto, últimos editados con destacado');

    // 2.
    await ordenar('visitas');
    assert.deepEqual(await lista(), ['árboles nativos', 'Mapa de ríos', 'Ecuaciones', 'Zoología básica', 'Bicicletas y palancas']);
    assert.equal(await destacadoVisible(), false);
    console.log('✔ 2. más visitados primero, sin destacado');

    // 3.
    await ordenar('nombre');
    assert.deepEqual(await lista(), ['árboles nativos', 'Bicicletas y palancas', 'Ecuaciones', 'Mapa de ríos', 'Zoología básica']);
    console.log('✔ 3. nombre A–Z sin importar tildes ni mayúsculas');

    // 4.
    await ordenar('recientes');
    assert.deepEqual(await lista(), ['Mapa de ríos', 'Bicicletas y palancas', 'árboles nativos', 'Zoología básica']);
    assert.equal(await destacadoVisible(), true);
    console.log('✔ 4. volver a últimos editados restaura todo');

    // 5.
    await ordenar('nombre');
    await page.reload();
    assert.equal(await page.locator('[data-orden-recursos]').inputValue(), 'nombre');
    assert.deepEqual(await lista(), ['árboles nativos', 'Bicicletas y palancas', 'Ecuaciones', 'Mapa de ríos', 'Zoología básica']);
    assert.equal(await destacadoVisible(), false);
    await ordenar('recientes');
    await page.reload();
    assert.equal(await page.locator('[data-orden-recursos]').inputValue(), 'recientes');
    assert.equal(await destacadoVisible(), true);
    console.log('✔ 5. el orden elegido se recuerda al volver');

    console.log('\n✔ e2e/ordenar-mis-recursos.ts: todos los escenarios pasaron');
  } finally {
    await navegador.close();
    await prisma.project.deleteMany({ where: { userId: docente.id } });
    await prisma.user.delete({ where: { id: docente.id } });
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error('✖ e2e/ordenar-mis-recursos.ts falló:', error);
  process.exit(1);
});
