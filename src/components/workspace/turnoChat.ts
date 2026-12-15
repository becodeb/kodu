import type { StreamEvent } from '../../lib/client/api.ts';
import { htmlParcialDeArgumentos } from '../../lib/client/html-parcial.ts';
import type { ItemChecklist } from '../../lib/ai/checklist.ts';
import type { AiPhase, VersionEnCurso, WorkspaceMessage } from '../../lib/workspace-types.ts';

/**
 * Piezas puras del turno de chat (`handleSend` en Workspace.tsx): no tocan
 * estado de React, así que se pueden leer y probar sin montar el editor.
 */

/**
 * T9 ("Varias versiones al crear un recurso"): agrega/actualiza UN índice
 * dentro de la lista de progreso, sin mutar la anterior (React necesita una
 * referencia nueva para volver a renderizar) — pura, así que se puede probar
 * sin montar el componente. Ordenada por índice: como los tres "variant" de
 * anuncio (`ready: false`) pueden llegar en cualquier orden relativo a los
 * "listo" (`ready: true`) de otro índice, ordenar acá es lo que garantiza
 * que la fila de chips siempre se vea "1 · 2 · 3" y no según el orden de
 * llegada.
 */
export function actualizarVersionEnCurso(
  actual: VersionEnCurso[] | null,
  index: 1 | 2 | 3,
  ready: boolean,
): VersionEnCurso[] {
  const lista = actual ? [...actual] : [];
  const indice = lista.findIndex((version) => version.index === index);
  if (indice >= 0) lista[indice] = { index, ready };
  else lista.push({ index, ready });
  return lista.sort((a, b) => a.index - b.index);
}

type EventoDone = Extract<StreamEvent, { type: 'done' }>;

/**
 * Lo que `handleSend` acumuló durante el turno y hace falta para cerrarlo.
 * Planos y no estado de React: se leen de forma síncrona en el "done".
 */
export interface CierreDeTurno {
  /** Si el último "code" del turno dejó un HTML distinto del inicial. */
  cambioElHtml: boolean;
  versionesDelTurno: VersionEnCurso[] | null;
}

/**
 * La lista de mensajes al llegar el "done" de un turno: el mensaje del
 * docente pasa a tener su id real y se agrega la respuesta de la IA.
 */
export function cerrarTurnoEnMensajes(
  mensajes: WorkspaceMessage[],
  idLocalDelDocente: string,
  event: EventoDone,
  { cambioElHtml, versionesDelTurno }: CierreDeTurno,
): WorkspaceMessage[] {
  // T9: las versiones que de verdad llegaron a existir — cualquier
  // índice que se haya quedado en `ready: false` (nunca llegó su
  // "variant" de `ready: true`) se descarta acá, nunca se ofrece un
  // chip para una versión que falló.
  const variantesListas = versionesDelTurno
    ?.filter((v) => v.ready)
    .map((v) => ({ index: v.index }));

  return [
    // T4: el mensaje del docente pasa a tener su id REAL — de acá en
    // más, un "Deshacer" que lo marque en `undoneMessageIds` lo va a
    // poder encontrar. En un reintento no hay ningún `local-...` que
    // reemplazar (esta llamada nunca agregó uno) y el `map` no toca
    // nada, así que es un no-op seguro en ese caso.
    ...mensajes.map((existente) =>
      existente.id === idLocalDelDocente ? { ...existente, id: event.userMessageId } : existente,
    ),
    {
      id: event.messageId,
      role: 'assistant',
      content: event.content,
      attachments: [],
      // Si este turno cambió el recurso, el servidor le creó
      // instantánea (mismo criterio, ver stream.ts) — se puede
      // ofrecer para deshacer sin esperar a releer el hilo.
      canUndo: cambioElHtml,
      // T9: ausente (no `[]`) cuando este turno no ofreció ninguna
      // versión lista — mismo criterio que expone threads.ts tras
      // recargar, para que ChatPanel trate los dos casos igual.
      ...(variantesListas && variantesListas.length > 0
        ? { variants: variantesListas, chosenVariant: 1 }
        : {}),
      // odd/tasks/ahorro-tokens.md (T5): mismo criterio que expone
      // threads.ts tras recargar.
      canGiveFeedback: cambioElHtml,
      faceRating: null,
      ...(event.feedbackPrompt ? { feedbackPrompt: event.feedbackPrompt } : {}),
    },
  ];
}

/**
 * Lo que un turno va acumulando mientras llegan los eventos del stream.
 * Plano y no estado de React: `handleSend` lo lee de forma síncrona después
 * del `for await` (autoprueba, verificador) y en el "done".
 */
export interface EstadoDelTurno {
  /** El HTML con el que arrancó el turno (T4: para saber si lo cambió). */
  readonly htmlInicial: string;
  /** Texto de la respuesta, acumulado. */
  texto: string;
  /** Buffer crudo de los `code_delta` (T3), se decodifica en cada tanda. */
  argumentosCrudos: string;
  /** Si el ÚLTIMO "code" dejó un HTML distinto del inicial. */
  cambioElHtml: boolean;
  /** El HTML del "code" más reciente del turno. */
  ultimoHtml: string | null;
  /** T9: progreso de las versiones, si el servidor confirmó un turno de versiones. */
  versiones: VersionEnCurso[] | null;
  /** T5: id del mensaje "assistant" que cierra el turno (llega en "done"). */
  mensajeId: string | null;
}

export function nuevoEstadoDelTurno(htmlInicial: string): EstadoDelTurno {
  return {
    htmlInicial,
    texto: '',
    argumentosCrudos: '',
    cambioElHtml: false,
    ultimoHtml: null,
    versiones: null,
    mensajeId: null,
  };
}

/** Lo que un evento le hace a la pantalla. Workspace.tsx lo conecta a su estado. */
export interface AccionesDelTurno {
  texto(texto: string): void;
  fase(fase: AiPhase): void;
  aviso(mensaje: string): void;
  /** `null` = no hay parcial (se vuelve al iframe de siempre). */
  htmlParcial(html: string | null): void;
  /** El HTML final de un "code": pasa a ser el vigente. */
  htmlFinal(html: string): void;
  checklist(items: ItemChecklist[]): void;
  versiones(versiones: VersionEnCurso[]): void;
  error(evento: Extract<StreamEvent, { type: 'error' }>): void;
  cerrar(evento: EventoDone, cierre: CierreDeTurno): void;
}

/**
 * Aplica UN evento del stream al turno en curso: actualiza `turno` (lo muta)
 * y le avisa a la pantalla por `acciones`. Separado de `handleSend` para que
 * el orden de los eventos se pueda probar sin montar el editor.
 */
export function aplicarEventoDelTurno(turno: EstadoDelTurno, evento: StreamEvent, acciones: AccionesDelTurno): void {
  switch (evento.type) {
    case 'text':
      turno.texto += evento.delta;
      acciones.texto(turno.texto);
      acciones.fase('writing');
      return;
    case 'notice':
      // No es un error: el turno sigue vivo, sólo está esperando.
      acciones.aviso(evento.message);
      return;
    case 'phase':
      // La vista previa NO se toca acá: sigue mostrando el último "code".
      acciones.fase(evento.phase);
      return;
    case 'code_start':
      // Llega apenas arranca el tool call: sin esto el chat seguía diciendo
      // "escribiéndote la respuesta" mientras ya armaba el código.
      acciones.fase('coding');
      return;
    case 'code_delta':
      // T3: la vista previa se va armando mientras la IA todavía escribe.
      turno.argumentosCrudos += evento.delta;
      acciones.htmlParcial(htmlParcialDeArgumentos(turno.argumentosCrudos));
      return;
    case 'code_reset':
      // El parcial quedó obsoleto (reintento, otro motor, re-pedido forzado).
      turno.argumentosCrudos = '';
      acciones.htmlParcial(null);
      return;
    case 'code':
      // El código nunca entra al chat: va derecho al visor. Sólo el último
      // "code" del turno importa (reintento, salto de motor).
      turno.cambioElHtml = evento.html !== turno.htmlInicial;
      turno.ultimoHtml = evento.html;
      acciones.htmlFinal(evento.html);
      acciones.fase('coding');
      // El HTML final reemplaza al parcial.
      turno.argumentosCrudos = '';
      acciones.htmlParcial(null);
      return;
    case 'checklist':
      // T16/T18: sólo en un turno que crea un recurso nuevo, antes de
      // cualquier "code". Reemplaza entero al checklist anterior.
      acciones.checklist(evento.items);
      return;
    case 'variant':
      // T9: `ready: false` anuncia que el índice va a existir; `ready: true`
      // es que terminó. Siempre lo confirma el servidor.
      turno.versiones = actualizarVersionEnCurso(turno.versiones, evento.index, evento.ready);
      acciones.versiones(turno.versiones);
      return;
    case 'error':
      acciones.error(evento);
      return;
    case 'done':
      turno.mensajeId = evento.messageId;
      acciones.cerrar(evento, { cambioElHtml: turno.cambioElHtml, versionesDelTurno: turno.versiones });
      return;
  }
}
