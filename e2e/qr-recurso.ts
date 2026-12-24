import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.ts';
import { createSessionToken, SESSION_COOKIE } from '../src/lib/auth/session.ts';
import { abrirCompartir, abrirNavegador, BASE_URL } from './harness.ts';

/**
 * Código QR del link público (para proyectar en clase).
 *
 *  1. /p/:slug/qr.svg devuelve un SVG para un recurso que existe y 404 si no.
 *  2. En el editor, "Compartir" abre un diálogo con el QR, que se agranda para
 *     proyectarlo, y Escape lo cierra. Ofrece mandar el link por WhatsApp.
 *  3. En un celular (puntero táctil con navigator.share), en lugar de WhatsApp
 *     está "Enviar", que abre el menú del teléfono con el link.
 *  4. "Copiar código" copia un <iframe> con el link público, y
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
    await abrirCompartir(page);
    const dialogo = page.locator('[data-dialogo-compartir]');
    await dialogo.locator('[data-abrir-qr]').click();
    await dialogo.getByRole('img', { name: /^Código QR/ }).waitFor();
    await page.waitForFunction(() => {
      const img = document.querySelector<HTMLImageElement>('[data-dialogo-compartir] img');
      return Boolean(img?.complete && img.naturalWidth > 0);
    });
    assert.equal(await dialogo.evaluate((d) => (d as HTMLDialogElement).open), true);
    await dialogo.getByRole('button', { name: 'Volver' }).click();
    const whatsapp = await dialogo.locator('[data-enviar-whatsapp]').getAttribute('href');
    assert.ok(whatsapp?.startsWith('https://wa.me/?text='), `link de WhatsApp: ${whatsapp}`);
    assert.match(decodeURIComponent(whatsapp!.split('text=')[1]), new RegExp(`Mapa con QR: .*/p/${recurso.slug}$`));
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector<HTMLDialogElement>('[data-dialogo-compartir]')?.open);
    console.log('✔ 2. "Compartir" agranda el QR y Escape lo cierra');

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
    await abrirCompartir(enCelular);
    assert.equal(await enCelular.locator('[data-enviar-whatsapp]').count(), 0);
    await enCelular.locator('[data-enviar]').click();
    const compartido = await enCelular.evaluate(() => (window as unknown as { __compartido: { title: string; url: string }[] }).__compartido);
    assert.equal(compartido.length, 1);
    assert.equal(compartido[0].title, 'Mapa con QR');
    assert.match(compartido[0].url, new RegExp(`/p/${recurso.slug}$`));
    await celular.close();
    console.log('✔ 3. en el celular, "Enviar" abre el menú del teléfono con el link');

    // 4.
    await contexto.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE_URL });
    await abrirCompartir(page);
    await dialogo.locator('[data-otras-formas] summary').click();
    await dialogo.locator('[data-copiar-codigo]').click();
    const copiado = await page.evaluate(() => navigator.clipboard.readText());
    assert.match(copiado, new RegExp(`^<iframe src="[^"]*/p/${recurso.slug}" title="Mapa con QR" `));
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
