import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import type { Page } from 'playwright';
import { PrismaClient } from '../src/generated/prisma/client.ts';
import { createSessionToken, SESSION_COOKIE } from '../src/lib/auth/session.ts';
import { abrirNavegador, abrirOpciones, BASE_URL } from './harness.ts';

/**
 * Una edición a mano del código no se pierde al salir del editor enseguida.
 *
 * El guardado viaja con un debounce de 700 ms y, al salir, con `fetch`
 * `keepalive`, que tiene un tope de 64 KB de body. La mayoría de los recursos
 * pasa ese tope (la mediana ronda los 70 KB), así que el cambio se perdía.
 *
 *  1. Recurso chico: editar y salir enseguida guarda sin preguntar nada.
 *  2. Recurso grande (> 64 KB): al salir enseguida el navegador avisa que hay
 *     cambios sin guardar; quedarse termina de guardarlos.
 *  3. Recurso grande, pasado el debounce: salir no pregunta nada.
 *  4. Ctrl+S guarda en el acto (sin esperar el debounce), avisa "Guardado" y
 *     no abre el "Guardar página como…" del navegador.
 *
 * Ejecutar: KODU_BASE_URL=http://localhost:4322 npx tsx e2e/guardar-al-salir.ts
 */

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });
const SUFIJO = randomUUID().slice(0, 8);

function html(kb: number): string {
  const relleno = `<p>${'Texto de la actividad. '.repeat(40)}</p>\n`.repeat(Math.ceil((kb * 1024) / 930));
  return `<!DOCTYPE html><html><head><title>Prueba</title></head><body>\n${relleno}<p id="fin">fin</p>\n</body></html>`;
}

async function editarAlFinal(page: Page, projectId: string, marca: string): Promise<void> {
  await page.goto(`${BASE_URL}/app/project/${projectId}`);
  await abrirOpciones(page);
  await page.getByRole('menuitem', { name: 'Ver el código' }).click();
  const editor = page.locator('.cm-content');
  await editor.waitFor({ timeout: 15_000 });
  await editor.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(marca);
}

async function main(): Promise<void> {
  const docente = await prisma.user.create({
    data: { email: `salir-${SUFIJO}@kodu.local`, name: 'Sara Sale', emailVerifiedAt: new Date() },
    select: { id: true, email: true, name: true },
  });
  const crear = (kb: number) =>
    prisma.project.create({
      data: { userId: docente.id, title: `Recurso de ${kb} KB`, slug: `salir-${randomUUID().slice(0, 8)}`, currentHtml: html(kb) },
    });
  const chico = await crear(10);
  const grande = await crear(80);

  const token = await createSessionToken({ ...docente, role: 'DOCENTE', aiAccessOverride: null, isDemo: false, organizationId: null });
  const navegador = await abrirNavegador();
  try {
    const contexto = await navegador.newContext();
    await contexto.addCookies([{ name: SESSION_COOKIE, value: token, url: BASE_URL }]);
    const page = await contexto.newPage();
    const dialogos: string[] = [];
    page.on('dialog', (dialogo) => {
      dialogos.push(dialogo.type());
      // Quedarse en la página (lo que haría quien no quiere perder el cambio).
      // Si el navegador ya lo cerró solo (la navegación se canceló antes), no hay nada que descartar.
      dialogo.dismiss().catch(() => {});
    });

    // 1.
    await editarAlFinal(page, chico.id, '<!--chico-->');
    await page.goto(`${BASE_URL}/app`);
    await page.waitForTimeout(1_500);
    assert.deepEqual(dialogos, []);
    const chicoGuardado = await prisma.project.findUniqueOrThrow({ where: { id: chico.id } });
    assert.ok(chicoGuardado.currentHtml.includes('<!--chico-->'), 'el recurso chico debería guardarse al salir');
    console.log('✔ 1. recurso chico: se guarda al salir sin preguntar');

    // 2.
    await editarAlFinal(page, grande.id, '<!--grande-->');
    await page.goto(`${BASE_URL}/app`).catch(() => {});
    await page.waitForTimeout(2_000);
    assert.deepEqual(dialogos, ['beforeunload'], 'debería avisar que hay cambios sin guardar');
    assert.match(page.url(), /\/app\/project\//, 'quedarse deja al docente en el editor');
    const grandeGuardado = await prisma.project.findUniqueOrThrow({ where: { id: grande.id } });
    assert.ok(grandeGuardado.currentHtml.includes('<!--grande-->'), 'quedarse debería terminar de guardar');
    console.log('✔ 2. recurso grande: avisa al salir enseguida y quedarse guarda');

    // 3.
    dialogos.length = 0;
    await editarAlFinal(page, grande.id, '<!--despues-->');
    await page.waitForTimeout(2_000);
    await page.goto(`${BASE_URL}/app`);
    assert.deepEqual(dialogos, []);
    const grandeFinal = await prisma.project.findUniqueOrThrow({ where: { id: grande.id } });
    assert.ok(grandeFinal.currentHtml.includes('<!--despues-->'));
    console.log('✔ 3. pasado el debounce, salir no pregunta nada');

    // 4.
    const descargas: string[] = [];
    page.on('download', (d) => descargas.push(d.suggestedFilename()));
    await editarAlFinal(page, chico.id, '<!--ctrl-s-->');
    await page.keyboard.press('Control+s');
    await page.waitForTimeout(400);
    const trasCtrlS = await prisma.project.findUniqueOrThrow({ where: { id: chico.id } });
    assert.ok(trasCtrlS.currentHtml.includes('<!--ctrl-s-->'), 'Ctrl+S debería guardar antes del debounce');
    await page.getByText('Guardado', { exact: true }).first().waitFor({ timeout: 3_000 });
    assert.deepEqual(descargas, []);
    console.log('✔ 4. Ctrl+S guarda en el acto y avisa');

    console.log('\n✔ e2e/guardar-al-salir.ts: todos los escenarios pasaron');
  } finally {
    await navegador.close();
    await prisma.project.deleteMany({ where: { userId: docente.id } });
    await prisma.user.delete({ where: { id: docente.id } });
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error('✖ e2e/guardar-al-salir.ts falló:', error);
  process.exit(1);
});
