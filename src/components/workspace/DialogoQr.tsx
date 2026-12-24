import { useEffect, useRef, useState } from 'react';
import { medir } from '../../lib/client/medir.ts';

interface DialogoQrProps {
  abierto: boolean;
  onCerrar: () => void;
  /** Link público completo (el que se codifica y se muestra). */
  publicUrl: string;
  titulo: string;
}

/**
 * El QR del link público, grande, para proyectarlo en clase: los chicos lo
 * escanean con el celular y entran sin tipear la dirección. El dibujo lo hace
 * el servidor (`/p/:slug/qr.svg`), así se ve nítido en cualquier proyector.
 *
 * `<dialog>` nativo con `showModal()`: atrapa el foco, cierra con Escape y
 * deja el resto de la página inerte sin código propio.
 */
/** El `<iframe>` para pegar en Moodle, Google Sites, un blog… (el link público no bloquea que lo enmarquen). */
export function codigoParaInsertar(publicUrl: string, titulo: string): string {
  const tituloSeguro = titulo.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  return `<iframe src="${publicUrl}" title="${tituloSeguro}" width="100%" height="640" style="border:0;border-radius:12px" allow="fullscreen; clipboard-write" loading="lazy"></iframe>`;
}

export default function DialogoQr({ abierto, onCerrar, publicUrl, titulo }: DialogoQrProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const [copiado, setCopiado] = useState(false);
  const [codigoCopiado, setCodigoCopiado] = useState(false);
  const codigo = codigoParaInsertar(publicUrl, titulo);
  // Ruta relativa: la imagen sale del mismo origen que el editor aunque
  // PUBLIC_SITE_URL apunte a otro dominio (en desarrollo, por ejemplo).
  const rutaQr = `${new URL(publicUrl).pathname}/qr.svg`;

  useEffect(() => {
    const dialogo = ref.current;
    if (!dialogo) return;
    if (abierto && !dialogo.open) dialogo.showModal();
    if (!abierto && dialogo.open) dialogo.close();
  }, [abierto]);

  async function copiar() {
    await navigator.clipboard.writeText(publicUrl);
    medir('enlace_copiado');
    setCopiado(true);
    window.setTimeout(() => setCopiado(false), 2000);
  }

  async function copiarCodigo() {
    await navigator.clipboard.writeText(codigo);
    medir('codigo_insertar');
    setCodigoCopiado(true);
    window.setTimeout(() => setCodigoCopiado(false), 2000);
  }

  return (
    <dialog
      ref={ref}
      onClose={onCerrar}
      onClick={(event) => {
        // Un clic en el fondo (fuera de la tarjeta) cierra.
        if (event.target === ref.current) onCerrar();
      }}
      aria-labelledby="qr-titulo"
      className="m-auto w-[min(92vw,30rem)] rounded-3xl border border-linea bg-superficie p-0 text-ink-900 shadow-2xl backdrop:bg-black/60"
      data-dialogo-qr
    >
      <div className="flex flex-col items-center gap-4 p-6 text-center sm:p-8">
        <div>
          <h2 id="qr-titulo" className="font-display text-2xl leading-tight">
            Escaneá para abrir
          </h2>
          <p className="mt-1 line-clamp-2 text-sm text-ink-500">{titulo}</p>
        </div>
        {abierto && (
          <img
            src={rutaQr}
            alt={`Código QR del link ${publicUrl}`}
            width={320}
            height={320}
            className="aspect-square w-full max-w-[320px] rounded-xl bg-[#ffffff] p-2"
          />
        )}
        <p className="font-mono text-sm break-all text-ink-700">{publicUrl.replace(/^https?:\/\//, '')}</p>
        <div className="flex flex-wrap justify-center gap-2">
          <button type="button" onClick={() => void copiar()} className="kodu-btn-ghost px-4 py-2 text-sm">
            {copiado ? '¡Copiado!' : 'Copiar link'}
          </button>
          {/* Para el grupo de WhatsApp del curso o de las familias. */}
          <a
            href={`https://wa.me/?text=${encodeURIComponent(`${titulo}: ${publicUrl}`)}`}
            target="_blank"
            rel="noopener noreferrer"
            className="kodu-btn-ghost px-4 py-2 text-sm"
            onClick={() => medir('whatsapp')}
            data-enviar-whatsapp
          >
            Enviar por WhatsApp
          </a>
          <button type="button" onClick={onCerrar} className="kodu-btn-primary px-4 py-2 text-sm">
            Cerrar
          </button>
        </div>
        {/* Plegado: la mayoría usa el QR o el link; quien arma el aula virtual lo abre. */}
        <details className="w-full text-left" data-insertar>
          <summary className="cursor-pointer text-sm font-medium text-brand-600 hover:underline">
            Insertar en tu aula virtual
          </summary>
          <div className="mt-2 space-y-2">
            <p className="text-xs text-ink-500">
              Pegá este código en Moodle, Google Sites o tu blog (en el modo HTML del editor) y el recurso se ve ahí
              mismo, sin salir de la página.
            </p>
            <label htmlFor="codigo-insertar" className="sr-only">
              Código para insertar
            </label>
            <textarea
              id="codigo-insertar"
              readOnly
              rows={3}
              value={codigo}
              onFocus={(event) => event.currentTarget.select()}
              className="kodu-input resize-none font-mono text-xs"
              data-codigo-insertar
            />
            <button
              type="button"
              onClick={() => void copiarCodigo()}
              className="kodu-btn-ghost px-4 py-2 text-sm"
              data-copiar-codigo
            >
              {codigoCopiado ? '¡Copiado!' : 'Copiar código'}
            </button>
          </div>
        </details>
      </div>
    </dialog>
  );
}
