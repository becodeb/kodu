import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import http from 'node:http';
import { PrismaPg } from '@prisma/adapter-pg';
import type { Page } from 'playwright';
import { PrismaClient } from '../src/generated/prisma/client.ts';
import { createSessionToken, SESSION_COOKIE } from '../src/lib/auth/session.ts';
import { abrirNavegador, BASE_URL, esperarHidratacion, iniciarSesion } from './harness.ts';
import { esPedidoDeChecklist, iniciarMockProveedor } from './mock-proveedor.ts';

/**
 * Lo que se vio mirando cómo usan Kodu los docentes, con la IA simulada:
 *
 *  1. Se corta la conexión a mitad de la creación (un proxy que tira el
 *     socket): el editor espera al servidor y muestra el recurso, sin ofrecer
 *     "Reintentar" ni repetir el pedido.
 *  2. Un segundo pedido mientras el primero sigue recibe 409 y no se guarda.
 *  3. Después de "Detener" se puede volver a pedir enseguida.
 *  4. Si el pedido nunca llegó al servidor, ahí sí ofrece reintentar.
 *  5. "Crear recurso" sin escribir nada no crea nada.
 *  6. El Taller pide el tema en la puerta, lo manda solo, y las charlas en las
 *     que nadie escribió no se listan.
 *
 * Ejecutar: KODU_BASE_URL=http://localhost:4322 npx tsx e2e/sin-duplicados.ts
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

async function crearDocente(nombre: string) {
  const fila = await prisma.user.create({
    data: { email: `${nombre}-${SUFIJO}@kodu.local`, name: `${nombre} Prueba`, emailVerifiedAt: new Date(), aiAccessOverride: true, isDemo: false },
    select: { id: true, email: true, name: true },
  });
  return { ...fila, token: await createSessionToken({ ...fila, role: 'DOCENTE', aiAccessOverride: true, isDemo: false, organizationId: null }) };
}

/** Delante del servidor: `modo` dice qué hacer con el pedido a la IA. */
async function iniciarProxy() {
  const destino = new URL(BASE_URL);
  const estado = { modo: 'pasar' as 'pasar' | 'cortar' | 'no-llega', pedidos: 0 };
  const servidor = http.createServer((entrada, salida) => {
    const esIa = entrada.url === '/api/chat/stream';
    if (esIa) estado.pedidos++;
    if (esIa && estado.modo === 'no-llega') return void entrada.socket.destroy();

    const headers = { ...entrada.headers, host: destino.host };
    if (headers.origin) headers.origin = destino.origin;
    const haciaKodu = http.request({ host: destino.hostname, port: destino.port, path: entrada.url, method: entrada.method, headers }, (respuesta) => {
      salida.writeHead(respuesta.statusCode ?? 502, respuesta.headers);
      respuesta.pipe(salida);
      if (esIa && estado.modo === 'cortar') setTimeout(() => salida.destroy(), 700);
    });
    haciaKodu.on('error', () => salida.destroy());
    entrada.pipe(haciaKodu);
  });
  await new Promise<void>((listo) => servidor.listen(0, listo));
  const { port } = servidor.address() as { port: number };
  return { servidor, estado, url: `http://localhost:${port}` };
}

async function main(): Promise<void> {
  const mock = await iniciarMockProveedor();
  const proxy = await iniciarProxy();
  const navegador = await abrirNavegador();
  const motoresDeAntes = await prisma.aiModel.findMany({ select: { id: true, enabled: true, isDefault: true } });
  const docente = await crearDocente('corte');
  let proveedorId: string | null = null;

  try {
    // El mock pasa a ser el único motor mientras dura la prueba.
    const admin = await (await navegador.newContext()).newPage();
    await iniciarSesion(admin, {
      email: process.env.SEED_ADMIN_EMAIL ?? 'admin@rededucativa.edu.ar',
      password: process.env.SEED_ADMIN_PASSWORD ?? 'Kodu.Admin.2026',
    });
    const alta = await admin.request.post(`${BASE_URL}/api/admin/providers`, {
      data: { kind: `mock-${SUFIJO}`, label: 'Mock sin duplicados', baseUrl: mock.url, apiKey: 'clave-de-prueba' },
    });
    assert.equal(alta.status(), 200, await alta.text());
    proveedorId = ((await alta.json()) as { proveedor: { id: string } }).proveedor.id;
    const motor = await admin.request.post(`${BASE_URL}/api/admin/models`, {
      data: { providerId: proveedorId, providerModel: 'mock-sin-duplicados', displayName: 'Mock', description: 'Prueba', selectableByTeacher: true },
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

    const pedidosGuardados = (projectId: string) =>
      prisma.chatMessage.count({ where: { role: 'user', thread: { projectId } } });
    const crearDesdeElBoton = async (page: Page, pedido: string): Promise<string> => {
      await page.getByRole('button', { name: 'Crear recurso' }).first().click();
      await page.getByLabel('Qué querés crear', { exact: true }).fill(pedido);
      await page.getByRole('dialog').getByRole('button', { name: 'Crear mi recurso' }).click();
      await page.waitForURL(/\/app\/project\//);
      return page.url().split('/').pop()!;
    };

    // 5.
    let page = await abrir('/app/taller');
    await esperarHidratacion(page);
    await page.getByRole('button', { name: 'Crear recurso' }).first().click();
    await page.getByRole('dialog').getByRole('button', { name: 'Crear mi recurso' }).click();
    await page.getByText('Contale a Kodu qué querés crear.').waitFor();
    assert.equal(await prisma.project.count({ where: { userId: docente.id } }), 0);
    await page.close();
    console.log('✔ 5. sin pedido no se crea un recurso en blanco');

    // 1.
    programarLenta();
    proxy.estado.modo = 'cortar';
    page = await contexto.newPage();
    await page.goto(`${proxy.url}/app/taller`);
    await esperarHidratacion(page);
    const projectId = await crearDesdeElBoton(page, 'Un quiz de fracciones para 5.º grado');
    await page.getByText('Se cortó la conexión, pero Kodu sigue trabajando').waitFor();
    assert.equal(await page.getByRole('button', { name: 'Reintentar' }).count(), 0);

    // 2.
    const hilo = await prisma.chatThread.findFirstOrThrow({ where: { projectId } });
    const segundo = await page.request.post(`${BASE_URL}/api/chat/stream`, {
      data: { projectId, threadId: hilo.id, message: 'Un quiz de fracciones para 5.º grado' },
      headers: { Origin: BASE_URL },
      timeout: 60_000,
    });
    assert.equal(segundo.status(), 409);
    assert.equal(await pedidosGuardados(projectId), 1);
    console.log('✔ 2. un segundo pedido encima del primero no pasa');

    await page.locator('[data-siguiente-paso]').waitFor({ timeout: 90_000 });
    assert.equal(await page.getByRole('button', { name: 'Reintentar' }).count(), 0);
    assert.equal(proxy.estado.pedidos, 1);
    assert.equal(await pedidosGuardados(projectId), 1);
    assert.equal(await prisma.chatMessage.count({ where: { role: 'assistant', thread: { projectId } } }), 1);
    console.log('✔ 1. se cortó la conexión y el recurso llegó igual, una sola vez');

    // 4.
    proxy.estado.modo = 'no-llega';
    const cuadro = page.getByPlaceholder('Preguntale a Kodu…');
    await cuadro.fill('Ponele más color');
    await cuadro.press('Enter');
    await page.getByRole('button', { name: 'Reintentar' }).waitFor({ timeout: 40_000 });
    assert.equal(await pedidosGuardados(projectId), 1);
    await page.close();
    console.log('✔ 4. si el pedido no llegó, ofrece reintentar');

    // 3.
    programarLenta();
    page = await abrir('/app/taller');
    await esperarHidratacion(page);
    const otroId = await crearDesdeElBoton(page, 'Un simulador de palancas');
    await esperarHasta(async () => (await pedidosGuardados(otroId)) === 1, 'el primer pedido');
    await page.getByRole('button', { name: 'Detener' }).click();
    await page.getByText(/Frenaste este pedido/).waitFor();
    mock.programarRespuestaCondicional(() => true, { texto: 'Dale, sigamos.', llamarHerramienta: false });
    const otroCuadro = page.getByPlaceholder('Preguntale a Kodu…');
    await otroCuadro.fill('¿Qué más se puede hacer?');
    await otroCuadro.press('Enter');
    await page.getByText('Dale, sigamos.').waitFor();
    await page.close();
    console.log('✔ 3. después de "Detener" se puede pedir de nuevo');

    // 6.
    await prisma.ideaSession.create({
      data: { userId: docente.id, mode: 'IDEA', messages: { create: { role: 'assistant', content: 'Contámela.' } } },
    });
    mock.programarRespuestaCondicional(() => true, {
      texto: 'Las palancas dan para mucho.\n<taller>{"ficha":{"tema":"Palancas"},"preguntas":[{"texto":"¿Con qué grado?"}]}</taller>',
      llamarHerramienta: false,
    });
    page = await abrir('/app/taller');
    await esperarHidratacion(page);
    assert.equal(await page.locator('[data-recurso-id]').count(), 0, 'la charla sin empezar no se lista');
    await page.getByRole('textbox', { name: 'Tengo el tema' }).fill('palancas');
    await page.getByRole('button', { name: 'Empezar: Tengo el tema' }).click();
    await page.waitForURL(/\/app\/taller\/.+/);
    await page.getByText('Las palancas dan para mucho.').first().waitFor();
    const charla = page.url().split('/').pop()!;
    const dichos = await prisma.ideaMessage.findMany({ where: { sessionId: charla, role: 'user' } });
    assert.deepEqual(dichos.map((dicho) => dicho.content), ['¿Qué tema vas a dar? → palancas']);
    await page.goto(`${BASE_URL}/app/taller`);
    assert.equal(await page.locator('[data-recurso-id]').count(), 1);
    console.log('✔ 6. el Taller arranca con el tema ya contado y lista sólo charlas empezadas');
  } finally {
    await navegador.close();
    await prisma.user.deleteMany({ where: { id: { in: [docente.id] } } });
    if (proveedorId) {
      await prisma.aiModel.deleteMany({ where: { providerId: proveedorId } });
      await prisma.aiProvider.delete({ where: { id: proveedorId } });
    }
    for (const { id, ...estado } of motoresDeAntes) await prisma.aiModel.update({ where: { id }, data: estado });
    await mock.detener();
    proxy.servidor.close();
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error('✘', error);
  process.exit(1);
});
