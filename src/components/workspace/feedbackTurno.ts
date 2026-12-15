import type { Dispatch, SetStateAction } from 'react';
import { apiRequest } from '../../lib/client/api.ts';
import type { WorkspaceMessage } from '../../lib/workspace-types.ts';

/**
 * Acciones del feedback de cada turno (carita, comentario, pregunta inline),
 * sacadas de `Workspace.tsx`. Todas son optimistas: la vista cambia al
 * instante y el POST viaja después, sin esperar ni avisar si falla (es
 * feedback, no un dato del recurso).
 */
export function accionesDeFeedback(
  projectId: string,
  setMessages: Dispatch<SetStateAction<WorkspaceMessage[]>>,
) {
  const enviar = (cuerpo: Record<string, unknown>) =>
    void apiRequest(`/api/projects/${projectId}/feedback`, 'POST', cuerpo);

  return {
    /** Tocar la misma carita dos veces la saca. */
    onFaceRating(messageId: string, rating: 'GOOD' | 'NEUTRAL' | 'BAD') {
      setMessages((current) =>
        current.map((existente) =>
          existente.id === messageId
            ? { ...existente, faceRating: existente.faceRating === rating ? null : rating }
            : existente,
        ),
      );
      enviar({ messageId, faceRating: rating });
    },

    onFaceComment(messageId: string, comment: string) {
      enviar({ messageId, comment });
    },

    /** La pregunta inline se contesta o se descarta — en los dos casos
     *  desaparece de la vista de una, sin esperar al servidor. */
    onPreguntaFeedback(messageId: string, respuesta: 'SI' | 'MAS_O_MENOS' | 'NO') {
      setMessages((current) =>
        current.map((existente) => (existente.id === messageId ? { ...existente, feedbackPrompt: null } : existente)),
      );
      enviar({ messageId, questionAnswer: respuesta });
    },

    onNoPreguntarMas() {
      setMessages((current) => current.map((existente) => ({ ...existente, feedbackPrompt: null })));
      enviar({ disablePrompts: true });
    },
  };
}
