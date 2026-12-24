import 'dotenv/config';
import assert from 'node:assert/strict';
import {
  armarInforme,
  motivoLegible,
  parsearRangoComportamiento,
  temasDelPedido,
  type DatosComportamiento,
} from '../src/lib/admin/comportamiento.ts';
import { eventoDeAccion, eventoDePagina, puntoDeBloqueo } from '../src/lib/uso/eventos.ts';
import { esNavegacion } from '../src/lib/uso/registrar.ts';

/**
 * Pruebas puras del informe de comportamiento (`/admin/comportamiento`) y de
 * qué pedidos se miden. Fixtures en memoria, sin base.
 *
 * Ejecutar con: npx tsx e2e/unidad-comportamiento.ts
 */

const AHORA = new Date('2026-12-24T15:00:00Z');
const hace = (dias: number) => new Date(AHORA.getTime() - dias * 24 * 60 * 60 * 1000);
const ID = '04cf2081-1111-4222-8333-944455556666';

function vacio(): DatosComportamiento {
  return {
    usuarios: [], proyectos: [], turnos: [], usosIa: [], ideas: [], reglas: [], adjuntos: [], eventos: [],
    anonimas: {}, midiendoDesde: null,
  };
}
const usuario = (id: string, dias: number) => ({ id, nombre: `Docente ${id}`, createdAt: hace(dias) });
const turno = (userId: string, projectId: string, extra: Partial<DatosComportamiento['turnos'][number]> = {}) => ({
  userId, projectId, createdAt: hace(5), esAjuste: false, fallo: false, duracionMs: null, pedido: 'un juego de fracciones',
  deshecho: false, defecto: false, codigoEditado: false, carita: null, ...extra,
});
const evento = (nombre: string, userId: string, extra: Partial<DatosComportamiento['eventos'][number]> = {}) => ({
  nombre, userId, projectId: null, detalle: null, createdAt: hace(3), ...extra,
});

let fallas = 0;
function prueba(nombre: string, fn: () => void): void {
  try {
    fn();
    console.log(`✔ ${nombre}`);
  } catch (error) {
    fallas++;
    console.error(`✖ ${nombre}\n  ${(error as Error).message}`);
  }
}

prueba('sin datos no hay porcentajes, ni hallazgos, ni divisiones por cero', () => {
  const { informe, cuentasQuietas } = armarInforme(vacio(), 90, AHORA);
  assert.equal(informe.embudo[0]!.porcentaje, null);
  assert.deepEqual(informe.hallazgos, []);
  assert.deepEqual(cuentasQuietas, []);
  assert.equal(informe.correcciones.medianaAjustes, null);
});

prueba('el embudo es acumulado: cada paso exige los anteriores', () => {
  const datos = vacio();
  datos.usuarios = [usuario('a', 10), usuario('b', 10), usuario('c', 10), usuario('viejo', 200)];
  datos.proyectos = [
    { id: 'pa', userId: 'a', createdAt: hace(9), isInGallery: false, visitas: 4, vacio: false },
    { id: 'pb', userId: 'b', createdAt: hace(9), isInGallery: false, visitas: 0, vacio: false },
  ];
  datos.usosIa = [
    { userId: 'a', createdAt: hace(9) },
    { userId: 'a', createdAt: hace(2) },
    // c charló en el Taller pero nunca creó: usó la IA, no pasa del primer paso.
    { userId: 'c', createdAt: hace(9) },
  ];
  const { informe } = armarInforme(datos, 30, AHORA);
  assert.deepEqual(informe.embudo.map((paso) => paso.docentes), [3, 2, 1, 1, 1]);
});

prueba('"no hicieron nada" deja afuera a quien tiene ideas, a la cuenta de hoy y marca a la bloqueada', () => {
  const datos = vacio();
  datos.usuarios = [usuario('quieta', 5), usuario('bloqueada', 6), usuario('taller', 5), usuario('hoy', 0.2)];
  datos.ideas = [{ userId: 'taller', createdAt: hace(4) }];
  datos.eventos = [evento('bloqueado', 'bloqueada', { detalle: 'inicio:no_credits' })];
  const { informe, cuentasQuietas } = armarInforme(datos, 90, AHORA);
  assert.deepEqual(cuentasQuietas.map((cuenta) => cuenta.id), ['quieta', 'bloqueada']);
  assert.deepEqual(cuentasQuietas.map((cuenta) => cuenta.volvio), [false, true]);
  assert.deepEqual(informe.sinHacerNada, { total: 2, volvieron: 1, bloqueadas: 1 });
  assert.equal(informe.bloqueos[0]!.motivo, 'Entró y no podía crear: sin créditos');
});

prueba('no dice "nadie lo usa" de algo que se mide hace menos de una semana', () => {
  const datos = vacio();
  const estado = (informe: ReturnType<typeof armarInforme>['informe'], nombre: string) =>
    informe.funciones.find((funcion) => funcion.nombre === nombre)!.estado;
  datos.midiendoDesde = hace(2);
  assert.equal(estado(armarInforme(datos, 90, AHORA).informe, 'Código QR'), 'midiendo');
  assert.equal(estado(armarInforme(datos, 90, AHORA).informe, 'Taller de ideas'), 'sin_uso');
  datos.midiendoDesde = hace(8);
  assert.equal(estado(armarInforme(datos, 90, AHORA).informe, 'Código QR'), 'sin_uso');
});

prueba('un recurso sin visitas pero abierto por su dueño cuenta como usado; el vacío, no', () => {
  const datos = vacio();
  datos.usuarios = [usuario('a', 10)];
  const proyecto = (id: string) => ({ id, userId: 'a', createdAt: hace(5), isInGallery: false, visitas: 0, vacio: id === 'vacio' });
  datos.proyectos = [proyecto('proyectado'), proyecto('guardado'), proyecto('vacio')];
  datos.eventos = [evento('recurso_abierto', 'a', { projectId: 'proyectado' })];
  const { recursos } = armarInforme(datos, 90, AHORA).informe;
  assert.deepEqual([recursos.creados, recursos.vacios, recursos.terminados, recursos.guardados], [3, 1, 2, 1]);
});

prueba('las correcciones cuentan ajustes por recurso y señales', () => {
  const datos = vacio();
  datos.turnos = [
    turno('a', 'p1', { defecto: true }),
    turno('a', 'p1', { esAjuste: true, pedido: 'No funciona el botón', deshecho: true }),
    turno('a', 'p1', { esAjuste: true, pedido: 'Cambiá el color del fondo' }),
    turno('a', 'p2', { carita: 'BAD' }),
    turno('a', 'p2', { esAjuste: true, pedido: 'poné mi escuela', createdAt: hace(200) }),
  ];
  const { correcciones } = armarInforme(datos, 90, AHORA).informe;
  assert.equal(correcciones.turnos, 4);
  assert.equal(correcciones.recursosAjustados, 1);
  assert.deepEqual([correcciones.seQuejaron, correcciones.deshechos, correcciones.caritas.malas], [1, 1, 1]);
  assert.deepEqual(correcciones.temas.map((tema) => tema.nombre).sort(), ['Algo no funciona', 'Colores y diseño']);
});

prueba('avisa cuando muchas cuentas nuevas no hacen nada, y no con dos casos', () => {
  const datos = vacio();
  datos.usuarios = ['a', 'b', 'c', 'd', 'e'].map((id) => usuario(id, 10));
  assert.match(armarInforme(datos, 90, AHORA).informe.hallazgos[0]!.titulo, /5 de 5 cuentas nuevas no hicieron nada/);
  datos.usuarios = datos.usuarios.slice(0, 2);
  assert.deepEqual(armarInforme(datos, 90, AHORA).informe.hallazgos, []);
});

prueba('la espera es la mediana de crear, sin contar ajustes, y avisa si es larga', () => {
  const datos = vacio();
  datos.turnos = [100, 240, 251, 300, 458].map((s) => turno('a', `p${s}`, { duracionMs: s * 1000 }));
  datos.turnos.push(turno('a', 'p100', { esAjuste: true, duracionMs: 5_000 }));
  const { espera, hallazgos } = armarInforme(datos, 90, AHORA).informe;
  assert.deepEqual([espera.segundosTipicos, espera.creaciones], [251, 5]);
  assert.ok(hallazgos.some((hallazgo) => hallazgo.titulo === 'Crear un recurso tarda 4 min 11 s'));
});

prueba('temas, motivos y rango', () => {
  assert.deepEqual(temasDelPedido('Hacelo MÁS GRANDE para el celular'), ['Tamaño y ubicación', 'Celular']);
  assert.deepEqual(temasDelPedido('sumá a mi gato'), ['Otros cambios']);
  assert.equal(motivoLegible('pedido:license_canceled'), 'Le pidió algo a la IA: licencia de la institución vencida o sin pagar');
  assert.equal(parsearRangoComportamiento('0'), 0);
  assert.equal(parsearRangoComportamiento('x'), 90);
  assert.equal(parsearRangoComportamiento(null), 90);
});

prueba('qué rutas se miden', () => {
  assert.equal(eventoDePagina('/gallery/')?.evento, 'pagina_galeria');
  assert.deepEqual(eventoDePagina(`/app/project/${ID}`), { evento: 'editor_abierto', projectId: ID });
  assert.equal(eventoDePagina('/admin'), null);
  assert.equal(eventoDePagina('/p/algo'), null);
  assert.equal(eventoDeAccion('POST', `/api/projects/${ID}/duplicate`)?.evento, 'recurso_copiado');
  assert.equal(eventoDeAccion('DELETE', `/api/projects/${ID}`)?.evento, 'recurso_borrado');
  assert.equal(puntoDeBloqueo('POST', '/api/chat/stream'), 'pedido');
  assert.equal(puntoDeBloqueo('GET', '/api/projects'), null);
});

prueba('sólo cuenta navegaciones de personas', () => {
  const pedido = (headers: Record<string, string>) => esNavegacion(new Request('http://x/', { headers }));
  assert.equal(pedido({ 'sec-fetch-dest': 'document', 'user-agent': 'Mozilla/5.0' }), true);
  assert.equal(pedido({ 'user-agent': 'curl/8' }), false);
  assert.equal(pedido({ 'sec-fetch-dest': 'iframe' }), false);
  assert.equal(pedido({ 'sec-fetch-dest': 'document', 'sec-purpose': 'prefetch' }), false);
});

if (fallas > 0) process.exit(1);
console.log('\n✔ e2e/unidad-comportamiento.ts: todo pasó');
process.exit(0);
