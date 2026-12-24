import { useState, type FormEvent, type ReactNode } from 'react';
import { apiRequest } from '../../lib/client/api.ts';
import { guardarPedidoDirecto } from '../../lib/client/pedido-directo.ts';
import { armarRespuestas } from '../../lib/taller/ficha.ts';
import { APERTURAS, type ModoTaller } from '../../lib/taller/prompt.ts';
import EmpezarRecurso from '../EmpezarRecurso.tsx';

/**
 * Las dos puertas del Taller de ideas (odd/tasks/taller-de-ideas.md).
 *
 * Antes cada puerta explicaba en un párrafo para quién era, y en la página
 * pasaban de largo: dos cajas de texto iguales al fondo. Ahora cada una cuenta
 * lo que pasa con un dibujo (un tema que se abre en ideas; una idea que se
 * vuelve una lista completa) y una sola frase.
 *
 * La primera respuesta se escribe acá mismo y la charla recién se crea con
 * ella: cuando la tarjeta entera era un botón, quedaban charlas abiertas en las
 * que nadie había escrito nada.
 */

function FlechaRedonda({ cargando }: { cargando: boolean }) {
  return (
    <span
      aria-hidden="true"
      className="grid h-13 w-13 shrink-0 place-items-center rounded-full bg-brand-600 text-white transition-[filter] group-hover:brightness-110"
    >
      {cargando ? (
        <span className="h-5 w-5 animate-spin rounded-full border-2 border-white/40 border-t-white" />
      ) : (
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
          <path d="M5 12h14M13 6l6 6-6 6" />
        </svg>
      )}
    </span>
  );
}

/** Una tarjetita de idea en el dibujo: título y una línea de texto, en barras. */
function TarjetaIdea({ clase, destacada = false }: { clase: string; destacada?: boolean }) {
  return (
    <span
      className={`kodu-elev absolute h-[72px] w-[110px] rounded-xl bg-superficie ${
        destacada ? 'border-2 border-brand-600' : 'border border-linea'
      } ${clase}`}
    >
      <span className={`mx-3.5 mt-3.5 mb-2 block h-2 rounded ${destacada ? 'w-[65%] bg-brand-600' : 'w-[55%] bg-brand-300'}`} />
      <span className="mx-3.5 block h-1.5 w-[75%] rounded bg-linea" />
    </span>
  );
}

/** "Tengo el tema": un tema que se abre en tres ideas para elegir. */
function DibujoTema() {
  return (
    <>
      <span className="absolute top-[88px] left-[16px] rounded-full bg-brand-600 px-4 py-2.5 text-[15px] font-bold whitespace-nowrap text-white">
        Fracciones · 4.º
      </span>
      <span className="absolute top-[106px] left-[180px] h-0.5 w-9 bg-brand-300" />
      <TarjetaIdea clase="top-[44px] left-[232px] -rotate-[9deg]" />
      <TarjetaIdea clase="top-[86px] left-[258px]" />
      <TarjetaIdea clase="top-[128px] left-[284px] rotate-[8deg]" destacada />
    </>
  );
}

/** "Ya tengo la idea": una idea suelta que se vuelve una lista completa. */
function DibujoIdea() {
  return (
    <>
      <span className="kodu-elev absolute top-[64px] left-[16px] flex w-[150px] items-center gap-2.5 rounded-[18px] rounded-bl-[4px] border border-linea bg-superficie p-3.5">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-[10px] bg-brand-600 text-white">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M9 18h6M10 22h4M12 2a7 7 0 0 0-4 12.7V17h8v-2.3A7 7 0 0 0 12 2z" />
          </svg>
        </span>
        <span className="flex-1">
          <span className="mb-2 block h-[7px] rounded bg-brand-300" />
          <span className="block h-1.5 w-[70%] rounded bg-linea" />
        </span>
      </span>
      <span className="absolute top-[100px] left-[178px] text-brand-300">
        <svg width="40" height="24" viewBox="0 0 40 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
          <path d="M2 12h34M28 4l8 8-8 8" />
        </svg>
      </span>
      <span className="kodu-elev absolute top-[48px] left-[232px] flex w-[160px] flex-col gap-3 rounded-2xl border-2 border-brand-600 bg-superficie p-4">
        {['w-[90px]', 'w-[70px]', 'w-[96px]'].map((ancho) => (
          <span key={ancho} className="flex items-center gap-2.5">
            <span className="grid h-[18px] w-[18px] shrink-0 place-items-center rounded-md bg-brand-600 text-white">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round">
                <path d="m5 12 5 5 9-10" />
              </svg>
            </span>
            <span className={`block h-[7px] rounded bg-linea ${ancho}`} />
          </span>
        ))}
      </span>
    </>
  );
}

const PUERTAS: Array<{ modo: ModoTaller; titulo: string; frase: string; ejemplo: string; dibujo: ReactNode }> = [
  { modo: 'TOPIC', titulo: 'Tengo el tema', frase: 'Kodu te propone ideas para elegir.', ejemplo: 'Ej.: fracciones, 4.º grado', dibujo: <DibujoTema /> },
  { modo: 'IDEA', titulo: 'Ya tengo la idea', frase: 'La completan juntos, con detalle.', ejemplo: 'Ej.: una balanza para comparar pesos', dibujo: <DibujoIdea /> },
];

export default function PuertasTaller(props: { mostrarAtajo?: boolean }) {
  const [respuestas, setRespuestas] = useState<Record<ModoTaller, string>>({ TOPIC: '', IDEA: '' });
  const [pendiente, setPendiente] = useState<ModoTaller | null>(null);
  const [directo, setDirecto] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function entrar(event: FormEvent, modo: ModoTaller) {
    event.preventDefault();
    const respuesta = respuestas[modo].trim();
    if (!respuesta || pendiente) return;

    setPendiente(modo);
    setError(null);
    const resultado = await apiRequest<{ id: string; redirect: string }>('/api/taller', 'POST', { mode: modo });
    if (!resultado.ok) {
      setError(resultado.error);
      setPendiente(null);
      return;
    }
    // La charla la manda sola al abrirse (TallerDeIdeas.tsx), como respuesta a
    // la primera pregunta de esa puerta.
    guardarPedidoDirecto(resultado.data.id, armarRespuestas(APERTURAS[modo].questions, {}, { 0: respuesta }));
    window.location.href = resultado.data.redirect;
  }

  return (
    <div>
      <div className="grid gap-6 md:grid-cols-2">
        {PUERTAS.map((puerta) => {
          const idCampo = `puerta-${puerta.modo.toLowerCase()}`;
          return (
            <form
              key={puerta.modo}
              onSubmit={(event) => void entrar(event, puerta.modo)}
              className="kodu-card kodu-elev flex flex-col overflow-hidden rounded-3xl"
            >
              {/* El dibujo mide 410×220: centrado, y achicado donde la tarjeta es
                  más angosta (celular, y las dos columnas de una tablet) para que
                  nunca se corte por los costados. En el celular además la franja
                  es más baja, así las dos puertas entran en la primera pantalla
                  y se ve que hay para elegir. */}
              <span aria-hidden="true" className="relative block h-[132px] overflow-hidden bg-brand-50 sm:h-[220px]">
                <span className="absolute top-1/2 left-1/2 block h-[220px] w-[410px] -translate-x-1/2 -translate-y-1/2 max-sm:scale-[0.6] md:max-lg:scale-[0.85]">
                  {puerta.dibujo}
                </span>
              </span>
              <span className="flex flex-col gap-1 px-5 pt-5 pb-5 sm:px-7 sm:pt-6 sm:pb-7">
                <label htmlFor={idCampo} className="font-display text-2xl tracking-[-0.02em] text-ink-900">
                  {puerta.titulo}
                </label>
                <span className="text-base text-ink-500">{puerta.frase}</span>
                <span className="mt-3 flex items-center gap-2.5">
                  <input
                    id={idCampo}
                    className="kodu-input h-13 min-w-0 flex-1"
                    value={respuestas[puerta.modo]}
                    maxLength={2_000}
                    required
                    autoComplete="off"
                    placeholder={puerta.ejemplo}
                    onChange={(event) => setRespuestas((actuales) => ({ ...actuales, [puerta.modo]: event.target.value }))}
                  />
                  <button
                    type="submit"
                    disabled={pendiente !== null}
                    aria-label={`Empezar: ${puerta.titulo}`}
                    className="group shrink-0 rounded-full disabled:opacity-70"
                  >
                    <FlechaRedonda cargando={pendiente === puerta.modo} />
                  </button>
                </span>
              </span>
            </form>
          );
        })}
      </div>

      {error && (
        <p role="alert" className="mt-3 text-sm text-red-600">
          {error}
        </p>
      )}

      {props.mostrarAtajo &&
        (directo ? (
          <div className="mt-6">
            <EmpezarRecurso titulo="Crear directo" conTaller={false} />
          </div>
        ) : (
          <p className="mt-5 text-[15px] text-ink-500">
            ¿Ya sabés exactamente qué pedir?{' '}
            <button
              type="button"
              onClick={() => setDirecto(true)}
              className="font-semibold text-brand-600 underline-offset-2 hover:underline"
            >
              Crear directo
            </button>
          </p>
        ))}
    </div>
  );
}
