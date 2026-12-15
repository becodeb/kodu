import assert from 'node:assert/strict';
import type { StreamEvent } from '../src/lib/client/api.ts';
import {
  aplicarEventoDelTurno,
  nuevoEstadoDelTurno,
  type AccionesDelTurno,
  type EstadoDelTurno,
} from '../src/components/workspace/turnoChat.ts';

/**
 * Pruebas unitarias de `aplicarEventoDelTurno` (turnoChat.ts): cómo cada
 * evento del stream del chat cambia el turno en curso y qué le pide a la
 * pantalla. Es la parte de `handleSend` (Workspace.tsx) que se sacó a un
 * módulo puro para poder probarla sin montar el editor.
 *
 * Sin Prisma ni navegador. Ejecutar con: npx tsx e2e/unidad-turno-chat.ts
 */

let fallas = 0;

async function prueba(nombre: string, fn: () => void | Promise<void>): Promise<void> {
  try {
    await fn();
    console.log(`✔ ${nombre}`);
  } catch (error) {
    fallas++;
    console.error(`✖ ${nombre}`);
    console.error(`  ${(error as Error).message}`);
  }
}

/** Acciones que sólo anotan lo que se pidió, en orden. */
function accionesQueAnotan(): { acciones: AccionesDelTurno; llamadas: [string, unknown][] } {
  const llamadas: [string, unknown][] = [];
  const anotar = (nombre: string) => (valor: unknown) => void llamadas.push([nombre, valor]);
  return {
    llamadas,
    acciones: {
      texto: anotar('texto'),
      fase: anotar('fase'),
      aviso: anotar('aviso'),
      htmlParcial: anotar('htmlParcial'),
      htmlFinal: anotar('htmlFinal'),
      checklist: anotar('checklist'),
      versiones: anotar('versiones'),
      error: anotar('error'),
      cerrar: (evento, cierre) => void llamadas.push(['cerrar', { evento, cierre }]),
    },
  };
}

function aplicarTodos(turno: EstadoDelTurno, eventos: StreamEvent[], acciones: AccionesDelTurno): void {
  for (const evento of eventos) aplicarEventoDelTurno(turno, evento, acciones);
}

const HTML_INICIAL = '<html><body>inicial</body></html>';
const DONE: StreamEvent = { type: 'done', messageId: 'm-1', userMessageId: 'u-1', codeUpdated: true, content: 'Listo' };

await prueba('text: acumula el texto y pasa a "writing"', () => {
  const turno = nuevoEstadoDelTurno(HTML_INICIAL);
  const { acciones, llamadas } = accionesQueAnotan();
  aplicarTodos(turno, [{ type: 'text', delta: 'Ho' }, { type: 'text', delta: 'la' }], acciones);
  assert.equal(turno.texto, 'Hola');
  assert.deepEqual(llamadas, [
    ['texto', 'Ho'],
    ['fase', 'writing'],
    ['texto', 'Hola'],
    ['fase', 'writing'],
  ]);
});

await prueba('code_delta arma un parcial; code_reset lo tira', () => {
  const turno = nuevoEstadoDelTurno(HTML_INICIAL);
  const { acciones, llamadas } = accionesQueAnotan();
  aplicarTodos(turno, [{ type: 'code_start' }, { type: 'code_delta', delta: '{"html":"<p>a' }], acciones);
  assert.equal(turno.argumentosCrudos, '{"html":"<p>a');
  assert.deepEqual(llamadas[0], ['fase', 'coding']);
  assert.equal(llamadas[1]![0], 'htmlParcial');
  assert.match(String(llamadas[1]![1]), /<p>a/);

  aplicarEventoDelTurno(turno, { type: 'code_reset' }, acciones);
  assert.equal(turno.argumentosCrudos, '');
  assert.deepEqual(llamadas.at(-1), ['htmlParcial', null]);
});

await prueba('code: el último "code" decide si el turno cambió el recurso', () => {
  const turno = nuevoEstadoDelTurno(HTML_INICIAL);
  const { acciones, llamadas } = accionesQueAnotan();
  aplicarEventoDelTurno(turno, { type: 'code', html: '<html>nuevo</html>' }, acciones);
  assert.equal(turno.cambioElHtml, true);
  assert.equal(turno.ultimoHtml, '<html>nuevo</html>');
  assert.deepEqual(llamadas, [
    ['htmlFinal', '<html>nuevo</html>'],
    ['fase', 'coding'],
    ['htmlParcial', null],
  ]);

  // Un segundo "code" (reintento, otro motor) que vuelve al HTML inicial
  // deja el turno como "sin cambios": sólo cuenta el último.
  aplicarEventoDelTurno(turno, { type: 'code', html: HTML_INICIAL }, acciones);
  assert.equal(turno.cambioElHtml, false);
  assert.equal(turno.ultimoHtml, HTML_INICIAL);
});

await prueba('variant: las versiones quedan ordenadas por índice y se pasan al cerrar', () => {
  const turno = nuevoEstadoDelTurno(HTML_INICIAL);
  const { acciones, llamadas } = accionesQueAnotan();
  aplicarTodos(
    turno,
    [
      { type: 'variant', index: 2, ready: false },
      { type: 'variant', index: 1, ready: false },
      { type: 'variant', index: 1, ready: true },
      DONE,
    ],
    acciones,
  );
  assert.deepEqual(turno.versiones, [
    { index: 1, ready: true },
    { index: 2, ready: false },
  ]);
  const cierre = llamadas.find(([nombre]) => nombre === 'cerrar')![1] as {
    cierre: { cambioElHtml: boolean; versionesDelTurno: unknown };
  };
  assert.deepEqual(cierre.cierre, { cambioElHtml: false, versionesDelTurno: turno.versiones });
});

await prueba('done: guarda el id del mensaje y cierra con lo acumulado', () => {
  const turno = nuevoEstadoDelTurno(HTML_INICIAL);
  const { acciones, llamadas } = accionesQueAnotan();
  aplicarTodos(turno, [{ type: 'code', html: '<html>otro</html>' }, DONE], acciones);
  assert.equal(turno.mensajeId, 'm-1');
  assert.deepEqual(llamadas.at(-1), [
    'cerrar',
    { evento: DONE, cierre: { cambioElHtml: true, versionesDelTurno: null } },
  ]);
});

await prueba('notice, phase, checklist y error pasan directo a la pantalla sin tocar el turno', () => {
  const turno = nuevoEstadoDelTurno(HTML_INICIAL);
  const antes = structuredClone(turno);
  const { acciones, llamadas } = accionesQueAnotan();
  const error: StreamEvent = { type: 'error', message: 'La IA no respondió.' };
  aplicarTodos(
    turno,
    [
      { type: 'notice', message: 'Esperando…' },
      { type: 'phase', phase: 'planificando' },
      { type: 'checklist', items: [] },
      error,
    ],
    acciones,
  );
  assert.deepEqual(turno, antes);
  assert.deepEqual(llamadas, [
    ['aviso', 'Esperando…'],
    ['fase', 'planificando'],
    ['checklist', []],
    ['error', error],
  ]);
});

if (fallas > 0) {
  console.error(`\n✖ e2e/unidad-turno-chat.ts: ${fallas} prueba(s) fallaron`);
  process.exitCode = 1;
} else {
  console.log('\n✔ e2e/unidad-turno-chat.ts: todas las pruebas pasaron');
}
