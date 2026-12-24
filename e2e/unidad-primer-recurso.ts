import 'dotenv/config';
import assert from 'node:assert/strict';
import { minutosDeEspera } from '../src/lib/ai/espera.ts';
import { tituloDesdePedido } from '../src/lib/client/titulo-pedido.ts';

/** Título a partir del pedido y cálculo de la espera. `npx tsx e2e/unidad-primer-recurso.ts` */

assert.equal(tituloDesdePedido('fracciones equivalentes'), 'Fracciones equivalentes');
assert.equal(tituloDesdePedido('Un quiz de fracciones. Que tenga 5 preguntas.'), 'Un quiz de fracciones');
assert.equal(tituloDesdePedido('El ciclo del agua\npara 4.º'), 'El ciclo del agua');
assert.equal(tituloDesdePedido('  \n '), 'Nuevo Recurso');
const largo = tituloDesdePedido('un simulador interactivo de la caída libre en distintos planetas para segundo año');
assert.ok(largo.length <= 60 && largo.endsWith('…') && !largo.includes('  '), largo);
assert.ok(tituloDesdePedido('x'.repeat(200)).length <= 60);
console.log('✔ título desde el pedido');

const min = 60_000;
assert.equal(minutosDeEspera([]), 4);
assert.equal(minutosDeEspera([min, min]), 4, 'con muy pocas creaciones va el valor por defecto');
assert.equal(minutosDeEspera([1 * min, 2 * min, 4.2 * min, 6 * min, 9 * min]), 5);
assert.equal(minutosDeEspera([1, 1, 1, 1, 1]), 1);
console.log('✔ minutos de espera');
process.exit(0);
