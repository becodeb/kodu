import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { apiRequest } from '../lib/client/api.ts';

/** Cuánto tiempo queda el "Deshacer" a mano antes de borrar de verdad. */
const ESPERA_DESHACER_MS = 6_000;
/** Aviso entre islas: arrancó otro borrado, así que el anterior se confirma ya. */
const EVENTO_BORRADO_NUEVO = 'kodu:borrado-nuevo';

interface ProjectCardActionsProps {
  projectId: string;
  title: string;
  /** Qué se borra. Por defecto el recurso; el Taller de ideas lo reusa para
   *  borrar una charla de "Mis ideas" (`/api/taller/:id`). */
  deletePath?: string;
  /** Muestra "Hacer una copia" junto al tacho (sólo en Mis recursos). */
  copiable?: boolean;
}

/**
 * Borrar un recurso propio, con la confirmación adentro del propio botón.
 *
 * En reposo es sólo un tacho. Al pasar por encima se ensancha y muestra
 * "Borrar": el gesto de acercarse ya explica qué va a pasar, sin robarle una
 * fila entera a la tarjeta ni abrir un `confirm()` del navegador.
 *
 * Crece hacia la IZQUIERDA porque está anclado al borde derecho: si se abriera
 * hacia el otro lado empujaría la tarjeta y todo se movería al pasar el mouse.
 *
 * El primer clic arma, el segundo confirma. Así un roce no borra nada, y el que
 * quiere borrar lo hace con dos toques sin cambiar de contexto.
 *
 * Aun confirmado, el borrado espera unos segundos: la tarjeta desaparece y
 * abajo queda "Borraste … · Deshacer". Recién al vencer ese plazo (o si el
 * docente se va de la página) se manda el DELETE, así un borrado por error
 * tiene vuelta atrás sin papelera ni cambios en la base.
 */
export default function ProjectCardActions({ projectId, title, deletePath, copiable = false }: ProjectCardActionsProps) {
  const [armado, setArmado] = useState(false);
  const [copiando, setCopiando] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [enEspera, setEnEspera] = useState(false);
  const contenedor = useRef<HTMLDivElement>(null);
  const temporizador = useRef<number | null>(null);
  const confirmado = useRef(false);

  const ruta = deletePath ?? `/api/projects/${projectId}`;

  /** Todas las tarjetas de este recurso (Mis recursos repite la destacada en la grilla). */
  function tarjetas(): HTMLElement[] {
    return Array.from(document.querySelectorAll<HTMLElement>(`[data-recurso-id="${CSS.escape(projectId)}"]`));
  }

  function mostrarTarjetas(visibles: boolean) {
    for (const tarjeta of tarjetas()) tarjeta.style.display = visibles ? '' : 'none';
  }

  // Si el docente se va de la página con el "Deshacer" a la vista, el borrado
  // se manda igual: `keepalive` deja terminar el pedido aunque la página se cierre.
  useEffect(() => {
    if (!enEspera) return;
    function alIrse() {
      if (confirmado.current) return;
      confirmado.current = true;
      void fetch(ruta, { method: 'DELETE', keepalive: true });
    }
    function otroBorrado(event: Event) {
      if ((event as CustomEvent<string>).detail !== projectId) void confirmarBorrado(false);
    }
    window.addEventListener('pagehide', alIrse);
    window.addEventListener(EVENTO_BORRADO_NUEVO, otroBorrado);
    return () => {
      window.removeEventListener('pagehide', alIrse);
      window.removeEventListener(EVENTO_BORRADO_NUEVO, otroBorrado);
    };
  }, [enEspera]);

  // Si el docente se va a otra parte, el botón se desarma solo: dejarlo cargado
  // es dejar una trampa.
  useEffect(() => {
    if (!armado) return;

    function afuera(event: MouseEvent) {
      if (!contenedor.current?.contains(event.target as Node)) setArmado(false);
    }
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape') setArmado(false);
    }

    const timer = window.setTimeout(() => setArmado(false), 4_000);
    document.addEventListener('click', afuera);
    document.addEventListener('keydown', escape);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('click', afuera);
      document.removeEventListener('keydown', escape);
    };
  }, [armado]);

  async function borrar() {
    if (!armado) {
      setArmado(true);
      return;
    }

    setArmado(false);
    setError(null);
    confirmado.current = false;
    // Un solo "Deshacer" a la vez: el borrado anterior que siga esperando se confirma ya.
    window.dispatchEvent(new CustomEvent(EVENTO_BORRADO_NUEVO, { detail: projectId }));
    mostrarTarjetas(false);
    setEnEspera(true);
    temporizador.current = window.setTimeout(() => void confirmarBorrado(true), ESPERA_DESHACER_MS);
  }

  function deshacer() {
    if (temporizador.current !== null) window.clearTimeout(temporizador.current);
    temporizador.current = null;
    setEnEspera(false);
    mostrarTarjetas(true);
  }

  /** Manda el DELETE. `recargar` es false cuando lo apura otro borrado, que recarga al final. */
  async function confirmarBorrado(recargar: boolean) {
    if (confirmado.current) return;
    confirmado.current = true;
    if (temporizador.current !== null) window.clearTimeout(temporizador.current);
    temporizador.current = null;
    setPending(true);

    const result = await apiRequest(ruta, 'DELETE');
    setEnEspera(false);

    if (!result.ok) {
      setError(result.error);
      setPending(false);
      mostrarTarjetas(true);
      return;
    }

    if (recargar) window.location.reload();
  }

  // La copia se abre directo en el editor: quien copia es porque quiere
  // cambiarle algo, y desde ahí vuelve a Mis recursos con un clic.
  async function copiar() {
    setCopiando(true);
    setError(null);
    const result = await apiRequest<{ redirect: string }>(`/api/projects/${projectId}/duplicate`, 'POST');
    if (!result.ok) {
      setError(result.error);
      setCopiando(false);
      return;
    }
    window.location.href = result.data.redirect;
  }

  const etiqueta = pending ? 'Borrando' : armado ? '¿Seguro?' : 'Borrar';

  return (
    <div ref={contenedor} className="flex items-center justify-end gap-2">
      {/* Al <body>: la tarjeta que lo contiene queda oculta mientras dura el aviso. */}
      {enEspera &&
        createPortal(
          <div
            role="status"
            data-aviso-borrado
            className="pointer-events-none fixed inset-x-0 bottom-5 z-50 flex justify-center px-4 max-lg:bottom-24"
          >
            <div className="pointer-events-auto flex max-w-md items-center gap-3 rounded-xl bg-noche py-2.5 pr-2.5 pl-4 text-sm text-white shadow-lg">
              <span className="min-w-0 truncate">
                Borraste <strong className="font-semibold">{title}</strong>
              </span>
              <button
                type="button"
                onClick={deshacer}
                disabled={pending}
                data-deshacer-borrado
                className="shrink-0 rounded-lg bg-white/15 px-3 py-1.5 font-semibold transition-colors hover:bg-white/25 disabled:opacity-60"
              >
                Deshacer
              </button>
            </div>
          </div>,
          document.body,
        )}

      {error && (
        <span role="alert" className="text-xs text-red-600">
          {error}
        </span>
      )}

      {copiable && (
        <button
          type="button"
          onClick={copiar}
          disabled={copiando || pending}
          aria-label={copiando ? `Copiando ${title}` : `Hacer una copia de ${title}`}
          title="Hacer una copia"
          data-copiar-recurso
          className="grid h-9 w-9 place-items-center rounded-lg text-ink-500 transition-colors hover:bg-sutil hover:text-ink-900 disabled:opacity-60 max-sm:h-10 max-sm:w-10"
        >
          {copiando ? (
            <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden="true" />
          ) : (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="9" y="9" width="11" height="11" rx="2" />
              <path d="M5 15V6a2 2 0 0 1 2-2h9" />
            </svg>
          )}
        </button>
      )}

      <button
        type="button"
        onClick={borrar}
        disabled={pending}
        aria-label={`Borrar ${title}`}
        className={`group/borrar flex h-8 items-center justify-end overflow-hidden rounded-full transition-all duration-200 ease-out disabled:opacity-60 max-sm:h-10 ${
          armado
            ? 'w-[6.5rem] bg-red-600 text-white'
            : 'w-8 text-ink-500 hover:w-[6rem] hover:bg-red-50 hover:text-red-700 focus-visible:text-red-700 max-sm:w-10'
        }`}
      >
        {/* El texto ocupa lugar sólo cuando el botón ya se ensanchó, así no
            asoma a medio camino ni fuerza el ancho antes de tiempo. */}
        <span
          className={`overflow-hidden text-xs font-semibold whitespace-nowrap transition-all duration-200 ${
            armado ? 'max-w-[4.5rem] pl-3 opacity-100' : 'max-w-0 opacity-0 group-hover/borrar:max-w-[4rem] group-hover/borrar:pl-3 group-hover/borrar:opacity-100'
          }`}
        >
          {etiqueta}
        </span>

        <span className="grid h-8 w-8 shrink-0 place-items-center max-sm:h-10 max-sm:w-10">
          <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path
              d="M2.5 4h11M6.5 4V2.75c0-.41.34-.75.75-.75h1.5c.41 0 .75.34.75.75V4M12.5 4l-.6 8.4a1.25 1.25 0 0 1-1.25 1.1H5.35a1.25 1.25 0 0 1-1.25-1.1L3.5 4M6.75 6.75v4M9.25 6.75v4"
              stroke="currentColor"
              strokeWidth="1.3"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </span>
      </button>
    </div>
  );
}
