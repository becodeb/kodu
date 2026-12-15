import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.ts';
import { createSessionToken, SESSION_COOKIE } from '../src/lib/auth/session.ts';
import { abrirNavegador, BASE_URL } from './harness.ts';

/**
 * Mi plan dice cuánto se ahorra con el plan anual, con los precios reales
 * del plan Individual de la base.
 *
 *  1. Con "Mensual" elegido: "Con el plan anual ahorrás $ X en el año."
 *  2. Con "Anual": cuánto equivale por mes y el mismo ahorro.
 *
 * Ejecutar: KODU_BASE_URL=http://localhost:4322 npx tsx e2e/ahorro-anual.ts
 */

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });
const SUFIJO = randomUUID().slice(0, 8);
const pesos = (n: number) => new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', maximumFractionDigits: 0 }).format(n);

async function main(): Promise<void> {
  const plan = await prisma.individualPlan.findUnique({ where: { key: 'INDIVIDUAL' }, select: { monthlyPriceArs: true, annualPriceArs: true } });
  if (!plan?.annualPriceArs) {
    console.log('— sin precio anual configurado: nada que probar');
    return;
  }
  const mensual = plan.monthlyPriceArs.toNumber();
  const anual = plan.annualPriceArs.toNumber();
  assert.ok(anual < mensual * 12, 'el seed debería tener un anual más barato que 12 meses');
  const ahorro = pesos(mensual * 12 - anual);

  const docente = await prisma.user.create({ data: { email: `ahorro-${SUFIJO}@kodu.local`, name: 'Ale Ahorro', emailVerifiedAt: new Date() } });
  const token = await createSessionToken({ id: docente.id, email: docente.email, name: docente.name, role: 'DOCENTE', aiAccessOverride: null, isDemo: false, organizationId: null });
  const navegador = await abrirNavegador();
  try {
    const contexto = await navegador.newContext();
    await contexto.addCookies([{ name: SESSION_COOKIE, value: token, url: BASE_URL }]);
    const page = await contexto.newPage();
    await page.goto(`${BASE_URL}/app/plan`);
    const texto = page.locator('[data-ahorro-anual]');

    // 1.
    assert.equal((await texto.textContent())?.replace(/\s/g, ' '), `Con el plan anual ahorrás ${ahorro} en el año.`.replace(/\s/g, ' '));
    console.log('✔ 1. con mensual elegido, dice cuánto ahorra el anual');

    // 2.
    await page.locator('astro-island:not([ssr])', { has: texto }).first().waitFor({ state: 'attached', timeout: 20_000 });
    await page.getByRole('button', { name: /^Anual/ }).click();
    await page.waitForFunction(() => document.querySelector('[data-ahorro-anual]')?.textContent?.startsWith('Equivale'));
    const porMes = pesos(Math.round(anual / 12));
    assert.equal((await texto.textContent())?.replace(/\s/g, ' '), `Equivale a ${porMes} por mes: ahorrás ${ahorro} en el año.`.replace(/\s/g, ' '));
    console.log('✔ 2. con anual elegido, dice cuánto equivale por mes');

    console.log('\n✔ e2e/ahorro-anual.ts: todos los escenarios pasaron');
  } finally {
    await navegador.close();
    await prisma.user.delete({ where: { id: docente.id } });
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error('✖ e2e/ahorro-anual.ts falló:', error);
  process.exit(1);
});
