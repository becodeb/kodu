import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import type { Page, Route } from 'playwright';
import { PrismaClient } from '../src/generated/prisma/client.ts';
import { createSessionToken, SESSION_COOKIE } from '../src/lib/auth/session.ts';
import { abrirNavegador, BASE_URL } from './harness.ts';

/**
 * El título de la pestaña del editor.
 *
 *  1. Arranca con el título del recurso y lo sigue cuando se lo cambia.
 *  2. Mientras la IA trabaja dice "Generando… · …".
 *  3. Si el turno termina con la pestaña de fondo, queda "✓ Listo · …" hasta
 *     volver a la pestaña.
 *  4. Si termina con error de fondo, "Hubo un problema · …".
 *  5. En el Taller de ideas pasa lo mismo mientras Kodu responde.
 *
 * El turno de la IA se simula interceptando /api/chat/stream (el sandbox no
 * llega a ningún proveedor). La pestaña "de fondo" se simula pisando
 * `document.hidden` y disparando `visibilitychange`.
 *
 * Ejecutar: KODU_BASE_URL=http://localhost:4322 npx tsx e2e/titulo-pestana.ts
 */

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });
const SUFIJO = randomUUID().slice(0, 8);

const OCULTABLE = `
  window.__oculto = false;
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => window.__oculto });
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (window.__oculto ? 'hidden' : 'visible') });
  window.__ocultar = (valor) => { window.__oculto = valor; document.dispatchEvent(new Event('visibilitychange')); };
`;

function sse(eventos: unknown[]): string {
  return eventos.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('');
}

/** Responde el turno después de `demoraMs`, para poder mirar el estado "generando". */
function turnoSimulado(demoraMs: number, eventos: unknown[]) {
  return async (route: Route) => {
    await new Promise((r) => setTimeout(r, demoraMs));
    await route.fulfill({ status: 200, headers: { 'Content-Type': 'text/event-stream' }, body: sse(eventos) });
  };
}

async function pedir(page: Page, texto: string): Promise<void> {
  const cuadro = page.locator('textarea').first();
  await cuadro.fill(texto);
  await cuadro.press('Enter');
}

const titulo = (page: Page) => page.evaluate(() => document.title);

async function esperarTitulo(page: Page, patron: RegExp): Promise<void> {
  await page.waitForFunction((fuente) => new RegExp(fuente).test(document.title), patron.source, { timeout: 10_000 });
}

async function main(): Promise<void> {
  const docente = await prisma.user.create({
    data: { email: `pestana-${SUFIJO}@kodu.local`, name: 'Pía Pestaña', emailVerifiedAt: new Date() },
    select: { id: true, email: true, name: true },
  });
  await prisma.creditLedgerEntry.create({ data: { userId: docente.id, delta: 500, kind: 'ADJUSTMENT' } });
  const proyecto = await prisma.project.create({
    data: {
      userId: docente.id,
      title: 'Fracciones equivalentes',
      slug: `pestana-${SUFIJO}`,
      currentHtml: '<!DOCTYPE html><html><body><h1>Fracciones</h1></body></html>',
    },
  });

  const token = await createSessionToken({ ...docente, role: 'DOCENTE', aiAccessOverride: null, isDemo: false, organizationId: null });
  const navegador = await abrirNavegador();
  try {
    const contexto = await navegador.newContext({ viewport: { width: 1280, height: 800 } });
    await contexto.addCookies([{ name: SESSION_COOKIE, value: token, url: BASE_URL }]);
    await contexto.addInitScript({ content: OCULTABLE });
    const page = await contexto.newPage();
    await page.goto(`${BASE_URL}/app/project/${proyecto.id}`);
    await page.locator('astro-island:not([ssr])').first().waitFor({ state: 'attached' });

    // 1.
    assert.equal(await titulo(page), 'Fracciones equivalentes · Kodu');
    const campo = page.getByLabel('Título del recurso');
    await campo.fill('Fracciones para 4.º');
    await esperarTitulo(page, /^Fracciones para 4\.º · Kodu$/);
    console.log('✔ 1. la pestaña sigue al título del recurso');

    // 2 y 3.
    await page.route('**/api/chat/stream', turnoSimulado(2_500, [
      { type: 'text', delta: 'Listo, le agregué un ejemplo.' },
      { type: 'done', messageId: randomUUID(), userMessageId: randomUUID(), codeUpdated: false, content: 'Listo, le agregué un ejemplo.' },
    ]));
    await pedir(page, 'Agregale un ejemplo');
    await esperarTitulo(page, /^Generando… · Fracciones para 4\.º · Kodu$/);
    console.log('✔ 2. mientras la IA trabaja dice "Generando…"');

    await page.evaluate(() => (window as unknown as { __ocultar: (v: boolean) => void }).__ocultar(true));
    await esperarTitulo(page, /^✓ Listo · Fracciones para 4\.º · Kodu$/);
    await page.evaluate(() => (window as unknown as { __ocultar: (v: boolean) => void }).__ocultar(false));
    await esperarTitulo(page, /^Fracciones para 4\.º · Kodu$/);
    console.log('✔ 3. terminado de fondo: "✓ Listo" hasta volver a la pestaña');

    // 4.
    await page.unroute('**/api/chat/stream');
    await page.route('**/api/chat/stream', turnoSimulado(1_500, [{ type: 'error', message: 'El motor no respondió.' }]));
    await pedir(page, 'Otro cambio');
    await esperarTitulo(page, /^Generando…/);
    await page.evaluate(() => (window as unknown as { __ocultar: (v: boolean) => void }).__ocultar(true));
    await esperarTitulo(page, /^Hubo un problema · Fracciones para 4\.º · Kodu$/);
    console.log('✔ 4. terminado con error de fondo: "Hubo un problema"');

    // 5.
    const idea = await prisma.ideaSession.create({ data: { userId: docente.id, mode: 'TOPIC', title: 'Ciclo del agua' } });
    const taller = await contexto.newPage();
    await taller.goto(`${BASE_URL}/app/taller/${idea.id}`);
    await taller.locator('astro-island:not([ssr])').first().waitFor({ state: 'attached' });
    const delServidor = await titulo(taller);
    assert.match(delServidor, /^Ciclo del agua · .* · Kodu$/);
    await taller.route('**/api/taller/*/turno', turnoSimulado(2_000, [{ type: 'error', message: 'No pude contestarte.' }]));
    await pedir(taller, 'Para segundo año');
    await esperarTitulo(taller, new RegExp(`^Generando… · ${delServidor.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`));
    await taller.evaluate(() => (window as unknown as { __ocultar: (v: boolean) => void }).__ocultar(true));
    await esperarTitulo(taller, /^Hubo un problema · Ciclo del agua · /);
    console.log('✔ 5. el Taller de ideas también avisa en la pestaña');

    console.log('\n✔ e2e/titulo-pestana.ts: todos los escenarios pasaron');
  } finally {
    await navegador.close();
    await prisma.ideaSession.deleteMany({ where: { userId: docente.id } });
    await prisma.project.deleteMany({ where: { userId: docente.id } });
    await prisma.user.delete({ where: { id: docente.id } });
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error('✖ e2e/titulo-pestana.ts falló:', error);
  process.exit(1);
});
