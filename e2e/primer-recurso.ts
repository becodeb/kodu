import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import type { Page } from 'playwright';
import { PrismaClient } from '../src/generated/prisma/client.ts';
import { createSessionToken, SESSION_COOKIE } from '../src/lib/auth/session.ts';
import { abrirNavegador, BASE_URL, esperarHidratacion, iniciarSesion } from './harness.ts';
import { esPedidoDeChecklist, iniciarMockProveedor } from './mock-proveedor.ts';
import { iniciarMockResend } from './mock-resend.ts';

/**
 * El camino del primer recurso, de punta a punta y con la IA simulada:
 *
 *  1. Mis recursos sin nada creado pregunta el tema; con tema y grado se crea,
 *     con título propio, y el pedido se manda solo.
 *  2. Mientras se crea dice cuánto suele tardar y ofrece avisar por mail.
 *  3. Se cierra la pestaña: Mis recursos dice que se está armando y, cuando
 *     termina, que está listo sin probar (sin recargar a mano).
 *  4. Llega un solo mail, a la casilla del docente, con el enlace al editor.
 *  5. Al volver, "Tu recurso está listo" ofrece usarlo en clase y ajustes; un
 *     ajuste queda escrito en el chat, y con el segundo pedido desaparece.
 *  6. Un recurso sin título toma el nombre del primer pedido.
 *  7. No se puede pedir aviso sobre el recurso de otro ni desde la demo.
 *  8. "Detener" no manda ningún mail.
 *
 * El servidor tiene que correr con RESEND_API_KEY y RESEND_FROM cargadas y
 * RESEND_API_URL=http://127.0.0.1:4791 (el mock de este script).
 *
 * Ejecutar: KODU_BASE_URL=http://localhost:4322 npx tsx e2e/primer-recurso.ts
 */

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });
const SUFIJO = randomUUID().slice(0, 8);
const HTML = `<!DOCTYPE html><html lang="es"><head><meta charset="UTF-8"><title>Fracciones</title></head><body><h1>Fracciones</h1>${'<p>Relleno para que tarde.</p>'.repeat(450)}</body></html>`;

async function esperarHasta(cumple: () => Promise<boolean> | boolean, que: string, ms = 30_000): Promise<void> {
  const limite = Date.now() + ms;
  while (!(await cumple())) {
    if (Date.now() > limite) throw new Error(`se agotó el tiempo esperando: ${que}`);
    await new Promise((listo) => setTimeout(listo, 250));
  }
}

async function crearDocente(nombre: string, isDemo = false) {
  const fila = await prisma.user.create({
    data: { email: `${nombre}-${SUFIJO}@kodu.local`, name: `${nombre} Prueba`, emailVerifiedAt: new Date(), aiAccessOverride: true, isDemo },
    select: { id: true, email: true, name: true },
  });
  return { ...fila, token: await createSessionToken({ ...fila, role: 'DOCENTE', aiAccessOverride: true, isDemo, organizationId: null }) };
}

async function main(): Promise<void> {
  const mock = await iniciarMockProveedor();
  const correo = await iniciarMockResend();
  const navegador = await abrirNavegador();
  const motoresDeAntes = await prisma.aiModel.findMany({ select: { id: true, enabled: true, isDefault: true } });
  const docente = await crearDocente('ines');
  const otra = await crearDocente('otra');
  const demo = await crearDocente('demo', true);
  let proveedorId: string | null = null;

  try {
    // El mock pasa a ser el único motor mientras dura la prueba.
    const admin = await (await navegador.newContext()).newPage();
    await iniciarSesion(admin, {
      email: process.env.SEED_ADMIN_EMAIL ?? 'admin@rededucativa.edu.ar',
      password: process.env.SEED_ADMIN_PASSWORD ?? 'Kodu.Admin.2026',
    });
    const alta = await admin.request.post(`${BASE_URL}/api/admin/providers`, {
      data: { kind: `mock-${SUFIJO}`, label: 'Mock primer recurso', baseUrl: mock.url, apiKey: 'clave-de-prueba' },
    });
    assert.equal(alta.status(), 200, await alta.text());
    proveedorId = ((await alta.json()) as { proveedor: { id: string } }).proveedor.id;
    const motor = await admin.request.post(`${BASE_URL}/api/admin/models`, {
      data: { providerId: proveedorId, providerModel: 'mock-primer-recurso', displayName: 'Mock', description: 'Prueba', selectableByTeacher: true },
    });
    assert.equal(motor.status(), 200, await motor.text());
    const motorId = ((await motor.json()) as { motor: { id: string } }).motor.id;
    // Junto: el servidor no puede ver (y recordar) un instante sin ningún motor.
    await prisma.$transaction([
      prisma.aiModel.updateMany({ data: { isDefault: false, enabled: false } }),
      prisma.aiModel.update({ where: { id: motorId }, data: { isDefault: true, enabled: true } }),
    ]);
    const programarLenta = () =>
      mock.programarRespuestaCondicional((cuerpo) => !esPedidoDeChecklist(cuerpo), { html: HTML, chunkDelayMs: 60 });

    const contexto = await navegador.newContext({ viewport: { width: 1280, height: 900 } });
    await contexto.addCookies([{ name: SESSION_COOKIE, value: docente.token, url: BASE_URL }]);
    const abrir = async (ruta: string): Promise<Page> => {
      const page = await contexto.newPage();
      await page.goto(`${BASE_URL}${ruta}`);
      return page;
    };

    // 1.
    programarLenta();
    let page = await abrir('/app');
    const formulario = page.locator('[data-empezar]');
    await page.locator('astro-island:not([ssr]) [data-empezar]').waitFor();
    await formulario.getByLabel('Tema').fill('fracciones equivalentes');
    await formulario.getByLabel('Grado o año').selectOption('5.º grado');
    await formulario.getByText('Quiz').click();
    await formulario.getByRole('button', { name: 'Crear mi recurso' }).click();
    await page.waitForURL(/\/app\/project\//);
    const projectId = page.url().split('/').pop()!;
    await page.getByText('Un quiz de 5 preguntas de opción múltiple sobre fracciones equivalentes, para 5.º grado.').waitFor();
    assert.equal((await prisma.project.findUniqueOrThrow({ where: { id: projectId } })).title, 'Fracciones equivalentes');
    assert.equal(await page.getByRole('dialog').count(), 0, 'no tiene que abrirse ningún cuadro encima');
    console.log('✔ 1. del tema al recurso, con título propio y sin cuadros en el medio');

    // 2.
    const espera = page.locator('[data-espera]');
    await espera.getByText(/Suele tardar/).waitFor();
    await espera.locator('[data-avisar]').click();
    await espera.getByText('Te mandamos un mail cuando esté.').waitFor();
    console.log('✔ 2. dice cuánto tarda y toma el pedido de aviso');

    // 7 (mientras hay un turno en curso, que es cuando importa).
    const hilo = await prisma.chatThread.findFirstOrThrow({ where: { projectId } });
    for (const [quien, estado] of [[otra, 404], [demo, 403]] as const) {
      const ajeno = await navegador.newContext();
      await ajeno.addCookies([{ name: SESSION_COOKIE, value: quien.token, url: BASE_URL }]);
      const respuesta = await ajeno.request.post(`${BASE_URL}/api/projects/${projectId}/avisar`, {
        data: { threadId: hilo.id },
        headers: { Origin: BASE_URL },
      });
      assert.equal(respuesta.status(), estado);
      await ajeno.close();
    }
    console.log('✔ 7. nadie pide avisos sobre recursos ajenos, y la demo tampoco');

    // 3.
    await page.close();
    page = await abrir('/app');
    await page.getByText('Kodu lo está armando ahora').waitFor();
    await page.getByText('Ya está listo, todavía no lo probaste').waitFor({ timeout: 60_000 });
    assert.equal(await page.locator('[data-destacado]').getByText('Probarlo').count(), 1);
    console.log('✔ 3. Mis recursos sigue la creación y avisa cuando está');

    // 4.
    await esperarHasta(() => correo.llamadas.length > 0, 'el mail');
    assert.equal(correo.llamadas.length, 1);
    const mail = correo.llamadas[0]!.body;
    assert.equal(mail.to, docente.email);
    assert.equal(mail.subject, 'Tu recurso ya está listo');
    assert.ok(mail.text!.includes(`/app/project/${projectId}`) && mail.text!.includes('Fracciones equivalentes'));
    console.log('✔ 4. un solo mail, al docente, con el enlace');

    // 5.
    await page.goto(`${BASE_URL}/app/project/${projectId}`);
    await esperarHidratacion(page);
    const siguiente = page.locator('[data-siguiente-paso]');
    await siguiente.waitFor();
    await siguiente.getByRole('button', { name: 'Usarlo en clase' }).click();
    await siguiente.locator('[data-dialogo-qr][open]').waitFor();
    await siguiente.getByRole('button', { name: 'Cerrar' }).click();
    await siguiente.getByRole('button', { name: 'Más fácil' }).click();
    const cuadro = page.getByPlaceholder('Preguntale a Kodu…');
    assert.match(await cuadro.inputValue(), /^Hacelo más fácil/);
    mock.programarRespuestaCondicional(() => true, { texto: 'Listo.', llamarHerramienta: false });
    await cuadro.press('Enter');
    await siguiente.waitFor({ state: 'detached' });
    console.log('✔ 5. "Tu recurso está listo": QR, ajuste escrito y desaparece con el segundo pedido');

    // 6 y 8.
    const vacio = await page.request.post(`${BASE_URL}/api/projects`, { data: {}, headers: { Origin: BASE_URL } });
    const { project: sinNombre } = (await vacio.json()) as { project: { id: string } };
    programarLenta();
    await page.goto(`${BASE_URL}/app/project/${sinNombre.id}`);
    await esperarHidratacion(page);
    assert.equal(await page.getByRole('dialog').count(), 0);
    await page.getByRole('button', { name: 'Un quiz con corrección inmediata' }).click();
    await page.getByLabel('¿Sobre qué tema?').fill('el sistema solar');
    await page.getByRole('button', { name: 'Crear', exact: true }).click();
    await page.locator('[data-avisar]').click();
    await page.getByText('Te mandamos un mail cuando esté.').waitFor();
    await esperarHasta(
      async () => (await prisma.project.findUniqueOrThrow({ where: { id: sinNombre.id } })).title.startsWith('Un quiz de 5 preguntas'),
      'el título del pedido',
    );
    console.log('✔ 6. sin título: lo toma del primer pedido, y el ejemplo se crea de un toque');

    await page.getByRole('button', { name: 'Detener' }).click();
    await page.getByText(/Frenaste este pedido/).waitFor();
    await new Promise((listo) => setTimeout(listo, 2_000));
    assert.equal(correo.llamadas.length, 1, 'frenar a mano no manda mail');
    console.log('✔ 8. "Detener" no manda mail');
  } finally {
    await navegador.close();
    await prisma.user.deleteMany({ where: { id: { in: [docente.id, otra.id, demo.id] } } });
    if (proveedorId) {
      await prisma.aiModel.deleteMany({ where: { providerId: proveedorId } });
      await prisma.aiProvider.delete({ where: { id: proveedorId } });
    }
    for (const { id, ...estado } of motoresDeAntes) await prisma.aiModel.update({ where: { id }, data: estado });
    await mock.detener();
    await correo.detener();
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error('✘', error);
  process.exit(1);
});
