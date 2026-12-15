import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.ts';
import { hashPassword } from '../src/lib/auth/password.ts';
import { emitirTokenRecuperacion } from '../src/lib/auth/recuperacion.ts';
import { MAX_FALLOS, minutosDeEspera, olvidarFallos, registrarFallo, VENTANA_MS } from '../src/lib/auth/intentos.ts';
import { BASE_URL } from './harness.ts';

/**
 * Freno al login después de muchos intentos fallidos con el mismo email.
 *
 *  1. (unidad) A los MAX_FALLOS fallos se frena; al vencer el fallo más viejo
 *     se libera; olvidarFallos limpia.
 *  2. Tras MAX_FALLOS contraseñas malas, el login responde 429 aunque la
 *     contraseña sea la correcta, con un mensaje que dice cuántos minutos esperar.
 *  3. Otro email no se ve afectado.
 *  4. Entrar bien antes del tope pone el contador en cero.
 *  5. Un email sin cuenta también se frena (el 429 no delata qué emails existen).
 *  6. Restablecer la contraseña con el enlace libera el freno.
 *
 * Ejecutar: KODU_BASE_URL=http://localhost:4322 npx tsx e2e/freno-login.ts
 */

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });
const SUFIJO = randomUUID().slice(0, 8);
const CLAVE = 'Clave.Correcta.2026';

async function login(email: string, password: string): Promise<{ status: number; error?: string }> {
  const r = await fetch(`${BASE_URL}/api/auth/login`, {
    method: 'POST',
    headers: { Origin: BASE_URL, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const cuerpo = (await r.json().catch(() => ({}))) as { error?: string };
  return { status: r.status, error: cuerpo.error };
}

async function main(): Promise<void> {
  // 1.
  const t0 = 1_000_000;
  for (let i = 0; i < MAX_FALLOS - 1; i++) registrarFallo('unidad@x', t0 + i);
  assert.equal(minutosDeEspera('unidad@x', t0 + 10), null);
  registrarFallo('unidad@x', t0 + 10);
  assert.equal(minutosDeEspera('unidad@x', t0 + 11), 15);
  assert.equal(minutosDeEspera('unidad@x', t0 + VENTANA_MS + 1), null, 'al vencer el más viejo se libera');
  olvidarFallos('unidad@x');
  assert.equal(minutosDeEspera('unidad@x', t0 + 12), null);
  console.log('✔ 1. la cuenta de fallos frena y se libera a tiempo');

  const crear = (nombre: string) =>
    prisma.user.create({
      data: { email: `${nombre}-${SUFIJO}@kodu.local`, name: nombre, emailVerifiedAt: new Date(), passwordHash: CLAVE },
      select: { id: true, email: true },
    });
  const hash = await hashPassword(CLAVE);
  const victima = await crear('freno');
  const vecina = await crear('vecina');
  const constante = await crear('constante');
  await prisma.user.updateMany({ where: { id: { in: [victima.id, vecina.id, constante.id] } }, data: { passwordHash: hash } });

  try {
    // 2.
    for (let i = 0; i < MAX_FALLOS; i++) assert.equal((await login(victima.email, 'mala')).status, 401);
    const frenado = await login(victima.email, CLAVE);
    assert.equal(frenado.status, 429);
    assert.match(frenado.error ?? '', /Probá de nuevo en 15 minutos/);
    console.log('✔ 2. tras muchos fallos se frena, aun con la contraseña correcta');

    // 3.
    assert.equal((await login(vecina.email, CLAVE)).status, 200);
    console.log('✔ 3. otro email entra normal');

    // 4.
    for (let i = 0; i < MAX_FALLOS - 1; i++) await login(constante.email, 'mala');
    assert.equal((await login(constante.email, CLAVE)).status, 200);
    for (let i = 0; i < MAX_FALLOS - 1; i++) assert.equal((await login(constante.email, 'mala')).status, 401);
    assert.equal((await login(constante.email, CLAVE)).status, 200);
    console.log('✔ 4. entrar bien pone el contador en cero');

    // 5.
    const fantasma = `nadie-${SUFIJO}@kodu.local`;
    for (let i = 0; i < MAX_FALLOS; i++) assert.equal((await login(fantasma, 'mala')).status, 401);
    assert.equal((await login(fantasma, 'mala')).status, 429);
    console.log('✔ 5. un email sin cuenta también se frena');

    // 6. (la víctima del 2 sigue frenada)
    assert.equal((await login(victima.email, CLAVE)).status, 429);
    const enlace = await emitirTokenRecuperacion(victima.id);
    const reset = await fetch(`${BASE_URL}/api/auth/restablecer`, {
      method: 'POST',
      headers: { Origin: BASE_URL, 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: enlace, password: 'Clave.Nueva.2026' }),
    });
    assert.equal(reset.status, 200);
    assert.equal((await login(victima.email, 'Clave.Nueva.2026')).status, 200);
    console.log('✔ 6. restablecer la contraseña libera el freno');

    console.log('\n✔ e2e/freno-login.ts: todos los escenarios pasaron');
  } finally {
    await prisma.passwordResetToken.deleteMany({ where: { userId: victima.id } });
    await prisma.user.deleteMany({ where: { id: { in: [victima.id, vecina.id, constante.id] } } });
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error('✖ e2e/freno-login.ts falló:', error);
  process.exit(1);
});
