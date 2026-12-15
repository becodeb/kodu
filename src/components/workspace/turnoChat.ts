import type { StreamEvent } from '../../lib/client/api.ts';
import type { VersionEnCurso, WorkspaceMessage } from '../../lib/workspace-types.ts';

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
