import { useState, type FormEvent } from 'react';
import { apiRequest } from '../lib/client/api.ts';
import { medir } from '../lib/client/medir.ts';
import { guardarPedidoDirecto } from '../lib/client/pedido-directo.ts';
import { tituloDesdePedido } from '../lib/client/titulo-pedido.ts';
import { NOMBRE_TALLER } from '../lib/taller/prompt.ts';
import { GRADOS, STARTERS } from './workspace/starters.ts';

/**
 * Del tema al recurso sin pasar por ningún otro lado: un tema, el grado y a
 * crear. Es para quien todavía no tiene nada armado (o tiene uno solo); el
 * Taller queda a mano para quien prefiere pensarlo antes.
 */

const TIPOS = [
  { id: 'libre', label: 'Que elija Kodu' },
  { id: 'quiz', label: 'Quiz' },
  { id: 'simulador', label: 'Simulador' },
  { id: 'tarjetas', label: 'Tarjetas' },
] as const;

type Tipo = (typeof TIPOS)[number]['id'];

function armarPedido(tipo: Tipo, tema: string, grado: string): string {
  const starter = STARTERS.find((candidato) => candidato.id === tipo);
  if (starter) {
    const porDefecto = Object.fromEntries(starter.campos.map((campo) => [campo.id, campo.valorInicial ?? '']));
    return starter.armarPrompt({ ...porDefecto, tema, grado });
  }
  return `Una herramienta interactiva sobre ${tema}, para ${grado}. Elegí el formato que mejor ayude a entenderlo haciendo, no sólo leyendo.`;
}

export default function EmpezarRecurso({ titulo, conTaller = true }: { titulo: string; conTaller?: boolean }) {
  const [tema, setTema] = useState('');
  const [grado, setGrado] = useState('');
  const [tipo, setTipo] = useState<Tipo>('libre');
  const [creando, setCreando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function crear(event: FormEvent) {
    event.preventDefault();
    const temaLimpio = tema.trim();
    if (!temaLimpio || !grado || creando) return;

    setCreando(true);
    setError(null);
    const resultado = await apiRequest<{ redirect: string; project: { id: string } }>('/api/projects', 'POST', {
      title: tituloDesdePedido(temaLimpio),
    });
    if (!resultado.ok) {
      setError(resultado.error);
      setCreando(false);
      return;
    }
    medir('inicio_rapido');
    guardarPedidoDirecto(resultado.data.project.id, armarPedido(tipo, temaLimpio, grado));
    window.location.href = resultado.data.redirect;
  }

  return (
    <form onSubmit={(event) => void crear(event)} className="rounded-3xl bg-brand-50 p-6 sm:p-8" data-empezar>
      <h2 className="font-display text-2xl leading-tight tracking-[-0.02em] text-ink-900 sm:text-[1.75rem]">{titulo}</h2>
      <p className="mt-2 max-w-xl text-[15px] leading-relaxed text-ink-700">
        Con el tema y el grado alcanza. Kodu lo arma en unos minutos y después le cambiás lo que quieras.
      </p>

      <div className="mt-5 flex flex-wrap gap-3">
        <div className="min-w-0 flex-[3_1_16rem]">
          <label htmlFor="empezar-tema" className="kodu-label">Tema</label>
          <input
            id="empezar-tema"
            className="kodu-input"
            value={tema}
            maxLength={300}
            required
            placeholder="Ej.: fracciones equivalentes"
            onChange={(event) => setTema(event.target.value)}
          />
        </div>
        <div className="min-w-0 flex-[1_1_10rem]">
          <label htmlFor="empezar-grado" className="kodu-label">Grado o año</label>
          <select id="empezar-grado" className="kodu-input" value={grado} required onChange={(event) => setGrado(event.target.value)}>
            <option value="" disabled>Elegí uno</option>
            {GRADOS.map((opcion) => (
              <option key={opcion} value={opcion}>{opcion}</option>
            ))}
          </select>
        </div>
      </div>

      <fieldset className="mt-4">
        <legend className="kodu-label">¿Qué armamos?</legend>
        <div className="flex flex-wrap gap-2">
          {TIPOS.map((opcion) => (
            <label
              key={opcion.id}
              className="cursor-pointer rounded-full border border-linea bg-superficie px-3.5 py-2 text-sm font-semibold text-ink-700 transition-colors hover:border-brand-300 has-checked:border-brand-600 has-checked:bg-brand-600 has-checked:text-white has-focus-visible:ring-2 has-focus-visible:ring-brand-500 has-focus-visible:ring-offset-2"
            >
              <input
                type="radio"
                name="empezar-tipo"
                value={opcion.id}
                checked={tipo === opcion.id}
                onChange={() => setTipo(opcion.id)}
                className="sr-only"
              />
              {opcion.label}
            </label>
          ))}
        </div>
      </fieldset>

      <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-3">
        <button type="submit" disabled={creando} className="kodu-btn-primary px-5 py-2.5">
          {creando ? 'Creando…' : 'Crear mi recurso'}
        </button>
        {conTaller && (
          <a href="/app/taller" className="text-sm font-semibold text-brand-700 hover:underline">
            Prefiero pensarlo en el {NOMBRE_TALLER}
          </a>
        )}
      </div>
      {error && <p role="alert" className="mt-3 text-sm text-red-600">{error}</p>}
    </form>
  );
}
