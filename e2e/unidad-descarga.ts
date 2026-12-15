import assert from 'node:assert/strict';
import { armarParaDescargar, nombreDeArchivo, type Traer } from '../src/lib/descarga.ts';

/**
 * Descarga para usar sin internet (src/lib/descarga.ts), con un `traer` falso.
 * Ejecutar con: npx tsx e2e/unidad-descarga.ts
 */

const SITIO = 'https://kodu.ejemplo';
const CSS_GOOGLE = `/* cyrillic */
@font-face { font-family: 'Kalam'; src: url(https://fonts.gstatic.com/s/kalam/cyr.woff2) format('woff2'); }
/* latin-ext */
@font-face { font-family: 'Kalam'; src: url(https://fonts.gstatic.com/s/kalam/ext.woff2) format('woff2'); }
/* latin */
@font-face { font-family: 'Kalam'; src: url(https://fonts.gstatic.com/s/kalam/lat.woff2) format('woff2'); }`;

const pedidos: string[] = [];
const enc = (s: string) => new TextEncoder().encode(s);
const traer: Traer = async (url) => {
  pedidos.push(url);
  if (url === 'https://cdn.tailwindcss.com') return enc('window.tw=1;var s="</script>";');
  if (url.startsWith('https://cdn.jsdelivr.net/npm/lucide')) return enc('window.lucide={createIcons(){}};');
  if (url.startsWith('https://fonts.googleapis.com/')) return enc(CSS_GOOGLE);
  if (url.endsWith('lat.woff2')) return new Uint8Array([1, 2, 3]);
  if (url.endsWith('ext.woff2')) return new Uint8Array([4, 5]);
  return null; // unpkg cae: queda como estaba
};

const html = `<!DOCTYPE html><html><head>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Kalam:wght@700&display=swap" rel="stylesheet">
<script src="https://cdn.tailwindcss.com"></script>
<script defer src="https://cdn.jsdelivr.net/npm/lucide@1.47.0/dist/umd/lucide.min.js"></script>
<script src="https://unpkg.com/algo@1/x.js"></script>
<script src="https://malicioso.ejemplo/x.js"></script>
<script type="module" src="https://cdn.jsdelivr.net/npm/three@0.160/+esm"></script>
</head><body><img src="/uploads/a.webp"><a href="//otro.ejemplo/">x</a><script src="/recursos/celula/visor-v1.js"></script></body></html>`;

const salida = await armarParaDescargar(html, SITIO, traer);

assert.match(salida, /<script data-kodu-origen="https:\/\/cdn\.tailwindcss\.com">window\.tw=1;var s="<\\\/script>";<\/script>/);
assert.match(salida, /<script data-kodu-origen="https:\/\/cdn\.jsdelivr\.net[^"]+">window\.lucide=/);
assert.doesNotMatch(salida, /defer/);
console.log('✔ los scripts de CDN quedan adentro, sin defer y con </script> escapado');

assert.match(salida, /<script src="https:\/\/unpkg\.com\/algo@1\/x\.js"><\/script>/);
assert.match(salida, /<script src="https:\/\/malicioso\.ejemplo\/x\.js"><\/script>/);
assert.ok(!pedidos.some((p) => p.includes('malicioso')));
assert.match(salida, /<script type="module" src="https:\/\/cdn\.jsdelivr\.net\/npm\/three@0\.160\/\+esm"><\/script>/);
console.log('✔ lo que no se pudo traer, los módulos y los hosts fuera de la lista quedan igual');

assert.doesNotMatch(salida, /preconnect/);
assert.doesNotMatch(salida, /cyrillic|cyr\.woff2/);
assert.match(salida, /url\(data:font\/woff2;base64,AQID\)/);
assert.match(salida, /url\(data:font\/woff2;base64,BAU=\)/);
assert.ok(!pedidos.some((p) => p.endsWith('cyr.woff2')));
console.log('✔ las tipografías van en base64, sólo los alfabetos latinos');

assert.match(salida, /<img src="https:\/\/kodu\.ejemplo\/uploads\/a\.webp">/);
assert.match(salida, /<script src="https:\/\/kodu\.ejemplo\/recursos\/celula\/visor-v1\.js">/);
assert.match(salida, /href="\/\/otro\.ejemplo\/"/);
console.log('✔ las rutas del sitio pasan a absolutas; las "//" no se tocan');

const conConfig = '<html><head><script src="https://cdn.tailwindcss.com"></script><script>tailwind.config = {}</script></head></html>';
assert.doesNotMatch(await armarParaDescargar(conConfig, SITIO, traer), /window\.tailwind = window\.tailwind/);
assert.match(await armarParaDescargar(conConfig, SITIO, async () => null), /<head><script>window\.tailwind = window\.tailwind \|\| \{\};<\/script>/);
console.log('✔ si Tailwind no entró, tailwind.config no rompe sin internet');

assert.equal(nombreDeArchivo('Fracciones: 3.º A / B'), 'Fracciones 3.º A B.html');
assert.equal(nombreDeArchivo('   '), 'recurso.html');
console.log('✔ nombre de archivo legible y sin caracteres prohibidos');

console.log('\n✔ e2e/unidad-descarga.ts: todo pasó');
