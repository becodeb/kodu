import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { apiRequest } from '../lib/client/api.ts';
import MenuAcciones, { type AccionMenu } from './MenuAcciones.tsx';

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
  /** Link público: suma "Ver como alumno" (sólo en Mis recursos). */
  verHref?: string;
  /** Suma "Hacer una copia" (sólo en Mis recursos). */
  copiable?: boolean;
}

/**
 * El menú "⋯" de una tarjeta: verla como alumno, copiarla o borrarla. Antes
 * eran tres íconos sueltos en cada una.
 *
 * El borrado no pide confirmación porque tiene vuelta atrás: la tarjeta
 * desaparece y abajo queda "Borraste … · Deshacer" unos segundos. Recién al
 * vencer ese plazo (o si el docente se va de la página) se manda el DELETE,
 * así un borrado por error se recupera sin papelera ni cambios en la base.
 */
export default function ProjectCardActions({ projectId, title, deletePath, verHref, copiable = false }: ProjectCardActionsProps) {
  const [copiando, setCopiando] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [enEspera, setEnEspera] = useState(false);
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

  function borrar() {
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

  const acciones: AccionMenu[] = [
    ...(verHref ? [{ id: 'ver', etiqueta: 'Ver como alumno', href: verHref }] : []),
    ...(copiable ? [{ id: 'copiar', etiqueta: 'Hacer una copia', onSelect: () => void copiar() }] : []),
    { id: 'borrar', etiqueta: 'Borrar', peligrosa: true, separada: Boolean(verHref || copiable), onSelect: borrar },
  ];

  return (
    <div className="flex items-center justify-end gap-2">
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

      {copiando || pending ? (
        <span role="status" className="px-1 text-sm text-ink-500">
          {copiando ? 'Copiando…' : 'Borrando…'}
        </span>
      ) : (
        <MenuAcciones etiqueta={`Opciones de ${title}`} acciones={acciones} />
      )}
    </div>
  );
}
