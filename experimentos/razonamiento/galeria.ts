import { readdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Genera `resultados/<etiqueta>/index.html`: una galería estática (sin
 * dependencias — nada de bundler, nada que instalar) para que el dueño la
 * abra en el LAN con `python3 -m http.server` (ver LEEME.md) desde el
 * celular o la notebook.
 *
 * Junta, por carpeta `<promptId>__<nivel>` bajo la etiqueta: `meta.json`
 * (siempre, de `correr.ts`), `eval.json` (si ya corrió `evaluar.ts`) y la
 * rúbrica manual opcional en `evaluacion-manual.json` (en la raíz de la
 * etiqueta, una sola vez, con una entrada por `<promptId>__<nivel>`).
 *
 * Uso: `npx tsx experimentos/razonamiento/galeria.ts --etiqueta <etiqueta>`
 */

const DIR_EXPERIMENTO = path.dirname(fileURLToPath(import.meta.url));
const RESULTADOS_DIR = path.join(DIR_EXPERIMENTO, 'resultados');
const ORDEN_NIVELES = ['none', 'low', 'high', 'max'];

interface Prompt {
  id: string;
  tipo: string;
  materia: string;
  logica: boolean;
  texto: string;
  checklist: string[];
}

interface Meta {
  promptId: string;
  nivel: string;
  ok: boolean;
  segundosTotal: number;
  segundosHastaCodeStart: number | null;
  notices: string[];
  errores: string[];
  htmlChars: number;
  tokens: { promptTokens: number; cachedInputTokens: number; completionTokens: number; llamadas: number };
  costUsd: number | null;
}

interface EvalData {
  cargaOk: boolean;
  errorCarga: string | null;
  consoleErrorsAntes: { tipo: string; texto: string }[];
  consoleErrorsDespues: { tipo: string; texto: string }[];
  pageErrorsAntes: string[];
  pageErrorsDespues: string[];
  requestsFallidos: { url: string; falla: string }[];
  interaccion: {
    rangesEncontrados: number;
    botonesEncontrados: number;
    botonesClickeados: number;
    canvasSvgEncontrados: number;
    tapsRealizados: number;
  };
  capturas: { escritorio: string; tablet: string; interaccion: string } | null;
}

interface EvaluacionManual {
  funciona?: number;
  cumple?: number;
  logica?: number;
  ui?: number;
  nota?: string;
}

interface Resultado {
  promptId: string;
  nivel: string;
  carpeta: string;
  meta: Meta | null;
  evalData: EvalData | null;
  manual: EvaluacionManual | null;
}

function parseArgs(argv: string[]): { etiqueta: string } {
  let etiqueta: string | null = null;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--etiqueta') etiqueta = argv[++i] ?? null;
  }
  if (!etiqueta) throw new Error('Falta --etiqueta <nombre>');
  return { etiqueta };
}

function escapeHtml(valor: string): string {
  return valor
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function leerJsonSiExiste<T>(ruta: string): Promise<T | null> {
  if (!existsSync(ruta)) return null;
  try {
    return JSON.parse(await readFile(ruta, 'utf8')) as T;
  } catch {
    return null;
  }
}

function totalErroresJs(evalData: EvalData | null): number {
  if (!evalData) return 0;
  return (
    evalData.consoleErrorsAntes.length +
    evalData.consoleErrorsDespues.length +
    evalData.pageErrorsAntes.length +
    evalData.pageErrorsDespues.length
  );
}

function ordenarNiveles(niveles: string[]): string[] {
  return [...niveles].sort((a, b) => {
    const ia = ORDEN_NIVELES.indexOf(a);
    const ib = ORDEN_NIVELES.indexOf(b);
    if (ia === -1 && ib === -1) return a.localeCompare(b);
    if (ia === -1) return 1;
    if (ib === -1) return -1;
    return ia - ib;
  });
}

function puntaje2(valor: number | undefined): string {
  if (valor === undefined || valor === null || Number.isNaN(valor)) return '—';
  return `${valor}/2`;
}

function celdaTabla(res: Resultado): string {
  const costo = res.meta?.costUsd !== null && res.meta?.costUsd !== undefined ? `USD ${res.meta.costUsd.toFixed(4)}` : '—';
  const segundos = res.meta ? `${res.meta.segundosTotal.toFixed(1)}s` : '—';
  const completion = res.meta ? res.meta.tokens.completionTokens.toLocaleString('es-AR') : '—';
  const errores = totalErroresJs(res.evalData);
  const notaManual = res.manual
    ? [puntaje2(res.manual.funciona), puntaje2(res.manual.cumple), puntaje2(res.manual.logica), puntaje2(res.manual.ui)].join(' · ')
    : 'sin evaluar';

  return `<tr>
    <td>${escapeHtml(res.promptId)}</td>
    <td>${escapeHtml(res.nivel)}</td>
    <td>${costo}</td>
    <td>${segundos}</td>
    <td>${completion}</td>
    <td class="${errores > 0 ? 'mal' : 'bien'}">${errores}</td>
    <td>${notaManual}</td>
  </tr>`;
}

function tarjetaNivel(res: Resultado): string {
  const meta = res.meta;
  const evalData = res.evalData;
  const manual = res.manual;

  const capturas = evalData?.capturas
    ? `<div class="capturas">
        <figure><img src="${res.carpeta}/${evalData.capturas.escritorio}" alt="Escritorio — ${escapeHtml(res.nivel)}" loading="lazy"><figcaption>Escritorio</figcaption></figure>
        <figure><img src="${res.carpeta}/${evalData.capturas.tablet}" alt="Tablet — ${escapeHtml(res.nivel)}" loading="lazy"><figcaption>Tablet</figcaption></figure>
        <figure><img src="${res.carpeta}/${evalData.capturas.interaccion}" alt="Tras interactuar — ${escapeHtml(res.nivel)}" loading="lazy"><figcaption>Tras interactuar</figcaption></figure>
      </div>`
    : `<p class="aviso">${evalData ? 'La carga falló, sin capturas.' : 'Todavía no se corrió evaluar.ts para este recurso.'}</p>`;

  const erroresJs = totalErroresJs(evalData);
  const detalleErrores =
    evalData && erroresJs > 0
      ? `<details><summary>${erroresJs} error(es) de consola/página</summary><ul>${[
          ...evalData.consoleErrorsAntes.map((e) => `[consola, antes] ${e.texto}`),
          ...evalData.consoleErrorsDespues.map((e) => `[consola, tras interactuar] ${e.texto}`),
          ...evalData.pageErrorsAntes.map((e) => `[página, antes] ${e}`),
          ...evalData.pageErrorsDespues.map((e) => `[página, tras interactuar] ${e}`),
        ]
          .map((linea) => `<li>${escapeHtml(linea)}</li>`)
          .join('')}</ul></details>`
      : '';

  const pedidosFallidos =
    evalData && evalData.requestsFallidos.length > 0
      ? `<details><summary>${evalData.requestsFallidos.length} pedido(s) de red fallido(s)</summary><ul>${evalData.requestsFallidos
          .map((r) => `<li>${escapeHtml(r.url)} — ${escapeHtml(r.falla)}</li>`)
          .join('')}</ul></details>`
      : '';

  const metricas = meta
    ? `<ul class="metricas">
        <li><strong>Costo:</strong> ${meta.costUsd !== null ? `USD ${meta.costUsd.toFixed(4)}` : 'sin precio'}</li>
        <li><strong>Tiempo total:</strong> ${meta.segundosTotal.toFixed(1)}s${meta.segundosHastaCodeStart !== null ? ` (código a los ${meta.segundosHastaCodeStart.toFixed(1)}s)` : ''}</li>
        <li><strong>Tokens:</strong> ${meta.tokens.promptTokens.toLocaleString('es-AR')} prompt (${meta.tokens.cachedInputTokens.toLocaleString('es-AR')} cacheados) + ${meta.tokens.completionTokens.toLocaleString('es-AR')} salida</li>
        <li><strong>Llamadas al motor:</strong> ${meta.tokens.llamadas}</li>
        <li><strong>Largo del HTML:</strong> ${meta.htmlChars.toLocaleString('es-AR')} caracteres</li>
      </ul>`
    : '<p class="aviso">Sin meta.json — ¿corrió correr.ts?</p>';

  const avisosTurno =
    meta && (meta.notices.length > 0 || meta.errores.length > 0)
      ? `<details><summary>Avisos del turno</summary><ul>${[...meta.notices.map((n) => `[aviso] ${n}`), ...meta.errores.map((e) => `[error] ${e}`)]
          .map((l) => `<li>${escapeHtml(l)}</li>`)
          .join('')}</ul></details>`
      : '';

  const rubricaManual = manual
    ? `<ul class="rubrica">
        <li><strong>Funciona:</strong> ${puntaje2(manual.funciona)}</li>
        <li><strong>Cumple el pedido:</strong> ${puntaje2(manual.cumple)}</li>
        <li><strong>Lógica correcta:</strong> ${puntaje2(manual.logica)}</li>
        <li><strong>Calidad de UI:</strong> ${puntaje2(manual.ui)}</li>
        ${manual.nota ? `<li><strong>Nota:</strong> ${escapeHtml(manual.nota)}</li>` : ''}
      </ul>`
    : '<p class="aviso">Sin evaluación manual todavía (evaluacion-manual.json).</p>';

  return `<article class="tarjeta">
    <h3>${escapeHtml(res.nivel)}</h3>
    ${capturas}
    <p><a class="abrir" href="${res.carpeta}/recurso.html" target="_blank" rel="noopener">Abrir recurso ↗</a></p>
    ${metricas}
    ${detalleErrores}
    ${pedidosFallidos}
    ${avisosTurno}
    <h4>Rúbrica manual</h4>
    ${rubricaManual}
  </article>`;
}

function seccionPrompt(prompt: Prompt, resultados: Resultado[]): string {
  const niveles = ordenarNiveles(resultados.map((r) => r.nivel));
  const porNivel = new Map(resultados.map((r) => [r.nivel, r]));

  const checklist = prompt.checklist.map((item) => `<li>${escapeHtml(item)}</li>`).join('');

  return `<section class="prompt">
    <h2>${escapeHtml(prompt.id)} <span class="etiqueta-tipo">${escapeHtml(prompt.tipo)}</span></h2>
    <p class="materia">${escapeHtml(prompt.materia)}${prompt.logica ? ' · pide lógica/cálculo correcto' : ''}</p>
    <p class="texto-prompt">“${escapeHtml(prompt.texto)}”</p>
    <details><summary>Checklist (${prompt.checklist.length})</summary><ul>${checklist}</ul></details>
    <div class="tarjetas">
      ${niveles.map((nivel) => tarjetaNivel(porNivel.get(nivel)!)).join('\n')}
    </div>
  </section>`;
}

const ESTILOS = `
  :root { color-scheme: light dark; }
  * { box-sizing: border-box; }
  body { font-family: system-ui, -apple-system, "Segoe UI", sans-serif; margin: 0; padding: 0 0 4rem; background: #0f1115; color: #e8e8ea; line-height: 1.5; }
  header { padding: 1.5rem 1rem; border-bottom: 1px solid #2a2d36; }
  header h1 { margin: 0 0 0.25rem; font-size: 1.4rem; }
  header p { margin: 0.15rem 0; color: #a7abb8; font-size: 0.92rem; }
  main { max-width: 1100px; margin: 0 auto; padding: 1rem; }
  section.resumen { overflow-x: auto; margin-bottom: 2rem; }
  table { border-collapse: collapse; width: 100%; font-size: 0.88rem; }
  th, td { padding: 0.4rem 0.6rem; border-bottom: 1px solid #2a2d36; text-align: left; white-space: nowrap; }
  th { color: #a7abb8; font-weight: 600; }
  td.bien { color: #7ee08a; }
  td.mal { color: #ff8080; font-weight: 600; }
  section.prompt { margin: 2.5rem 0; padding-top: 1.5rem; border-top: 1px solid #2a2d36; }
  section.prompt h2 { margin: 0 0 0.3rem; font-size: 1.15rem; }
  .etiqueta-tipo { font-size: 0.7rem; text-transform: uppercase; letter-spacing: 0.04em; background: #2a2d36; color: #a7abb8; padding: 0.15rem 0.5rem; border-radius: 999px; margin-left: 0.4rem; vertical-align: middle; }
  .materia { color: #a7abb8; margin: 0 0 0.5rem; font-size: 0.88rem; }
  .texto-prompt { font-style: italic; color: #cfd2da; margin: 0 0 0.5rem; }
  details { margin: 0.4rem 0; font-size: 0.85rem; color: #cfd2da; }
  details summary { cursor: pointer; color: #a7abb8; }
  .tarjetas { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 1rem; margin-top: 1rem; }
  article.tarjeta { background: #171922; border: 1px solid #2a2d36; border-radius: 10px; padding: 0.9rem; }
  article.tarjeta h3 { margin: 0 0 0.5rem; text-transform: uppercase; font-size: 0.85rem; letter-spacing: 0.04em; color: #8fb3ff; }
  article.tarjeta h4 { margin: 0.6rem 0 0.2rem; font-size: 0.8rem; color: #a7abb8; text-transform: uppercase; letter-spacing: 0.03em; }
  .capturas { display: grid; grid-template-columns: repeat(3, 1fr); gap: 0.4rem; margin-bottom: 0.5rem; }
  .capturas figure { margin: 0; }
  .capturas img { width: 100%; border-radius: 6px; border: 1px solid #2a2d36; display: block; background: #0b0c10; }
  .capturas figcaption { font-size: 0.68rem; color: #7c8091; text-align: center; margin-top: 0.15rem; }
  a.abrir { color: #8fb3ff; text-decoration: none; font-size: 0.88rem; }
  a.abrir:hover { text-decoration: underline; }
  ul.metricas, ul.rubrica { list-style: none; margin: 0.3rem 0; padding: 0; font-size: 0.85rem; }
  ul.metricas li, ul.rubrica li { padding: 0.12rem 0; }
  p.aviso { color: #e0b04a; font-size: 0.85rem; }
  @media (max-width: 640px) {
    .capturas { grid-template-columns: 1fr; }
    table { font-size: 0.78rem; }
  }
`;

async function main(): Promise<void> {
  const { etiqueta } = parseArgs(process.argv.slice(2));
  const carpetaEtiqueta = path.join(RESULTADOS_DIR, etiqueta);
  if (!existsSync(carpetaEtiqueta)) {
    throw new Error(`No existe ${carpetaEtiqueta} — ¿corriste correr.ts con esa etiqueta?`);
  }

  const prompts = JSON.parse(await readFile(path.join(DIR_EXPERIMENTO, 'prompts.json'), 'utf8')) as Prompt[];
  const manualPorClave =
    (await leerJsonSiExiste<Record<string, EvaluacionManual>>(path.join(carpetaEtiqueta, 'evaluacion-manual.json'))) ?? {};

  const entradas = await readdir(carpetaEtiqueta, { withFileTypes: true });
  const resultados: Resultado[] = [];

  for (const entrada of entradas) {
    if (!entrada.isDirectory()) continue;
    const separador = entrada.name.lastIndexOf('__');
    if (separador === -1) continue;

    const promptId = entrada.name.slice(0, separador);
    const nivel = entrada.name.slice(separador + 2);
    const carpeta = path.join(carpetaEtiqueta, entrada.name);

    const meta = await leerJsonSiExiste<Meta>(path.join(carpeta, 'meta.json'));
    if (!meta) continue; // carpeta sin resultado real (o corrida a medias)

    const evalData = await leerJsonSiExiste<EvalData>(path.join(carpeta, 'eval.json'));
    const manual = manualPorClave[entrada.name] ?? null;

    resultados.push({ promptId, nivel, carpeta: entrada.name, meta, evalData, manual });
  }

  if (resultados.length === 0) {
    console.log(`No hay ningún resultado (meta.json) bajo ${carpetaEtiqueta} — nada que armar.`);
    return;
  }

  const porPrompt = new Map<string, Resultado[]>();
  for (const res of resultados) {
    const lista = porPrompt.get(res.promptId) ?? [];
    lista.push(res);
    porPrompt.set(res.promptId, lista);
  }

  const promptsConResultados = prompts.filter((p) => porPrompt.has(p.id));

  // Gasto total: diferencia de saldo si hay las dos puntas (inicial y final,
  // que `correr.ts` guarda cuando hay BALANCE_URL); si no, la suma estimada
  // de `costUsd` de cada `meta.json` (null si a algún motor le faltaba precio).
  const saldoInicial = await leerJsonSiExiste<{ balanceUsd: number }>(path.join(carpetaEtiqueta, 'saldo-inicial.json'));
  const saldoFinal = await leerJsonSiExiste<{ balanceUsd: number }>(path.join(carpetaEtiqueta, 'saldo-final.json'));

  let lineaGasto: string;
  if (saldoInicial && saldoFinal) {
    const gasto = saldoInicial.balanceUsd - saldoFinal.balanceUsd;
    lineaGasto = `Gasto total (diferencia de saldo del proveedor): USD ${gasto.toFixed(4)} (de USD ${saldoInicial.balanceUsd.toFixed(4)} a USD ${saldoFinal.balanceUsd.toFixed(4)}).`;
  } else {
    const algunoSinCosto = resultados.some((r) => r.meta && r.meta.costUsd === null);
    const suma = resultados.reduce((total, r) => total + (r.meta?.costUsd ?? 0), 0);
    lineaGasto = algunoSinCosto
      ? `Gasto total estimado: incompleto — algún motor no tiene los tres precios cargados.`
      : `Gasto total estimado (suma de TokenUsage.costUsd, no es el saldo real del proveedor): USD ${suma.toFixed(4)}.`;
  }

  const filasResumen = resultados
    .sort((a, b) => a.promptId.localeCompare(b.promptId) || ORDEN_NIVELES.indexOf(a.nivel) - ORDEN_NIVELES.indexOf(b.nivel))
    .map(celdaTabla)
    .join('\n');

  const secciones = promptsConResultados.map((prompt) => seccionPrompt(prompt, porPrompt.get(prompt.id)!)).join('\n');

  const html = `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Galería — prueba de razonamiento — ${escapeHtml(etiqueta)}</title>
<style>${ESTILOS}</style>
</head>
<body>
<header>
  <h1>Prueba de nivel de razonamiento — ${escapeHtml(etiqueta)}</h1>
  <p>${resultados.length} generación(es), ${promptsConResultados.length} prompt(s). Generada el ${new Date().toLocaleString('es-AR')}.</p>
  <p>${lineaGasto}</p>
</header>
<main>
  <section class="resumen">
    <table>
      <thead><tr><th>Prompt</th><th>Nivel</th><th>Costo</th><th>Tiempo</th><th>Tokens salida</th><th>Errores JS</th><th>Manual (funciona·cumple·lógica·UI)</th></tr></thead>
      <tbody>
        ${filasResumen}
      </tbody>
    </table>
  </section>
  ${secciones}
</main>
</body>
</html>`;

  const rutaIndex = path.join(carpetaEtiqueta, 'index.html');
  await writeFile(rutaIndex, html, 'utf8');
  console.log(`✔ galería escrita en ${rutaIndex}`);
  console.log(`  Servila con: python3 -m http.server 8765 --directory ${carpetaEtiqueta}`);
}

await main();
