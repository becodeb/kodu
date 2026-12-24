import { useEffect, useRef, useState } from 'react';
import { MATERIAS, NIVELES } from '../../lib/clasificacion.ts';
import { medir } from '../../lib/client/medir.ts';

export interface MetaDelRecurso {
  title?: string;
  description?: string;
  subject?: string;
  level?: string;
}

interface DialogoCompartirProps {
  abierto: boolean;
  onCerrar: () => void;
  /** Link público completo (el que se codifica y se muestra). */
  publicUrl: string;
  titulo: string;
  enGaleria: boolean;
  publicando: boolean;
  /** El recurso ya se dibujó: antes de eso la portada saldría en blanco. */
  puedePublicar: boolean;
  onPublicar: (publicar: boolean) => void;
  error: string | null;
  descripcion: string;
  materia: string;
  nivel: string;
  onMetaChange: (meta: MetaDelRecurso) => void;
}

/** El `<iframe>` para pegar en Moodle, Google Sites, un blog… (el link público no bloquea que lo enmarquen). */
export function codigoParaInsertar(publicUrl: string, titulo: string): string {
  const tituloSeguro = titulo.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  return `<iframe src="${publicUrl}" title="${tituloSeguro}" width="100%" height="640" style="border:0;border-radius:12px" allow="fullscreen; clipboard-write" loading="lazy"></iframe>`;
}

/**
 * Todo lo que se hace con un recurso terminado, en un solo lugar: el link y el
 * QR para los alumnos, la galería para otros docentes y, plegado, el archivo
 * sin internet y el código para el aula virtual. Antes eran siete controles
 * sueltos en la barra del editor y cuatro campos al pie.
 *
 * `<dialog>` nativo con `showModal()`: atrapa el foco, cierra con Escape y
 * deja el resto de la página inerte sin código propio.
 */
export default function DialogoCompartir(props: DialogoCompartirProps) {
  const { abierto, onCerrar, publicUrl, titulo } = props;
  const ref = useRef<HTMLDialogElement>(null);
  const [copiado, setCopiado] = useState(false);
  const [codigoCopiado, setCodigoCopiado] = useState(false);
  const [qrGrande, setQrGrande] = useState(false);
  // En el celular se abre el menú del teléfono (WhatsApp, Classroom, mail…).
  // Se decide después de montar para no desfasar la hidratación.
  const [conMenuDelTelefono, setConMenuDelTelefono] = useState(false);
  const codigo = codigoParaInsertar(publicUrl, titulo);
  // Rutas relativas: el QR y la descarga salen del mismo origen que el editor
  // aunque PUBLIC_SITE_URL apunte a otro dominio (en desarrollo, por ejemplo).
  const rutaPublica = new URL(publicUrl).pathname;

  useEffect(() => {
    setConMenuDelTelefono(typeof navigator.share === 'function' && window.matchMedia('(pointer: coarse)').matches);
  }, []);

  useEffect(() => {
    const dialogo = ref.current;
    if (!dialogo) return;
    if (abierto && !dialogo.open) dialogo.showModal();
    if (!abierto && dialogo.open) dialogo.close();
    if (!abierto) setQrGrande(false);
  }, [abierto]);

  async function copiar() {
    await navigator.clipboard.writeText(publicUrl);
    medir('enlace_copiado');
    setCopiado(true);
    window.setTimeout(() => setCopiado(false), 2000);
  }

  async function enviarDesdeElTelefono() {
    try {
      await navigator.share({ title: titulo, url: publicUrl });
      medir('enlace_compartido');
    } catch (error) {
      // Cerrar el menú sin elegir nada no es un error; si falla, se copia.
      if (error instanceof DOMException && error.name === 'AbortError') return;
      await copiar();
    }
  }

  async function copiarCodigo() {
    await navigator.clipboard.writeText(codigo);
    medir('codigo_insertar');
    setCodigoCopiado(true);
    window.setTimeout(() => setCodigoCopiado(false), 2000);
  }

  const faltaClasificar = !props.materia || !props.nivel;

  return (
    <dialog
      ref={ref}
      onClose={onCerrar}
      onClick={(event) => {
        // Un clic en el fondo (fuera de la tarjeta) cierra.
        if (event.target === ref.current) onCerrar();
      }}
      aria-labelledby="compartir-titulo"
      className="m-auto w-[min(94vw,34rem)] rounded-3xl border border-linea bg-superficie p-0 text-ink-900 shadow-2xl backdrop:bg-black/60"
      data-dialogo-compartir
    >
      <div className="flex items-center gap-3 px-6 pt-5 sm:px-8 sm:pt-7">
        <h2 id="compartir-titulo" className="min-w-0 flex-1 font-display text-2xl leading-tight">
          {qrGrande ? 'Escaneá para entrar' : 'Compartir'}
        </h2>
        <button type="button" onClick={onCerrar} aria-label="Cerrar" className="kodu-btn-icono -mr-2">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" aria-hidden="true">
            <path d="M6 6l12 12M18 6 6 18" />
          </svg>
        </button>
      </div>

      {abierto && qrGrande && (
        <div className="flex flex-col items-center gap-4 px-6 pt-4 pb-6 text-center sm:px-8 sm:pb-8">
          <img src={`${rutaPublica}/qr.svg`} alt={`Código QR del link ${publicUrl}`} width={440} height={440} className="aspect-square w-full max-w-[27rem] rounded-xl bg-[#ffffff] p-2" />
          <p className="font-mono text-sm break-all text-ink-700">{publicUrl.replace(/^https?:\/\//, '')}</p>
          <button type="button" onClick={() => setQrGrande(false)} className="kodu-btn-ghost px-4 py-2 text-sm">
            Volver
          </button>
        </div>
      )}

      <div hidden={qrGrande}>
        <section className="flex gap-6 px-6 pt-4 pb-6 sm:px-8" aria-labelledby="compartir-alumnos">
          <div className="min-w-0 flex-1">
            <h3 id="compartir-alumnos" className="text-base font-bold">
              Con tus alumnos
            </h3>
            <p className="mt-1 text-sm text-ink-500">Entran con este link, sin crear cuenta.</p>
            <p className="mt-3 truncate font-mono text-[13px] text-ink-700" title={publicUrl}>
              {publicUrl.replace(/^https?:\/\//, '')}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" onClick={() => void copiar()} className="kodu-btn-primary px-4 py-2 text-sm" data-copiar-link>
                {copiado ? '¡Copiado!' : 'Copiar link'}
              </button>
              {conMenuDelTelefono ? (
                <button type="button" onClick={() => void enviarDesdeElTelefono()} className="kodu-btn-ghost px-4 py-2 text-sm" data-enviar>
                  Enviar
                </button>
              ) : (
                <a
                  href={`https://wa.me/?text=${encodeURIComponent(`${titulo}: ${publicUrl}`)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="kodu-btn-ghost px-4 py-2 text-sm"
                  onClick={() => medir('whatsapp')}
                  data-enviar-whatsapp
                >
                  WhatsApp
                </a>
              )}
            </div>
          </div>
          {/* Para proyectar en clase: en el celular no hace falta. */}
          {abierto && (
            <button
              type="button"
              onClick={() => {
                setQrGrande(true);
                medir('qr_abierto');
              }}
              className="group flex shrink-0 flex-col items-center gap-1.5 self-start rounded-xl max-sm:hidden"
              data-abrir-qr
            >
              <img src={`${rutaPublica}/qr.svg`} alt="" width={116} height={116} className="h-29 w-29 rounded-lg border border-linea bg-[#ffffff] p-1.5" />
              <span className="text-[13px] font-semibold text-brand-600 group-hover:underline">Mostrar QR en clase</span>
            </button>
          )}
        </section>

        <section className="border-t border-linea px-6 py-5 sm:px-8">
          <label className="flex cursor-pointer items-center gap-4">
            <span className="min-w-0 flex-1">
              <span className="block text-base font-bold">{props.publicando ? 'Publicando…' : 'Publicar en la galería'}</span>
              <span className="mt-0.5 block text-sm text-ink-500">Otros docentes lo pueden ver y copiar.</span>
            </span>
            <input
              type="checkbox"
              checked={props.enGaleria}
              disabled={props.publicando || (!props.enGaleria && !props.puedePublicar)}
              aria-busy={props.publicando}
              onChange={(event) => props.onPublicar(event.target.checked)}
              className="peer sr-only"
            />
            <span
              aria-hidden="true"
              className={`flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-brand-500 peer-focus-visible:ring-offset-2 ${
                props.enGaleria ? 'bg-brand-600' : 'bg-ink-500/45'
              }`}
            >
              <span className={`h-5 w-5 rounded-full bg-white shadow-sm transition-transform ${props.enGaleria ? 'translate-x-5' : ''}`} />
            </span>
          </label>

          {props.error && (
            <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
              {props.error}
            </p>
          )}

          {props.enGaleria && (
            <div className="mt-4 space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <select
                  value={props.materia}
                  aria-label="Materia del recurso"
                  onChange={(event) => props.onMetaChange({ subject: event.target.value })}
                  className={`kodu-input ${props.materia ? '' : 'border-amber-600'}`}
                >
                  <option value="">Materia</option>
                  {MATERIAS.map((materia) => (
                    <option key={materia} value={materia}>
                      {materia}
                    </option>
                  ))}
                </select>
                <select
                  value={props.nivel}
                  aria-label="Nivel del recurso"
                  onChange={(event) => props.onMetaChange({ level: event.target.value })}
                  className={`kodu-input ${props.nivel ? '' : 'border-amber-600'}`}
                >
                  <option value="">Nivel</option>
                  {NIVELES.map((nivel) => (
                    <option key={nivel} value={nivel}>
                      {nivel}
                    </option>
                  ))}
                </select>
              </div>
              <input
                value={props.descripcion}
                maxLength={400}
                aria-label="Descripción del recurso"
                placeholder="¿Qué enseña? (opcional)"
                onChange={(event) => props.onMetaChange({ description: event.target.value })}
                className="kodu-input"
              />
              {faltaClasificar && (
                <p className="text-sm text-amber-800" role="status" data-falta-materia-nivel>
                  {!props.materia && !props.nivel ? 'Elegí la materia y el nivel' : !props.materia ? 'Elegí la materia' : 'Elegí el nivel'}{' '}
                  para que lo encuentren más fácil.
                </p>
              )}
              <a
                href={`/gallery#recurso-${rutaPublica.split('/').pop()}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-block text-sm font-semibold text-brand-600 hover:underline"
                data-ver-en-galeria
              >
                Ver en la galería
              </a>
            </div>
          )}
        </section>

        {/* Plegado: la mayoría usa el link o el QR. */}
        <details className="border-t border-linea px-6 py-4 sm:px-8" data-otras-formas>
          <summary className="cursor-pointer text-sm font-semibold text-ink-700 hover:text-ink-900">
            Sin internet o en tu aula virtual
          </summary>
          <div className="mt-4 space-y-4 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-ink-500">Un archivo que se abre sin conexión.</p>
              <a href={`${rutaPublica}/descargar`} download className="kodu-btn-ghost px-4 py-2 text-sm" data-descargar-recurso>
                Descargar
              </a>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-ink-500">Un código para pegar en Moodle o Google Sites.</p>
              <button type="button" onClick={() => void copiarCodigo()} className="kodu-btn-ghost px-4 py-2 text-sm" data-copiar-codigo>
                {codigoCopiado ? '¡Copiado!' : 'Copiar código'}
              </button>
            </div>
          </div>
        </details>
      </div>
    </dialog>
  );
}
