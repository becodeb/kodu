import { useRef, useState } from 'react';
import { apiRequest } from '../lib/client/api.ts';
import Modal from './workspace/Modal.tsx';
import { guardarPedidoDirecto } from '../lib/client/pedido-directo.ts';
import { tituloDesdePedido } from '../lib/client/titulo-pedido.ts';

/**
 * "Crear recurso": la acción principal de la barra y el ÚNICO punto de entrada
 * para crear en toda la app (antes había cuatro en Mis recursos: el link del
 * Taller en la barra, su tarjeta, este botón y el estado vacío).
 *
 * Una sola pregunta: qué querés crear. Quien todavía no lo tiene claro va al
 * Taller de ideas (odd/tasks/taller-de-ideas.md) desde el enlace de abajo. El
 * recurso recién se crea con el pedido escrito, así no quedan borradores
 * vacíos llamados "Nuevo Recurso".
 */
export default function NewProjectButton({ forma = 'ancho' }: { forma?: 'ancho' | 'icono' | 'pestana' }) {
  const [abierto, setAbierto] = useState(false);
  const [pending, setPending] = useState(false);
  const [pedido, setPedido] = useState('');
  const [error, setError] = useState<string | null>(null);

  const cajaPedido = useRef<HTMLTextAreaElement>(null);

  async function crearDirecto() {
    // Sin pedido se creaba un recurso en blanco, y ahí se quedaban.
    if (!pedido.trim()) {
      setError('Contale a Kodu qué querés crear. Con una frase alcanza.');
      cajaPedido.current?.focus();
      return;
    }

    setPending(true);
    setError(null);

    const result = await apiRequest<{ redirect: string; project: { id: string } }>('/api/projects', 'POST', {
      title: tituloDesdePedido(pedido),
    });

    if (!result.ok) {
      setError(result.error);
      setPending(false);
      return;
    }

    // El editor lo manda solo al abrirse (Workspace.tsx), igual que el pedido
    // que llega del Taller: el docente no tiene que volver a escribirlo.
    guardarPedidoDirecto(result.data.project.id, pedido.trim());
    window.location.href = result.data.redirect;
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setAbierto(true)}
        disabled={pending}
        aria-label="Crear recurso"
        title={forma === 'ancho' ? undefined : 'Crear recurso'}
        className={forma === 'ancho' ? 'kodu-cta w-full' : 'kodu-cta h-12 w-12 px-0'}
      >
        <svg width={forma === 'ancho' ? 18 : 22} height={forma === 'ancho' ? 18 : 22} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true">
          <path d="M12 5v14M5 12h14" />
        </svg>
        {forma === 'ancho' && 'Crear recurso'}
      </button>

      <Modal
        abierto={abierto}
        titulo="¿Qué querés crear?"
        onCerrar={() => setAbierto(false)}
      >
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void crearDirecto();
          }}
          className="space-y-4"
        >
          <label htmlFor="pedido-directo" className="sr-only">
            Qué querés crear
          </label>
          <textarea
            id="pedido-directo"
            ref={cajaPedido}
            rows={4}
            value={pedido}
            onChange={(event) => setPedido(event.target.value)}
            placeholder="Ej.: un quiz de fracciones para 5.º grado, con dibujos y pistas"
            className="kodu-input resize-none text-base leading-relaxed"
          />
          {error && (
            <p role="alert" className="text-sm text-red-600">
              {error}
            </p>
          )}
          <button type="submit" disabled={pending} className="kodu-btn-primary w-full py-3 text-base">
            {pending ? 'Creando…' : 'Crear mi recurso'}
          </button>
          <p className="text-center text-sm text-ink-500">
            ¿Todavía no lo tenés claro?{' '}
            <a href="/app/taller" className="font-semibold text-brand-600 hover:underline">
              Pensalo con Kodu
            </a>
          </p>
        </form>
      </Modal>
    </>
  );
}
