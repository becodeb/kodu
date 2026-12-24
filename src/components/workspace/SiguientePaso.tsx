import { useState } from 'react';
import DialogoQr from './DialogoQr.tsx';
import { AJUSTES_RECIEN_CREADO, type AjusteSugerido } from './starters.ts';
import { medir } from '../../lib/client/medir.ts';

/**
 * Qué hacer con un recurso recién creado: llevarlo a clase o pedirle un
 * cambio. Casi nadie hacía ninguna de las dos cosas: el turno terminaba y la
 * pantalla no proponía nada. Desaparece con el segundo pedido.
 */
export default function SiguientePaso(props: {
  publicUrl: string;
  titulo: string;
  onAjuste: (ajuste: AjusteSugerido) => void;
  /** En el celular el recurso está en la otra pestaña. */
  onVerRecurso: () => void;
}) {
  const [enClase, setEnClase] = useState(false);

  return (
    <section aria-labelledby="como-seguimos" className="rounded-2xl border border-linea p-4" data-siguiente-paso>
      <h2 id="como-seguimos" className="font-display text-lg text-ink-900">
        Tu recurso está listo
      </h2>
      <p className="mt-1 text-sm text-ink-500">Probalo como si fueras un alumno. Tus alumnos entran con el link, sin crear cuenta.</p>

      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" onClick={props.onVerRecurso} className="kodu-btn-primary px-3.5 py-2 text-sm lg:hidden">
          Probar el recurso
        </button>
        <button
          type="button"
          onClick={() => {
            setEnClase(true);
            medir('siguiente_clase');
          }}
          className="kodu-btn-primary px-3.5 py-2 text-sm max-lg:border max-lg:border-linea max-lg:bg-superficie max-lg:text-ink-900"
        >
          Usarlo en clase
        </button>
      </div>

      <p className="mt-4 text-sm font-semibold text-ink-900">¿Le cambiamos algo?</p>
      <ul className="mt-2 flex flex-wrap gap-2">
        {AJUSTES_RECIEN_CREADO.map((ajuste) => (
          <li key={ajuste.id}>
            <button
              type="button"
              onClick={() => {
                props.onAjuste(ajuste);
                medir('siguiente_ajuste');
              }}
              className="rounded-full border border-linea bg-superficie px-3 py-1.5 text-sm text-ink-700 transition-colors hover:border-brand-300 hover:bg-brand-50 hover:text-brand-700"
            >
              {ajuste.label}
            </button>
          </li>
        ))}
      </ul>

      {/* Montado sólo abierto: el visor ya tiene el suyo y repetiría los ids. */}
      {enClase && <DialogoQr abierto onCerrar={() => setEnClase(false)} publicUrl={props.publicUrl} titulo={props.titulo} />}
    </section>
  );
}
