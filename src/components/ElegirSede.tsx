import { useState } from 'react';
import { apiRequest } from '../lib/client/api.ts';

interface Sede {
  id: string;
  name: string;
}

interface Props {
  redName: string;
  sedes: Sede[];
}

/**
 * odd/tasks/organizaciones.md (T4, decisión del dueño — "Red con dominio
 * compartido"): selector de sede para quien entra por un dominio de una
 * NETWORK. Vive en `CuentaPersonal.astro` — el servidor ya resolvió que esta
 * cuenta es personal, confiable y de una red con sedes para elegir; acá sólo
 * falta que la persona toque una.
 */
export default function ElegirSede({ redName, sedes }: Props) {
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function elegir(sedeId: string) {
    setPending(sedeId);
    setError(null);
    const resultado = await apiRequest('/api/org/elegir-sede', 'POST', { organizationId: sedeId });

    if (!resultado.ok) {
      setPending(null);
      setError(resultado.error);
      return;
    }
    window.location.href = '/app';
  }

  return (
    <div className="max-w-sm pt-3">
      <p className="text-sm font-medium text-ink-500">{redName}</p>
      <ul className="mt-3 flex flex-col gap-2">
        {sedes.map((sede) => (
          <li key={sede.id}>
            <button
              type="button"
              onClick={() => elegir(sede.id)}
              disabled={pending !== null}
              className="w-full rounded-[10px] border border-linea bg-superficie px-4 py-3 text-left text-[15px] font-medium text-ink-900 transition-colors hover:border-brand-600 disabled:opacity-60"
            >
              {pending === sede.id ? 'Uniéndote…' : sede.name}
            </button>
          </li>
        ))}
      </ul>
      {error && (
        <p role="alert" className="mt-3 text-sm text-red-600">
          {error}
        </p>
      )}
    </div>
  );
}
