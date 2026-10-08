import 'dotenv/config';
import { mkdir, writeFile, appendFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Request as PwRequest, Response as PwResponse } from 'playwright';
import { abrirNavegador, BASE_URL, iniciarSesion as iniciarSesionNavegador } from '../../e2e/harness.ts';
import {
  RESULTADOS_DIR,
  type Nivel,
  type Config,
  type OpcionesComunes,
  leerConfig,
  cargarPrompts,
  parseArgsComunes,
  iniciarSesion,
  asegurarProveedor,
  asegurarMotorNivel,
  asegurarDocente,
  etiquetaMotor,
  leerBalanceUsd,
  presupuestoAgotado,
  limpiar,
  parsearEventosSseDesdeTexto,
  prisma,
  DOCENTE_EMAIL,
  DOCENTE_PASSWORD,
} from './comun.ts';

/**
 * Runner del experimento "nivel de razonamiento" — MISMO experimento que
 * `correr.ts` (`odd/tasks/prueba-razonamiento-deepseek.md`), pero manejando
 * el editor REAL en Chromium en vez de pegarle directo a
 * `POST /api/chat/stream`.
 *
 * Por qué existe: la autoprueba + autocorrección de T12/T13
 * (`ejecutarAutopruebaYCorreccion`, `src/components/workspace/Workspace.tsx`)
 * es un ciclo enteramente del CLIENTE — arranca DESPUÉS de que
 * `handleSend` termina de leer el SSE del turno normal, corre en un iframe
 * oculto del navegador (`ejecutarAutopruebaEnIframe`,
 * `src/lib/client/autoprueba.ts`) y, si encuentra algo roto, pide hasta 2
 * rondas de corrección a `POST /api/chat/autocorreccion`. `correr.ts` nunca
 * pasa por ahí (habla la API cruda), así que ese ciclo completo — que es
 * justamente el gate final que ve un docente real antes de que se le
 * entregue el recurso — nunca se ejercita ahí. Este script sí: abre el
 * proyecto en `/app/project/:id` como una cuenta DOCENTE común (no-prime,
 * igual que `correr.ts`) y espera a que el turno entero (normal + autoprueba
 * + correcciones) termine, exactamente como lo viviría un docente.
 *
 * Comparte con `correr.ts` todo el setup (`comun.ts`): el mismo
 * `AiProvider`/`AiModel` por nivel, la misma cuenta docente, el mismo
 * guardia de presupuesto, el mismo `--limpiar`. La única diferencia real es
 * CÓMO se manda el turno y CÓMO se detecta que terminó.
 *
 * Selección de motor: se hace por `PATCH /api/projects/:id { aiModelId }`
 * (la MISMA llamada que dispara `onModelChange` en Workspace.tsx cuando el
 * docente elige un motor del desplegable — ver el comentario ahí), no
 * manejando el `<SelectorDeMotor>` de la UI: ese selector es un desplegable
 * propio (no un `<select>` nativo, `src/components/workspace/ChatPanel.tsx`)
 * que además muestra la descripción de cada motor mientras está abierto —
 * automatizarlo con Playwright (abrir, ubicar la opción por texto, cerrar)
 * es frágil contra cualquier cambio de layout/redacción sin sumar nada: el
 * docente igual termina llamando a esta misma API. Se hace ANTES de navegar
 * al proyecto, así el estado inicial de `Workspace` (que lee
 * `props.project.aiModelId` una sola vez al montar) ya arranca con el motor
 * correcto.
 *
 * Detección de "todo el ciclo terminó": el botón "Enviar" del compositor
 * vuelve a estar visible recién cuando `isStreaming` pasa a `false` en
 * `Workspace.tsx` — y eso pasa en el `finally` de `handleSend`, DESPUÉS de
 * `await ejecutarAutopruebaYCorreccion(...)` (ver el comentario grande de esa
 * función). Es el mismo criterio que ya prueba `e2e/t11-autoprueba.ts`
 * escena por escena.
 *
 * Captura del HTML "primera pasada" (antes de cualquier corrección): se lee
 * la respuesta COMPLETA de `POST /api/chat/stream` interceptada por
 * Playwright (`page.waitForResponse` + `response.text()`, que espera a que
 * el streaming termine del todo) y se parsea con el mismo vocabulario SSE
 * que usa el navegador (`parsearEventosSseDesdeTexto`, `comun.ts`): el
 * último evento `code` de ESA respuesta es, por construcción, el HTML tal
 * cual lo dejó el turno normal — la autoprueba/corrección de T12 recién
 * arranca en el cliente después de que este fetch ya se resolvió del todo,
 * así que no hay ninguna carrera posible con una corrección pisándolo. Se
 * cruza además contra `Project.currentHtml` leído por Prisma en el mismo
 * instante (deberían coincidir; si no, se loguea una advertencia — nunca
 * debería pasar dentro de un mismo turno, pero mejor detectarlo que
 * asumirlo).
 *
 * IMPORTANTE — el `AppSettings` global (`autoReviewForAll`/`deepModeForAll`/
 * `primeEnabled`) es de TODA la instancia de desarrollo, no sólo de este
 * experimento: este script los LEE y avisa si están prendidos (afectarían
 * qué cuenta como "primera pasada" — ver el comentario de
 * `revisarYCorregir` en `src/pages/api/chat/stream.ts`, T7, un correcctor
 * automático DISTINTO del de T12 que corre DENTRO del mismo turno) pero
 * nunca los apaga solo, para no pisarle el estado a quien esté usando la
 * misma base de desarrollo para otra cosa.
 *
 * No hay test runner en este repo (openspec/context.md). Se corre con:
 * npx tsx experimentos/razonamiento/correr-ui.ts --etiqueta <etiqueta> ...
 * (mismos flags que `correr.ts` — ver LEEME.md).
 */

// ─────────────────────────────────────────────────────────────
// Constantes propias de este modo
// ─────────────────────────────────────────────────────────────

/** Generoso a propósito: el ciclo completo (turno normal + autoprueba +
 *  hasta 2 rondas de corrección, cada una con su propia llamada al motor)
 *  puede tardar varios minutos con razonamiento alto/máximo. */
const TIMEOUT_CICLO_MS = 12 * 60 * 1000;

const AVISO_AUTOPRUEBA_TEXTO = 'Probamos el recurso y algo puede no funcionar bien.';

// ─────────────────────────────────────────────────────────────
// Tipos de resultado de una corrida por UI
// ─────────────────────────────────────────────────────────────

interface RondaAutocorreccionObservada {
  ronda: 1 | 2;
  cantidadErrores: number;
  reinicioOk: boolean | null;
  exitoVisibleAlInicio: boolean;
}

interface ResultadoTurnoUi {
  ok: boolean;
  htmlPrimeraPasada: string | null;
  htmlFinal: string;
  erroresPrincipales: string[];
  noticesPrincipales: string[];
  assistantText: string;
  eventosPrincipales: string[];
  rondasCorreccion: RondaAutocorreccionObservada[];
  avisoFinal: boolean;
  segundosHastaListo: number;
}

// ─────────────────────────────────────────────────────────────
// AppSettings: sólo lectura + aviso — ver el comentario grande de arriba.
// ─────────────────────────────────────────────────────────────

async function avisarSiSettingsAfectanElExperimento(): Promise<void> {
  const settings = await prisma.appSettings.findUnique({ where: { id: 1 } });
  if (!settings) return;

  const prendidos = [
    settings.autoReviewForAll && 'autoReviewForAll (T7: corrección automática por lint DENTRO del turno)',
    settings.deepModeForAll && 'deepModeForAll ("A fondo" para todos)',
    settings.primeEnabled && 'primeEnabled',
  ].filter(Boolean);

  if (prendidos.length > 0) {
    console.warn(
      `⚠ AppSettings tiene prendido: ${prendidos.join(', ')}. Esto puede sumar pasos DISTINTOS del ciclo de ` +
        `T12 que este script mide (T7 corre DENTRO de /api/chat/stream, antes de que "primera pasada" se lea) ` +
        `— no se apaga solo porque es un interruptor global de toda la instancia de desarrollo.`,
    );
  }
}

// ─────────────────────────────────────────────────────────────
// El turno por UI: abre el proyecto, manda el mensaje, espera el ciclo
// completo (normal + autoprueba + correcciones).
// ─────────────────────────────────────────────────────────────

async function enviarTurnoPorUi(
  docentePage: import('playwright').Page,
  args: { projectId: string; mensaje: string },
): Promise<ResultadoTurnoUi> {
  const rondas: RondaAutocorreccionObservada[] = [];

  const onRequest = (req: PwRequest) => {
    if (req.method() !== 'POST' || !req.url().endsWith('/api/chat/autocorreccion')) return;
    const body = req.postDataJSON() as
      | { ronda?: 1 | 2; errores?: unknown[]; reinicioOk?: boolean | null; exitoVisibleAlInicio?: boolean }
      | null;
    if (!body || (body.ronda !== 1 && body.ronda !== 2)) return;
    rondas.push({
      ronda: body.ronda,
      cantidadErrores: Array.isArray(body.errores) ? body.errores.length : 0,
      reinicioOk: body.reinicioOk ?? null,
      exitoVisibleAlInicio: Boolean(body.exitoVisibleAlInicio),
    });
  };
  docentePage.on('request', onRequest);

  const inicio = Date.now();

  try {
    // 120 s instead of the 30 s default: the Pi is shared and a cold page
    // under load has missed 30 s (2026-09-25).
    await docentePage.goto(`${BASE_URL}/app/project/${args.projectId}`, { waitUntil: 'load', timeout: 120_000 });
    const campoMensaje = docentePage.locator('textarea[placeholder="Preguntale a Kodu…"]');
    const botonEnviar = docentePage.getByRole('button', { name: 'Enviar' });

    await campoMensaje.click();
    await campoMensaje.pressSequentially(args.mensaje, { delay: 5 });

    const [respuestaPrincipal] = await Promise.all([
      docentePage.waitForResponse(
        (r) => r.url().endsWith('/api/chat/stream') && r.request().method() === 'POST',
        { timeout: TIMEOUT_CICLO_MS },
      ) as Promise<PwResponse>,
      botonEnviar.click(),
    ]);

    // `response.text()` espera a que el streaming termine del todo — para
    // ese momento el HTML de ESTE turno ya está persistido en
    // `Project.currentHtml` (stream.ts lo escribe antes de mandar "done"),
    // y la autoprueba de T12 (client-side) todavía ni arrancó.
    const textoSse = await respuestaPrincipal.text();
    const eventosPrincipales = parsearEventosSseDesdeTexto(textoSse);

    let htmlPrimeraPasada: string | null = null;
    let assistantText = '';
    let contenidoDone: string | null = null;
    const erroresPrincipales: string[] = [];
    const noticesPrincipales: string[] = [];
    const tiposEventos: string[] = [];

    for (const evento of eventosPrincipales) {
      const tipo = String(evento.type ?? '?');
      tiposEventos.push(tipo);
      if (tipo === 'text' && typeof evento.delta === 'string') assistantText += evento.delta;
      else if (tipo === 'code' && typeof evento.html === 'string') htmlPrimeraPasada = evento.html;
      else if (tipo === 'notice' && typeof evento.message === 'string') noticesPrincipales.push(evento.message);
      else if (tipo === 'error' && typeof evento.message === 'string') erroresPrincipales.push(evento.message);
      else if (tipo === 'done' && typeof evento.content === 'string') contenidoDone = evento.content;
    }

    // Cruce contra la base: deberían coincidir siempre (ver el comentario
    // grande de arriba) — se loguea si no, nunca se tira.
    if (htmlPrimeraPasada !== null) {
      const filaDb = await prisma.project.findUnique({ where: { id: args.projectId }, select: { currentHtml: true } });
      if (filaDb && filaDb.currentHtml !== htmlPrimeraPasada) {
        console.warn(
          `⚠ ${args.projectId}: el HTML del evento "code" del turno principal no coincide con Project.currentHtml ` +
            `leído justo después — se usa igual el del evento SSE (es el que de verdad vio/usó el cliente).`,
        );
      }
    }

    // Ahora sí: esperar el CICLO ENTERO (autoprueba + hasta 2 correcciones,
    // si hicieron falta) — "Enviar" vuelve a aparecer recién en el `finally`
    // de `handleSend`, después de `ejecutarAutopruebaYCorreccion`.
    await botonEnviar.waitFor({ state: 'visible', timeout: TIMEOUT_CICLO_MS });

    const fin = Date.now();

    const avisoFinal = (await docentePage.locator(`text=${AVISO_AUTOPRUEBA_TEXTO}`).count()) > 0;
    const filaFinal = await prisma.project.findUniqueOrThrow({
      where: { id: args.projectId },
      select: { currentHtml: true },
    });

    return {
      ok: erroresPrincipales.length === 0 && htmlPrimeraPasada !== null,
      htmlPrimeraPasada,
      htmlFinal: filaFinal.currentHtml,
      erroresPrincipales,
      noticesPrincipales,
      assistantText: assistantText || contenidoDone || '',
      eventosPrincipales: tiposEventos,
      rondasCorreccion: rondas,
      avisoFinal,
      segundosHastaListo: (fin - inicio) / 1000,
    };
  } finally {
    docentePage.off('request', onRequest);
  }
}

// ─────────────────────────────────────────────────────────────
// El núcleo de la corrida — exportado para que un driver de prueba (dry
// run con el mock, ver LEEME.md) pueda invocarlo directo, en el mismo
// proceso que programa las respuestas del mock, sin pasar por argv.
// ─────────────────────────────────────────────────────────────

export interface OpcionesCorrerUi {
  /** Default `true` (Chromium headless, como el resto de `e2e/`). */
  headless?: boolean;
}

export async function correrUi(opts: OpcionesComunes, cfg: Config, opciones: OpcionesCorrerUi = {}): Promise<void> {
  const adminEmail = process.env.SEED_ADMIN_EMAIL ?? 'admin@rededucativa.edu.ar';
  const adminPassword = process.env.SEED_ADMIN_PASSWORD ?? 'Kodu.Admin.2026';

  const cookieAdmin = await iniciarSesion(BASE_URL, adminEmail, adminPassword);
  console.log(`✔ sesión admin iniciada (${adminEmail})`);

  if (opts.limpiar) {
    await limpiar(BASE_URL, cookieAdmin, opts.etiqueta);
    return;
  }

  await avisarSiSettingsAfectanElExperimento();

  const prompts = await cargarPrompts(opts.prompts);
  console.log(`✔ (--ui) ${prompts.length} prompt(s) seleccionados, ${opts.niveles.length} nivel(es): ${opts.niveles.join(', ')}`);

  const carpetaEtiqueta = path.join(RESULTADOS_DIR, opts.etiqueta);
  await mkdir(carpetaEtiqueta, { recursive: true });

  const modelIdPorNivel = new Map<Nivel, string>();
  for (const nivel of opts.niveles) {
    const providerId = await asegurarProveedor(BASE_URL, cookieAdmin, cfg, opts.etiqueta, nivel);
    const modelId = await asegurarMotorNivel(BASE_URL, cookieAdmin, providerId, cfg, opts.etiqueta, nivel);
    modelIdPorNivel.set(nivel, modelId);
    console.log(`✔ motor "${etiquetaMotor(opts.etiqueta, nivel)}" listo (proveedor ${providerId}, motor ${modelId})`);
  }

  await asegurarDocente(prisma);

  const rutaSaldoInicial = path.join(carpetaEtiqueta, 'saldo-inicial.json');
  let saldoInicialUsd: number | null = null;
  if (cfg.balanceUrl) {
    if (existsSync(rutaSaldoInicial)) {
      const { readFile } = await import('node:fs/promises');
      const previo = JSON.parse(await readFile(rutaSaldoInicial, 'utf8')) as { balanceUsd: number };
      saldoInicialUsd = previo.balanceUsd;
      console.log(`✔ saldo inicial ya registrado: USD ${saldoInicialUsd.toFixed(4)}`);
    } else {
      saldoInicialUsd = await leerBalanceUsd(cfg.balanceUrl, cfg.providerApiKey);
      await writeFile(
        rutaSaldoInicial,
        JSON.stringify({ balanceUsd: saldoInicialUsd, currency: 'USD', checkedAt: new Date().toISOString() }, null, 2),
        'utf8',
      );
      console.log(`✔ saldo inicial registrado: USD ${saldoInicialUsd.toFixed(4)}`);
    }
  }

  const browser = await abrirNavegador();
  let gastoEstimadoAcumulado = 0;
  let agotado = false;

  try {
    const docenteContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const docentePage = await docenteContext.newPage();
    await iniciarSesionNavegador(docentePage, { email: DOCENTE_EMAIL, password: DOCENTE_PASSWORD });
    console.log(`✔ sesión docente (no-prime) iniciada en el navegador (${DOCENTE_EMAIL})`);

    recorrido: for (const nivel of opts.niveles) {
      for (const prompt of prompts) {
        const carpetaResultado = path.join(carpetaEtiqueta, `${prompt.id}__${nivel}`);
        const rutaMeta = path.join(carpetaResultado, 'meta.json');

        if (!opts.forzar && existsSync(rutaMeta)) {
          console.log(`○ (--ui) ${prompt.id} · ${nivel} — ya existe, se salta (--forzar para rehacer)`);
          continue;
        }

        const chequeo = await presupuestoAgotado(cfg, saldoInicialUsd, gastoEstimadoAcumulado);
        if (chequeo.agotado) {
          console.log(`■ (--ui) ${chequeo.motivo}. Corte limpio, no se manda nada más.`);
          agotado = true;
          break recorrido;
        }

        const modelId = modelIdPorNivel.get(nivel)!;
        const inicioISO = new Date().toISOString();

        const creado = await docentePage.request.post(`${BASE_URL}/api/projects`, {
          data: { title: `Prueba razonamiento (UI) — ${prompt.id} — ${nivel}` },
        });
        if (!creado.ok()) {
          console.error(`✗ (--ui) ${prompt.id} · ${nivel} — no se pudo crear el proyecto: ${creado.status()} ${await creado.text()}`);
          continue;
        }
        const { project } = (await creado.json()) as { project: { id: string; threadId: string } };

        const patch = await docentePage.request.patch(`${BASE_URL}/api/projects/${project.id}`, {
          data: { aiModelId: modelId },
        });
        if (!patch.ok()) {
          console.error(`✗ (--ui) ${prompt.id} · ${nivel} — no se pudo fijar el motor: ${patch.status()} ${await patch.text()}`);
          continue;
        }

        let resultado: ResultadoTurnoUi;
        try {
          resultado = await enviarTurnoPorUi(docentePage, { projectId: project.id, mensaje: prompt.texto });
        } catch (error) {
          console.error(`✗ (--ui) ${prompt.id} · ${nivel} — error de navegador/servidor: ${(error as Error).message}`);
          const filaDb = await prisma.project
            .findUnique({ where: { id: project.id }, select: { currentHtml: true } })
            .catch(() => null);
          resultado = {
            ok: false,
            htmlPrimeraPasada: null,
            htmlFinal: filaDb?.currentHtml ?? '',
            erroresPrincipales: [(error as Error).message],
            noticesPrincipales: [],
            assistantText: '',
            eventosPrincipales: [],
            rondasCorreccion: [],
            avisoFinal: false,
            segundosHastaListo: 0,
          };
        }

        // Mismo respiro que `correr.ts` antes de leer `TokenUsage`: la
        // última fila (la de la última corrección, si hubo) puede haberse
        // registrado unos milisegundos después de que "Enviar" reapareciera.
        await new Promise((resolve) => setTimeout(resolve, 300));

        const filasUso = await prisma.tokenUsage.findMany({
          where: { projectId: project.id },
          orderBy: { createdAt: 'asc' },
        });
        const promptTokens = filasUso.reduce((total, fila) => total + fila.promptTokens, 0);
        const cachedInputTokens = filasUso.reduce((total, fila) => total + fila.cachedInputTokens, 0);
        const completionTokens = filasUso.reduce((total, fila) => total + fila.completionTokens, 0);
        const llamadas = filasUso.length;
        const algunaSinCosto = filasUso.some((fila) => fila.costUsd === null);
        const costUsd = filasUso.length === 0 || algunaSinCosto ? null : filasUso.reduce((total, fila) => total + Number(fila.costUsd), 0);
        if (costUsd !== null) gastoEstimadoAcumulado += costUsd;

        // Las últimas `rondasCorreccion.length` filas (por `createdAt`) son
        // las de las correcciones — la corrección de T12 SIEMPRE corre
        // DESPUÉS del turno principal (y de la corrección T7 si corriera,
        // ver `avisarSiSettingsAfectanElExperimento`), así que quedan al
        // final del orden cronológico sin importar cuántas filas dejó el
        // turno principal.
        const cantidadFilasCorreccion = Math.min(resultado.rondasCorreccion.length, filasUso.length);
        const filasCorreccion = cantidadFilasCorreccion > 0 ? filasUso.slice(-cantidadFilasCorreccion) : [];
        const algunaCorreccionSinCosto = filasCorreccion.some((fila) => fila.costUsd === null);
        const costoCorreccionesUsd =
          filasCorreccion.length === 0 ? 0 : algunaCorreccionSinCosto ? null : filasCorreccion.reduce((total, fila) => total + Number(fila.costUsd), 0);

        await mkdir(carpetaResultado, { recursive: true });
        await writeFile(path.join(carpetaResultado, 'recurso.html'), resultado.htmlFinal, 'utf8');
        await writeFile(
          path.join(carpetaResultado, 'recurso-primera-pasada.html'),
          resultado.htmlPrimeraPasada ?? resultado.htmlFinal,
          'utf8',
        );

        const meta = {
          modo: 'ui' as const,
          promptId: prompt.id,
          tipo: prompt.tipo,
          materia: prompt.materia,
          logica: prompt.logica,
          etiqueta: opts.etiqueta,
          nivel,
          modelId,
          providerModel: cfg.providerModel,
          projectId: project.id,
          inicioISO,
          finISO: new Date().toISOString(),
          segundosHastaListo: resultado.segundosHastaListo,
          ok: resultado.ok,
          notices: resultado.noticesPrincipales,
          errores: resultado.erroresPrincipales,
          assistantText: resultado.assistantText,
          htmlChars: resultado.htmlFinal.length,
          htmlPrimeraPasadaChars: (resultado.htmlPrimeraPasada ?? '').length,
          eventos: resultado.eventosPrincipales,
          rondasCorreccion: resultado.rondasCorreccion.length,
          autopruebaRondas: resultado.rondasCorreccion,
          avisoFinal: resultado.avisoFinal,
          tokens: { promptTokens, cachedInputTokens, completionTokens, llamadas },
          costUsd,
          costoCorreccionesUsd,
        };
        await writeFile(path.join(carpetaResultado, 'meta.json'), JSON.stringify(meta, null, 2), 'utf8');
        await appendFile(
          path.join(carpetaEtiqueta, 'corridas.jsonl'),
          `${JSON.stringify({ ts: new Date().toISOString(), ...meta })}\n`,
          'utf8',
        );

        const costoTxt = costUsd !== null ? `USD ${costUsd.toFixed(4)}` : 'sin precio';
        console.log(
          `✔ (--ui) ${prompt.id} · ${nivel} — ${llamadas} llamada(s) (${resultado.rondasCorreccion.length} corrección(es)), ` +
            `${promptTokens + completionTokens} tokens, ${costoTxt}, ${resultado.segundosHastaListo.toFixed(1)}s` +
            `${resultado.avisoFinal ? ' — ⚠ aviso final (siguió fallando tras corregir)' : ''}` +
            `${resultado.erroresPrincipales.length > 0 ? ` — ⚠ ${resultado.erroresPrincipales.join(' | ')}` : ''}`,
        );
      }
    }

    if (cfg.balanceUrl) {
      try {
        const saldoFinalUsd = await leerBalanceUsd(cfg.balanceUrl, cfg.providerApiKey);
        await writeFile(
          path.join(carpetaEtiqueta, 'saldo-final.json'),
          JSON.stringify({ balanceUsd: saldoFinalUsd, currency: 'USD', checkedAt: new Date().toISOString() }, null, 2),
          'utf8',
        );
        console.log(`✔ saldo final registrado: USD ${saldoFinalUsd.toFixed(4)}`);
      } catch (error) {
        console.warn(`⚠ no se pudo leer el saldo final: ${(error as Error).message}`);
      }
    }
  } finally {
    await browser.close();
  }

  if (!agotado) console.log(`\n✔ correr-ui.ts terminado (etiqueta "${opts.etiqueta}")`);
}

// ─────────────────────────────────────────────────────────────
// CLI — mismos flags que `correr.ts` (ver `parseArgsComunes`, `comun.ts`).
// ─────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  const opts = parseArgsComunes(process.argv.slice(2));

  if (opts.limpiar) {
    const adminEmail = process.env.SEED_ADMIN_EMAIL ?? 'admin@rededucativa.edu.ar';
    const adminPassword = process.env.SEED_ADMIN_PASSWORD ?? 'Kodu.Admin.2026';
    const cookieAdmin = await iniciarSesion(BASE_URL, adminEmail, adminPassword);
    await limpiar(BASE_URL, cookieAdmin, opts.etiqueta);
    return;
  }

  const cfg = leerConfig();
  await correrUi(opts, cfg);
}

// Sólo se auto-ejecuta cuando el archivo es el punto de entrada (`npx tsx
// correr-ui.ts ...`) — así un driver de prueba puede importar `correrUi` sin
// disparar este `main()` con el `argv` equivocado (ver LEEME.md, "Cómo
// probarlo sin gastar nada (mock)").
const esPuntoDeEntrada = Boolean(process.argv[1]) && fileURLToPath(import.meta.url) === process.argv[1];
if (esPuntoDeEntrada) {
  main()
    .catch((error) => {
      console.error('[correr-ui] error fatal:', error);
      process.exitCode = 1;
    })
    .finally(async () => {
      await prisma.$disconnect();
    });
}
