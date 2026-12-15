import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.ts';
import { createSessionToken, SESSION_COOKIE } from '../src/lib/auth/session.ts';
import { abrirNavegador, BASE_URL } from './harness.ts';

/**
 * Código QR del link público (para proyectar en clase).
 *
 *  1. /p/:slug/qr.svg devuelve un SVG para un recurso que existe y 404 si no.
 *  2. En el editor, el botón "QR" abre un diálogo con la imagen cargada y
 *     Escape lo cierra. El diálogo ofrece mandar el link por WhatsApp.
 *  3. En un celular (puntero táctil con navigator.share), "Copiar URL" pasa a
 *     ser "Compartir" y abre el menú de compartir con el link.
 *  4. "Insertar en tu aula virtual" copia un <iframe> con el link público, y
 *     ese iframe pegado en otra página muestra el recurso.
 *
 * Ejecutar: KODU_BASE_URL=http://localhost:4322 npx tsx e2e/qr-recurso.ts
 */

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });
const SUFIJO = randomUUID().slice(0, 8);

async function main(): Promise<void> {
  const docente = await prisma.user.create({ data: { email: `qr-${SUFIJO}@kodu.local`, name: 'Quique QR', emailVerifiedAt: new Date() } });
  const recurso = await prisma.project.create({ data: { userId: docente.id, title: 'Mapa con QR', slug: `mapa-qr-${SUFIJO}`, currentHtml: '<!DOCTYPE html><html><body><h1 id="hola">Mapa con QR</h1></body></html>' } });
  const navegador = await abrirNavegador();
  try {
    // 1.
    const qr = await fetch(`${BASE_URL}/p/${recurso.slug}/qr.svg`);
    assert.equal(qr.status, 200);
    assert.match(qr.headers.get('content-type') ?? '', /^image\/svg\+xml/);
    assert.match(await qr.text(), /^<svg[^>]*viewBox/);
    assert.equal((await fetch(`${BASE_URL}/p/no-existe-${SUFIJO}/qr.svg`)).status, 404);
    console.log('✔ 1. el QR es un SVG, y 404 para un recurso que no existe');

    // 2.
    const token = await createSessionToken({ id: docente.id, email: docente.email, name: docente.name, role: 'DOCENTE', aiAccessOverride: null, isDemo: false, organizationId: null });
    const contexto = await navegador.newContext({ viewport: { width: 1280, height: 800 } });
    await contexto.addCookies([{ name: SESSION_COOKIE, value: token, url: BASE_URL }]);
    const page = await contexto.newPage();
    await page.goto(`${BASE_URL}/app/project/${recurso.id}`);
    const boton = page.locator('[data-abrir-qr]');
    await page.locator('astro-island:not([ssr])', { has: boton }).first().waitFor({ state: 'attached', timeout: 20_000 });
    await boton.click();
    const dialogo = page.locator('[data-dialogo-qr]');
    await dialogo.locator('img').waitFor({ state: 'visible' });
    await page.waitForFunction(() => {
      const img = document.querySelector<HTMLImageElement>('[data-dialogo-qr] img');
      return Boolean(img?.complete && img.naturalWidth > 0);
    });
    assert.equal(await dialogo.evaluate((d) => (d as HTMLDialogElement).open), true);
    const whatsapp = await dialogo.locator('[data-enviar-whatsapp]').getAttribute('href');
    assert.ok(whatsapp?.startsWith('https://wa.me/?text='), `link de WhatsApp: ${whatsapp}`);
    assert.match(decodeURIComponent(whatsapp!.split('text=')[1]), new RegExp(`Mapa con QR: .*/p/${recurso.slug}$`));
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector<HTMLDialogElement>('[data-dialogo-qr]')?.open);
    console.log('✔ 2. el botón QR abre el diálogo con la imagen y Escape lo cierra');

    // 3.
    const celular = await navegador.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    await celular.addCookies([{ name: SESSION_COOKIE, value: token, url: BASE_URL }]);
    // Como texto: tsx le agrega helpers (`__name`) a las funciones, y en la
    // página esos helpers no existen. El Chromium de escritorio no trae
    // navigator.share, así que se simula.
    await celular.addInitScript({
      content: `window.__compartido = []; Object.defineProperty(navigator, 'share', { value: async (datos) => { window.__compartido.push(datos); } });`,
    });
    const enCelular = await celular.newPage();
    await enCelular.goto(`${BASE_URL}/app/project/${recurso.id}`);
    const compartir = enCelular.locator('[data-compartir-link]');
    // En el celular el chat y el recurso son pestañas.
    await enCelular.getByRole('tab', { name: 'Recurso' }).click();
    await enCelular.waitForFunction(() => document.querySelector('[data-compartir-link]')?.textContent === 'Compartir', null, { timeout: 20_000 });
    await compartir.click();
    const compartido = await enCelular.evaluate(() => (window as unknown as { __compartido: { title: string; url: string }[] }).__compartido);
    assert.equal(compartido.length, 1);
    assert.equal(compartido[0].title, 'Mapa con QR');
    assert.match(compartido[0].url, new RegExp(`/p/${recurso.slug}$`));
    await celular.close();
    console.log('✔ 3. en el celular, "Compartir" abre el menú de compartir con el link');

    // 4.
    await contexto.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE_URL });
    await boton.click();
    await dialogo.locator('[data-insertar] summary').click();
    await dialogo.locator('[data-copiar-codigo]').click();
    const copiado = await page.evaluate(() => navigator.clipboard.readText());
    assert.match(copiado, new RegExp(`^<iframe src="[^"]*/p/${recurso.slug}" title="Mapa con QR" `));
    assert.equal(await dialogo.locator('[data-codigo-insertar]').inputValue(), copiado);
    // Pegado en otra página (otro origen), el iframe carga el recurso.
    const ajena = await contexto.newPage();
    const src = new URL(`/p/${recurso.slug}`, BASE_URL).href;
    await ajena.setContent(`<html><body>${copiado.replace(/src="[^"]*"/, `src="${src}"`)}</body></html>`);
    const marco = ajena.frameLocator('iframe');
    await marco.locator('#hola').waitFor({ timeout: 10_000 });
    await ajena.close();
    console.log('✔ 4. el código para insertar copia un iframe que muestra el recurso');

    console.log('\n✔ e2e/qr-recurso.ts: todos los escenarios pasaron');
  } finally {
    await navegador.close();
    await prisma.project.deleteMany({ where: { userId: docente.id } });
    await prisma.user.delete({ where: { id: docente.id } });
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error('✖ e2e/qr-recurso.ts falló:', error);
  process.exit(1);
});
