import type { EventoDelNavegador } from '../uso/eventos.ts';

/**
 * Avisa que se usó algo del editor que el servidor no ve (copiar el link,
 * abrir el QR…). Sólo manda el nombre del evento y qué recurso está abierto.
 * Nunca molesta: no espera respuesta y un fallo se ignora.
 */
export function medir(evento: EventoDelNavegador): void {
  const projectId = /^\/app\/project\/([0-9a-f-]{36})/.exec(window.location.pathname)?.[1];
  void fetch('/api/eventos', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ evento, projectId }),
    keepalive: true,
  }).catch(() => {});
}
