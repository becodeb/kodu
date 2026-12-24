import MenuAcciones, { type AccionMenu } from '../MenuAcciones.tsx';

interface BarraEditorProps {
  titulo: string;
  onTitulo: (titulo: string) => void;
  /** "Guardando…", "Guardado", "Portada guardada"… o nada. */
  estado: string | null;
  publicUrl: string;
  acciones: AccionMenu[];
  onCompartir: () => void;
}

/**
 * La única barra del editor: el nombre del recurso, verlo como lo ven los
 * alumnos y compartirlo. Lo que se usa cada tanto está en el menú "⋯".
 */
export default function BarraEditor({ titulo, onTitulo, estado, publicUrl, acciones, onCompartir }: BarraEditorProps) {
  return (
    <header className="flex h-14 shrink-0 items-center gap-2 px-3 lg:px-5">
      {/* En el celular la flecha es la única salida (ahí no hay barra de abajo). */}
      <a href="/app" className="kodu-btn-icono -ml-1.5 lg:hidden" aria-label="Volver a Mis recursos">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="m15 18-6-6 6-6" />
        </svg>
      </a>

      <input
        value={titulo}
        maxLength={120}
        aria-label="Título del recurso"
        placeholder="Nombre del recurso"
        title="Tocá para cambiar el nombre"
        onChange={(event) => onTitulo(event.target.value)}
        className="min-w-0 flex-1 truncate rounded-lg border border-transparent bg-transparent px-2 py-1 font-display text-lg tracking-[-0.02em] text-ink-900 transition-colors hover:border-linea focus:border-brand-500 focus:bg-superficie focus:outline-none lg:-ml-2 lg:max-w-xl"
      />

      <span
        role="status"
        className="shrink-0 text-[13px] text-ink-500 empty:hidden max-sm:fixed max-sm:top-29 max-sm:left-1/2 max-sm:z-30 max-sm:-translate-x-1/2 max-sm:rounded-full max-sm:border max-sm:border-linea max-sm:bg-superficie max-sm:px-3 max-sm:py-1.5 max-sm:shadow-sm"
        data-estado-guardado
      >
        {estado}
      </span>

      <div className="ml-auto flex shrink-0 items-center gap-1.5">
        <a href={publicUrl} target="_blank" rel="noopener noreferrer" className="kodu-btn-ghost px-3.5 py-2 text-sm max-sm:hidden" data-ver-como-alumno>
          Ver como alumno
        </a>
        <MenuAcciones etiqueta="Más opciones" acciones={acciones} />
        <button type="button" onClick={onCompartir} className="kodu-btn-primary px-4 py-2 text-sm" data-compartir>
          Compartir
        </button>
      </div>
    </header>
  );
}
