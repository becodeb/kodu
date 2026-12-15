import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.ts';
import { hashPassword } from '../src/lib/auth/password.ts';
import { BASE_URL } from './harness.ts';

/**
 * Recuperar la contraseña, de punta a punta contra un servidor corriendo
 * (`KODU_BASE_URL`), sin Resend en el entorno — el caso de hoy en producción
 * mientras no haya correo configurado:
 *
 *  1. Pedir el enlace por correo responde 503 `sin_correo` (y no dice nada
 *     sobre si la cuenta existe).
 *  2. Un docente NO puede generar enlaces; el superadmin sí.
 *  3. /restablecer con el enlace muestra el formulario; uno inventado, no.
 *  4. Contraseña corta → 422. Con la buena → 200, entra con la nueva y no
 *     con la vieja.
 *  5. El mismo enlace otra vez → 410 `usado`. Uno vencido → 410 `vencido`.
 *  6. Generar un enlace nuevo invalida el anterior sin usar.
 *  7. Una cuenta sin verificar queda verificada al usar el enlace.
 *
 * Ejecutar: KODU_BASE_URL=http://localhost:4322 npx tsx e2e/recuperar-contrasena.ts
 */

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });

const ADMIN_EMAIL = (process.env.SEED_ADMIN_EMAIL ?? 'admin@rededucativa.edu.ar').toLowerCase();
const ADMIN_PASSWORD = process.env.SEED_ADMIN_PASSWORD ?? 'Kodu.Admin.2026';
const SUFIJO = randomUUID().slice(0, 8);
const EMAIL_DOCENTE = `recuperar-${SUFIJO}@kodu.local`;
const VIEJA = 'Vieja.Clave.2026';
const NUEVA = 'Nueva.Clave.2026';

interface Sesion {
  cookie: string | null;
}

async function post(path: string, body: unknown, sesion?: Sesion): Promise<Response> {
  const respuesta = await fetch(`${BASE_URL}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(sesion?.cookie ? { Cookie: sesion.cookie } : {}) },
    body: JSON.stringify(body),
    redirect: 'manual',
  });
  const deSesion = (respuesta.headers.getSetCookie?.() ?? []).find((c) => c.startsWith('kodu_session='));
  if (sesion && deSesion) sesion.cookie = deSesion.split(';')[0]!;
  return respuesta;
}

async function login(email: string, password: string): Promise<{ status: number; sesion: Sesion }> {
  const sesion: Sesion = { cookie: null };
  const respuesta = await post('/api/auth/login', { email, password }, sesion);
  return { status: respuesta.status, sesion };
}

function tokenDe(enlace: string): string {
  const token = new URL(enlace).searchParams.get('token');
  assert.ok(token, `el enlace tiene que traer ?token= (vino ${enlace})`);
  return token;
}

async function main(): Promise<void> {
  const docente = await prisma.user.create({
    data: {
      email: EMAIL_DOCENTE,
      name: 'Rita Recupera',
      passwordHash: await hashPassword(VIEJA),
      // Sin verificar a propósito: el paso 7 chequea que el enlace la verifica.
      emailVerifiedAt: null,
    },
    select: { id: true },
  });

  try {
    // 1. Sin Resend, el pedido por correo avisa que no hay correo (igual para
    //    una cuenta que existe y para una que no).
    for (const email of [EMAIL_DOCENTE, `nadie-${SUFIJO}@kodu.local`]) {
      const r = await post('/api/auth/recuperar', { email });
      assert.equal(r.status, 503, `sin Resend, /api/auth/recuperar debe dar 503 (dio ${r.status})`);
      const body = (await r.json()) as { motivo?: string; error?: string };
      assert.equal(body.motivo, 'sin_correo');
      assert.match(body.error ?? '', /administración/);
    }
    assert.equal((await post('/api/auth/recuperar', { email: 'no-es-un-email' })).status, 422);
    console.log('✔ 1. sin correo configurado, el pedido lo dice sin revelar si la cuenta existe');

    // 2. Sólo el superadmin genera enlaces.
    const comoDocente = await login(EMAIL_DOCENTE, VIEJA);
    assert.equal(comoDocente.status, 200);
    const negado = await post(`/api/admin/users/${docente.id}/enlace-recuperacion`, {}, comoDocente.sesion);
    assert.ok([401, 403].includes(negado.status), `un docente no puede generar enlaces (dio ${negado.status})`);

    const admin = await login(ADMIN_EMAIL, ADMIN_PASSWORD);
    assert.equal(admin.status, 200, 'login del admin');
    const primero = await post(`/api/admin/users/${docente.id}/enlace-recuperacion`, {}, admin.sesion);
    assert.equal(primero.status, 200, `el admin genera el enlace (dio ${primero.status})`);
    const tokenViejo = tokenDe(((await primero.json()) as { enlace: string }).enlace);
    console.log('✔ 2. un docente no puede generar enlaces; el superadmin sí');

    // 6. Uno nuevo invalida el anterior sin usar.
    const segundo = await post(`/api/admin/users/${docente.id}/enlace-recuperacion`, {}, admin.sesion);
    const token = tokenDe(((await segundo.json()) as { enlace: string }).enlace);
    const conViejo = await post('/api/auth/restablecer', { token: tokenViejo, password: NUEVA });
    assert.equal(conViejo.status, 410, `el enlace anterior ya no sirve (dio ${conViejo.status})`);
    console.log('✔ 6. generar un enlace nuevo invalida el anterior');

    // 3. La página muestra el formulario sólo con un enlace que sirve.
    const pagina = await (await fetch(`${BASE_URL}/restablecer?token=${encodeURIComponent(token)}`)).text();
    assert.match(pagina, /Contraseña nueva/);
    const inventada = await (await fetch(`${BASE_URL}/restablecer?token=inventado-${SUFIJO}-xxxxxxxx`)).text();
    assert.doesNotMatch(inventada, /Contraseña nueva/);
    assert.match(inventada, /no es válido/);
    console.log('✔ 3. /restablecer muestra el formulario sólo con un enlace válido');

    // 4. Contraseña corta, después la buena.
    assert.equal((await post('/api/auth/restablecer', { token, password: 'corta' })).status, 422);
    const cambio = await post('/api/auth/restablecer', { token, password: NUEVA });
    assert.equal(cambio.status, 200, `cambiar la contraseña debe dar 200 (dio ${cambio.status})`);
    // Usar el enlace ya deja adentro: la cookie nueva entra a /app.
    const cookieNueva = (cambio.headers.getSetCookie?.() ?? []).find((c) => c.startsWith('kodu_session='))?.split(';')[0];
    assert.ok(cookieNueva, 'restablecer debería abrir la sesión');
    const app = await fetch(`${BASE_URL}/app`, { headers: { Cookie: cookieNueva! }, redirect: 'manual' });
    assert.equal(app.status, 200, 'con la sesión nueva entra a /app');
    assert.equal((await login(EMAIL_DOCENTE, NUEVA)).status, 200, 'entra con la nueva');
    assert.equal((await login(EMAIL_DOCENTE, VIEJA)).status, 401, 'ya no entra con la vieja');
    console.log('✔ 4. con el enlace se elige la nueva, queda adentro y la vieja deja de servir');

    // 7. Usar el enlace prueba la casilla: la cuenta queda verificada.
    const fila = await prisma.user.findUniqueOrThrow({ where: { id: docente.id }, select: { emailVerifiedAt: true } });
    assert.ok(fila.emailVerifiedAt, 'la cuenta tiene que quedar verificada');
    console.log('✔ 7. la cuenta sin verificar queda verificada');

    // 5. Reusar el enlace, y uno vencido.
    const reuso = await post('/api/auth/restablecer', { token, password: 'Otra.Clave.2026' });
    assert.equal(reuso.status, 410);
    assert.equal(((await reuso.json()) as { motivo?: string }).motivo, 'usado');
    const usadoHtml = await (await fetch(`${BASE_URL}/restablecer?token=${encodeURIComponent(token)}`)).text();
    assert.match(usadoHtml, /ya se usó/);

    const tercero = await post(`/api/admin/users/${docente.id}/enlace-recuperacion`, {}, admin.sesion);
    const tokenVencido = tokenDe(((await tercero.json()) as { enlace: string }).enlace);
    await prisma.passwordResetToken.updateMany({
      where: { userId: docente.id, usedAt: null },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });
    const vencido = await post('/api/auth/restablecer', { token: tokenVencido, password: 'Otra.Clave.2026' });
    assert.equal(vencido.status, 410);
    assert.equal(((await vencido.json()) as { motivo?: string }).motivo, 'vencido');
    assert.equal((await login(EMAIL_DOCENTE, NUEVA)).status, 200, 'la contraseña sigue siendo la nueva');
    console.log('✔ 5. un enlace usado o vencido no sirve');

    console.log('\n✔ e2e/recuperar-contrasena.ts: todos los escenarios pasaron');
  } finally {
    await prisma.user.delete({ where: { id: docente.id } }).catch(() => {});
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error('✖ e2e/recuperar-contrasena.ts falló:', error);
  process.exit(1);
});
