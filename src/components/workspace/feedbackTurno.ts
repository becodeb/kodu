import type { Dispatch, SetStateAction } from 'react';
import { apiRequest } from '../../lib/client/api.ts';
import type { WorkspaceMessage } from '../../lib/workspace-types.ts';

/**
 * Respuestas a la pregunta corta que a veces deja un turno,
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
