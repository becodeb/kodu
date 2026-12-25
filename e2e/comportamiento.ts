import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.ts';
import { createSessionToken, SESSION_COOKIE } from '../src/lib/auth/session.ts';
import { abrirCompartir, abrirNavegador, abrirOpciones, BASE_URL, esperarHidratacion } from './harness.ts';

/**
 * Medición de uso y panel /admin/comportamiento.
 *
 *  1. Navegar como docente registra páginas y el editor, una vez por minuto.
 *  2. En el editor, "Ver el código", "Compartir", el QR y "Copiar link" se registran.
 *     Irse con la IA trabajando, también.
 *  3. Un pedido sin navegador (curl, chequeo de salud) no cuenta.
 *  4. Un docente sin créditos que entra o quiere crear queda como bloqueado.
 *  5. El recorrido de un administrador no se registra.
 *  6. /api/eventos: sin sesión 401, evento inventado 422.
 *  7. El panel muestra a quien no hizo nada; un docente no puede entrar.
 *  8. El endpoint con token da números sin nombres; sin token, 404.
 *
 * Ejecutar: KODU_BASE_URL=http://localhost:4322 npx tsx e2e/comportamiento.ts
 */

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });
const SUFIJO = randomUUID().slice(0, 8);

type Cuenta = { id: string; email: string; name: string; role: 'DOCENTE' | 'ADMIN' };
const tokenDe = (cuenta: Cuenta) =>
  createSessionToken({ id: cuenta.id, email: cuenta.email, name: cuenta.name, role: cuenta.role, aiAccessOverride: null, isDemo: false, organizationId: null });

async function crearDocente(nombre: string, datos: { aiAccessOverride?: boolean; createdAt?: Date } = {}, propia = false): Promise<Cuenta> {
  return prisma.user.create({
    data: { email: `${nombre}-${SUFIJO}@${propia ? 'kodu' : 'prueba'}.local`, name: `${nombre} ${SUFIJO}`, emailVerifiedAt: new Date(), ...datos },
    select: { id: true, email: true, name: true, role: true },
  });
}

/** El registro no demora la respuesta, así que puede llegar un instante después. */
async function esperarEvento(where: { userId: string; name: string; detail?: string }): Promise<number> {
  for (let i = 0; i < 30; i++) {
    const cantidad = await prisma.usageEvent.count({ where });
    if (cantidad > 0) return cantidad;
    await new Promise((listo) => setTimeout(listo, 100));
  }
  return 0;
}

async function main(): Promise<void> {
  const admin = await prisma.user.findFirstOrThrow({ where: { role: 'ADMIN' } });
  const activa = await crearDocente('activa', { aiAccessOverride: true });
  const trabada = await crearDocente('trabada', { aiAccessOverride: false });
  const quieta = await crearDocente('quieta', { createdAt: new Date(Date.now() - 3 * 86_400_000) });
  // Del equipo, con las mismas condiciones que `quieta`: no tiene que contar.
  const propia = await crearDocente('propia', { createdAt: new Date(Date.now() - 3 * 86_400_000) }, true);
  const proyecto = await prisma.project.create({
    data: { userId: activa.id, title: `Medido ${SUFIJO}`, slug: `medido-${SUFIJO}`, threads: { create: {} } },
  });
  const navegador = await abrirNavegador();

  try {
    const contexto = await navegador.newContext({ userAgent: 'Mozilla/5.0 (X11; Linux x86_64) Chrome/140.0 Safari/537.36' });
    await contexto.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE_URL });
    await contexto.addCookies([{ name: SESSION_COOKIE, value: await tokenDe(activa), url: BASE_URL }]);
    const pagina = await contexto.newPage();

    await pagina.goto(`${BASE_URL}/gallery`);
    await pagina.goto(`${BASE_URL}/gallery`);
    assert.equal(await esperarEvento({ userId: activa.id, name: 'pagina_galeria' }), 1);
    await pagina.goto(`${BASE_URL}/app/project/${proyecto.id}`);
    assert.equal(await esperarEvento({ userId: activa.id, name: 'editor_abierto' }), 1);
    console.log('✔ 1. las páginas se registran una sola vez por minuto');

    await esperarHidratacion(pagina);
    await abrirOpciones(pagina);
    await pagina.getByRole('menuitem', { name: 'Ver el código' }).click();
    await abrirCompartir(pagina);
    await pagina.locator('[data-copiar-link]').click();
    await pagina.locator('[data-abrir-qr]').click();
    for (const name of ['pestana_codigo', 'compartir_abierto', 'enlace_copiado', 'qr_abierto']) {
      assert.equal(await esperarEvento({ userId: activa.id, name }), 1, name);
    }
    const conRecurso = await prisma.usageEvent.findFirstOrThrow({ where: { userId: activa.id, name: 'qr_abierto' } });
    assert.equal(conRecurso.projectId, proyecto.id);
    console.log('✔ 2. lo que pasa en el editor se registra con su recurso');

    // La IA no contesta nunca y el docente se va: queda registrado.
    await pagina.reload();
    await esperarHidratacion(pagina);
    await pagina.route('**/api/chat/stream', () => {});
    await pagina.locator('textarea').first().fill('Un juego de fracciones para cuarto grado');
    await pagina.keyboard.press('Enter');
    await pagina.waitForFunction(() => document.title.startsWith('Generando'));
    assert.equal(await prisma.usageEvent.count({ where: { userId: activa.id, name: 'salio_esperando' } }), 0);
    await pagina.goto(`${BASE_URL}/gallery`);
    assert.equal(await esperarEvento({ userId: activa.id, name: 'salio_esperando' }), 1);
    console.log('✔ 2b. irse mientras la IA trabaja se registra');

    const antes = await prisma.usageEvent.count({ where: { name: 'pagina_portada' } });
    await (await fetch(`${BASE_URL}/`)).text();
    await new Promise((listo) => setTimeout(listo, 400));
    assert.equal(await prisma.usageEvent.count({ where: { name: 'pagina_portada' } }), antes);
    console.log('✔ 3. un pedido sin navegador no cuenta');

    const cookieTrabada = { Cookie: `${SESSION_COOKIE}=${await tokenDe(trabada)}` };
    await (await fetch(`${BASE_URL}/app`, { headers: cookieTrabada })).text();
    const rechazo = await fetch(`${BASE_URL}/api/projects`, {
      method: 'POST', headers: { ...cookieTrabada, 'Content-Type': 'application/json', Origin: BASE_URL }, body: '{}',
    });
    assert.equal(rechazo.status, 403);
    assert.equal(((await rechazo.json()) as { reason: string }).reason, 'override_false', 'la respuesta llega entera al docente');
    assert.equal(await esperarEvento({ userId: trabada.id, name: 'bloqueado', detail: 'inicio:override_false' }), 1);
    assert.equal(await esperarEvento({ userId: trabada.id, name: 'bloqueado', detail: 'crear:override_false' }), 1);
    console.log('✔ 4. quien no puede crear queda registrado como bloqueado');

    const contextoAdmin = await navegador.newContext({ userAgent: 'Mozilla/5.0 (X11; Linux x86_64) Chrome/140.0 Safari/537.36' });
    await contextoAdmin.addCookies([{ name: SESSION_COOKIE, value: await tokenDe(admin), url: BASE_URL }]);
    const paginaAdmin = await contextoAdmin.newPage();
    await paginaAdmin.goto(`${BASE_URL}/gallery`);
    await paginaAdmin.goto(`${BASE_URL}/admin/comportamiento?rango=30`);
    assert.equal(await prisma.usageEvent.count({ where: { userId: admin.id } }), 0);
    console.log('✔ 5. el recorrido del administrador no se registra');

    const mandar = (cuerpo: unknown, headers: Record<string, string> = {}) =>
      fetch(`${BASE_URL}/api/eventos`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Origin: BASE_URL, ...headers }, body: JSON.stringify(cuerpo),
      });
    assert.equal((await mandar({ evento: 'qr_abierto' })).status, 401);
    assert.equal((await mandar({ evento: 'cualquiera' }, cookieTrabada)).status, 422);
    assert.equal((await mandar({ evento: 'qr_abierto' }, cookieTrabada)).status, 204);
    console.log('✔ 6. /api/eventos exige sesión y un evento conocido');

    const quietas = await paginaAdmin.locator('[data-cuentas-quietas]').innerText();
    assert.match(quietas, new RegExp(quieta.name));
    assert.doesNotMatch(quietas, new RegExp(activa.name));
    assert.doesNotMatch(quietas, new RegExp(propia.name));
    assert.match(await paginaAdmin.locator('[data-cuentas-propias]').innerText(), /propia/);
    const comoDocente = await fetch(`${BASE_URL}/admin/comportamiento`, { headers: cookieTrabada, redirect: 'manual' });
    assert.equal(comoDocente.status, 302);
    console.log('✔ 7. el panel muestra a quien no hizo nada y es sólo para administración');

    const ruta = `${BASE_URL}/api/stats/comportamiento.json?rango=30`;
    assert.equal((await fetch(ruta)).status, 404);
    const conToken = await fetch(ruta, { headers: { Authorization: `Bearer ${process.env.STATS_API_TOKEN}` } });
    assert.equal(conToken.status, 200, 'hace falta STATS_API_TOKEN de 32 caracteres o más en .env');
    const texto = await conToken.text();
    assert.ok(JSON.parse(texto).informe.sinHacerNada.total >= 1);
    assert.doesNotMatch(texto, new RegExp(SUFIJO));
    console.log('✔ 8. el endpoint con token da números, sin nombres');

    console.log('\n✔ e2e/comportamiento.ts: todos los escenarios pasaron');
  } finally {
    await navegador.close();
    await prisma.user.deleteMany({ where: { id: { in: [activa.id, trabada.id, quieta.id, propia.id] } } });
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error('✖ e2e/comportamiento.ts falló:', error);
  process.exit(1);
});
