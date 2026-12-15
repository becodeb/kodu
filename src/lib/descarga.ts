/**
 * "Descargar" un recurso como un único archivo .html que anda sin internet.
 *
 * Muchas aulas no tienen conexión o la tienen a ratos. El recurso, tal como
 * se guarda, pide a la red Tailwind, Lucide y las tipografías del kit: abierto
 * desde un pendrive o desde el escritorio, sin internet llega sin estilos ni
 * íconos. Acá se mete todo adentro del mismo archivo:
 *
 *  - `<script src>` de los CDN espejados → `<script>` con el código adentro.
 *  - `<link rel="stylesheet">` de Google Fonts → `<style>` con las fuentes en
 *    base64 (sólo los subconjuntos latinos: el castellano no usa otros).
 *  - Rutas que empiezan con `/` → absolutas al sitio, para que al menos con
 *    internet sigan andando desde un archivo local.
 *
 * Lo que no se pudo traer queda como estaba: con internet anda igual que el
 * link público. La función no sale a la red por su cuenta: recibe `traer`,
 * así la prueba de unidad no depende de los CDN.
 */

export type Traer = (url: string) => Promise<Uint8Array | null>;

const HOSTS_SCRIPTS = new Set(['cdn.tailwindcss.com', 'cdn.jsdelivr.net', 'unpkg.com']);
const HOSTS_FUENTES_CSS = new Set(['fonts.googleapis.com']);
const HOSTS_FUENTES = new Set(['fonts.gstatic.com']);

const SCRIPT_EXTERNO = /<script\b([^>]*?)\s+src=(["'])(https:\/\/[^"']+)\2([^>]*)>\s*<\/script>/gi;
const LINK_TAG = /<link\b[^>]*>/gi;
const SUBCONJUNTOS_LATINOS = /\/\*\s*(latin|latin-ext)\s*\*\/\s*(@font-face\s*\{[^}]*\})/g;

function host(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

function atributo(tag: string, nombre: string): string | null {
  const m = new RegExp(`\\b${nombre}=(["'])(.*?)\\1`, 'i').exec(tag);
  return m ? m[2] : null;
}

const texto = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

/** Un `</script` dentro del código cerraría el bloque antes de tiempo. */
const scriptSeguro = (codigo: string) => codigo.replace(/<\/script/gi, '<\\/script');

async function fuentesEnLinea(css: string, traer: Traer): Promise<string> {
  // Google entrega un bloque por alfabeto (cirílico, griego, vietnamita…).
  // Si el CSS no trae esos comentarios, se usa entero.
  const bloques = [...css.matchAll(SUBCONJUNTOS_LATINOS)].map((m) => m[2]);
  const elegidos = bloques.length > 0 ? bloques : [css];

  const salida: string[] = [];
  for (const bloque of elegidos) {
    let nuevo = bloque;
    for (const m of bloque.matchAll(/url\((["']?)(https:\/\/[^)"']+)\1\)/g)) {
      const url = m[2];
      if (!HOSTS_FUENTES.has(host(url) ?? '')) continue;
      const bytes = await traer(url);
      if (!bytes) continue;
      const tipo = url.endsWith('.woff2') ? 'font/woff2' : url.endsWith('.woff') ? 'font/woff' : 'font/ttf';
      nuevo = nuevo.replace(m[0], `url(data:${tipo};base64,${Buffer.from(bytes).toString('base64')})`);
    }
    salida.push(nuevo);
  }
  return salida.join('\n');
}

export async function armarParaDescargar(html: string, sitio: string, traer: Traer): Promise<string> {
  let salida = html;

  // 1. Rutas del propio sitio, absolutas (src="/..." y href="/...", no "//...").
  //    Antes de meter el código de los CDN, para no tocar nada adentro de él.
  const base = sitio.replace(/\/$/, '');
  salida = salida.replace(/(\s(?:src|href)=)(["'])\/(?!\/)/gi, (_m, attr: string, q: string) => `${attr}${q}${base}/`);

  // 2. Scripts de CDN, adentro.
  const scripts = [...salida.matchAll(SCRIPT_EXTERNO)];
  for (const m of scripts) {
    const [tag, antes, , url, despues] = m;
    if (!HOSTS_SCRIPTS.has(host(url) ?? '')) continue;
    // Un módulo importa otros por ruta relativa al CDN: adentro del archivo
    // esas rutas no existen. Queda como estaba (anda con internet).
    if (/\btype=(["'])module\1/i.test(`${antes}${despues}`)) continue;
    const bytes = await traer(url);
    if (!bytes) continue;
    // Un script en línea no admite async/defer: se ejecuta en su lugar, que es
    // donde el autor lo puso.
    const atributos = `${antes}${despues}`.replace(/\s+(async|defer)\b(=(["']).*?\3)?/gi, '');
    salida = salida.replace(tag, () => `<script${atributos} data-kodu-origen="${url}">${scriptSeguro(texto(bytes))}</script>`);
  }

  // Si Tailwind no se pudo meter adentro, sin internet el
  // `tailwind.config = {…}` del recurso tira "tailwind is not defined" y corta
  // ese script. Los estilos igual están (precompilados); esto evita el error.
  if (/\btailwind\.config\s*=/.test(salida) && !salida.includes('data-kodu-origen="https://cdn.tailwindcss.com')) {
    const head = /<head\b[^>]*>/i.exec(salida);
    const guarda = '<script>window.tailwind = window.tailwind || {};</script>';
    salida = head ? salida.slice(0, head.index + head[0].length) + guarda + salida.slice(head.index + head[0].length) : guarda + salida;
  }

  // 3. Tipografías: el CSS de Google Fonts, con las fuentes adentro.
  for (const [tag] of [...salida.matchAll(LINK_TAG)]) {
    const href = atributo(tag, 'href');
    const rel = (atributo(tag, 'rel') ?? '').toLowerCase();
    if (!href) continue;
    const h = host(href) ?? '';
    if (rel.includes('preconnect') && (HOSTS_FUENTES_CSS.has(h) || HOSTS_FUENTES.has(h))) {
      salida = salida.replace(tag, '');
      continue;
    }
    if (!rel.includes('stylesheet') || !HOSTS_FUENTES_CSS.has(h)) continue;
    const bytes = await traer(href);
    if (!bytes) continue;
    const css = await fuentesEnLinea(texto(bytes), traer);
    salida = salida.replace(tag, () => `<style data-kodu-origen="${href.replace(/"/g, '&quot;')}">${css.replace(/<\/style/gi, '<\\/style')}</style>`);
  }

  return salida;
}

/** Nombre de archivo legible para la descarga: "Fracciones 3.º A.html". */
export function nombreDeArchivo(titulo: string): string {
  const limpio = titulo.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  return `${limpio || 'recurso'}.html`;
}
