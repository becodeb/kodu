import { useState, type FormEvent } from 'react';
import CampoContrasena from './CampoContrasena.tsx';

/**
 * Los dos formularios de "recuperar la contraseña": pedir el enlace por
 * correo (`pedir`) y elegir la nueva con ese enlace (`elegir`). Mismo estilo
 * que `AuthForm`: un error en una caja roja y un botón que dice qué está
 * pasando mientras espera.
 */
type Props = { modo: 'pedir' } | { modo: 'elegir'; token: string };

async function enviar(ruta: string, cuerpo: Record<string, string>) {
  const respuesta = await fetch(ruta, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(cuerpo),
  });
  const data = (await respuesta.json().catch(() => ({}))) as { ok?: boolean; error?: string };
  return respuesta.ok && data.ok !== false ? { ok: true as const } : { ok: false as const, error: data.error };
}

export default function RecuperarContrasena(props: Props) {
  const [pendiente, setPendiente] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [listo, setListo] = useState(false);

  async function alEnviar(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const datos = Object.fromEntries(new FormData(event.currentTarget).entries()) as Record<string, string>;
    setError(null);

    if (props.modo === 'elegir' && datos.password !== datos.repetir) {
      setError('Las dos contraseñas no coinciden.');
      return;
    }

    setPendiente(true);
    try {
      const resultado =
        props.modo === 'pedir'
          ? await enviar('/api/auth/recuperar', { email: datos.email ?? '' })
          : await enviar('/api/auth/restablecer', { token: props.token, password: datos.password ?? '' });
      if (!resultado.ok) {
        setError(resultado.error ?? 'No pudimos completar el pedido.');
        return;
      }
      setListo(true);
    } catch {
      setError('Error de conexión con el servidor.');
    } finally {
      setPendiente(false);
    }
  }

  if (listo && props.modo === 'pedir') {
    return (
      <div role="status" className="space-y-3 text-sm text-ink-700">
        <p className="rounded-lg bg-brand-50 px-3 py-2 text-brand-700">
          Si hay una cuenta con ese email, te mandamos un enlace para elegir una contraseña nueva. Vence en una hora.
        </p>
        <p className="text-ink-500">¿No llega? Revisá la carpeta de spam o probá de nuevo en un minuto.</p>
      </div>
    );
  }

  if (listo) {
    return (
      <div role="status" className="space-y-4 text-sm">
        <p className="rounded-lg bg-brand-50 px-3 py-2 text-brand-700">
          Listo, ya tenés una contraseña nueva y entraste a Kodu. Por las dudas, cerramos tu sesión en los otros
          dispositivos.
        </p>
        <a href="/app" className="kodu-btn-primary w-full" data-ir-a-mis-recursos>
          Ir a Mis recursos
        </a>
      </div>
    );
  }

  return (
    <form onSubmit={alEnviar} className="space-y-4" noValidate>
      {props.modo === 'pedir' ? (
        <div>
          <label className="kodu-label" htmlFor="email">
            Email
          </label>
          <input
            id="email"
            name="email"
            type="email"
            required
            autoComplete="email"
            placeholder="docente@tuescuela.edu.ar"
            className="kodu-input"
          />
        </div>
      ) : (
        <>
          <div>
            <label className="kodu-label" htmlFor="password">
              Contraseña nueva
            </label>
            <CampoContrasena
              id="password"
              name="password"
              required
              minLength={8}
              autoComplete="new-password"
              placeholder="Mínimo 8 caracteres"
            />
          </div>
          <div>
            <label className="kodu-label" htmlFor="repetir">
              Repetila
            </label>
            <CampoContrasena
              id="repetir"
              name="repetir"
              required
              minLength={8}
              autoComplete="new-password"
            />
          </div>
        </>
      )}

      {error && (
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}

      <button type="submit" disabled={pendiente} className="kodu-btn-primary w-full">
        {pendiente
          ? props.modo === 'pedir'
            ? 'Enviando…'
            : 'Guardando…'
          : props.modo === 'pedir'
            ? 'Mandame el enlace'
            : 'Guardar contraseña'}
      </button>
    </form>
  );
}
