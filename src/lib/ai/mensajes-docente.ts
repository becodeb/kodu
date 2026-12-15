import { ProviderError } from './provider.ts';

/**
 * Dic 2026: lo que ve el docente cuando la IA no pudo contestar.
 *
 * Desde nov 2026 el docente no ve ni elige motor, así que los errores del
 * chat no pueden nombrar motores ("MiniMax M3 respondió 500…"), ni pedirle
 * que "cambie el modelo", ni mostrarle el error crudo del proveedor. El
 * detalle técnico sigue en el log del servidor y en las trazas de admin.
 */
export const MENSAJE_SATURADO = 'La IA está con mucha demanda en este momento. Probá de nuevo en unos minutos.';
export const MENSAJE_SIN_RESPUESTA =
  'La IA no respondió. Probá de nuevo en unos minutos y, si sigue pasando, avisale a la administración.';
export const MENSAJE_CORTE = 'Se cortó la respuesta a mitad de camino. Probá de nuevo.';
export const MENSAJE_SIN_IA = 'La IA de Kodu no está disponible en este momento. Avisale a la administración.';

/** Traduce la última falla de la cadena de motores a un mensaje para el docente. */
export function mensajeDeFallaParaDocente(error: unknown): string {
  if (error instanceof ProviderError && error.status === 429) return MENSAJE_SATURADO;
  return MENSAJE_SIN_RESPUESTA;
}
