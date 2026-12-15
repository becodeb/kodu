import { useState, type FormEvent } from 'react';
import CampoContrasena from './CampoContrasena.tsx';
import { apiRequest } from '../lib/client/api.ts';

interface Props {
  nombreInicial: string;
  email: string;
  /** Sin contraseña = entra con Google: puede crear una sin poner la actual. */
  tieneContrasena: boolean;
  /** Cuenta compartida de demo: se muestra, pero no se edita. */
  soloLectura: boolean;
}

type Aviso = { tipo: 'ok' | 'error'; texto: string } | null;

function AvisoLinea({ aviso }: { aviso: Aviso }) {
  if (!aviso) return null;
  return (
    <p
      role={aviso.tipo === 'error' ? 'alert' : 'status'}
      className={`rounded-lg px-3 py-2 text-sm ${aviso.tipo === 'ok' ? 'bg-brand-50 text-brand-700' : 'bg-red-50 text-red-700'}`}
    >
      {aviso.texto}
    </p>
  );
}

/** "Mi cuenta": nombre y contraseña, cada uno con su propio guardar. */
export default function CuentaPropia({ nombreInicial, email, tieneContrasena, soloLectura }: Props) {
  const [nombre, setNombre] = useState(nombreInicial);
  const [nombreGuardado, setNombreGuardado] = useState(nombreInicial);
  const [avisoNombre, setAvisoNombre] = useState<Aviso>(null);
  const [guardandoNombre, setGuardandoNombre] = useState(false);

  const [conContrasena, setConContrasena] = useState(tieneContrasena);
  const [avisoClave, setAvisoClave] = useState<Aviso>(null);
  const [guardandoClave, setGuardandoClave] = useState(false);

  const [avisoSesiones, setAvisoSesiones] = useState<Aviso>(null);
  const [cerrandoSesiones, setCerrandoSesiones] = useState(false);

  async function cerrarOtrasSesiones() {
    setAvisoSesiones(null);
    setCerrandoSesiones(true);
    const result = await apiRequest('/api/cuenta/sesiones', 'POST');
    setCerrandoSesiones(false);
    setAvisoSesiones(
      result.ok
        ? { tipo: 'ok', texto: 'Listo: en los otros dispositivos te va a pedir que ingreses de nuevo.' }
        : { tipo: 'error', texto: result.error },
    );
  }

  async function guardarNombre(event: FormEvent) {
    event.preventDefault();
    setAvisoNombre(null);
    setGuardandoNombre(true);
    const result = await apiRequest<{ name: string }>('/api/cuenta', 'PATCH', { name: nombre });
    setGuardandoNombre(false);
    if (!result.ok) {
      setAvisoNombre({ tipo: 'error', texto: result.error });
      return;
    }
    setNombre(result.data.name);
    setNombreGuardado(result.data.name);
    setAvisoNombre({ tipo: 'ok', texto: 'Listo, guardamos tu nombre.' });
  }

  async function guardarClave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formulario = event.currentTarget;
    const datos = Object.fromEntries(new FormData(formulario).entries()) as Record<string, string>;
    setAvisoClave(null);
    if (datos.nueva !== datos.repetir) {
      setAvisoClave({ tipo: 'error', texto: 'Las dos contraseñas nuevas no coinciden.' });
      return;
    }
    setGuardandoClave(true);
    const result = await apiRequest<{ creada: boolean }>('/api/cuenta/contrasena', 'POST', {
      ...(conContrasena ? { actual: datos.actual } : {}),
      nueva: datos.nueva,
    });
    setGuardandoClave(false);
    if (!result.ok) {
      setAvisoClave({ tipo: 'error', texto: result.error });
      return;
    }
    formulario.reset();
    setConContrasena(true);
    setAvisoClave({
      tipo: 'ok',
      texto: result.data.creada
        ? 'Listo: ahora también podés entrar con tu email y esta contraseña.'
        : 'Listo, cambiamos tu contraseña. Cerramos tu sesión en los otros dispositivos.',
    });
  }

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <section className="kodu-card space-y-4 p-5 sm:p-6" aria-labelledby="cuenta-datos">
        <div>
          <h2 id="cuenta-datos" className="text-base font-semibold text-ink-900">
            Tus datos
          </h2>
          <p className="mt-1 text-sm text-ink-500">Tu nombre aparece en los recursos que publicás en la galería.</p>
        </div>
        <form onSubmit={guardarNombre} className="space-y-4">
          <div>
            <label className="kodu-label" htmlFor="cuenta-nombre">
              Nombre y apellido
            </label>
            <input
              id="cuenta-nombre"
              value={nombre}
              onChange={(event) => setNombre(event.target.value)}
              disabled={soloLectura}
              autoComplete="name"
              className="kodu-input"
            />
          </div>
          <div>
            <label className="kodu-label" htmlFor="cuenta-email">
              Email
            </label>
            <input id="cuenta-email" value={email} readOnly disabled className="kodu-input" />
            <p className="mt-1 text-xs text-ink-500">Para cambiar el email, escribile a la administración.</p>
          </div>
          <AvisoLinea aviso={avisoNombre} />
          {!soloLectura && (
            <button
              type="submit"
              disabled={guardandoNombre || nombre.trim() === nombreGuardado.trim()}
              className="kodu-btn-primary"
            >
              {guardandoNombre ? 'Guardando…' : 'Guardar nombre'}
            </button>
          )}
        </form>
      </section>

      <section className="kodu-card space-y-4 p-5 sm:p-6" aria-labelledby="cuenta-clave">
        <div>
          <h2 id="cuenta-clave" className="text-base font-semibold text-ink-900">
            {conContrasena ? 'Contraseña' : 'Crear una contraseña'}
          </h2>
          <p className="mt-1 text-sm text-ink-500">
            {conContrasena
              ? 'Para cambiarla, primero confirmá la que usás hoy.'
              : 'Tu cuenta entra con Google. Si querés, creá una contraseña para entrar también con tu email.'}
          </p>
        </div>
        {soloLectura ? (
          <p className="text-sm text-ink-500">La cuenta de demo no tiene contraseña propia.</p>
        ) : (
          <form onSubmit={guardarClave} className="space-y-4">
            {conContrasena && (
              <div>
                <label className="kodu-label" htmlFor="cuenta-actual">
                  Contraseña actual
                </label>
                <CampoContrasena id="cuenta-actual" name="actual" required autoComplete="current-password" />
                <a href="/recuperar" className="mt-1 inline-block text-xs font-medium text-brand-600 hover:underline">
                  ¿No te la acordás?
                </a>
              </div>
            )}
            <div>
              <label className="kodu-label" htmlFor="cuenta-nueva">
                Contraseña nueva
              </label>
              <CampoContrasena
                id="cuenta-nueva"
                name="nueva"
                required
                minLength={8}
                autoComplete="new-password"
                placeholder="Mínimo 8 caracteres"
              />
            </div>
            <div>
              <label className="kodu-label" htmlFor="cuenta-repetir">
                Repetila
              </label>
              <CampoContrasena id="cuenta-repetir" name="repetir" required minLength={8} autoComplete="new-password" />
            </div>
            <AvisoLinea aviso={avisoClave} />
            <button type="submit" disabled={guardandoClave} className="kodu-btn-primary">
              {guardandoClave ? 'Guardando…' : conContrasena ? 'Cambiar contraseña' : 'Crear contraseña'}
            </button>
          </form>
        )}
      </section>

      {!soloLectura && (
        <section className="kodu-card space-y-4 p-5 sm:p-6 lg:col-span-2" aria-labelledby="cuenta-sesiones" data-sesiones>
          <div>
            <h2 id="cuenta-sesiones" className="text-base font-semibold text-ink-900">
              Sesiones abiertas
            </h2>
            <p className="mt-1 text-sm text-ink-500">
              ¿Dejaste Kodu abierto en una compu de la escuela? Cerrá la sesión en todos los otros dispositivos; en
              este seguís adentro.
            </p>
          </div>
          <AvisoLinea aviso={avisoSesiones} />
          <button
            type="button"
            onClick={cerrarOtrasSesiones}
            disabled={cerrandoSesiones}
            data-cerrar-otras-sesiones
            className="kodu-btn-ghost"
          >
            {cerrandoSesiones ? 'Cerrando…' : 'Cerrar sesión en los otros dispositivos'}
          </button>
        </section>
      )}
    </div>
  );
}
