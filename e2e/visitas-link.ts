import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.ts';
import { createSessionToken, SESSION_COOKIE } from '../src/lib/auth/session.ts';
import { BASE_URL } from './harness.ts';

/**
 * Contador de visitas del link público.
 *
 *  1. Un navegador que abre /p/:slug suma una visita.
 *  2. No suman: robots/vistas previas (WhatsApp), pedidos que no son una
 *     navegación (iframe) ni el dueño mirando lo suyo.
 *  3. Contar no toca `updatedAt` (la fecha de la última edición).
 *  4. "Mis recursos" muestra las visitas.
 *
 * Ejecutar: KODU_BASE_URL=http://localhost:4322 npx tsx e2e/visitas-link.ts
 */

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });
const SUFIJO = randomUUID().slice(0, 8);
const NAVEGADOR = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';
const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main(): Promise<void> {
  const duena = await prisma.user.create({ data: { email: `visitas-${SUFIJO}@kodu.local`, name: 'Vilma Visitas', emailVerifiedAt: new Date() } });
  const editado = new Date('2026-12-01T12:00:00Z');
  const recurso = await prisma.project.create({ data: { userId: duena.id, title: 'Quiz con visitas', slug: `quiz-visitas-${SUFIJO}`, updatedAt: editado } });
  const cookie = `${SESSION_COOKIE}=${await createSessionToken({ id: duena.id, email: duena.email, name: duena.name, role: 'DOCENTE', aiAccessOverride: null, isDemo: false, organizationId: null })}`;
  const abrir = (headers: Record<string, string>) => fetch(`${BASE_URL}/p/${recurso.slug}`, { headers });
  const visitas = async () => {
    await esperar(400);
    return (await prisma.project.findUniqueOrThrow({ where: { id: recurso.id }, select: { visitas: true } })).visitas;
  };

  try {
    // 1.
    assert.equal((await abrir({ 'User-Agent': NAVEGADOR, 'Sec-Fetch-Dest': 'document' })).status, 200);
    assert.equal(await visitas(), 1);
    console.log('✔ 1. abrir el link en un navegador suma una visita');

    // 2.
    await abrir({ 'User-Agent': 'WhatsApp/2.23.20.0 A', 'Sec-Fetch-Dest': 'document' });
    await abrir({ 'User-Agent': NAVEGADOR, 'Sec-Fetch-Dest': 'iframe' });
    await abrir({ 'User-Agent': NAVEGADOR, 'Sec-Fetch-Dest': 'document', Cookie: cookie });
    assert.equal(await visitas(), 1);
    console.log('✔ 2. no suman los robots, los iframes ni la dueña');

    // 3.
    const despues = await prisma.project.findUniqueOrThrow({ where: { id: recurso.id }, select: { updatedAt: true } });
    assert.equal(despues.updatedAt.toISOString(), editado.toISOString());
    console.log('✔ 3. contar no cambia la fecha de la última edición');

    // 4.
    const app = await (await fetch(`${BASE_URL}/app`, { headers: { Cookie: cookie } })).text();
    assert.match(app, /1 visita/);
    console.log('✔ 4. Mis recursos muestra las visitas');

    console.log('\n✔ e2e/visitas-link.ts: todos los escenarios pasaron');
  } finally {
    await prisma.project.deleteMany({ where: { userId: duena.id } });
    await prisma.user.delete({ where: { id: duena.id } });
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error('✖ e2e/visitas-link.ts falló:', error);
  process.exit(1);
});
