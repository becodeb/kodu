import { MENSAJE_SIN_IA } from '../../../lib/ai/mensajes-docente.ts';
import type { APIRoute } from 'astro';
import { z } from 'zod';
import { prisma } from '../../../lib/db.ts';
import { findProjectForActor, marcarSiActuaAdmin } from '../../../lib/projects.ts';
import { debugFlagActivo } from '../../../lib/env.ts';
import { buildCurrentResourceBlock, buildSystemPrompt, TURNOS_TEMPRANOS } from '../../../lib/ai/prompt.ts';
import { aplicarKitAlTurno } from './stream.ts';
import { temaDe, desenvolverPruebas } from '../../../lib/ai/kit.ts';
import {
  razonamientoCorreccion,
  readCompletionStream,
  requestCompletionStream,
  supportsVision,
  type ChatMessage,
  type TokenUsage as MotorTokenUsage,
  type CompletionHandle,
} from '../../../lib/ai/provider.ts';
import { motorDeGeneracion } from '../../../lib/ai/catalogo.ts';
import { esCuentaGratuita, motorModoRapido } from '../../../lib/billing/cuenta-gratuita.ts';
import { modoEfectivo, gastoDelCicloActual, presupuestoPremiumAgotado } from '../../../lib/ai/modos-generacion.ts';
import { fingerprintHtml } from '../../../lib/ai/fingerprint.ts';
import { construirMensajeCorreccion, type InformeAutoprueba } from '../../../lib/ai/autoprueba.ts';
import {
  construirMensajeCorreccionVerificador,
  normalizarProblema,
  problemasAccionables,
  type Problema,
} from '../../../lib/ai/verificador.ts';
import { checklistActual } from '../../../lib/ai/checklist-db.ts';
import { consumedTokens, recordUsage } from '../../../lib/ai/usage.ts';
import {
  recordAiTrace,
  ultimoChatMessageIdDelProyecto,
  banderaRojaRecienteSinFijar,
  type EditOutcomeLlamador,
} from '../../../lib/ai/trace.ts';
import { resolverAccesoIa, mensajeAccesoIa } from '../../../lib/orgs/acceso.ts';
import { consumoDeLaDemo } from '../../../lib/demo.ts';
import { leerAppSettings } from '../../../lib/settings.ts';
import { UPDATE_RESOURCE_CODE, EDIT_RESOURCE_CODE, parseUpdateResourceArgs, parseEditResourceArgs } from '../../../lib/ai/tools.ts';
import { applyResourceEdits, EDIT_FAILURE_MESSAGES, textoCercano } from '../../../lib/ai/edits.ts';
import { MAX_HTML_CHARS } from '../../../lib/ai/prompt.ts';
import { fail, readBody } from '../../../lib/http.ts';

/**
 * POST /api/chat/autocorreccion — autocorrección de la autoprueba (round 3,
 * `odd/tasks/arnes-robustez.md`, T12). El cliente la pide DESPUÉS de correr
 * la autoprueba de T11 (`SCRIPT_CENTINELA`, `kit.ts`) en un iframe oculto y
 * encontrar errores reales o un reinicio que no vuelve al estado inicial —
 * ver `ejecutarAutopruebaYCorreccion` en Workspace.tsx.
 *
 * Corre para cualquier docente: es el harness (T9-T11) arreglando sus
 * propios defectos, sin ningún gate de capacidad especial.
 *
 * Discreto, igual que T8 (T12 hereda la misma decisión de diseño): no crea
 * `ChatMessage`, no crea `ProjectSnapshot` (deshacer sigue revirtiendo el
 * turno COMPLETO que originó este HTML, nunca sólo la corrección — la
 * autoprueba/corrección es parte del mismo turno para el docente). Cada
 * ronda SÍ registra su propio `TokenUsage` (consume el cupo del docente,
 * igual que T7/T8): una fila por ronda, nunca fusionada con la del turno
 * principal.
 *
 * SSE con el mismo vocabulario reducido que T8 (`code`/`done`, sin
 * `error` visible: una corrección que falla nunca puede tapar un turno que
 * ya había terminado bien — se loguea del lado del servidor, una línea por
 * ronda, SIN contenido de HTML: id de proyecto, ronda, cantidad de errores).
 */

const errorSchema = z.object({
  tipo: z.enum(['error', 'promesa', 'consola']),
  mensaje: z.string().max(300),
  linea: z.number().int().nullable(),
  columna: z.number().int().nullable(),
  accion: z.string().max(200),
});

const controlDiffSchema = z.object({
  etiqueta: z.string().max(200),
  antes: z.union([z.string().max(500), z.number(), z.boolean(), z.null()]),
  despues: z.union([z.string().max(500), z.number(), z.boolean(), z.null()]),
});

/** T17 (round 4, "checklist del docente"): un resultado de
 *  `window.__koduPruebas[i]`, tal como lo normaliza el runner de
 *  `SCRIPT_CENTINELA` (T14) — ver `ResultadoPrueba` en `autoprueba.ts`. */
const pruebaSchema = z.object({
  id: z.string().max(40),
  ok: z.boolean(),
  detalle: z.string().max(200),
});

/**
 * T3 (verificador): la forma CRUDA de un `Problema` (`verificador.ts`) tal
 * como puede llegar en el body — validación laxa a propósito (strings
 * sueltos, sin acotar el vocabulario cerrado ni el largo acá): la
 * normalización de verdad (gravedad/tipo dentro del vocabulario, campos
 * recortados y topeados, entradas inválidas descartadas) es
 * `normalizarProblema`, la MISMA función que usa `parsearVerificacion` para
 * lo que devuelve el modelo — "validado como más arriba" es justamente no
 * duplicar ese criterio acá con un segundo schema.
 */
const problemaVerificadorInputSchema = z.object({
  gravedad: z.string(),
  tipo: z.string(),
  que: z.string(),
  como_reproducir: z.string(),
  arreglo: z.string(),
});

const schema = z.object({
  projectId: z.string().min(1),
  /** `fingerprintHtml` del HTML que la autoprueba probó (T8: mismo criterio,
   *  ver el comentario de `fingerprint` allá). */
  fingerprint: z.string().min(1).max(32),
  /** Como mucho 2 rondas de corrección por autoprueba (T12: "reject ronda >
   *  2"): la unión de literales ya rechaza cualquier otro valor. */
  ronda: z.union([z.literal(1), z.literal(2)]),
  errores: z.array(errorSchema).max(20),
  reinicioOk: z.boolean().nullable(),
  exitoVisibleAlInicio: z.boolean(),
  diferencias: z.object({
    textoQueFalta: z.array(z.string().max(300)).max(5),
    textoQueSobra: z.array(z.string().max(300)).max(5),
    controles: z.array(controlDiffSchema).max(5),
  }),
  /** T17: opcional/nullable a propósito — un cliente viejo (o un recurso sin
   *  checklist) sencillamente no lo manda. */
  pruebas: z.array(pruebaSchema).max(8).optional().nullable(),
  /** T3 (verificador): alternativa a los campos de la autoprueba de arriba
   *  — cuando viene, y trae al menos un problema ACCIONABLE (no `contenido`,
   *  ver `problemasAccionables`), la corrección se arma a partir de estos
   *  problemas en vez del informe de la autoprueba. El resto del body
   *  (huella, ronda, motor, TokenUsage) sigue funcionando exactamente igual
   *  — esto es un INSUMO más para el mensaje de corrección, no una forma de
   *  pedido nueva. */
  problemasVerificador: z.array(problemaVerificadorInputSchema).min(1).max(6).optional(),
});

const encoder = new TextEncoder();

function sseFrame(payload: Record<string, unknown>): Uint8Array {
  return encoder.encode(`data: ${JSON.stringify(payload)}\n\n`);
}

/** Mismo intervalo que /api/chat/stream y visual-review.ts. */
const HEARTBEAT_MS = 10_000;

export const POST: APIRoute = async ({ request, locals }) => {
  const user = locals.user!;

  // Mismas puertas que /api/chat/stream y visual-review.ts, en el mismo
  // orden (ver los comentarios allá).
  const accesoIa = await resolverAccesoIa(user);
  if (!accesoIa.allowed) {
    // odd/tasks/planes-y-cobros.md (T2/T3): mensaje concreto por razón
    // (sin créditos / licencia institucional no activa / etc.), un solo
    // lugar lo traduce (mensajeAccesoIa, acceso.ts).
    return fail(mensajeAccesoIa(accesoIa), 403, { reason: accesoIa.reason });
  }

  const settings = await leerAppSettings();
  if (user.isDemo && !settings.demoEnabled) {
    return fail('La demo está cerrada por el momento.', 403);
  }

  const parsed = schema.safeParse(await readBody(request));
  if (!parsed.success) {
    return fail(parsed.error.issues[0]?.message ?? 'Datos inválidos', 422);
  }
  const { projectId, fingerprint, ronda, errores, reinicioOk, exitoVisibleAlInicio, diferencias, pruebas, problemasVerificador } =
    parsed.data;

  const project = await findProjectForActor(projectId, user);
  if (!project) return fail('El recurso no existe o no es tuyo.', 404);

  // El docente pudo haber editado el código (u otra pestaña terminó un
  // turno) entre que se corrió la autoprueba y que este pedido llegó: si
  // `currentHtml` ya no es el HTML probado, ni las líneas de origen citadas
  // ni el diagnóstico siguen siendo válidos.
  if (fingerprintHtml(project.currentHtml) !== fingerprint) {
    return fail('El recurso cambió después de la autoprueba. Volvé a intentarlo.', 409);
  }

  // T11 (motor-claude, Parte 0): una ronda de autocorrección es SIEMPRE un
  // AJUSTE de un recurso que ya existe — nunca la creación que pudo haber
  // generado ese recurso. Antes de este fix se reusaba sin más
  // `normalizarMotor(project.aiModelId)`, que en los modos híbridos
  // (`crea-sonnet`/`crea-opus`) todavía apunta al motor de CREACIÓN
  // (Sonnet/Opus): `stream.ts` recién reescribe `project.aiModelId` con el
  // motor que resolvió ESE turno, y para un turno de creación eso es el
  // motor caro — la corrección posterior (hasta 2 rondas por turno) heredaba
  // ese mismo motor caro en vez de caer al de ajuste (Haiku), medido en USD
  // 0,06/corrección contra ~0,002 en Haiku. `motorDeGeneracion` con
  // `esCreacion: false` resuelve el rol de AJUSTE del modo activo —mismo
  // mecanismo y mismo recorte premium que usa `stream.ts` para el turno
  // original—, y sigue cayendo al motor propio del proyecto
  // (`project.aiModelId`) si ni el modo pedido ni "base" tienen su preset
  // configurado (nunca al default global), exactamente como cualquier otro
  // turno de ajuste.
  // El docente ya no elige motor: el modo de generación decide siempre.
  const modoEfectivoActivo = modoEfectivo(settings.generationMode, await gastoDelCicloActual(settings.billingCycleDay), settings.premiumUntilUsd.toNumber());

  // Cuenta gratuita: las rondas de autocorrección van siempre con Haiku
  // (las más baratas), aunque el recurso haya nacido con Sonnet.
  const motorGratuito = (await esCuentaGratuita(user)) ? await motorModoRapido() : null;

  const provider = motorGratuito ?? await motorDeGeneracion({
    modelIdExplicitoDelPedido: null,
    project: {
      aiModelId: project.aiModelId,
      engineChosenByTeacher: false,
      creationModelId: project.creationModelId,
    },
    esCreacion: false,
    settings: {
      generationMode: modoEfectivoActivo ?? settings.generationMode,
      creationModelId: settings.creationModelId,
      adjustmentModelId: settings.adjustmentModelId,
      billingCycleDay: settings.billingCycleDay,
      monthlyCreditUsd: settings.monthlyCreditUsd.toNumber(),
      premiumUntilUsd: settings.premiumUntilUsd.toNumber(),
    },
    // Hallazgo de revisión (motor-claude, pre-deploy): mismo recorte premium
    // que `stream.ts`, ahora también para un motor elegido a mano.
    presupuestoPremiumAgotado: async () =>
      presupuestoPremiumAgotado(await gastoDelCicloActual(settings.billingCycleDay), settings.premiumUntilUsd.toNumber()),
  });
  if (!provider) return fail(MENSAJE_SIN_IA, 503);

  if (user.isDemo) {
    const consumidos = await consumoDeLaDemo();
    if (consumidos >= settings.demoTokenLimit) {
      return fail('La demo ya usó todo el crédito de esta ronda.', 429);
    }
  }

  if (provider.userTokenLimit > 0) {
    const usados = await consumedTokens(user.id, provider.id, provider.userTokenWindowHours);
    if (usados >= provider.userTokenLimit) {
      return fail(
        'Alcanzaste tu tope de uso de la IA. Probá de nuevo más tarde, o pedile más cupo a la administración.',
        429,
      );
    }
  }

  // M8 (design.md §7): mismo criterio que stream.ts/visual-review.ts.
  await marcarSiActuaAdmin(project, user);

  const temaProyecto = temaDe(project.currentHtml);
  const htmlPreCorreccion = project.currentHtml;
  // T4 (round 1b, motor-claude): `htmlPreCorreccion` YA llega con cualquier
  // `<script data-kodu-pruebas>` envuelto en `try{eval("...")}` (lo hizo
  // `aislarPruebasKit` al guardar el turno anterior) — ver el comentario de
  // `desenvolverPruebas`. Mostrarle ESE texto al modelo y pedirle que
  // reproduzca un `find` con comillas escapadas que él nunca escribió así
  // es la causa real de buena parte de los `no_match` del checklist: se le
  // muestra y se matchea contra la versión DESENVUELTA; el resultado de una
  // edición vuelve a pasar por `aplicarKitAlTurno`/`aislarPruebasKit`, que
  // re-envuelve lo que haga falta antes de guardar.
  const htmlParaModelo = desenvolverPruebas(htmlPreCorreccion);
  // odd/tasks/ahorro-tokens.md (T3a/T6): una autocorrección es, por
  // naturaleza, siempre sobre un recurso que YA existe — nunca hace falta el
  // chequeo de "recurso inicial" que sí aplica en /api/chat/stream. T3a lo
  // tenía detrás de un interruptor global (`AppSettings.fragmentEditsEnabled`);
  // T6 lo sacó — fragmentos es ahora el único camino de edición, siempre
  // prendido.
  const editsEnabled = true;

  const [globalRules, userRules, assets] = await Promise.all([
    prisma.customRule.findMany({
      where: { isGlobal: true, isActive: true },
      select: { title: true, content: true },
      orderBy: { createdAt: 'asc' },
    }),
    prisma.customRule.findMany({
      where: { userId: user.id, isActive: true },
      select: { title: true, content: true },
      orderBy: { createdAt: 'asc' },
    }),
    prisma.projectAsset.findMany({ where: { projectId: project.id }, orderBy: { createdAt: 'asc' } }),
  ]);

  const assetContexts = assets.map((asset) => ({
    filename: asset.filename,
    url: asset.url,
    fileType: asset.fileType,
    extractedText: asset.extractedText,
  }));

  // El prompt de sistema "de siempre", igual que visual-review.ts: pedido
  // mecánico de una sola llamada, sin hilo al que volver.
  const systemPrompt = buildSystemPrompt({
    globalRules,
    userRules,
    assets: assetContexts,
    canSeeImages: supportsVision(provider),
    turnosPrevios: TURNOS_TEMPRANOS + 1,
    herramientaForzada: false,
  });

  const informe: InformeAutoprueba = { errores, reinicioOk, exitoVisibleAlInicio, diferencias, pruebas };
  if (debugFlagActivo(process.env.KODU_DEBUG_AUTOCORRECCION)) {
    console.log(`[debug/autocorreccion] ronda=${ronda} informe=${JSON.stringify(informe)}`);
  }
  // T17: el checklist VIGENTE lo carga el SERVIDOR (nunca lo que mande el
  // cliente): es lo mismo que ya hace este endpoint con `htmlPreCorreccion`
  // — el texto de cada ítem citado en la corrección tiene que ser el real.
  const checklist = await checklistActual(project.id);

  // T3 (verificador): `problemasVerificador`, normalizado con la MISMA
  // función que usa el propio verificador para lo que devuelve el modelo
  // (`normalizarProblema`), y filtrado a los ACCIONABLES (nunca `contenido`
  // — ver `problemasAccionables`/`construirMensajeCorreccionVerificador`).
  // Con al menos uno accionable, ESE es el insumo de la corrección; si no
  // (nada vino, o todo lo que vino era `contenido`/inválido), se sigue el
  // camino de siempre a partir del informe de la autoprueba.
  const problemasVerificadorNormalizados: Problema[] = (problemasVerificador ?? [])
    .map(normalizarProblema)
    .filter((problema): problema is Problema => problema !== null);
  const problemasVerificadorAccionables = problemasAccionables(problemasVerificadorNormalizados);

  const mensajeCorreccion =
    problemasVerificadorAccionables.length > 0
      ? construirMensajeCorreccionVerificador(problemasVerificadorAccionables)
      : construirMensajeCorreccion({ html: htmlParaModelo, informe, ronda, checklist });

  const messages: ChatMessage[] = [
    { role: 'system', content: systemPrompt },
    {
      role: 'user',
      content: `${buildCurrentResourceBlock(htmlParaModelo, project.title, false, editsEnabled)}\n\n${mensajeCorreccion}`,
    },
  ];

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      const send = (payload: Record<string, unknown>) => {
        if (closed) return;
        try {
          controller.enqueue(sseFrame(payload));
        } catch {
          closed = true;
        }
      };

      try {
        controller.enqueue(encoder.encode(': abierto\n\n'));
      } catch {
        closed = true;
      }

      const heartbeat = setInterval(() => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(': keepalive\n\n'));
        } catch {
          closed = true;
        }
      }, HEARTBEAT_MS);

      let codeUpdated = false;
      const arranque = Date.now();

      try {
        // odd/tasks/ahorro-tokens.md (T6): el primer intento ofrece
        // ÚNICAMENTE edit_resource_code (`soloEdicion: true`) — mismo
        // criterio que /api/chat/stream.ts. `update_resource_code` sólo
        // reaparece en la recuperación de más abajo, tras una edición
        // fallida.
        let respuesta = await requestCompletionStream({
          messages,
          provider,
          signal: request.signal,
          forzarHerramienta: true,
          razonamientoOverride: razonamientoCorreccion(provider),
          editsEnabled,
          soloEdicion: true,
        });

        const totales: { usage: MotorTokenUsage | null } = { usage: null };
        // Todo en UN objeto mutable, y no en `let`s sueltos: `consumir` es una
        // función anidada, y con variables sueltas el análisis de flujo de
        // TypeScript las da por su valor inicial para siempre fuera de la
        // función (mismo motivo que `estadoEdicion`/`totales` en stream.ts).
        const resultado: {
          htmlFinal: string | null;
          editModeAplicado: 'full' | 'fragments' | 'fragments_fallback' | null;
          // T4 (round 1, motor-claude): `reason` sólo se completa para
          // `no_match` — es el único motivo donde "el texto real más
          // parecido" (`textoCercano`) tiene sentido como pista; el resto
          // (JSON roto, recortado, superposición, zona plegada/truncada) no
          // se corrige mostrando texto cercano.
          ultimoFallo: { find: string; detalle: string; reason?: 'no_match' } | null;
          huboFalloDeEdicion: boolean;
        } = { htmlFinal: null, editModeAplicado: null, ultimoFallo: null, huboFalloDeEdicion: false };
        // Mismo motivo: capturado ANTES de `consumir` para que la cerradura
        // no le haga perder a TypeScript el chequeo de null de `provider` de
        // más arriba.
        const apiFormat = provider.apiFormat;

        async function consumir(stream: CompletionHandle): Promise<void> {
          for await (const event of readCompletionStream(stream, apiFormat)) {
            if (event.type === 'usage') {
              totales.usage = event.usage;
              continue;
            }
            if (event.type === 'tool' && event.name === UPDATE_RESOURCE_CODE) {
              const parseado = parseUpdateResourceArgs(event.arguments, event.truncated);
              if (parseado.ok) {
                resultado.htmlFinal = aplicarKitAlTurno(parseado.html, temaProyecto);
                resultado.editModeAplicado = resultado.huboFalloDeEdicion ? 'fragments_fallback' : 'full';
                resultado.ultimoFallo = null;
              }
            }
            if (event.type === 'tool' && event.name === EDIT_RESOURCE_CODE) {
              const parsed = parseEditResourceArgs(event.arguments, event.truncated);
              if (!parsed.ok) {
                console.warn(`[chat/autocorreccion] ronda ${ronda}: edit_resource_code inválido (${parsed.reason}).`);
                resultado.ultimoFallo = {
                  find: '',
                  detalle:
                    parsed.reason === 'truncated'
                      ? 'la llamada quedó cortada antes de terminar'
                      : parsed.reason === 'empty'
                        ? 'no mandó ninguna edición'
                        : 'el JSON de la llamada no se pudo leer',
                };
                resultado.huboFalloDeEdicion = true;
                continue;
              }
              const aplicado = applyResourceEdits(htmlParaModelo, parsed.edits, MAX_HTML_CHARS);
              if (aplicado.ok) {
                resultado.htmlFinal = aplicarKitAlTurno(aplicado.html, temaProyecto);
                resultado.editModeAplicado = 'fragments';
                resultado.ultimoFallo = null;
              } else {
                console.warn(`[chat/autocorreccion] ronda ${ronda}: edit_resource_code no se pudo aplicar (${aplicado.reason}).`);
                if (debugFlagActivo(process.env.KODU_DEBUG_AUTOCORRECCION)) {
                  console.log(
                    `[debug/autocorreccion] find fallido (${aplicado.reason}): ${JSON.stringify(aplicado.find)}`,
                  );
                  if (aplicado.reason === 'no_match') {
                    console.log(
                      `[debug/autocorreccion] texto cercano real: ${JSON.stringify(textoCercano(htmlParaModelo, aplicado.find))}`,
                    );
                  }
                }
                resultado.ultimoFallo = {
                  find: aplicado.find,
                  detalle: EDIT_FAILURE_MESSAGES[aplicado.reason],
                  reason: aplicado.reason === 'no_match' ? 'no_match' : undefined,
                };
                resultado.huboFalloDeEdicion = true;
              }
            }
          }
        }

        await consumir(respuesta);

        /**
         * odd/tasks/ahorro-tokens.md (T6): `edit_resource_code` falló (0 o
         * 2+ matches, JSON inválido o recortado, o cayó en zona plegada/
         * truncada). Se le da UNA sola oportunidad en el mismo turno,
         * ofreciendo esta vez las DOS herramientas (`soloEdicion: false`) —
         * mismo mecanismo que /api/chat/stream.ts, adaptado a esta llamada
         * única (sin la cadena de reintentos de saturación: ya hay un error
         * real que corregir, no una falla de proveedor).
         */
        if (resultado.ultimoFallo && !resultado.htmlFinal) {
          console.warn(
            `[chat/autocorreccion] ronda ${ronda}: edit_resource_code falló (${resultado.ultimoFallo.detalle}); se da una oportunidad de corregirlo.`,
          );
          const pistaFind = resultado.ultimoFallo.find
            ? ` El "find" que falló fue: ${JSON.stringify(resultado.ultimoFallo.find.slice(0, 300))}.`
            : '';
          // T4 (round 1, motor-claude): sólo para no_match — el texto REAL
          // del recurso más parecido al find que falló, para que el
          // reintento tenga algo de dónde copiar en vez de inventar otra
          // vez. Ver el comentario de `textoCercano` (edits.ts).
          const cercano =
            resultado.ultimoFallo.reason === 'no_match' && resultado.ultimoFallo.find
              ? textoCercano(htmlParaModelo, resultado.ultimoFallo.find)
              : null;
          const pistaCercana = cercano
            ? ` El texto real del recurso más parecido a ese punto es:\n${cercano}\nCopiá el "find" EXACTO de ahí (mismos espacios y saltos de línea).`
            : '';

          respuesta = await requestCompletionStream({
            messages: [
              ...messages,
              {
                role: 'user',
                content:
                  `No pude aplicar esa edición: ${resultado.ultimoFallo.detalle}.${pistaFind}${pistaCercana} El recurso NO se tocó. Volvé a intentarlo con edit_resource_code usando un find corregido (copiado EXACTO del HTML de arriba, mismos espacios y saltos de línea), o si no estás seguro de poder acotarlo, usá update_resource_code con el documento completo.`,
              },
            ],
            provider,
            signal: request.signal,
            forzarHerramienta: true,
            razonamientoOverride: razonamientoCorreccion(provider),
            editsEnabled: true,
            soloEdicion: false,
          });

          await consumir(respuesta);

          /**
           * odd/tasks/motor-claude.md (T4 round 5): mismo refuerzo que
           * `/api/chat/stream.ts` — si la recuperación de arriba (DOS
           * herramientas ofrecidas) también termina sin código, se fuerza
           * `update_resource_code` POR NOMBRE (única herramienta, ya no una
           * opción) antes de dar la ronda por perdida.
           */
          if (resultado.ultimoFallo && !resultado.htmlFinal) {
            console.warn(
              `[chat/autocorreccion] ronda ${ronda}: la recuperación también falló (${resultado.ultimoFallo.detalle}); se intenta una reescritura completa.`,
            );
            const detalleFallo = resultado.ultimoFallo.detalle;

            respuesta = await requestCompletionStream({
              messages: [
                ...messages,
                {
                  role: 'user',
                  content: `Los cambios puntuales no se pudieron aplicar (${detalleFallo}). Devolvé AHORA el documento HTML COMPLETO con la corrección ya aplicada, partiendo del HTML actual (el bloque de arriba) y respetando todo lo demás.`,
                },
              ],
              provider,
              signal: request.signal,
              forzarHerramienta: true,
              razonamientoOverride: razonamientoCorreccion(provider),
              editsEnabled: false,
            });

            await consumir(respuesta);
          }
        }

        if (totales.usage) {
          // Fila PROPIA por ronda (nunca fusionada con la del turno
          // principal): consume el cupo del docente igual que T7/T8.
          const registroDeUso = await recordUsage({
            userId: user.id,
            projectId: project.id,
            aiModelId: provider.id,
            model: provider.model,
            promptTokens: totales.usage.promptTokens,
            cachedInputTokens: totales.usage.cachedTokens,
            cacheWriteTokens: totales.usage.cacheWriteTokens,
            completionTokens: totales.usage.completionTokens,
            precios: provider.precios,
            schedule: provider.schedule,
            purpose: 'CORRECTION',
            editMode: resultado.editModeAplicado,
          }).catch((error) => {
            console.error(`[chat/autocorreccion] ronda ${ronda}: no se pudo registrar el consumo:`, error);
            return null;
          });

          // odd/tasks/ahorro-tokens.md (T4): no hay un "pedido del docente"
          // literal acá (la ronda la dispara el self-test, no un mensaje de
          // chat) — `requestText` describe el disparador en su lugar.
          // `selfTestPassed` sale de `pruebas` (el checklist T17, si vino);
          // `selfTestFailed` es `errores.length`, la misma cuenta que ya
          // loguea la línea de arriba.
          const editOutcomeTrace: EditOutcomeLlamador = resultado.editModeAplicado ?? (resultado.htmlFinal ? null : 'failed');
          // motor-claude (T4, round 1): mismos tres motivos que evalúa
          // `necesitaCorreccion` (autoprueba.ts), en el MISMO orden — puede
          // disparar por más de uno a la vez, de ahí la lista.
          const correctionTriggers: ('errors' | 'reset' | 'tests')[] = [];
          if (errores.length > 0) correctionTriggers.push('errors');
          if (reinicioOk === false) correctionTriggers.push('reset');
          if ((pruebas ?? []).some((prueba) => prueba.ok === false)) correctionTriggers.push('tests');

          // T11 (motor-claude): `parentChatMessageId` ata esta ronda al
          // turno de creación/ajuste que la disparó (ni CORRECTION ni
          // VERIFICATION crean su propio `ChatMessage`) — así se puede sumar
          // el costo COMPLETO de un turno. `redFlagsAFijar` es la última
          // bandera roja determinística (`turno-diff.ts`) que disparó en la
          // VERIFICATION reciente de este proyecto, si la hubo — si esta
          // ronda terminó aplicando una edición (`editOutcomeTrace` no es
          // `'failed'`), se la considera arreglada (heurística honesta, ver
          // el comentario de `AiTrace.redFlagsFixed` en el schema).
          const [parentChatMessageId, redFlagsAFijar] = await Promise.all([
            ultimoChatMessageIdDelProyecto(project.id),
            banderaRojaRecienteSinFijar(project.id),
          ]);

          await recordAiTrace({
            userId: user.id,
            projectId: project.id,
            tokenUsageId: registroDeUso?.id ?? null,
            turnKind: 'CORRECTION',
            model: provider.model,
            reasoningEffort: provider.reasoningEffort,
            requestText: `Autocorrección automática (ronda ${ronda}): ${errores.length} error(es) detectado(s) por la autoprueba.`,
            editOutcome: editOutcomeTrace,
            htmlCharsBefore: htmlPreCorreccion.length,
            htmlCharsAfter: resultado.htmlFinal ? resultado.htmlFinal.length : null,
            durationMs: Date.now() - arranque,
            selfTestFailed: errores.length,
            selfTestPassed: pruebas ? pruebas.filter((p) => p.ok).length : null,
            correctionRounds: ronda,
            correctionTriggers,
            generationMode: modoEfectivoActivo ?? settings.generationMode,
            turnRole: 'adjustment',
            parentChatMessageId,
            redFlagsFixed: redFlagsAFijar ? editOutcomeTrace !== 'failed' : null,
          });
        }

        /**
         * Hallazgo de revisión (motor-claude, pre-deploy): `update` liso
         * pisaba `currentHtml` sin importar si YA había cambiado desde que
         * esta ronda arrancó (`htmlPreCorreccion`, leído al principio del
         * endpoint) — un mensaje nuevo, un deshacer o una edición a mano del
         * docente mientras esta corrección en segundo plano todavía corría
         * se perdían, pisados por un resultado calculado sobre HTML VIEJO.
         * `updateMany` con `currentHtml: htmlPreCorreccion` en el `where`
         * hace que la escritura sólo aplique si nadie more movió el piso: si
         * `count` sale 0, el proyecto cambió mientras tanto y esto es un
         * no-op — nunca se manda `{type:'code'}` (el cliente seguiría
         * aplicando un resultado que ya no corresponde), y `codeUpdated`
         * queda en `false`, lo que el evento `done` ya reporta tal cual.
         */
        if (resultado.htmlFinal) {
          const escritura = await prisma.project.updateMany({
            where: { id: project.id, currentHtml: htmlPreCorreccion },
            data: { currentHtml: resultado.htmlFinal },
          });
          if (escritura.count > 0) {
            codeUpdated = true;
            send({ type: 'code', html: resultado.htmlFinal });
          } else {
            console.warn(
              `[chat/autocorreccion] proyecto=${project.id} ronda=${ronda}: no-op — el HTML cambió mientras se corregía, se descarta el resultado.`,
            );
          }
        }

        // Una línea por ronda, sin contenido de HTML (proyecto, ronda,
        // cantidad de errores, si terminó aplicando algo).
        console.log(
          `[chat/autocorreccion] proyecto=${project.id} ronda=${ronda} errores=${errores.length} ` +
            `reinicioOk=${reinicioOk} corrigioCodigo=${codeUpdated}`,
        );
      } catch (error) {
        // Nunca se surface un error visible: el turno que trajo esta
        // corrección ya había terminado bien (mismo criterio que T8). Un
        // abort ("Detener") pasa por acá igual y es exactamente lo que
        // tiene que pasar.
        console.error(`[chat/autocorreccion] ronda ${ronda}: no se pudo completar la corrección:`, error);
      } finally {
        send({ type: 'done', codeUpdated });
        clearInterval(heartbeat);
        if (!closed) {
          closed = true;
          try {
            controller.close();
          } catch {
            /* el navegador ya se había ido */
          }
        }
      }
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  });
};
