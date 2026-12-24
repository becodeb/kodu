import { useEffect, useState } from 'react';
import { apiRequest } from '../../lib/client/api.ts';
import { medir } from '../../lib/client/medir.ts';

/**
 * Crear un recurso tarda minutos, y hasta ahora no se decía cuántos ni que se
 * podía hacer otra cosa mientras tanto. Va arriba del estado de la IA, sólo
 * mientras se crea (los ajustes son más cortos).
 */

export interface DatosDeEspera {
  minutos: number;
  /** Hay correo configurado y la cuenta tiene una casilla propia (la demo no). */
  puedeAvisar: boolean;
}

interface EsperaCreacionProps extends DatosDeEspera {
  projectId: string;
  threadId: string;
  /** Epoch ms de arranque del turno. */
  desde: number | null;
}

export default function EsperaCreacion({ minutos, puedeAvisar, projectId, threadId, desde }: EsperaCreacionProps) {
  const [aviso, setAviso] = useState<'no' | 'pidiendo' | 'pedido' | 'casi'>('no');
  const [error, setError] = useState<string | null>(null);
  const [demorado, setDemorado] = useState(false);

  // Pasado el tiempo prometido, se dice: un cálculo que no se cumple y sigue
  // en pantalla hace creer que se colgó.
  useEffect(() => {
    const falta = (desde ?? Date.now()) + minutos * 60_000 - Date.now();
    if (falta <= 0) {
      setDemorado(true);
      return;
    }
    setDemorado(false);
    const reloj = window.setTimeout(() => setDemorado(true), falta);
    return () => window.clearTimeout(reloj);
  }, [desde, minutos]);

  async function pedirAviso() {
    setAviso('pidiendo');
    setError(null);
    const resultado = await apiRequest<{ avisara: boolean }>(`/api/projects/${projectId}/avisar`, 'POST', { threadId });
    if (!resultado.ok) {
      setAviso('no');
      setError(resultado.error);
      return;
    }
    if (resultado.data.avisara) medir('aviso_pedido');
    setAviso(resultado.data.avisara ? 'pedido' : 'casi');
  }

  return (
    <div className="rounded-2xl bg-brand-50 p-4 text-sm text-ink-700" data-espera>
      <p className="font-semibold text-ink-900">
        {demorado
          ? 'Está tardando un poco más de lo normal'
          : `Suele tardar ${minutos === 1 ? 'alrededor de 1 minuto' : `unos ${minutos} minutos`}`}
      </p>
      <p className="mt-1">Podés cerrar esta página: Kodu lo sigue armando y te queda en Mis recursos.</p>
      {puedeAvisar && (
        <div className="mt-3" aria-live="polite">
          {aviso === 'pedido' ? (
            <p className="font-semibold text-brand-700">Te mandamos un mail cuando esté.</p>
          ) : aviso === 'casi' ? (
            <p className="font-semibold text-brand-700">Ya casi está, quedate un momento.</p>
          ) : (
            <button
              type="button"
              onClick={() => void pedirAviso()}
              disabled={aviso === 'pidiendo'}
              className="kodu-btn-ghost px-3 py-2 text-sm"
              data-avisar
            >
              {aviso === 'pidiendo' ? 'Anotando…' : 'Avisame por mail cuando esté'}
            </button>
          )}
          {error && <p className="mt-2 text-red-600">{error}</p>}
        </div>
      )}
    </div>
  );
}
