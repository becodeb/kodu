/**
 * odd/tasks/ahorro-tokens.md (T5): la pregunta inline ocasional del chat. No
 * es modal: es una burbuja chica más, nunca un diálogo que tape nada.
 *
 * Dic 2026: las caritas bajo cada respuesta se sacaron — no las usó
 * nadie (medición del 24 de diciembre) y ensuciaban toda la charla.
 */

export type TipoPreguntaFeedback = 'FUNCIONA' | 'VISUAL';
export type RespuestaPregunta = 'SI' | 'MAS_O_MENOS' | 'NO';

interface PreguntaFeedbackProps {
  tipo: TipoPreguntaFeedback;
  onResponder: (respuesta: RespuestaPregunta) => void;
  onNoPreguntarMas: () => void;
}

const TEXTO_PREGUNTA: Record<TipoPreguntaFeedback, string> = {
  FUNCIONA: '¿Funciona bien?',
  VISUAL: '¿Te gusta cómo se ve?',
};

/** La pregunta inline — una burbuja más del chat, nunca un modal. */
export function PreguntaFeedback(props: PreguntaFeedbackProps) {
  return (
    <div className="mr-6 mt-1.5 rounded-xl bg-sutil px-3 py-2 text-sm text-ink-900">
      <p>{TEXTO_PREGUNTA[props.tipo]}</p>
      <div className="mt-1.5 flex flex-wrap items-center gap-2">
        {(['SI', 'MAS_O_MENOS', 'NO'] as const).map((respuesta) => (
          <button
            key={respuesta}
            type="button"
            onClick={() => props.onResponder(respuesta)}
            className="kodu-btn-ghost px-2.5 py-1 text-xs"
          >
            {respuesta === 'SI' ? 'Sí' : respuesta === 'MAS_O_MENOS' ? 'Más o menos' : 'No'}
          </button>
        ))}
        <button type="button" onClick={props.onNoPreguntarMas} className="ml-1 text-xs text-ink-500 hover:underline">
          No preguntar más
        </button>
      </div>
    </div>
  );
}
