import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium, type Page } from 'playwright';

/**
 * Batería automática de chequeos de navegador sobre un lote de resultados de
 * `correr.ts` — un `AiModel`/nivel produce un `recurso.html`, y esto abre ESE
 * HTML tal cual en Chromium (headless, `/usr/bin/chromium` — mismo binario
 * que `e2e/harness.ts`) para juntar señales objetivas: errores de consola,
 * pedidos fallidos (típicamente el CDN de Tailwind/lucide, si no hay salida
 * a internet), capturas en dos anchos, y una interacción mínima ("smoke").
 *
 * No reemplaza la rúbrica manual (funciona/cumple el pedido/lógica
 * correcta/calidad de UI): eso lo completa un humano en
 * `evaluacion-manual.json`, que `galeria.ts` lee aparte.
 *
 * Uso: `npx tsx experimentos/razonamiento/evaluar.ts --etiqueta <etiqueta> [--forzar]`
 */

const DIR_EXPERIMENTO = path.dirname(fileURLToPath(import.meta.url));
const RESULTADOS_DIR = path.join(DIR_EXPERIMENTO, 'resultados');

const VIEWPORT_ESCRITORIO = { width: 1280, height: 800 };
// Nunca por debajo de 500px de ancho: Chromium headless clampea el viewport
// (ver e2e/harness.ts y la nota de memoria "chromium-headless-500px-clamp").
const VIEWPORT_TABLET = { width: 820, height: 1180 };

const TIMEOUT_POR_RECURSO_MS = 35_000;
const MAX_BOTONES = 8;
const MAX_TAPS_CANVAS_SVG = 4;
const VALORES_RANGE = [0, 0.5, 1]; // fracción del [min, max] de cada <input type="range">

interface Opciones {
  etiqueta: string;
  forzar: boolean;
}

function parseArgs(argv: string[]): Opciones {
  let etiqueta: string | null = null;
  let forzar = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--etiqueta') etiqueta = argv[++i] ?? null;
    else if (arg === '--forzar') forzar = true;
    else throw new Error(`Argumento desconocido: "${arg}"`);
  }
  if (!etiqueta) throw new Error('Falta --etiqueta <nombre>');
  return { etiqueta, forzar };
}

interface EntradaConsola {
  tipo: string;
  texto: string;
}

interface PedidoFallido {
  url: string;
  falla: string;
}

interface ResultadoEvaluacion {
  carpeta: string;
  evaluadoEn: string;
  cargaOk: boolean;
  errorCarga: string | null;
  consoleErrorsAntes: EntradaConsola[];
  consoleErrorsDespues: EntradaConsola[];
  pageErrorsAntes: string[];
  pageErrorsDespues: string[];
  requestsFallidos: PedidoFallido[];
  interaccion: {
    rangesEncontrados: number;
    rangesMovidos: number;
    botonesEncontrados: number;
    botonesClickeados: number;
    canvasSvgEncontrados: number;
    tapsRealizados: number;
  };
  capturas: { escritorio: string; tablet: string; interaccion: string } | null;
}

function conTimeout<T>(promesa: Promise<T>, ms: number, etiqueta: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const id = setTimeout(() => reject(new Error(`timeout de ${ms}ms evaluando ${etiqueta}`)), ms);
    promesa.then(
      (valor) => {
        clearTimeout(id);
        resolve(valor);
      },
      (error) => {
        clearTimeout(id);
        reject(error);
      },
    );
  });
}

/** Mueve cada `<input type="range">` a un par de valores (min/mitad/max), disparando
 *  "input" y "change" — `locator.fill()` de Playwright no anda bien con range. */
async function moverRanges(page: Page): Promise<number> {
  const ranges = page.locator('input[type="range"]');
  const total = await ranges.count();

  for (let i = 0; i < total; i++) {
    const range = ranges.nth(i);
    if (!(await range.isVisible().catch(() => false))) continue;

    for (const fraccion of VALORES_RANGE) {
      await range
        .evaluate((el: HTMLInputElement, frac: number) => {
          const min = Number(el.min || '0');
          const max = Number(el.max || '100');
          el.value = String(min + (max - min) * frac);
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
        }, fraccion)
        .catch(() => {});
    }
  }

  return total;
}

/** Clickea hasta `MAX_BOTONES` botones visibles. Sólo `<button>`/`[role=button]`
 *  — nunca `<a>`, que es justo lo que "navega afuera" (el pedido explícito de
 *  saltarlo). */
async function clickearBotones(page: Page): Promise<{ encontrados: number; clickeados: number }> {
  const botones = page.locator('button, [role="button"]');
  const total = await botones.count();
  let clickeados = 0;

  for (let i = 0; i < total && clickeados < MAX_BOTONES; i++) {
    const boton = botones.nth(i);
    if (!(await boton.isVisible().catch(() => false))) continue;
    if (await boton.isDisabled().catch(() => false)) continue;

    await boton.click({ trial: false, timeout: 2_000 }).catch(() => {});
    clickeados++;
    await page.waitForTimeout(80);
  }

  return { encontrados: total, clickeados };
}

/** Tapea un par de puntos dentro de cada `<canvas>`/`<svg>` visible (juegos e
 *  interacciones a menudo viven ahí, sin un elemento clickeable "normal"). */
async function tapearCanvasSvg(page: Page): Promise<{ encontrados: number; taps: number }> {
  const elementos = page.locator('canvas, svg');
  const total = await elementos.count();
  let taps = 0;

  for (let i = 0; i < total && taps < MAX_TAPS_CANVAS_SVG; i++) {
    const el = elementos.nth(i);
    if (!(await el.isVisible().catch(() => false))) continue;

    const caja = await el.boundingBox().catch(() => null);
    if (!caja || caja.width < 4 || caja.height < 4) continue;

    const puntos = [
      { x: caja.x + caja.width * 0.5, y: caja.y + caja.height * 0.5 },
      { x: caja.x + caja.width * 0.25, y: caja.y + caja.height * 0.75 },
    ];
    for (const punto of puntos) {
      await page.mouse.click(punto.x, punto.y).catch(() => {});
      taps++;
      await page.waitForTimeout(60);
    }
  }

  return { encontrados: total, taps };
}

async function evaluarUno(browser: import('playwright').Browser, carpeta: string): Promise<ResultadoEvaluacion> {
  const rutaHtml = path.join(carpeta, 'recurso.html');
  const urlHtml = pathToFileURL(rutaHtml).href;

  const consoleErrorsAntes: EntradaConsola[] = [];
  const consoleErrorsDespues: EntradaConsola[] = [];
  const pageErrorsAntes: string[] = [];
  const pageErrorsDespues: string[] = [];
  const requestsFallidos: PedidoFallido[] = [];
  let faseInteraccion = false;

  const context = await browser.newContext({ viewport: VIEWPORT_ESCRITORIO });
  const page = await context.newPage();

  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    const entrada = { tipo: msg.type(), texto: msg.text().slice(0, 500) };
    (faseInteraccion ? consoleErrorsDespues : consoleErrorsAntes).push(entrada);
  });
  page.on('pageerror', (error) => {
    (faseInteraccion ? pageErrorsDespues : pageErrorsAntes).push(String(error.message ?? error).slice(0, 500));
  });
  page.on('requestfailed', (req) => {
    requestsFallidos.push({ url: req.url(), falla: req.failure()?.errorText ?? 'desconocida' });
  });

  let cargaOk = true;
  let errorCarga: string | null = null;
  let capturas: ResultadoEvaluacion['capturas'] = null;
  let interaccion = {
    rangesEncontrados: 0,
    rangesMovidos: 0,
    botonesEncontrados: 0,
    botonesClickeados: 0,
    canvasSvgEncontrados: 0,
    tapsRealizados: 0,
  };

  try {
    await page.goto(urlHtml, { waitUntil: 'load', timeout: 15_000 });
  } catch (error) {
    cargaOk = false;
    errorCarga = (error as Error).message;
  }

  if (cargaOk) {
    // Un respiro para JS que arranca con setTimeout/requestAnimationFrame
    // (contadores "vivos", animaciones de entrada) antes de la primera foto.
    await page.waitForTimeout(500).catch(() => {});

    const rutaEscritorio = path.join(carpeta, 'captura-escritorio.png');
    const rutaTablet = path.join(carpeta, 'captura-tablet.png');
    const rutaInteraccion = path.join(carpeta, 'captura-interaccion.png');

    await page.screenshot({ path: rutaEscritorio, fullPage: false }).catch(() => {});

    await page.setViewportSize(VIEWPORT_TABLET).catch(() => {});
    await page.waitForTimeout(200).catch(() => {});
    await page.screenshot({ path: rutaTablet, fullPage: false }).catch(() => {});

    await page.setViewportSize(VIEWPORT_ESCRITORIO).catch(() => {});
    await page.waitForTimeout(200).catch(() => {});

    faseInteraccion = true;
    const rangesEncontrados = await moverRanges(page).catch(() => 0);
    const { encontrados: botonesEncontrados, clickeados: botonesClickeados } = await clickearBotones(page).catch(() => ({
      encontrados: 0,
      clickeados: 0,
    }));
    const { encontrados: canvasSvgEncontrados, taps: tapsRealizados } = await tapearCanvasSvg(page).catch(() => ({
      encontrados: 0,
      taps: 0,
    }));

    await page.waitForTimeout(1_500).catch(() => {});
    await page.screenshot({ path: rutaInteraccion, fullPage: false }).catch(() => {});

    interaccion = {
      rangesEncontrados,
      rangesMovidos: rangesEncontrados,
      botonesEncontrados,
      botonesClickeados,
      canvasSvgEncontrados,
      tapsRealizados,
    };
    capturas = {
      escritorio: 'captura-escritorio.png',
      tablet: 'captura-tablet.png',
      interaccion: 'captura-interaccion.png',
    };
  }

  await context.close().catch(() => {});

  return {
    carpeta: path.basename(carpeta),
    evaluadoEn: new Date().toISOString(),
    cargaOk,
    errorCarga,
    consoleErrorsAntes,
    consoleErrorsDespues,
    pageErrorsAntes,
    pageErrorsDespues,
    requestsFallidos,
    interaccion,
    capturas,
  };
}

async function main(): Promise<void> {
  const opts = parseArgs(process.argv.slice(2));
  const carpetaEtiqueta = path.join(RESULTADOS_DIR, opts.etiqueta);
  if (!existsSync(carpetaEtiqueta)) {
    throw new Error(`No existe ${carpetaEtiqueta} — ¿corriste correr.ts con esa etiqueta?`);
  }

  const entradas = await readdir(carpetaEtiqueta, { withFileTypes: true });
  const carpetasResultado = entradas
    .filter((e) => e.isDirectory())
    .map((e) => path.join(carpetaEtiqueta, e.name))
    .filter((carpeta) => existsSync(path.join(carpeta, 'recurso.html')));

  if (carpetasResultado.length === 0) {
    console.log(`No hay ninguna carpeta con recurso.html bajo ${carpetaEtiqueta}.`);
    return;
  }

  console.log(`✔ ${carpetasResultado.length} recurso(s) para evaluar en "${opts.etiqueta}"`);

  const browser = await chromium.launch({
    executablePath: '/usr/bin/chromium',
    args: ['--disable-gpu', '--no-sandbox'],
  });

  try {
    for (const carpeta of carpetasResultado) {
      const rutaEval = path.join(carpeta, 'eval.json');
      if (!opts.forzar && existsSync(rutaEval)) {
        console.log(`○ ${path.basename(carpeta)} — ya evaluado, se salta (--forzar para rehacer)`);
        continue;
      }

      try {
        const resultado = await conTimeout(evaluarUno(browser, carpeta), TIMEOUT_POR_RECURSO_MS, path.basename(carpeta));
        await writeFile(rutaEval, JSON.stringify(resultado, null, 2), 'utf8');

        const totalErrores =
          resultado.consoleErrorsAntes.length +
          resultado.consoleErrorsDespues.length +
          resultado.pageErrorsAntes.length +
          resultado.pageErrorsDespues.length;
        console.log(
          `✔ ${path.basename(carpeta)} — carga ${resultado.cargaOk ? 'ok' : 'FALLÓ'}, ${totalErrores} error(es) JS, ${resultado.requestsFallidos.length} pedido(s) fallido(s), ${resultado.interaccion.botonesClickeados}/${resultado.interaccion.botonesEncontrados} botones, ${resultado.interaccion.rangesEncontrados} range(s)`,
        );
      } catch (error) {
        console.error(`✗ ${path.basename(carpeta)} — no se pudo evaluar: ${(error as Error).message}`);
        await writeFile(
          rutaEval,
          JSON.stringify(
            { carpeta: path.basename(carpeta), evaluadoEn: new Date().toISOString(), cargaOk: false, errorFatal: (error as Error).message },
            null,
            2,
          ),
          'utf8',
        ).catch(() => {});
      }
    }
  } finally {
    await browser.close();
  }

  console.log(`\n✔ evaluar.ts terminado (etiqueta "${opts.etiqueta}")`);
}

await mkdir(RESULTADOS_DIR, { recursive: true }).catch(() => {});
await main();
