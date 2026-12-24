import { MENSAJE_CORTE, MENSAJE_SIN_IA, mensajeDeFallaParaDocente } from '../../../lib/ai/mensajes-docente.ts';
import type { APIRoute } from 'astro';
import { z } from 'zod';
import { prisma } from '../../../lib/db.ts';
import { DEFAULT_HTML, findProjectForActor, marcarSiActuaAdmin } from '../../../lib/projects.ts';
import { debugFlagActivo } from '../../../lib/env.ts';
import {
  buildCurrentResourceBlock,
  buildSystemPrompt,
  MAX_HTML_CHARS,
  type AssetContext,
  type RuleContext,
} from '../../../lib/ai/prompt.ts';
import {
  aislarPruebasKit,
  aplicarKitConRedDeSeguridad,
  desenvolverPruebas,
  temaDe,
  type TemaId,
} from '../../../lib/ai/kit.ts';
import {
  ProviderError,
  razonamientoNulo,
  readCompletionStream,
  requestCompletionStream,
  supportsVision,
  type ChatMessage,
  type ContentPart,
  type ProviderConfig,
  type TokenUsage as MotorTokenUsage,
  type CompletionHandle,
} from '../../../lib/ai/provider.ts';
import { cadenaDeMotores, motorDeGeneracion } from '../../../lib/ai/catalogo.ts';
import { esCuentaGratuita, motorModoRapido, motorParaCuentaGratuita } from '../../../lib/billing/cuenta-gratuita.ts';
import { modoEfectivo, gastoDelCicloActual, presupuestoPremiumAgotado } from '../../../lib/ai/modos-generacion.ts';
import { resolverCapacidades } from '../../../lib/ai/capacidades.ts';
import {
  contenidoMensajeDeVersiones,
  directivaDeVersion,
  esRecursoInicial,
  variantesEfectivas,
} from '../../../lib/ai/versiones.ts';
import {
  bloqueChecklistParaAjuste,
  bloqueChecklistParaGenerar,
  construirMensajesChecklist,
  parsearChecklist,
  serializarChecklist,
  type ItemChecklist,
} from '../../../lib/ai/checklist.ts';
import { checklistActual } from '../../../lib/ai/checklist-db.ts';
import { consumedTokens, recordUsage } from '../../../lib/ai/usage.ts';
import { recordAiTrace, vincularTrazaAMensaje, aplicarSenalesImplicitas } from '../../../lib/ai/trace.ts';
import { detectarFraseDefecto } from '../../../lib/feedback/clasificador.ts';
import { resolverAccesoIa, mensajeAccesoIa } from '../../../lib/orgs/acceso.ts';
import { consumoDeLaDemo } from '../../../lib/demo.ts';
import { registrarEvento } from '../../../lib/uso/registrar.ts';
import { leerAppSettings } from '../../../lib/settings.ts';
import {
  UPDATE_RESOURCE_CODE,
  EDIT_RESOURCE_CODE,
  parseUpdateResourceArgs,
  parseEditResourceArgs,
  rescatarHtmlDelTexto,
} from '../../../lib/ai/tools.ts';
import { applyResourceEdits, EDIT_FAILURE_MESSAGES } from '../../../lib/ai/edits.ts';
import { readImageAsDataUrl } from '../../../lib/uploads.ts';
import { fail, readBody } from '../../../lib/http.ts';
import { fingerprintHtml } from '../../../lib/ai/fingerprint.ts';
import { marcarChequeosPosteriores } from '../../../lib/ai/post-checks-db.ts';
import { esperarRecursoLibre, liberarRecurso, reclamarRecurso, registrarTurnoEnCurso, tomarAviso, type MotivoAbortTurno } from '../../../lib/ai/turnos-en-curso.ts';
import { avisarSiLoPidio } from '../../../lib/ai/espera.ts';

/**
 * POST /api/chat/stream — proxy de streaming contra DeepSeek (SPEC §2 y §4).
 *
 * Devuelve SSE con eventos ya digeridos para el navegador:
 *   {type:"text",  delta}   fragmento de la explicación (va al chat)
 *   {type:"code",  html}    resultado del tool call (va al iframe, NO al chat)
 *   {type:"done",  ...}     fin del turno
 *   {type:"error", message} algo falló
 *
 * El HTML nunca aparece en el flujo de texto: viaja por `update_resource_code`.
 */

/**
 * Techo absoluto del mensaje, sólo para que un body descomunal no tumbe al
 * servidor. El límite que le importa al docente es el del proveedor.
 */
const MAX_MESSAGE_CHARS = 500_000;

const MENSAJE_OCUPADO =
  'Kodu todavía está trabajando en tu pedido anterior. Esperá a que termine y volvé a mandarlo.';

const schema = z.object({
  projectId: z.string().min(1),
  threadId: z.string().min(1),
  // El tope real depende del proveedor y se chequea abajo, cuando ya se sabe
  // cuál eligió el docente. Este es sólo el techo que protege al servidor de un
  // body absurdo, no una decisión de producto.
  message: z
    .string()
    .trim()
    .min(1, 'Escribí un mensaje')
    .max(MAX_MESSAGE_CHARS, 'El mensaje es demasiado largo para procesarlo.'),
  attachmentUrls: z.array(z.string().max(500)).max(10).optional(),
  /** El `id` de un `AiModel`. Sólo se USA tal cual cuando el proyecto tiene
   *  un motor elegido explícitamente por el docente — ver `motorDeGeneracion`
   *  en `lib/ai/catalogo.ts` (T7, motor-claude). */
  model: z.string().min(1).optional(),
  /** El docente tocó el código a mano desde la última respuesta de la IA. */
  codeEditedByTeacher: z.boolean().optional(),
  /**
   * T9 ("Varias versiones al crear un recurso"): lo que pidió el docente en
   * el interruptor del proyecto. Server-side, `variantesEfectivas`
   * (`lib/ai/versiones.ts`) lo cruza con `AppSettings.versionsForAll`,
   * `Project.versionsEnabled` Y con si el recurso sigue siendo el de
   * arranque — mandarlo desde acá no alcanza para forzar nada sin las otras
   * condiciones.
   */
  variants: z.union([z.literal(1), z.literal(3)]).optional(),
  /** Modo rápido del docente: este turno va con Haiku, para cualquier cuenta. */
  rapido: z.boolean().optional(),
});

/** Cuántos mensajes del hilo se reenvían como historial. */
const HISTORY_LIMIT = 40;

/**
 * Qué se le dice al docente cuando el tool call no se pudo aplicar. Reemplazan
 * al viejo "No pude generar una respuesta.", que no explicaba nada y dejaba la
 * sensación de que la plataforma estaba rota.
 */
const CODE_PROBLEMS: Record<'truncated' | 'invalid' | 'empty', string> = {
  truncated:
    'El recurso quedó a medio escribir porque superó el largo máximo que el modelo puede devolver de una vez, así que no lo apliqué (tu versión anterior sigue intacta). Pedime el cambio por partes: primero una sección, después la otra.',
  invalid:
    'El modelo devolvió el código con un formato que no pude leer, así que no toqué tu recurso. Volvé a mandarme el pedido.',
  empty: 'El modelo devolvió un recurso vacío, así que no apliqué el cambio. Probá de nuevo.',
};

const SILENT_TURN =
  'El motor de IA cortó el turno sin devolver nada. Tu recurso quedó como estaba. Probá de nuevo y, si vuelve a pasar, mandá el pedido en partes más chicas.';

/**
 * Cuántas imágenes del proyecto se reenvían cuando el mensaje no trae adjuntos.
 *
 * Es 1 y no más: medido, cada imagen cuesta ~850 tokens de prompt aun pesando
 * 15 KB, y el modelo gratuito estrangula los pedidos con imagen mucho antes que
 * los de texto. Reenviar cuatro en cada turno convertía una conversación normal
 * en una fila de 429.
 */
const MAX_CONTEXT_IMAGES = 1;

/**
 * Cada cuánto se manda una señal de vida por el SSE.
 *
 * Mientras la IA escribe el recurso, el servidor recibe datos del proveedor pero
 * no le manda NADA al navegador: el HTML recién sale cuando el tool call está
 * completo, y eso puede tardar minutos. Para el proxy que hay en el medio esa
 * conexión parece muerta y la corta, y se pierde el turno entero (AbortError
 * del lado del servidor, "El servidor rechazó el pedido" del lado del docente).
 * El comentario SSE `:` la mantiene viva sin ensuciar el flujo: el cliente lo
 * ignora solo.
 */
const HEARTBEAT_MS = 10_000;

/** Cuántos intentos se le anuncian al docente (primer intento + reintentos). */
const REINTENTOS_VISIBLES = 10;

/**
 * T4 (odd/tasks/generacion-simple-y-reanudable.md): tope duro del lado del
 * servidor para un turno entero (generación principal + reintento forzado +
 * checklist + versiones). Ya no depende de `request.signal` — cerrar la
 * pestaña no lo frena, ver `turnoAbort` más abajo — así que hace falta un
 * techo propio para que un motor colgado no deje un turno corriendo para
 * siempre. Mismo valor que la ventana de 30 minutos que ya espera
 * `Workspace.tsx` al reanudar (`MAX_INTENTOS * 4_000` ahí): pasado esto, el
 * cliente ya se rindió igual, así que no tiene sentido seguir más.
 */
const TURNO_TIMEOUT_MS = 30 * 60 * 1000;

/**
 * ¿Este mensaje pide tocar el recurso?
 *
 * Importa porque de eso depende si se le OBLIGA al modelo a llamar
 * `update_resource_code`. Medido contra el proveedor: con `tool_choice: auto`,
 * MiniMax M3 casi nunca la llama —ni con un pedido explícito— y termina
 * anunciando el cambio en el chat sin hacerlo. Forzada por nombre, la llama
 * siempre. Así que la elección no se le deja al modelo.
 *
 * La decisión se toma sobre el pedido del DOCENTE y no sobre la respuesta: lo
 * que determina si hace falta código es lo que se pidió, no cómo el modelo
 * decidió redactar.
 *
 * Ante la duda se fuerza, porque en Kodu casi todo mensaje es un pedido de
 * cambio: sólo se deja elegir cuando es claramente una consulta.
 */
/**
 * Una consulta de verdad: empieza con palabra interrogativa Y lleva signo.
 * Las dos condiciones importan. "¿de qué color es?" pregunta; "podés hacerlo
 * rojo?" tiene signo pero es un pedido, y "cambiá el color" no lleva signo pero
 * también lo es.
 */
/*
 * POR QUE estos dos patrones NO usan `\b`:
 *
 * `\b` de JavaScript define "palabra" como [A-Za-z0-9_], y ahi no entran las
 * vocales con tilde ni la ñ. Entonces, en "¿Qué hace este recurso?", despues
 * de la "é" viene un espacio: dos caracteres que para `\b` son "no palabra",
 * o sea SIN frontera, y la alternativa `qu[eé]` no cerraba. La consulta caia
 * al default de `pideCambio` ("es un pedido") y la IA reescribia el recurso
 * entero cuando la docente solo habia preguntado. Rompia justo con "qué",
 * "por qué" y "para qué" — los tres arranques de pregunta mas comunes — y
 * andaba si el mensaje venia SIN tilde, que es exactamente al reves de lo
 * deseable en una app en castellano.
 *
 * El reemplazo es una frontera de palabra Unicode: "no puede seguir una letra,
 * un numero ni un guion bajo", con \p{L} que si abarca acentos y ñ. Necesita
 * la bandera `u`.
 */
const INTERROGATIVA =
  /^\s*[¿]?\s*(de |a |en |con |para |por |sobre )?(qu[eé]|c[oó]mo|cu[aá]l(es)?|cu[aá]nt[oa]s?|d[oó]nde|qui[eé]n(es)?|por qu[eé]|para qu[eé]|cu[aá]ndo|se puede|hay|existe|sirve|anda|funciona)(?![\p{L}\p{N}_])/iu;

/** Ordenes claras. Se aceptan con y sin tilde, que es como se escribe al apuro. */
const IMPERATIVO =
  /(?<![\p{L}\p{N}_])(hac[eé]|hacelo|hacela|pon[eé]|ponele|ponelo|agreg[aá]|agregale|añad[ií]|sac[aá]|sacale|quit[aá]|borr[aá]|elimin[aá]|cambi[aá]|cambiale|cambialo|modific[aá]|correg[ií]|corregilo|arregl[aá]|arreglalo|mejor[aá]|mejoralo|rehac[eé]|rehacelo|actualiz[aá]|mov[eé]|ajust[aá]|convert[ií]|transform[aá]|sum[aá]|us[aá]|aplic[aá]|arm[aá]|cre[aá]|gener[aá]|escrib[ií]|dej[aá]|quiero|necesito|dale|segu[ií]|continu[aá])(?![\p{L}\p{N}_])/iu;

/** Exportada sólo para `e2e/unidad.ts`: nadie más fuera de este módulo la usa. */
export function pideCambio(mensaje: string): boolean {
  const texto = mensaje.trim();

  // El orden no es casual: se descarta la consulta ANTES de buscar ordenes.
  // "que hace este recurso?" contiene "hace", pero es una pregunta, no un pedido.
  if (/[?¿]/.test(texto) && INTERROGATIVA.test(texto)) return false;
  if (IMPERATIVO.test(texto)) return true;

  // Ante la duda, se fuerza: en Kodu casi todo mensaje pide un cambio, y el
  // costo de equivocarse para este lado es mucho menor que el de no aplicarlo.
  return true;
}

const encoder = new TextEncoder();

function sseFrame(payload: Record<string, unknown>): Uint8Array {
  return encoder.encode(`data: ${JSON.stringify(payload)}\n\n`);
}

/**
 * Aplica el kit de diseño (T2, "Kit aplicado por el servidor") a un HTML que
 * acaba de llegar del modelo, ANTES de mandarlo al cliente (`send({ type:
 * 'code', ... })`) y de persistirlo. Un solo paso por acá para las tres
 * fuentes de HTML de un turno (el resultado de `update_resource_code` y las
 * dos rutas de `rescatarHtmlDelTexto`), así T3 (vista previa en vivo) y T9
 * (varias versiones) reusan la misma función en vez de repetir la llamada a
 * `aplicarKit` con su propio criterio de tema previo.
 *
 * `temaPrevio` es el tema que YA tenía el recurso ANTES de este turno (no el
 * del HTML nuevo): si el modelo no declaró `<meta name="kodu-tema">` en esta
 * respuesta, el recurso no se queda sin kit, hereda el que ya tenía.
 *
 * Exportada para `e2e/unidad.ts` (mismo criterio que `pideCambio` más abajo).
 *
 * `aplicarKitConRedDeSeguridad` y no `aplicarKit` a secas (T11, "Red de
 * seguridad: tema por defecto"): si el modelo se olvidó el meta pero igual
 * escribió clases de Tailwind, el HTML se guardaría sin ningún Tailwind
 * cargado — sin estilos para cualquier docente. Al pasar TODO HTML de
 * modelo por acá (primer pase, versiones de T9), la red de seguridad cubre
 * esas fuentes con un solo cambio.
 */
export function aplicarKitAlTurno(html: string, temaPrevio: TemaId | null): string {
  // T1 (verificador): después del kit, nunca antes — `aislarPruebasKit`
  // busca el bloque canónico (`buscarBloque`) para nunca tocarlo, y
  // `aplicarKitConRedDeSeguridad` es quien lo inserta o actualiza. El orden
  // no cambia el resultado (aislarPruebasKit ignora ese bloque de cualquier
  // forma), pero así queda documentado un único orden, no dos que hay que
  // razonar por separado.
  return aislarPruebasKit(aplicarKitConRedDeSeguridad(html, { temaPrevio }));
}

/**
 * Arma el contenido del mensaje del docente.
 *
 * `resourceBlock` (T1, "html-fuera-del-system") va SIEMPRE primero, antes del
 * texto del docente: es el bloque que antes armaba `buildSystemPrompt` al
 * final del system prompt (`buildCurrentResourceBlock`, ver ahí por qué se
 * movió acá). Lo que se PERSISTE en `ChatMessage` sigue siendo el `message`
 * crudo del docente, sin este bloque — se arma en el caller, no acá.
 *
 * Con `AI_VISION` prendido las imágenes viajan como partes `image_url` en
 * base64. Detalle que importa: si este mensaje no trae adjuntos, igual se le
 * mandan las imágenes del proyecto. Sin eso, la imagen sólo existía para el
 * modelo en el turno exacto en que se subía, y al pedirle "leé la imagen" en el
 * mensaje siguiente contestaba, con razón, que no la veía.
 *
 * Apagado (default), sólo se nombran: el system prompt ya le aclara que no las
 * ve y que tiene que preguntar.
 */
async function buildUserContent(
  message: string,
  attachmentUrls: string[],
  projectImageUrls: string[],
  motor: ProviderConfig,
  resourceBlock: string,
): Promise<string | ContentPart[]> {
  const mensaje = `${resourceBlock}\n\n${message}`;

  const own = attachmentUrls.length > 0;
  // Las del mensaje mandan; si no hay, las del proyecto (las últimas, acotadas
  // para no inflar el pedido sin necesidad).
  const candidates = own ? attachmentUrls : projectImageUrls.slice(-MAX_CONTEXT_IMAGES);

  if (candidates.length === 0) return mensaje;

  const names = candidates.map((url) => url.split('/').pop() ?? url).join(', ');

  if (!supportsVision(motor)) {
    return own
      ? `${mensaje}

[El docente adjuntó a este mensaje: ${names}. No podés ver su contenido.]`
      : mensaje;
  }

  const images = (
    await Promise.all(candidates.map((url) => readImageAsDataUrl(url)))
  ).filter((dataUrl): dataUrl is string => dataUrl !== null);

  if (images.length === 0) {
    return own ? `${mensaje}

[El docente adjuntó: ${names}, pero no se pudieron leer.]` : mensaje;
  }

  const preface = own
    ? mensaje
    : `${mensaje}

[Adjunto de nuevo las imágenes que el docente ya había subido a este recurso: ${names}.]`;

  return [
    { type: 'text', text: preface },
    ...images.map((url) => ({ type: 'image_url' as const, image_url: { url } })),
  ];
}

/**
 * T9 ("Varias versiones al crear un recurso"): genera UNA versión
 * secundaria (2 o 3) de un turno de versiones — una llamada sola al motor
 * pedido, con el razonamiento configurado del motor tal cual (sin pisar
 * nada), SIN cadena de respaldo, sin rescate de HTML del texto, sin
 * re-pedido forzado: si algo sale mal, se descarta entera, nunca tumba el
 * turno — no hay "otro motor" al que valga la pena pasarle lo mismo.
 *
 * Nunca tira: cualquier falla (red, JSON inválido, truncado, el docente
 * cancelando el turno) se loguea y devuelve `null` — el llamador la trata
 * como "esta versión no existe", nunca como un error del turno.
 */
async function generarVersionSecundaria(args: {
  indice: 2 | 3;
  mensajes: ChatMessage[];
  provider: ProviderConfig;
  temaProyecto: TemaId | null;
  userId: string;
  projectId: string;
  /** odd/tasks/ahorro-tokens.md (T4): el pedido del docente que disparó el
   *  turno de versiones entero — las tres versiones comparten el mismo. */
  requestText: string;
  signal?: AbortSignal;
}): Promise<string | null> {
  let primeraPasada: string | null = null;

  try {
    const respuesta = await requestCompletionStream({
      messages: args.mensajes,
      provider: args.provider,
      signal: args.signal,
      forzarHerramienta: true,
    });

    let usage: MotorTokenUsage | null = null;
    for await (const event of readCompletionStream(respuesta, args.provider.apiFormat)) {
      if (event.type === 'usage') {
        usage = event.usage;
      } else if (event.type === 'tool' && event.name === UPDATE_RESOURCE_CODE) {
        const resultado = parseUpdateResourceArgs(event.arguments, event.truncated);
        if (resultado.ok) primeraPasada = aplicarKitAlTurno(resultado.html, args.temaProyecto);
      }
    }
    if (usage) {
      const registroDeUso = await recordUsage({
        userId: args.userId,
        projectId: args.projectId,
        aiModelId: args.provider.id,
        model: args.provider.model,
        promptTokens: usage.promptTokens,
        cachedInputTokens: usage.cachedTokens,
        cacheWriteTokens: usage.cacheWriteTokens,
        completionTokens: usage.completionTokens,
        precios: args.provider.precios,
        schedule: args.provider.schedule,
        purpose: 'EXTRA_VERSION',
      }).catch((error) => {
        console.error(`[chat/stream] versión ${args.indice}: no se pudo registrar el consumo:`, error);
        return null;
      });

      await recordAiTrace({
        userId: args.userId,
        projectId: args.projectId,
        tokenUsageId: registroDeUso?.id ?? null,
        turnKind: 'EXTRA_VERSION',
        model: args.provider.model,
        reasoningEffort: args.provider.reasoningEffort,
        requestText: args.requestText,
        editOutcome: primeraPasada ? 'full' : 'failed',
        htmlCharsAfter: primeraPasada ? primeraPasada.length : null,
      });
    }
  } catch (error) {
    console.warn(
      `[chat/stream] versión ${args.indice}: no se pudo generar, se descarta:`,
      (error as Error).message,
    );
    return null;
  }

  return primeraPasada;
}

/** Tope de tiempo del paso de checklist (T16, round 4): nunca puede demorar
 *  la generación principal más que esto — pasado el plazo, el turno sigue
 *  sin checklist, nunca se hace esperar al docente por un paso que es sólo
 *  un extra. */
const CHECKLIST_TIMEOUT_MS = 15_000;

/** Un checklist son 3 a 6 líneas cortas: mucho menos que el tope pensado
 *  para escribir un recurso entero (`provider.maxTokens`). */
const CHECKLIST_MAX_TOKENS = 400;

/** Cuánto del texto crudo se loguea cuando el checklist termina vacío por
 *  truncamiento o por fallar el parseo (T21) — sólo un adelanto, no el texto
 *  entero, para no ensuciar el log con un HTML completo si el modelo
 *  arrancó a escribir código en vez de la lista. */
const CHECKLIST_LOG_EXCERPT = 120;

/**
 * T16 (round 4, "checklist del docente"): un paso barato e INDEPENDIENTE
 * del generador — nunca fuerza la herramienta, nunca manda imágenes, sin
 * historial — que convierte el pedido del docente en 3 a 6 comportamientos
 * observables ANTES de generar un recurso NUEVO. A propósito aparte del
 * generador y no "en el mismo pase": una prueba escrita en la misma pasada
 * que el código comparte la misma lectura equivocada del pedido, así que no
 * sirve de nada como red de seguridad (ver "Design decisions" de la tarea).
 *
 * T20 (round 5): el pedido va SIN `tools` ni `tool_choice` (`sinHerramientas`
 * en `requestCompletionStream`) — medido contra DeepSeek real, con las
 * herramientas puestas el modelo las llamaba y se ponía a escribir HTML en
 * vez de la lista, 8 de 8 pedidos reales.
 *
 * Nunca tira ni bloquea el turno: cualquier falla, timeout
 * (`CHECKLIST_TIMEOUT_MS`) o muy pocos ítems válidos (`parsearChecklist`) se
 * loguea con el motivo concreto (T21) y devuelve `[]` — el llamador lo trata
 * igual que "este turno no tiene checklist", nunca como un error del turno.
 */
async function generarChecklist(args: {
  pedido: string;
  provider: ProviderConfig;
  userId: string;
  projectId: string;
  signal?: AbortSignal;
}): Promise<ItemChecklist[]> {
  const controlador = new AbortController();
  // T21: de dónde vino el abort, para poder distinguir "se pasó del tope
  // propio de este paso" de "el turno entero se canceló desde afuera" en el
  // catch de abajo. Sólo importa el PRIMERO que dispare (uno solo puede
  // abortar el mismo AbortController).
  let motivoAbort: 'timeout' | 'externo' | null = null;
  const timeout = setTimeout(() => {
    motivoAbort = 'timeout';
    controlador.abort();
  }, CHECKLIST_TIMEOUT_MS);
  const onAbortExterno = () => {
    motivoAbort ??= 'externo';
    controlador.abort();
  };
  args.signal?.addEventListener('abort', onAbortExterno, { once: true });

  try {
    const respuesta = await requestCompletionStream({
      messages: construirMensajesChecklist(args.pedido),
      provider: args.provider,
      signal: controlador.signal,
      razonamientoOverride: razonamientoNulo(args.provider),
      maxTokensOverride: CHECKLIST_MAX_TOKENS,
      sinHerramientas: true,
    });

    let texto = '';
    let usage: MotorTokenUsage | null = null;
    let llamoHerramienta = false;
    let finishReason = '';
    for await (const event of readCompletionStream(respuesta, args.provider.apiFormat)) {
      if (event.type === 'text') texto += event.delta;
      else if (event.type === 'usage') usage = event.usage;
      else if (event.type === 'tool' || event.type === 'tool_start') llamoHerramienta = true;
      else if (event.type === 'finish') finishReason = event.reason;
    }

    // Se registra el consumo AUNQUE `parsearChecklist` termine en `[]`: los
    // tokens ya se gastaron igual, mismo criterio que el resto del archivo
    // ("El consumo se registra aunque el turno se haya cortado").
    if (usage) {
      await recordUsage({
        userId: args.userId,
        projectId: args.projectId,
        aiModelId: args.provider.id,
        model: args.provider.model,
        promptTokens: usage.promptTokens,
        cachedInputTokens: usage.cachedTokens,
        cacheWriteTokens: usage.cacheWriteTokens,
        completionTokens: usage.completionTokens,
        precios: args.provider.precios,
        schedule: args.provider.schedule,
        purpose: 'CHECKLIST',
      }).catch((error) => console.error('[chat/stream] checklist: no se pudo registrar el consumo:', error));
    }

    const items = parsearChecklist(texto);
    if (items.length === 0) {
      const excerpt = texto.slice(0, CHECKLIST_LOG_EXCERPT);
      if (llamoHerramienta) {
        // T20 debería haber evitado esto (sin `tools` no hay nada que
        // llamar), pero si un proveedor igual lo hace, mejor loguearlo
        // distinto de un simple parseo fallido.
        console.warn(
          '[chat/stream] checklist: vacío — el modelo contestó con una llamada a herramienta en vez de texto.',
        );
      } else if (finishReason === 'length') {
        console.warn(
          `[chat/stream] checklist: vacío — se cortó por el tope de ${CHECKLIST_MAX_TOKENS} tokens; ` +
            `texto recibido: ${texto.length} caracteres, empieza así: "${excerpt}"`,
        );
      } else {
        console.warn(
          '[chat/stream] checklist: vacío — no se pudieron sacar suficientes ítems válidos; ' +
            `texto recibido: ${texto.length} caracteres, empieza así: "${excerpt}"`,
        );
      }
    }
    return items;
  } catch (error) {
    if (controlador.signal.aborted && motivoAbort) {
      const razon =
        motivoAbort === 'timeout'
          ? `timeout, se pasó del tope de ${CHECKLIST_TIMEOUT_MS}ms de este paso`
          : 'el turno se canceló desde afuera';
      console.warn(`[chat/stream] checklist: vacío — ${razon}.`);
    } else {
      console.warn('[chat/stream] checklist: vacío — el proveedor falló:', (error as Error).message);
    }
    return [];
  } finally {
    clearTimeout(timeout);
    args.signal?.removeEventListener('abort', onAbortExterno);
  }
}

export const POST: APIRoute = async ({ request, locals }) => {
  const user = locals.user!;

  /**
   * El gate de acceso a la IA vive ACÁ, no en el middleware ni en el login
   * (design.md §10): la política de "quién puede usar la IA" decide en el
   * punto donde se va a gastar, junto al tope por usuario más abajo. Por
   * construcción — no por cuidado — esto también es lo que hace que revocar
   * el acceso aplique al PRÓXIMO turno y nunca corte uno que ya está
   * transmitiendo: el middleware relee `aiAccessOverride` en cada request
   * nueva a esta ruta, y un turno en curso no hace una request nueva.
   */
  const accesoIa = await resolverAccesoIa(user);
  if (!accesoIa.allowed) {
    // odd/tasks/planes-y-cobros.md (T2/T3): mensaje concreto por razón
    // (sin créditos / licencia institucional no activa / etc.), un solo
    // lugar lo traduce (mensajeAccesoIa, acceso.ts).
    return fail(mensajeAccesoIa(accesoIa), 403, { reason: accesoIa.reason });
  }

  /**
   * El apagado de la demo (design.md §8; specs/demo-mode/spec.md — "Turning
   * demo mode off disables the demo account immediately") va ACÁ, no en el
   * middleware: la cuenta de demo tiene `aiAccessOverride=true` fijo (ver
   * `lib/demo.ts`), así que `puedeUsarLaIa` de arriba siempre la deja pasar.
   * El interruptor real es este chequeo aparte. Igual que la revocación de
   * M6, esto es lo que hace que apagar la demo aplique al PRÓXIMO turno y
   * nunca corte uno que ya está transmitiendo — el middleware relee
   * `AppSettings` en cada request nueva, un turno en curso no hace una.
   *
   * `settings` se lee ACÁ, sin importar si es la demo o no (antes sólo se
   * leía para la demo): `resolverCapacidades` necesita las mismas
   * `AppSettings`, y las dos lecturas comparten la misma caché de 10s
   * (`lib/settings.ts`) — una sola lectura por turno alcanza para las dos
   * cosas.
   */
  const settings = await leerAppSettings();
  if (user.isDemo && !settings.demoEnabled) {
    return fail('La demo está cerrada por el momento.', 403);
  }

  // Qué puede este turno: hoy sólo si el admin permite versiones. Server-only.
  const capacidades = resolverCapacidades(settings);

  const parsed = schema.safeParse(await readBody(request));
  if (!parsed.success) {
    return fail(parsed.error.issues[0]?.message ?? 'Datos inválidos', 422);
  }

  const { projectId, threadId, message, attachmentUrls, model, codeEditedByTeacher, variants, rapido } = parsed.data;

  if (!(await esperarRecursoLibre(projectId))) return fail(MENSAJE_OCUPADO, 409);

  const project = await findProjectForActor(projectId, user);
  if (!project) return fail('El recurso no existe o no es tuyo.', 404);

  // El tema QUE YA TENÍA el recurso antes de este turno (T2): se lee UNA
  // sola vez, acá, sobre el HTML con el que arrancó el turno. `project` es
  // una copia local — nada más abajo reasigna `project.currentHtml` — así
  // que esta lectura sigue representando "el tema previo" durante todo el
  // turno, aunque el modelo no repita el meta en su respuesta.
  const temaProyecto = temaDe(project.currentHtml);

  // T4 ("Deshacer cambios de la IA"): el HTML con el que arrancó ESTE turno,
  // para poder comparar al final contra lo que terminó persistido y decidir
  // si hace falta una instantánea. Mismo fundamento que `temaProyecto` de
  // arriba: `project` es una copia local que nadie reasigna, así que esta
  // lectura sigue siendo válida durante todo el turno.
  const htmlAlInicioDelTurno = project.currentHtml;

  // T4 (round 2, motor-claude): mismo problema que `autocorreccion.ts`
  // (ver `desenvolverPruebas`) pero en un AJUSTE normal — `project.currentHtml`
  // ya llega con el `<script data-kodu-pruebas>` envuelto en
  // `try{eval("...")}`, así que mostrárselo tal cual al modelo (y matchear
  // su `find` de `edit_resource_code` contra eso) es pedirle que reproduzca
  // comillas escapadas que nunca escribiría por su cuenta. Sólo afecta lo
  // que el modelo LEE y contra lo que se matchea; `htmlAlInicioDelTurno`
  // (la forma real guardada) sigue usándose para comparar/persistir/deshacer.
  const htmlParaModelo = desenvolverPruebas(htmlAlInicioDelTurno);

  // T16 (round 4, "checklist del docente"): la misma pregunta que ya
  // resolvía `esRecursoInicial(htmlAlInicioDelTurno)` de más abajo, sólo que
  // ahora hacen falta DOS respuestas que la comparten (versiones Y
  // checklist) — se calcula una sola vez para no repetir la llamada ni,
  // peor, arriesgar que un cambio futuro la calcule distinto en cada lado.
  const recursoInicial = esRecursoInicial(htmlAlInicioDelTurno);

  // lib/billing/cuenta-gratuita.ts: decide motor y si puede pedir versiones.
  const cuentaGratuita = await esCuentaGratuita(user);

  /**
   * T9/T2 ("Varias versiones al crear un recurso", opt-in por proyecto):
   * el interruptor del admin (`versionsForAll`) × el del proyecto
   * (`Project.versionsEnabled`) × recurso todavía en blanco × lo pedido, en
   * ese orden. Nunca se confía en `variants` a solas: sin las dos
   * capacidades, o con un recurso que ya no es el de arranque, esto da
   * `false` sin importar lo que haya mandado el cliente.
   */
  const solicitaVersiones =
    variantesEfectivas({
      // Cuenta gratuita: nunca 3 versiones (triplicaría el costo de crear).
      puedePedirVersiones: capacidades.puedePedirVersiones && project.versionsEnabled && !cuentaGratuita,
      esRecursoInicial: recursoInicial,
      variantsPedidas: variants,
    }) === 3;

  // M8 (design.md §7): un admin mandando un turno en un recurso ajeno deja
  // la marca en el Project ANTES de gastar nada, y `actuaComoAdmin` decide
  // si el mensaje del docente que se crea más abajo lleva `authorUserId`
  // (nunca la respuesta de la IA — esa no la "escribió" nadie).
  const actuaComoAdmin = await marcarSiActuaAdmin(project, user);

  const thread = await prisma.chatThread.findFirst({
    where: { id: threadId, projectId: project.id },
    select: { id: true },
  });
  if (!thread) return fail('El hilo de conversación no existe.', 404);

  /**
   * El motor lo decide el catálogo, no el pedido a ciegas.
   *
   * T7 (motor-claude): si el docente tocó el selector alguna vez en este
   * proyecto (`engineChosenByTeacher`), se respeta esa elección tal cual
   * (lo que llega en el body, o lo que quedó guardado, normalizado contra
   * `AiModel` — comportamiento de siempre). En cualquier otro caso, el modo
   * de generación activo decide según si ESTE turno crea o ajusta
   * (`recursoInicial`, calculado más arriba) — con el recorte premium
   * aplicado primero: si el gasto del ciclo ya llegó a `premiumUntilUsd`,
   * cualquier modo que no sea `'base'` se trata como `'base'` para este
   * turno (se loguea la primera vez, `catalogo.ts#motorParaRol`). La
   * consulta de gasto sólo se hace cuando hace falta — un proyecto con
   * motor explícito no paga esa consulta en cada turno.
   */
  // El docente ya no elige motor: el modo de generación decide siempre.
  const modoEfectivoActivo = modoEfectivo(
    settings.generationMode,
    await gastoDelCicloActual(settings.billingCycleDay),
    settings.premiumUntilUsd.toNumber(),
  );

  // El docente ya no elige motor (nov 2026): elige modo rápido (Haiku) o no.
  // Una cuenta gratuita, sin modo rápido, crea sus primeros recursos con
  // Sonnet y después Haiku (lib/billing/cuenta-gratuita.ts). Si esos presets
  // no están habilitados, sigue el camino de siempre.
  if (rapido) void registrarEvento('modo_rapido', user, { projectId: project.id });
  const motorForzado = rapido
    ? await motorModoRapido()
    : cuentaGratuita
      ? await motorParaCuentaGratuita({ userId: user.id, project, esCreacion: recursoInicial })
      : null;

  const provider = motorForzado ?? await motorDeGeneracion({
    modelIdExplicitoDelPedido: model ?? null,
    project: {
      aiModelId: project.aiModelId,
      engineChosenByTeacher: false,
      creationModelId: project.creationModelId,
    },
    esCreacion: recursoInicial,
    settings: {
      generationMode: modoEfectivoActivo ?? settings.generationMode,
      creationModelId: settings.creationModelId,
      adjustmentModelId: settings.adjustmentModelId,
      billingCycleDay: settings.billingCycleDay,
      monthlyCreditUsd: settings.monthlyCreditUsd.toNumber(),
      premiumUntilUsd: settings.premiumUntilUsd.toNumber(),
    },
    // Hallazgo de revisión (motor-claude, pre-deploy): perezosa a propósito
    // — `motorDeGeneracion` sólo la llama (y sólo ahí se paga esta consulta,
    // cacheada 60s de todos modos) cuando el motor elegido por el docente
    // resulta ser Sonnet/Opus.
    presupuestoPremiumAgotado: async () =>
      presupuestoPremiumAgotado(await gastoDelCicloActual(settings.billingCycleDay), settings.premiumUntilUsd.toNumber()),
  });
  if (!provider) {
    return fail(MENSAJE_SIN_IA, 503);
  }

  if (provider.id !== project.aiModelId) {
    await prisma.project.update({
      where: { id: project.id },
      data: { aiModelId: provider.id },
    });
  }

  const [globalRules, userRules, assets, history, checklistVigente] = await Promise.all([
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
    prisma.projectAsset.findMany({
      where: { projectId: project.id },
      orderBy: { createdAt: 'asc' },
    }),
    // Los ÚLTIMOS N mensajes: se piden en orden descendente y se dan vuelta.
    // Con `asc` + `take` se mandarían los primeros, que es justo lo contrario de
    // lo que necesita el contexto en una conversación larga.
    //
    // `undoneAt: null` (T4): un turno deshecho no existió para el modelo —se
    // excluye ACÁ, en el origen, y no con un filtro más abajo— así que tanto
    // los mensajes que arma `messages` como `turnosPrevios` (que cuenta sobre
    // este mismo array) quedan consistentes solos, sin ningún criterio
    // duplicado.
    prisma.chatMessage.findMany({
      where: { threadId: thread.id, undoneAt: null },
      orderBy: { createdAt: 'desc' },
      take: HISTORY_LIMIT,
      select: { role: true, content: true },
    }),
    // T16 (round 4, "checklist del docente"): sólo hace falta en un turno de
    // AJUSTE (nunca en uno de creación, que arma el suyo desde cero más
    // abajo) — se salta la consulta entera en ese caso en vez de pedirla y
    // descartarla.
    recursoInicial ? Promise.resolve<ItemChecklist[]>([]) : checklistActual(project.id),
  ]);

  const assetContexts = assets.map((asset) => ({
    filename: asset.filename,
    url: asset.url,
    fileType: asset.fileType,
    extractedText: asset.extractedText,
  }));

  // Un pedido larguísimo no entra en la ventana de contexto del modelo junto con
  // el HTML del recurso y el historial. Se avisa acá, con el número y con la
  // salida concreta, en vez de dejar que la API lo rechace con su propio error.
  if (message.length > provider.maxInputChars) {
    // Dic 2026: sin nombrar motores ni ofrecer "cambiá el modelo" — el
    // docente ya no elige motor (ver lib/ai/mensajes-docente.ts).
    return fail(
      `Tu mensaje tiene ${message.length.toLocaleString('es-AR')} caracteres y entran hasta ` +
        `${provider.maxInputChars.toLocaleString('es-AR')} por pedido. ` +
        'Mandalo en dos partes: primero el contexto, después el pedido.',
      413,
    );
  }

  /**
   * El tope de la demo (design.md §8; specs/demo-mode/spec.md — "Token
   * ceiling is the only cap"). Es GLOBAL a la cuenta compartida, no por
   * motor como el tope de abajo — una tarde abusiva en un solo motor no
   * debería poder esquivarlo cambiando de proveedor.
   *
   * No hay rate limiting en ningún lugar de este repo (ni en
   * `/api/auth/login`, ni acá, ni en `/api/uploads`): este tope de tokens es
   * el único techo real para la demo. Un visitante puede llamar
   * `/api/auth/demo` mil veces y cada llamada abre una cookie de la MISMA
   * cuenta, así que el tope de abajo sigue rigiendo el gasto — pero nada
   * acota cuántos uploads o recursos de galería puede generar antes de
   * llegar a él. Eso se acota después, a mano, con el purgado de
   * `/admin/demo`, no acá.
   */
  if (user.isDemo) {
    const consumidos = await consumoDeLaDemo();
    if (consumidos >= settings.demoTokenLimit) {
      return fail(
        'La demo ya usó todo el crédito de esta ronda. Si querés seguir armando recursos, creá tu cuenta: es gratis y tus recursos quedan guardados.',
        429,
        { registerUrl: '/register' },
      );
    }
  }

  // El tope por usuario se chequea ANTES de gastar: avisar después de consumir
  // no sirve de nada. Se ofrece el otro motor, que es la salida real.
  if (provider.userTokenLimit > 0) {
    const usados = await consumedTokens(user.id, provider.id, provider.userTokenWindowHours);
    if (usados >= provider.userTokenLimit) {
      return fail(
        'Alcanzaste tu tope de uso de la IA' +
          // Con ventana el tope se repone solo, así que decirlo cambia por
          // completo el mensaje: no es "andá a pedir permiso", es "esperá".
          (provider.userTokenWindowHours > 0
            ? ` (se mide sobre las últimas ${provider.userTokenWindowHours} horas y se va reponiendo solo). ` +
              'Probá de nuevo más tarde, o pedile más cupo a la administración.'
            : '. Pedile más cupo a la administración.'),
        429,
      );
    }
  }

  // Hoisted desde más abajo (era `const forzar = pideCambio(message)` dentro
  // del `ReadableStream.start`, design §10.3): es pura, así que subirla acá
  // no cambia el comportamiento, y `buildSystemPrompt` la necesita para la
  // regla de colisión con la guía de preguntas tempranas.
  const forzar = pideCambio(message);

  // odd/tasks/ahorro-tokens.md (T3a/T6): sólo en un AJUSTE (nunca un recurso
  // nuevo). T3a lo tenía detrás de un interruptor global
  // (`AppSettings.fragmentEditsEnabled`); T6 lo sacó tras la evaluación
  // ciega (T3c) — fragmentos es ahora el único camino de edición, no una
  // opción medida. El primer intento ofrece ÚNICAMENTE `edit_resource_code`
  // (`soloEdicion` en el `pedirA` de abajo); `update_resource_code` sólo
  // reaparece en la recuperación de una edición fallida, más abajo.
  const editsEnabled = forzar && !recursoInicial;

  const systemPrompt = buildSystemPrompt({
    globalRules,
    userRules,
    assets: assetContexts,
    canSeeImages: supportsVision(provider),
    // Sólo turnos del DOCENTE, sin contar el mensaje actual (no está en
    // `history`) y sin contar respuestas de la IA: un turno fallido que dejó
    // una disculpa (`role: 'assistant'`) no debe envejecer el hilo para algo
    // que el docente nunca dijo.
    turnosPrevios: history.filter((entry) => entry.role === 'user').length,
    herramientaForzada: forzar,
  });

  // T1 ("html-fuera-del-system"): el estado actual del recurso ya no está en
  // `systemPrompt` — viaja acá, pegado ANTES del texto del docente en el
  // ÚLTIMO mensaje de usuario, para que el system prompt y el historial de
  // arriba queden estables turno a turno.
  // T16 (round 4): en un turno de AJUSTE con checklist vigente, se suma acá
  // — el checklist es del "estado actual del recurso", no del pedido de
  // este turno puntual, así que va en el mismo bloque, nunca mezclado con
  // el `message` del docente que se persiste tal cual (ver `buildUserContent`).
  const currentResourceBlock =
    buildCurrentResourceBlock(htmlParaModelo, project.title, codeEditedByTeacher ?? false, editsEnabled, message) +
    (checklistVigente.length > 0 ? `\n\n${bloqueChecklistParaAjuste(checklistVigente)}` : '');

  const userContent = await buildUserContent(
    message,
    attachmentUrls ?? [],
    assets.filter((asset) => asset.fileType === 'image').map((asset) => asset.url),
    provider,
    currentResourceBlock,
  );

  if (!reclamarRecurso(project.id)) return fail(MENSAJE_OCUPADO, 409);
  // De acá al stream, una falla tiene que soltar el recurso; adentro, lo
  // suelta `start` al terminar, haya salido como haya salido.
  const soltarYFallar = (error: unknown): never => {
    liberarRecurso(project.id);
    throw error;
  };

  // T9: cualquier turno nuevo del proyecto invalida las versiones guardadas
  // de turnos anteriores (ver la tarea: "the next turn removes ... the
  // stored versions") — se hace para TODO turno, sea o no de versiones:
  // `currentHtml` está por cambiar de cualquier manera, así que cualquier
  // versión vieja guardada deja de tener sentido apenas este turno arranca.
  // Por proyecto entero y no por hilo, mismo alcance que `hayTurnoEnCurso`:
  // `currentHtml` es del proyecto, no de un hilo puntual.
  await prisma.resourceVariant.deleteMany({
    where: { chatMessage: { thread: { projectId: project.id } } },
  }).catch(soltarYFallar);

  // Se persiste ANTES de llamar a la IA: si el turno se corta, el docente no
  // pierde lo que escribió.
  //
  // Se guarda el `id` (T4): el cliente agrega este mensaje a su estado de
  // forma optimista, ANTES de que exista la fila (con un id local que no
  // significa nada para el servidor). Sin mandar acá el id real, el cliente
  // nunca podría reconocer más tarde a ESTE mensaje puntual si el docente
  // deshace el turno — el id que compara `undoneMessageIds` no sería el
  // mismo que el que quedó en pantalla.
  const mensajeDocenteGuardado = await prisma.chatMessage.create({
    data: {
      threadId: thread.id,
      role: 'user',
      content: message,
      attachments: attachmentUrls?.length ? JSON.stringify(attachmentUrls) : null,
      authorUserId: actuaComoAdmin ? user.id : null,
    },
    select: { id: true },
  }).catch(soltarYFallar);

  // odd/tasks/ahorro-tokens.md (T5): señales implícitas (a) y (c), sobre el
  // turno ANTERIOR que de verdad cerró (la traza más nueva de este proyecto
  // con un mensaje asociado) — se dispara con el pedido de ESTE turno nuevo,
  // antes de llamar al motor. Nunca bloquea: ver `aplicarSenalesImplicitas`.
  void aplicarSenalesImplicitas({
    projectId: project.id,
    fraseDefecto: detectarFraseDefecto(message),
    codeEditedByTeacher: codeEditedByTeacher ?? false,
  });

  const messages: ChatMessage[] = [
    { role: 'system', content: systemPrompt },
    ...[...history].reverse().map((entry) => ({
      role: entry.role === 'assistant' ? ('assistant' as const) : ('user' as const),
      content: entry.content,
    })),
    { role: 'user', content: userContent },
  ];

  /**
   * T9: versiones 2 y 3 son llamadas APARTE, con el MISMO contexto que
   * `messages` (historial + turno actual, sin tocar) pero con la directiva
   * de esa versión sumada al system prompt. La versión 1 sigue el camino de
   * siempre (`messages`, de acá para abajo) salvo que también suma la
   * suya — pedirle al modelo una frase de presentación para el chat, que
   * igual se descarta al persistir (ver `contenidoMensajeDeVersiones`, más
   * abajo).
   */
  let messagesV2: ChatMessage[] | null = null;
  let messagesV3: ChatMessage[] | null = null;
  if (solicitaVersiones) {
    const historialYUsuario = messages.slice(1);
    messages[0] = { role: 'system', content: `${systemPrompt}\n\n## Versión 1 de 3\n${directivaDeVersion(1)}` };
    messagesV2 = [
      { role: 'system', content: `${systemPrompt}\n\n## Versión 2 de 3\n${directivaDeVersion(2)}` },
      ...historialYUsuario,
    ];
    messagesV3 = [
      { role: 'system', content: `${systemPrompt}\n\n## Versión 3 de 3\n${directivaDeVersion(3)}` },
      ...historialYUsuario,
    ];
  }

  const turnoCompleto = {
    async start(controller: ReadableStreamDefaultController<Uint8Array>) {
      /**
       * T4: el pedido al proveedor ya NO se ata a `request.signal` — cerrar
       * la pestaña no debe frenar la generación, sólo la entrega por SSE
       * (ver `send`/`closed` más abajo). `turnoAbort` es el ÚNICO signal que
       * viaja a partir de acá a `pedirA`/`generarChecklist`/el re-pedido
       * forzado/`generarVersionSecundaria`, y sólo lo dispara: (a) el botón
       * "Detener" (`/api/chat/cancel` → `cancelarTurnoEnCurso`, registrado
       * abajo), o (b) `TURNO_TIMEOUT_MS`.
       *
       * `motivoAbortTurno` (nunca reescrito una vez puesto — `??=`) es lo
       * que distingue, en el `finally` grande de más abajo, un corte
       * EXPLÍCITO del docente (donde no hay que crear un segundo mensaje:
       * `/api/chat/cancel` ya deja constancia con "Frenaste este pedido") de
       * cualquier otro final de turno (donde sí corresponde el mensaje de
       * siempre, timeout incluido).
       */
      const turnoAbort = new AbortController();
      let motivoAbortTurno: MotivoAbortTurno | null = null;
      function abortarTurno(motivo: MotivoAbortTurno) {
        motivoAbortTurno ??= motivo;
        turnoAbort.abort();
      }
      const desregistrarTurno = registrarTurnoEnCurso(thread.id, { abortar: abortarTurno });
      const turnoTimeoutId = setTimeout(() => abortarTurno('timeout'), TURNO_TIMEOUT_MS);

      // Una vez que el navegador se va, el controller queda cerrado y cualquier
      // enqueue tira ERR_INVALID_STATE. Envolverlo evita que un cliente que se
      // desconecta rompa el guardado del turno.
      let closed = false;
      const send = (payload: Record<string, unknown>) => {
        if (closed) return;
        try {
          controller.enqueue(sseFrame(payload));
        } catch {
          closed = true;
        }
      };

      /**
       * Vista previa progresiva (T3, "Progresivo" en Decisiones del dueño):
       * los deltas crudos de `update_resource_code` se acumulan y se mandan
       * agrupados, no uno por delta — un delta de red puede ser de unos
       * pocos bytes, y un frame SSE por cada uno multiplicaría el tráfico
       * sin agregarle nada al docente (que igual no puede seguir un HTML que
       * cambia más rápido que una vez por segundo, ver PreviewPanel). Se
       * manda cuando pasan ~200ms desde el último envío O cuando el buffer
       * junta unos pocos KB, lo que llegue primero.
       */
      const CODE_DELTA_BATCH_MS = 200;
      const CODE_DELTA_BATCH_BYTES = 4_096;

      let codeDeltaBuffer = '';
      let codeDeltaTimer: ReturnType<typeof setTimeout> | null = null;

      function limpiarTimerCodeDelta() {
        if (codeDeltaTimer) {
          clearTimeout(codeDeltaTimer);
          codeDeltaTimer = null;
        }
      }

      function flushCodeDelta() {
        limpiarTimerCodeDelta();
        if (!codeDeltaBuffer) return;
        send({ type: 'code_delta', delta: codeDeltaBuffer });
        codeDeltaBuffer = '';
      }

      /** Tira el buffer sin mandarlo: para cuando lo que sigue YA lo
       *  reemplaza (el `code` final, con el documento entero). */
      function descartarCodeDelta() {
        limpiarTimerCodeDelta();
        codeDeltaBuffer = '';
      }

      /**
       * El parcial que el cliente venía armando dejó de valer: un reintento
       * por saturación, el salto al siguiente motor de la cadena, o el
       * re-pedido forzado arrancan un tool call NUEVO que no tiene nada que
       * ver con lo que se venía mostrando. Sin este aviso el iframe de vista
       * previa seguiría mezclando el HTML viejo con el que llega ahora.
       */
      function reiniciarCodeDelta() {
        descartarCodeDelta();
        send({ type: 'code_reset' });
      }

      function encolarCodeDelta(delta: string) {
        codeDeltaBuffer += delta;
        if (codeDeltaBuffer.length >= CODE_DELTA_BATCH_BYTES) {
          flushCodeDelta();
          return;
        }
        if (!codeDeltaTimer) {
          codeDeltaTimer = setTimeout(flushCodeDelta, CODE_DELTA_BATCH_MS);
        }
      }

      // Un byte apenas arranca: a partir de acá la conexión ya tiene tráfico y
      // ningún intermediario la puede dar por muerta.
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

      /**
       * El pedido al proveedor va ACÁ ADENTRO, no antes de devolver la Response.
       *
       * Hecho afuera, el servidor se quedaba sin mandar un solo byte durante
       * todo el tiempo que el proveedor tardaba en contestar las cabeceras —y
       * con una imagen en base64 encima, ese rato es largo—. Para el proxy del
       * medio esa conexión nunca arrancó, la corta con un 502, y como el corte
       * no pasa por nuestro código no queda ni una línea en los logs: justo el
       * 502 sin rastro que veíamos. Adentro del stream, el keepalive ya está
       * corriendo mientras se espera.
       */
      // Trazas con tiempos: cuando un turno se cae, lo primero que hace falta
      // saber es si tardó el proveedor en contestar o si se cortó a mitad del
      // stream. Sin esto, un 502 no dejaba ni una línea.
      const arranque = Date.now();
      const transcurrido = () => `${((Date.now() - arranque) / 1000).toFixed(1)}s`;
      console.log(
        `[chat/stream] inicio proyecto=${project.id} motor=${provider.id} (${provider.label}) mensaje=${message.length}c imagenes=${Array.isArray(userContent) ? userContent.length - 1 : 0}`,
      );

      /**
       * T16 (round 4, "checklist del docente"): sólo al crear un recurso
       * NUEVO y de verdad ir a generar código (`forzar`, calculado más
       * arriba junto con el system prompt) — nunca en un ajuste, nunca en
       * una consulta que el modelo puede contestar sin tocar el recurso. Va
       * ANTES de cualquier motor de la generación principal: el checklist
       * tiene que estar en el ÚLTIMO mensaje de usuario antes de que ese
       * mensaje viaje, versiones incluidas.
       */
      let checklistItems: ItemChecklist[] = [];
      if (recursoInicial && forzar) {
        send({ type: 'phase', phase: 'planificando' });
        checklistItems = await generarChecklist({
          pedido: message,
          provider,
          userId: user.id,
          projectId: project.id,
          signal: turnoAbort.signal,
        });

        if (checklistItems.length > 0) {
          send({ type: 'checklist', items: checklistItems });

          // Mutación EN EL LUGAR del último mensaje: `messages`, `messagesV2`
          // y `messagesV3` (si este turno también pidió versiones, T9) lo
          // comparten por REFERENCIA — se armaron con `messages.slice(1)`,
          // que copia el array pero no los objetos de adentro — así que
          // pisar `.content` acá alcanza para que las tres versiones reciban
          // el mismo bloque de checklist, sin tocar cómo se armó
          // `solicitaVersiones` más arriba.
          const ultimoMensaje = messages[messages.length - 1]!;
          const bloque = bloqueChecklistParaGenerar(checklistItems);
          ultimoMensaje.content =
            typeof ultimoMensaje.content === 'string'
              ? `${ultimoMensaje.content}\n\n${bloque}`
              : [...ultimoMensaje.content, { type: 'text' as const, text: bloque }];
        }
      }

      /**
       * Pide el turno, y si el principal no da más cae solo al respaldo.
       *
       * El docente no tiene por qué enterarse de que un proveedor está caído ni
       * tener que elegir otro a mano: se avisa qué pasó y se sigue trabajando.
       * `forzar` ya se calculó más arriba, antes de armar el system prompt.
       */
      const pedirA = (usado: ProviderConfig, intentos: number) =>
        requestCompletionStream({
          messages,
          provider: usado,
          signal: turnoAbort.signal,
          forzarHerramienta: forzar,
          editsEnabled,
          // T6: el primer intento de un AJUSTE ofrece SÓLO edit_resource_code
          // (nunca 'required' con las dos) — ver el comentario de
          // `editsEnabled` más arriba.
          soloEdicion: editsEnabled,
          onReintento: (intento, esperaMs) => {
            console.warn(`[chat/stream] ${usado.label} saturado, reintento ${intento} en ${esperaMs}ms`);
            // T3: un reintento arranca un pedido nuevo — cualquier parcial
            // que el cliente tuviera del intento anterior queda obsoleto.
            reiniciarCodeDelta();
            send({
              type: 'notice',
              message: `Kodu está con mucha demanda. Reintentando (${intento} de ${intentos})…`,
            });
          },
        });

      /**
       * Se recorre la cadena de respaldo del motor elegido, en el orden que
       * marca `fallbackModelId` (ver catalogo.ts). El docente no tiene que
       * enterarse de que un proveedor está caído ni elegir otro a mano; se le
       * avisa qué pasó y se sigue trabajando.
       */
      const motores = await cadenaDeMotores(provider.id);
      let upstream: CompletionHandle | null = null;
      let proveedorUsado = provider;
      let ultimaFalla: unknown = null;
      // T9: promesas de las versiones 2 y 3 — `Promise.resolve(null)` por
      // default (turno sin versiones, o cadena de respaldo que nunca llegó
      // a conectar), reasignadas más abajo apenas la 1 tiene `upstream`.
      let promesaV2: Promise<string | null> = Promise.resolve(null);
      let promesaV3: Promise<string | null> = Promise.resolve(null);

      try {
        for (const [indice, motor] of motores.entries()) {
          try {
            if (indice > 0) {
              console.warn(
                `[chat/stream] ${motores[indice - 1]!.label} no respondió a los ${transcurrido()}; se pasa a ${motor.label}`,
              );
              // T3: se va a pedir de nuevo desde cero con otro motor.
              reiniciarCodeDelta();
              send({
                type: 'notice',
                message: 'Está tardando más de lo normal. Sigo intentando…',
              });
            }

            upstream = await pedirA(motor, REINTENTOS_VISIBLES);
            proveedorUsado = motor;
            break;
          } catch (falla) {
            // Un abort es el docente tocando "Detener": no se busca otro motor.
            if (falla instanceof ProviderError && falla.status === 499) throw falla;
            ultimaFalla = falla;
          }
        }

        if (!upstream) throw ultimaFalla ?? new ProviderError('Ningún motor de IA respondió.');

        console.log(
          `[chat/stream] ${proveedorUsado.label} respondió cabeceras en ${transcurrido()}`,
        );

        /**
         * T9: acá arrancan (si corresponde) las versiones 2 y 3 — recién
         * ahora, con la 1 ya conectada (headers recibidos). Si la cadena de
         * respaldo entera hubiera fallado, el `catch` de abajo corta el
         * turno antes de llegar hasta acá, así que no se gasta en dos
         * llamadas más para un turno que ya se sabe que no va a andar. De
         * acá en más SÍ corren en paralelo con el cuerpo de la 1
         * (`consumir(upstream)`, más abajo): son pedidos HTTP aparte, que no
         * esperan a que la 1 termine de escribir.
         */
        if (solicitaVersiones && messagesV2 && messagesV3) {
          // Anuncio: las tres van a existir (T9, "Progresivo") — el cliente
          // arma la fila de chips con las tres en estado pendiente, antes de
          // que ninguna termine.
          send({ type: 'variant', index: 1, ready: false });
          send({ type: 'variant', index: 2, ready: false });
          send({ type: 'variant', index: 3, ready: false });

          const generar = (indice: 2 | 3, mensajesDeEsaVersion: ChatMessage[]) =>
            generarVersionSecundaria({
              indice,
              mensajes: mensajesDeEsaVersion,
              provider,
              temaProyecto,
              userId: user.id,
              projectId: project.id,
              requestText: message,
              signal: turnoAbort.signal,
            })
              .then((html) => {
                // `ready: true` SÓLO si de verdad generó algo: una que
                // falla se queda pendiente para siempre desde el punto de
                // vista del cliente, y el "done" (más abajo) es quien la da
                // por descartada — nunca se anuncia lista una versión que
                // no existe.
                if (html) send({ type: 'variant', index: indice, ready: true });
                return html;
              })
              .catch((error) => {
                console.error(`[chat/stream] versión ${indice}: falla inesperada, se descarta:`, error);
                return null;
              });

          promesaV2 = generar(2, messagesV2);
          promesaV3 = generar(3, messagesV3);
        }
      } catch (error) {
        desregistrarTurno();
        clearTimeout(turnoTimeoutId);
        console.error(`[chat/stream] fallaron todos los motores a los ${transcurrido()}:`, (error as Error).message);
        // El detalle técnico ya quedó en el log de arriba; el docente ve
        // un mensaje sin motores ni errores crudos del proveedor.
        const detalle = mensajeDeFallaParaDocente(error);

        // Con "Detener" no hay nada que avisar: lo frenó el mismo docente.
        if (motivoAbortTurno === 'stop') tomarAviso(thread.id);
        else void avisarSiLoPidio(thread.id, project.id, false);

        // T4: el docente tocó "Detener" antes de que ni siquiera un motor
        // contestara — `/api/chat/cancel` ya dejó constancia en el hilo
        // ("Frenaste este pedido"). Crear OTRO mensaje acá lo duplicaría.
        if (motivoAbortTurno === 'stop') {
          clearInterval(heartbeat);
          if (!closed) {
            closed = true;
            try {
              controller.close();
            } catch {
              /* el navegador ya se había ido */
            }
          }
          return;
        }

        // Sin botón de "probar con otro": la cadena entera ya se recorrió, así
        // que ofrecerlo sería mandarlo a repetir lo que acaba de fallar.
        send({ type: 'error', message: detalle });

        // Se deja constancia en el hilo: si no, el último mensaje sigue siendo
        // el del docente y al recargar la página el editor se queda esperando
        // una respuesta que nunca va a llegar.
        try {
          const saved = await prisma.chatMessage.create({
            data: { threadId: thread.id, role: 'assistant', content: `No pude completar el pedido. ${detalle}` },
            select: { id: true },
          });
          send({
            type: 'done',
            messageId: saved.id,
            userMessageId: mensajeDocenteGuardado.id,
            codeUpdated: false,
            content: `No pude completar el pedido. ${detalle}`,
          });
        } catch (dbError) {
          console.error('[chat/stream] no se pudo registrar el fallo del proveedor:', dbError);
        }

        clearInterval(heartbeat);
        if (!closed) {
          closed = true;
          try {
            controller.close();
          } catch {
            /* el navegador ya se había ido */
          }
        }
        return;
      }

      let assistantText = '';
      let generatedHtml: string | null = null;
      // Diagnóstico legible cuando el código no se pudo aplicar. Se guarda en el
      // hilo junto con la explicación de la IA: si no, el modelo dice "listo,
      // cambié el fondo", el recurso no cambia y el docente no entiende por qué.
      let codeProblem: string | null = null;
      let finishReason = '';
      // odd/tasks/ahorro-tokens.md (T3a): cómo terminó escribiéndose el
      // código en este turno, para `TokenUsage.editMode`. `null` si este
      // turno no escribió código (consulta sin cambios, o falló del todo).
      let editModeAplicado: 'full' | 'fragments' | 'fragments_fallback' | null = null;
      // El detalle de la última edición rechazada (`edit_resource_code`),
      // para armar el mensaje de recuperación de UNA sola vez más abajo. En
      // un objeto y no en un `let` suelto por el mismo motivo que `totales`
      // más abajo: lo completa `consumir`, una función anidada, y con una
      // variable suelta el análisis de flujo de TypeScript no puede seguirle
      // el tipo de vuelta a través del `await`.
      const estadoEdicion: {
        ultimoFallo: { find: string; detalle: string; esNoOp: boolean } | null;
      } = { ultimoFallo: null };
      // Si ya se usó la única oportunidad de recuperación de una edición
      // fallida (ver más abajo), el camino genérico de "no llamó nada" no
      // tiene que disparar un SEGUNDO reintento si esa recuperación terminó
      // sin código ni problema (el modelo sólo contestó texto, por ejemplo).
      let recuperacionDeEdicionIntentada = false;
      // odd/tasks/ahorro-tokens.md (T4): para `AiTrace.retries`/`.truncated`
      // — cuántos re-pedidos automáticos corrieron en este turno (edición
      // fallida recuperada, o el re-pedido forzado genérico; nunca los dos
      // a la vez, ver los `if` de más abajo) y si algún tool call llegó
      // recortado por el streaming.
      let reintentosRealizados = 0;
      let huboTruncado = false;
      /**
       * Va en un objeto y no en un `let` suelto porque lo completa `consumir`,
       * que es una función anidada: con una variable suelta, el análisis de
       * flujo de TypeScript la da por null para siempre y termina tipando el
       * consumo como `never`.
       */
      const totales: { usage: MotorTokenUsage | null } = {
        usage: null,
      };

      /** Consume un pase completo del proveedor, acumulando en las variables. */
      async function consumir(respuesta: CompletionHandle) {
        for await (const event of readCompletionStream(respuesta, proveedorUsado.apiFormat)) {
          if (event.type === 'text') {
            assistantText += event.delta;
            send({ type: 'text', delta: event.delta });
            continue;
          }

          if (event.type === 'tool_start') {
            // El tool call puede tardar un rato largo en completarse; avisamos
            // apenas arranca para que el chat deje de decir que está escribiendo.
            send({ type: 'code_start' });
            continue;
          }

          if (event.type === 'tool_delta') {
            // Sólo interesa el tool call que escribe el recurso (T3): otra
            // herramienta que algún día se agregue no tiene por qué
            // alimentar la vista previa en vivo.
            if (event.name === UPDATE_RESOURCE_CODE) encolarCodeDelta(event.delta);
            continue;
          }

          if (event.type === 'usage') {
            totales.usage = event.usage;
            continue;
          }

          if (event.type === 'finish') {
            finishReason = event.reason;
            continue;
          }

          if (event.type === 'tool' && event.name === UPDATE_RESOURCE_CODE) {
            const result = parseUpdateResourceArgs(event.arguments, event.truncated);

            // El código final reemplaza al parcial: se descarta el buffer sin
            // mandarlo (mandarlo primero sería un frame de más justo antes
            // del documento entero).
            descartarCodeDelta();

            if (result.ok) {
              const html = aplicarKitAlTurno(result.html, temaProyecto);
              generatedHtml = html;
              codeProblem = null;
              // Si antes hubo un intento de edición fallido en este mismo turno,
              // esto es la caída a reescritura completa (T3a), no un turno "full" liso.
              editModeAplicado = estadoEdicion.ultimoFallo ? 'fragments_fallback' : 'full';
              send({ type: 'code', html });
            } else {
              codeProblem = CODE_PROBLEMS[result.reason];
              if (result.reason === 'truncated') huboTruncado = true;
              send({ type: 'error', message: codeProblem });
            }
          }

          /**
           * odd/tasks/ahorro-tokens.md (T3a): `edit_resource_code`. Se aplica
           * SIEMPRE contra `htmlParaModelo` (el equivalente de
           * `htmlAlInicioDelTurno` con cualquier checklist desenvuelto — ver
           * T4 round 2 en `odd/tasks/motor-claude.md` — nunca lo que ya se
           * haya mandado en este mismo turno) — en un turno normal eso es
           * exactamente "el HTML vigente, tal como lo vería el modelo",
           * porque nada más lo toca antes de este punto.
           */
          if (event.type === 'tool' && event.name === EDIT_RESOURCE_CODE) {
            descartarCodeDelta();

            // odd/tasks/motor-claude.md (T4 round 3): temporal, detrás de un
            // env flag — para ver EXACTAMENTE qué manda el modelo (find/replace
            // crudos) cuando un turno termina en un no-op silencioso. Quitar
            // o mantener apagado (default) fuera de esta investigación.
            if (debugFlagActivo(process.env.KODU_DEBUG_EDITS)) {
              console.log(
                `[chat/stream] KODU_DEBUG_EDITS tool_use crudo (${event.arguments.length} chars):`,
                event.arguments,
              );
            }

            const parsed = parseEditResourceArgs(event.arguments, event.truncated);

            if (!parsed.ok) {
              codeProblem = CODE_PROBLEMS[parsed.reason];
              if (parsed.reason === 'truncated') huboTruncado = true;
              estadoEdicion.ultimoFallo = { find: '', detalle: codeProblem, esNoOp: false };
              send({ type: 'error', message: codeProblem });
              continue;
            }

            const aplicado = applyResourceEdits(htmlParaModelo, parsed.edits, MAX_HTML_CHARS);

            if (aplicado.ok) {
              const html = aplicarKitAlTurno(aplicado.html, temaProyecto);
              generatedHtml = html;
              codeProblem = null;
              editModeAplicado = 'fragments';
              estadoEdicion.ultimoFallo = null;
              send({ type: 'code', html });
            } else {
              const detalle = EDIT_FAILURE_MESSAGES[aplicado.reason];
              codeProblem = `No pude aplicar uno de los cambios puntuales: ${detalle}. No toqué el recurso.`;
              estadoEdicion.ultimoFallo = { find: aplicado.find, detalle, esNoOp: aplicado.reason === 'no_op' };
              send({ type: 'error', message: codeProblem });
            }
          }
        }
      }

      try {
        await consumir(upstream);

        /**
         * odd/tasks/ahorro-tokens.md (T3a): `edit_resource_code` falló (0 o
         * 2+ matches, JSON inválido o recortado, o cayó en zona plegada/
         * truncada). El recurso NO se tocó. Se le explica EXACTAMENTE qué
         * `find` falló y por qué, y se le da UNA sola oportunidad de
         * corregirlo —con `edit_resource_code` de nuevo o cayendo a
         * `update_resource_code` con el documento completo—, reusando el
         * mismo mecanismo de "un reintento y no más" que el camino de abajo.
         */
        if (editsEnabled && estadoEdicion.ultimoFallo && !generatedHtml) {
          console.warn(
            `[chat/stream] edit_resource_code falló (${estadoEdicion.ultimoFallo.detalle}); se da una oportunidad de corregirlo a los ${transcurrido()}`,
          );
          reiniciarCodeDelta();
          send({ type: 'notice', message: 'Ese cambio puntual no se pudo aplicar. Se lo vuelvo a pedir…' });

          const pistaFind = estadoEdicion.ultimoFallo.find
            ? ` El "find" que falló fue: ${JSON.stringify(estadoEdicion.ultimoFallo.find.slice(0, 300))}.`
            : '';

          // T4 round 3: un no_op (find === replace, o un replace que no
          // cambia nada) necesita una instrucción distinta a un no_match —
          // acá el texto SÍ se encontró, el problema es que el reemplazo no
          // agrega ni cambia nada. Pedirle "copiá el find exacto" (el texto
          // genérico de abajo) no ataca la causa: el modelo ya lo copió
          // bien, lo que falta es que el `replace` INCLUYA contenido nuevo.
          const instruccion = estadoEdicion.ultimoFallo.esNoOp
            ? `Esa edición no cambió nada: tu "replace" quedó igual al "find".${pistaFind} El recurso NO se tocó. Si tenés que AGREGAR contenido, el "replace" tiene que contener el texto de "find" MÁS lo nuevo (nunca idéntico a "find"). Volvé a intentarlo con edit_resource_code con un "replace" que de verdad agregue o cambie algo, o usá update_resource_code con el documento completo.`
            : `No pude aplicar esa edición: ${estadoEdicion.ultimoFallo.detalle}.${pistaFind} El recurso NO se tocó. Volvé a intentarlo con edit_resource_code usando un find corregido (copiado EXACTO del HTML de arriba, mismos espacios y saltos de línea), o si no estás seguro de poder acotarlo, usá update_resource_code con el documento completo.`;

          const reintentoEdicion = await requestCompletionStream({
            messages: [
              ...messages,
              { role: 'assistant', content: assistantText },
              {
                role: 'user',
                content: instruccion,
              },
            ],
            provider: proveedorUsado,
            signal: turnoAbort.signal,
            forzarHerramienta: true,
            editsEnabled: true,
            // T6: la ÚNICA ocasión en la que esta recuperación vuelve a
            // ofrecer update_resource_code — el modelo puede resolver con
            // una edición corregida o caer a la reescritura completa.
            soloEdicion: false,
          });

          recuperacionDeEdicionIntentada = true;
          reintentosRealizados += 1;
          await consumir(reintentoEdicion);

          /**
           * odd/tasks/motor-claude.md (T4 round 5): la recuperación de
           * arriba ya le dio al modelo la chance de corregir el
           * `edit_resource_code` o caer a `update_resource_code` por su
           * propia cuenta (`soloEdicion: false`, `tool_choice: 'required'`)
           * — pero un modelo bajo esfuerzo bajo puede repetir el mismo
           * fragmento fallido (ej. un `find === replace`, ver round 3/4) en
           * vez de elegir la reescritura. Si DESPUÉS de esa recuperación
           * seguimos sin código, se intenta UNA vez más forzando
           * `update_resource_code` POR NOMBRE (`editsEnabled: false`, única
           * herramienta ofrecida) — ya no es una opción, es la única salida.
           * Recién si esto también falla se reporta el fallo honestamente
           * (abajo, `editOutcome`).
           */
          if (estadoEdicion.ultimoFallo && !generatedHtml) {
            console.warn(
              `[chat/stream] la recuperación de edición también falló (${estadoEdicion.ultimoFallo.detalle}); se intenta una reescritura completa a los ${transcurrido()}`,
            );
            reiniciarCodeDelta();
            send({ type: 'notice', message: 'Tampoco se pudo aplicar como cambio puntual. Reescribo el recurso completo…' });

            const detalleFallo = estadoEdicion.ultimoFallo.detalle;
            const reescrituraCompleta = await requestCompletionStream({
              messages: [
                ...messages,
                { role: 'assistant', content: assistantText },
                {
                  role: 'user',
                  content: `Los cambios puntuales no se pudieron aplicar (${detalleFallo}). Devolvé AHORA el documento HTML COMPLETO con el pedido del docente ya aplicado, partiendo del HTML actual (el bloque de arriba) y respetando todo lo demás que no pediste cambiar.`,
                },
              ],
              provider: proveedorUsado,
              signal: turnoAbort.signal,
              forzarHerramienta: true,
              editsEnabled: false,
            });

            reintentosRealizados += 1;
            await consumir(reescrituraCompleta);
          }
        }

        /**
         * Se pidió un cambio y no llegó código. Antes de darlo por perdido:
         *
         * 1) Puede que el modelo haya escrito el HTML en el texto en vez de
         *    llamar la herramienta. Ese trabajo se rescata en vez de tirarlo.
         * 2) Si no, se le vuelve a pedir una sola vez. Un reintento y no más:
         *    si tampoco así lo hace, es mejor decirlo que quedar en un bucle.
         *
         * No corre si ya se usó la oportunidad de recuperar una edición
         * fallida de arriba (`recuperacionDeEdicionIntentada`): esa YA fue
         * el único reintento de este turno.
         */
        if (forzar && !generatedHtml && !codeProblem && !recuperacionDeEdicionIntentada) {
          const rescatado = rescatarHtmlDelTexto(assistantText);

          if (rescatado) {
            console.warn(`[chat/stream] el HTML vino en el texto; se rescata a los ${transcurrido()}`);
            const html = aplicarKitAlTurno(rescatado.html, temaProyecto);
            generatedHtml = html;
            assistantText = rescatado.resto;
            descartarCodeDelta();
            send({ type: 'code', html });
          }
        }

        if (forzar && !generatedHtml && !codeProblem && !recuperacionDeEdicionIntentada) {
          console.warn(`[chat/stream] no aplicó el cambio; se re-pide a los ${transcurrido()}`);
          reintentosRealizados += 1;
          // T3: el re-pedido forzado es un tool call nuevo de cero.
          reiniciarCodeDelta();
          send({ type: 'notice', message: 'Se quedó a mitad de camino. Se lo vuelvo a pedir…' });

          const reintento = await requestCompletionStream({
            messages: [
              ...messages,
              { role: 'assistant', content: assistantText },
              {
                role: 'user',
                content:
                  'Dijiste que ibas a hacerlo pero no llamaste a update_resource_code, así que el recurso quedó igual. Hacelo AHORA: devolvé el documento HTML completo con el cambio aplicado, partiendo del código actual y respetando todo lo demás.',
              },
            ],
            provider: proveedorUsado,
            signal: turnoAbort.signal,
            forzarHerramienta: true,
          });

          await consumir(reintento);

          if (!generatedHtml && !codeProblem) {
            const rescatado = rescatarHtmlDelTexto(assistantText);
            if (rescatado) {
              const html = aplicarKitAlTurno(rescatado.html, temaProyecto);
              generatedHtml = html;
              assistantText = rescatado.resto;
              descartarCodeDelta();
              send({ type: 'code', html });
            }
          }
        }

        /**
         * T9: la versión 1 ya tiene lo que va a tener en el caso normal
         * (tool call directo, rescate del texto, o el re-pedido forzado —
         * las tres rutas de arriba ya corrieron) — se anuncia ACÁ, sin
         * esperar a que la 2 y la 3 (que corren en paralelo desde mucho
         * antes) también terminen. Elegirla siempre relee el HTML vigente
         * del servidor recién en ese momento (ver
         * `POST /api/projects/[id]/variant`), nunca el de este evento.
         */
        if (solicitaVersiones && generatedHtml) {
          send({ type: 'variant', index: 1, ready: true });
        }
      } catch (error) {
        console.error('[chat/stream]', error);
        send({ type: 'error', message: MENSAJE_CORTE });
      } finally {
        desregistrarTurno();
        clearTimeout(turnoTimeoutId);

        // T3: no debe quedar un timer de batching de code_delta corriendo
        // después de este punto.
        limpiarTimerCodeDelta();

        // El consumo se registra aunque el turno se haya cortado: los tokens ya
        // se gastaron igual.
        // Campo por campo y sin spread: `usage` se completa dentro de `consumir`,
        // así que el análisis de flujo de TypeScript lo da por null en este
        // punto y un spread de ahí no compila.
        // odd/tasks/ahorro-tokens.md (T4): se llena fuera del `if` para que
        // `recordAiTrace` de más abajo (que SÍ corre aunque no haya `usage`
        // — un turno puede fallar sin gastar nada medible, y la traza igual
        // interesa) tenga el `tokenUsageId` cuando corresponda.
        let registroDeUso: { id: string } | null = null;
        if (totales.usage) {
          registroDeUso = await recordUsage({
            userId: user.id,
            projectId: project.id,
            aiModelId: proveedorUsado.id,
            model: proveedorUsado.model,
            promptTokens: totales.usage.promptTokens,
            cachedInputTokens: totales.usage.cachedTokens,
            cacheWriteTokens: totales.usage.cacheWriteTokens,
            completionTokens: totales.usage.completionTokens,
            precios: proveedorUsado.precios,
            schedule: proveedorUsado.schedule,
            purpose: recursoInicial ? 'GENERATION' : 'ADJUSTMENT',
            editMode: editModeAplicado,
          }).catch((error) => {
            console.error('[chat/stream] no se pudo registrar el consumo:', error);
            return null;
          });
        }

        // odd/tasks/ahorro-tokens.md (T4): la traza del turno. `editOutcome`
        // suma 'failed' cuando SE PIDIÓ un cambio (`forzar`) y, agotados los
        // reintentos de arriba, el recurso terminó sin código — un caso que
        // `TokenUsage.editMode` nunca distinguió de "este turno no escribía
        // código" (ver el comentario de `TraceEditOutcome` en el schema).
        const traza = await recordAiTrace({
          userId: user.id,
          projectId: project.id,
          tokenUsageId: registroDeUso?.id ?? null,
          turnKind: recursoInicial ? 'GENERATION' : 'ADJUSTMENT',
          model: proveedorUsado.model,
          reasoningEffort: proveedorUsado.reasoningEffort,
          requestText: message,
          editOutcome: editModeAplicado ?? (forzar && !generatedHtml ? 'failed' : null),
          retries: reintentosRealizados,
          truncated: huboTruncado,
          htmlCharsBefore: htmlAlInicioDelTurno.length,
          htmlCharsAfter: generatedHtml ? generatedHtml.length : null,
          durationMs: Date.now() - arranque,
          considerarPreguntaFeedback: true,
          esPrimeraGeneracion: recursoInicial,
          // T11 (motor-claude): el modo EFECTIVO con el que corrió ESTE
          // turno (ya calculado arriba para elegir `provider`) y el rol que
          // jugó — GENERATION/CHECKLIST sólo llegan acá como `recursoInicial`
          // (checklist es su propio turnKind, no pasa por este bloque).
          generationMode: modoEfectivoActivo ?? settings.generationMode,
          turnRole: recursoInicial ? 'creation' : 'adjustment',
        });

        /**
         * T9: se espera a que la 2 y la 3 terminen (o se descarten solas)
         * ANTES de cerrar el turno — el "done" tiene que llegar recién
         * cuando las tres cosas ya se sabe qué pasó, así el cliente arma la
         * fila de chips completa de una, sin un aviso más después del
         * "done". Con `solicitaVersiones` en `false` las dos promesas ya
         * son `Promise.resolve(null)` (ver su declaración más arriba), así
         * que este `await` es inmediato y no cambia en nada el turno de
         * siempre.
         */
        const [resultadoV2, resultadoV3] = solicitaVersiones
          ? await Promise.all([promesaV2, promesaV3])
          : [null, null];

        /**
         * T4: el docente tocó "Detener" — `/api/chat/cancel` ya abortó
         * `turnoAbort` (que es como llegamos acá) Y ya dejó constancia en el
         * hilo ("Frenaste este pedido"). Si ya había código generado antes
         * del corte, igual se guarda (mismo espíritu de "persistir pase lo
         * que pase" de abajo) — pero SIN crear un segundo mensaje
         * "assistant": eso duplicaría el aviso que el docente ya vio.
         */
        if (motivoAbortTurno === 'stop') {
          tomarAviso(thread.id);
          try {
            if (generatedHtml) {
              await prisma.project.update({ where: { id: project.id }, data: { currentHtml: generatedHtml } });
            }
          } catch (error) {
            console.error('[chat/stream] no se pudo persistir el HTML tras "Detener":', error);
          }

          clearInterval(heartbeat);
          console.log(`[chat/stream] fin (Detener) en ${transcurrido()} codigo=${Boolean(generatedHtml)}`);
          if (!closed) {
            closed = true;
            try {
              controller.close();
            } catch {
              /* el navegador ya se había ido */
            }
          }
          return;
        }

        // Persistir pase lo que pase: si el docente cierra la pestaña a mitad de
        // camino, lo generado hasta ahí queda guardado.
        try {
          if (generatedHtml) {
            await prisma.project.update({
              where: { id: project.id },
              data: {
                currentHtml: generatedHtml,
                // T14 (model stickiness): se fija UNA SOLA VEZ, en la
                // generación inicial de este proyecto — `recursoInicial` es
                // falso en cualquier ajuste posterior, y el `if` sólo entra
                // la primera vez porque `creationModelId` nace en `null`.
                // Se guarda sin importar el modo activo (barato, y deja la
                // columna lista si `automatico` se activa más adelante en
                // este mismo proyecto) — sólo el modo `automatico` LEE esta
                // columna (`catalogo.ts#motorAutomatico`).
                ...(recursoInicial && !project.creationModelId ? { creationModelId: provider.id } : {}),
              },
            });
          }

          // Un turno que se corta por tope de tokens con texto a medias también
          // merece explicación, aunque el código haya entrado bien.
          const cutNote =
            finishReason === 'length' && !codeProblem
              ? 'La respuesta quedó cortada porque llegué al límite de largo. Pedime lo que falte y sigo.'
              : null;

          const notes = [assistantText.trim(), codeProblem, cutNote].filter(
            (part): part is string => Boolean(part),
          );

          // T4 round 3: movido antes de `finalText` — un turno NUNCA puede
          // decir "Actualicé el recurso." si el HTML terminó IGUAL al que
          // tenía al arrancar. Antes de este cambio, `generatedHtml` solo
          // (sin comparar contra `htmlAlInicioDelTurno`) alcanzaba para esa
          // frase: un `edit_resource_code` con `find === replace` (no_op,
          // ver `edits.ts`) pasaba la validación de `applyResourceEdits` y
          // volvía "ok" con el documento bit a bit igual — ~1 de 9 turnos
          // medidos contra Haiku 5.5 terminaba así, mintiéndole al docente.
          // Con el no_op ya rechazado en `edits.ts`, este chequeo es la red
          // de seguridad final (cubre también un `update_resource_code`
          // completo que por lo que sea devolviera el documento sin tocar).
          const cambioElHtml = Boolean(generatedHtml && generatedHtml !== htmlAlInicioDelTurno);

          // T9: el texto fijo manda por encima de lo que haya escrito la
          // versión 1 en el chat — pero sólo si de verdad hubo versión 1
          // (`contenidoMensajeDeVersiones` da `null` si `generatedHtml`
          // quedó vacío): sin ella, este turno de versiones falló como
          // cualquier otro y cae al texto de siempre, sin mencionar
          // versiones que no llegaron a existir.
          const finalText =
            contenidoMensajeDeVersiones(solicitaVersiones && Boolean(generatedHtml)) ??
            (notes.length > 0
              ? notes.join('\n\n')
              : cambioElHtml
                ? 'Actualicé el recurso.'
                : SILENT_TURN);

          // T9: si esto era un turno de versiones Y la 1 generó algo, se
          // guardan las que hayan salido bien (siempre al menos la 1; la 2
          // y/o la 3 sólo si `generarVersionSecundaria` no las descartó) —
          // mismo `create` anidado de Prisma, misma escritura.
          const versionesParaGuardar =
            solicitaVersiones && generatedHtml
              ? [
                  { index: 1, html: generatedHtml },
                  ...(resultadoV2 ? [{ index: 2, html: resultadoV2 }] : []),
                  ...(resultadoV3 ? [{ index: 3, html: resultadoV3 }] : []),
                ]
              : [];

          // T4 ("Deshacer cambios de la IA"): `cambioElHtml` ya se calculó
          // arriba, antes de `finalText` (T4 round 3) — sigue siendo el
          // mismo valor que necesita el `create` de abajo para la huella.
          const saved = await prisma.chatMessage.create({
            data: {
              threadId: thread.id,
              role: 'assistant',
              content: finalText,
              // T16 (round 4): sólo en el turno que de verdad generó el
              // checklist (creación, con ítems válidos) — nunca en un
              // ajuste, y nunca cuando el paso falló o dio muy pocos ítems
              // (`checklistItems` queda `[]` en los dos casos).
              ...(checklistItems.length > 0 ? { checklist: serializarChecklist(checklistItems) } : {}),
              ...(versionesParaGuardar.length > 0
                ? { chosenVariantIndex: 1, variants: { create: versionesParaGuardar } }
                : {}),
              // T5: la huella de lo que este turno deja como
              // `Project.currentHtml` — sólo tiene sentido cuando de verdad
              // cambió algo (si no, este mensaje nunca va a ser candidato de
              // `pendienteChequeosPosteriores`, que sólo mira mensajes con
              // instantánea).
              ...(cambioElHtml ? { resultHtmlFingerprint: fingerprintHtml(generatedHtml!) } : {}),
            },
            select: { id: true },
          });

          // Una falla en lo de abajo (instantánea, marca de "sin chequeos")
          // nunca puede tirar abajo el turno: ya está guardado y respondido,
          // esto es sólo la posibilidad de deshacerlo después / de saltear
          // el pipeline del navegador más tarde.
          if (cambioElHtml) {
            try {
              await prisma.projectSnapshot.create({
                data: {
                  projectId: project.id,
                  chatMessageId: saved.id,
                  html: htmlAlInicioDelTurno,
                },
              });

              // Poda a las 20 más nuevas (design del dueño: "varios niveles",
              // no infinitos). Se poda DESPUÉS de crear, así la recién creada
              // ya cuenta en el orden.
              const viejas = await prisma.projectSnapshot.findMany({
                where: { projectId: project.id },
                orderBy: { createdAt: 'desc' },
                skip: 20,
                select: { id: true },
              });
              if (viejas.length > 0) {
                await prisma.projectSnapshot.deleteMany({
                  where: { id: { in: viejas.map((vieja) => vieja.id) } },
                });
              }
            } catch (error) {
              console.error('[chat/stream] no se pudo guardar la instantánea para deshacer:', error);
            }

            // T5: un turno de versiones NUNCA corre el self-test/corrección/
            // verificador del navegador (T2/T9: no hay "el" recurso vigente
            // hasta que el docente elige una) — se marca acá mismo, en el
            // momento, para que jamás quede "pendiente" y una apertura
            // posterior del proyecto no le dispare el pipeline sin sentido.
            if (solicitaVersiones) {
              try {
                await marcarChequeosPosteriores({
                  projectId: project.id,
                  messageId: saved.id,
                  fingerprint: fingerprintHtml(generatedHtml!),
                });
              } catch (error) {
                console.error('[chat/stream] no se pudo marcar el turno de versiones como chequeado:', error);
              }
            }
          }

          // odd/tasks/ahorro-tokens.md (T4): se vincula la traza recién
          // creada (más arriba, antes de que este mensaje existiera) a ESTE
          // mensaje — nunca bloquea, mismo criterio que todo lo demás acá.
          if (traza) void vincularTrazaAMensaje(traza.id, saved.id);

          send({
            type: 'done',
            messageId: saved.id,
            userMessageId: mensajeDocenteGuardado.id,
            codeUpdated: Boolean(generatedHtml),
            content: finalText,
            // odd/tasks/ahorro-tokens.md (T5): la pregunta inline decidida
            // para este turno ('FUNCIONA' | 'VISUAL'), o nada si no
            // correspondía una — ver `decidirPreguntaFeedback`.
            ...(traza?.preguntaFeedback ? { feedbackPrompt: traza.preguntaFeedback } : {}),
          });
        } catch (error) {
          console.error('[chat/stream] no se pudo persistir el turno:', error);
        }

        void avisarSiLoPidio(thread.id, project.id, Boolean(generatedHtml));

        clearInterval(heartbeat);
        console.log(
          `[chat/stream] fin en ${transcurrido()} texto=${assistantText.length}c codigo=${Boolean(generatedHtml)} corte=${finishReason || 'ninguno'}`,
        );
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
  };
  const stream = new ReadableStream<Uint8Array>({
    start: (controller) => turnoCompleto.start(controller).finally(() => liberarRecurso(project.id)),
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      // Evita que Nginx bufferee el stream en producción.
      'X-Accel-Buffering': 'no',
    },
  });
};
