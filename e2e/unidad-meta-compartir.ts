import assert from 'node:assert/strict';
import { agregarMetaParaCompartir } from '../src/lib/meta-compartir.ts';

/**
 * Etiquetas para la vista previa al compartir `/p/:slug` (src/lib/meta-compartir.ts).
 * Ejecutar con: npx tsx e2e/unidad-meta-compartir.ts
 */

const datos = {
  titulo: 'Fracciones con "pizza" <y> & más',
  descripcion: 'Compará porciones.',
  imagen: 'https://kodu.ejemplo/uploads/screenshots/a.webp',
  url: 'https://kodu.ejemplo/p/fracciones-abc',
};

// Va justo después de <head>, con los valores escapados.
const conHead = agregarMetaParaCompartir('<!doctype html><html><head><title>x</title></head><body></body></html>', datos);
assert.ok(conHead.startsWith('<!doctype html><html><head>\n<meta property="og:title"'));
assert.match(conHead, /content="Fracciones con &quot;pizza&quot; &lt;y&gt; &amp; más"/);
assert.match(conHead, /<meta property="og:image" content="https:\/\/kodu\.ejemplo\/uploads\/screenshots\/a\.webp">/);
assert.match(conHead, /<meta property="og:url" content="https:\/\/kodu\.ejemplo\/p\/fracciones-abc">/);
assert.match(conHead, /<meta name="twitter:card" content="summary_large_image">/);
console.log('✔ inserta las etiquetas después de <head> y escapa los valores');

// Sin <head>: después de <html>; sin ninguno de los dos: al principio.
assert.match(agregarMetaParaCompartir('<html lang="es"><body>hola</body></html>', datos), /^<html lang="es">\n<meta property="og:title"/);
assert.match(agregarMetaParaCompartir('<p>suelto</p>', datos), /^<meta property="og:title"/);
console.log('✔ sin <head> va después de <html>, y si no hay ninguno, al principio');

// Sin descripción: una genérica, nunca vacía.
assert.match(agregarMetaParaCompartir('<head></head>', { ...datos, descripcion: '  ' }), /og:description" content="Un recurso interactivo hecho con Kodu\."/);
console.log('✔ sin descripción usa una genérica');

// Para los buscadores: descripción y canónica, salvo que el recurso traiga las suyas.
assert.match(conHead, /<meta name="description" content="Compará porciones\.">/);
assert.match(conHead, /<link rel="canonical" href="https:\/\/kodu\.ejemplo\/p\/fracciones-abc">/);
const conLasSuyas = agregarMetaParaCompartir('<head><meta name="description" content="La mía"><link rel="canonical" href="https://otro/x"></head>', datos);
assert.equal(conLasSuyas.match(/name="description"/g)?.length, 1);
assert.equal(conLasSuyas.match(/rel="canonical"/g)?.length, 1);
assert.doesNotMatch(agregarMetaParaCompartir('<head></head>', { ...datos, descripcion: null }), /name="description"/);
console.log('✔ suma descripción y canónica para buscadores sin pisar las del recurso');

// Si el recurso ya trae og:title, no se toca.
const propio = '<head><meta property="og:title" content="Mío"></head>';
assert.equal(agregarMetaParaCompartir(propio, datos), propio);
console.log('✔ respeta un og:title que ya trae el recurso');

console.log('\nTodo OK.');
