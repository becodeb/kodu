import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.ts';
import { abrirNavegador, BASE_URL } from './harness.ts';

/**
 * Formularios de registro e ingreso: errores al lado del campo y "Mostrar".
 *
 *  1. Registro vacío: el error del nombre aparece bajo el campo, que queda
 *     marcado (aria-invalid) y con el foco. No se llama al servidor.
 *  2. Al corregirlo, el error se va; un email inválido marca el email.
 *  3. "Mostrar" deja ver la contraseña y "Ocultar" la vuelve a tapar.
 *  4. Con datos válidos, la cuenta se crea y entra a /app.
 *  5. Ingreso con contraseña equivocada: el error del servidor sigue
 *     apareciendo en el cartel general.
 *  6. "Mi cuenta" también ofrece "Mostrar" en sus campos de contraseña.
 *
 * Ejecutar: KODU_BASE_URL=http://localhost:4322 npx tsx e2e/formulario-acceso.ts
 */

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });
const EMAIL = `acceso-${randomUUID().slice(0, 8)}@kodu.local`;

async function main(): Promise<void> {
  const navegador = await abrirNavegador();
  try {
    const page = await (await navegador.newContext()).newPage();
    let pedidos = 0;
    page.on('request', (r) => { if (r.url().includes('/api/auth/')) pedidos++; });
    await page.goto(`${BASE_URL}/register`);
    await page.locator('astro-island:not([ssr])').first().waitFor({ state: 'attached' });

    // 1.
    await page.getByRole('button', { name: 'Crear cuenta' }).last().click();
    await page.locator('[data-error-campo="name"]').waitFor();
    assert.equal(await page.locator('#name').getAttribute('aria-invalid'), 'true');
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'name');
    assert.equal(await page.locator('#name').getAttribute('aria-describedby'), 'name-error');
    assert.equal(pedidos, 0);
    console.log('✔ 1. el error del nombre aparece en su campo, con foco y sin ir al servidor');

    // 2.
    await page.locator('#name').fill('Ana Pérez');
    assert.equal(await page.locator('[data-error-campo="name"]').count(), 0);
    await page.locator('#email').fill('ana-sin-arroba');
    await page.locator('#password').fill('una-clave-larga');
    await page.getByRole('button', { name: 'Crear cuenta' }).last().click();
    await page.locator('[data-error-campo="email"]').waitFor();
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'email');
    assert.equal(pedidos, 0);
    console.log('✔ 2. corregir borra el error; un email inválido marca el email');

    // 3.
    assert.equal(await page.locator('#password').getAttribute('type'), 'password');
    await page.locator('[data-ver-contrasena]').click();
    assert.equal(await page.locator('#password').getAttribute('type'), 'text');
    await page.locator('[data-ver-contrasena]').click();
    assert.equal(await page.locator('#password').getAttribute('type'), 'password');
    console.log('✔ 3. "Mostrar" y "Ocultar" la contraseña');

    // 4.
    await page.locator('#email').fill(EMAIL);
    await Promise.all([page.waitForURL(/\/app/), page.getByRole('button', { name: 'Crear cuenta' }).last().click()]);
    console.log('✔ 4. con datos válidos la cuenta se crea y entra a /app');

    // 5.
    const otra = await (await navegador.newContext()).newPage();
    await otra.goto(`${BASE_URL}/login`);
    await otra.locator('astro-island:not([ssr])').first().waitFor({ state: 'attached' });
    await otra.locator('#email').fill(EMAIL);
    await otra.locator('#password').fill('equivocada');
    await otra.getByRole('button', { name: 'Ingresar' }).last().click();
    await otra.getByRole('alert').waitFor();
    assert.ok(((await otra.getByRole('alert').textContent()) ?? '').length > 0);
    console.log('✔ 5. el error del servidor sigue en el cartel general');

    // 6.
    await page.goto(`${BASE_URL}/app/cuenta`);
    await page.locator('[data-cambiar-clave] summary').click();
    const botones = page.locator('[data-ver-contrasena]');
    await botones.first().waitFor();
    assert.ok((await botones.count()) >= 2, 'nueva y repetir deberían tener "Mostrar"');
    console.log('✔ 6. Mi cuenta también tiene "Mostrar"');

    console.log('\n✔ e2e/formulario-acceso.ts: todos los escenarios pasaron');
  } finally {
    await navegador.close();
    const user = await prisma.user.findUnique({ where: { email: EMAIL } });
    if (user) {
      await prisma.project.deleteMany({ where: { userId: user.id } });
      await prisma.user.delete({ where: { id: user.id } });
    }
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error('✖ e2e/formulario-acceso.ts falló:', error);
  process.exit(1);
});
