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
  /** Las cuentas de administración no se borran desde acá. */
  esAdmin?: boolean;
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

/** Cada ajuste es un renglón: qué es a la izquierda, los campos a la derecha. */
const FILA = 'grid gap-x-12 gap-y-5 py-8 lg:grid-cols-[17rem_1fr]';

/** "Mi cuenta": nombre y contraseña, cada uno con su propio guardar. */
export default function CuentaPropia({ nombreInicial, email, tieneContrasena, soloLectura, esAdmin = false }: Props) {
  const [nombre, setNombre] = useState(nombreInicial);
  const [nombreGuardado, setNombreGuardado] = useState(nombreInicial);
  const [avisoNombre, setAvisoNombre] = useState<Aviso>(null);
  const [guardandoNombre, setGuardandoNombre] = useState(false);

  const [conContrasena, setConContrasena] = useState(tieneContrasena);
  const [avisoClave, setAvisoClave] = useState<Aviso>(null);
  const [guardandoClave, setGuardandoClave] = useState(false);

  const [avisoSesiones, setAvisoSesiones] = useState<Aviso>(null);
  const [cerrandoSesiones, setCerrandoSesiones] = useState(false);

  const [avisoBorrar, setAvisoBorrar] = useState<Aviso>(null);
  const [borrando, setBorrando] = useState(false);

  async function borrarCuenta(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const datos = Object.fromEntries(new FormData(event.currentTarget).entries()) as Record<string, string>;
    setAvisoBorrar(null);
    setBorrando(true);
    const result = await apiRequest<{ redirect: string }>('/api/cuenta/borrar', 'POST', {
      confirmacion: datos.confirmacion ?? '',
    });
    if (!result.ok) {
      setBorrando(false);
      setAvisoBorrar({ tipo: 'error', texto: result.error });
      return;
    }
    window.location.href = result.data.redirect;
  }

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
    <div className="divide-y divide-linea border-t border-linea">
      <section className={FILA} aria-labelledby="cuenta-datos">
        <div>
          <h2 id="cuenta-datos" className="text-lg font-bold text-ink-900">
            Tus datos
          </h2>
          <p className="mt-1 text-sm text-ink-500">Tu nombre aparece en los recursos que publicás en la galería.</p>
        </div>
        <form onSubmit={guardarNombre} className="max-w-md space-y-4">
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

      <section className={FILA} aria-labelledby="cuenta-clave">
        <div>
          <h2 id="cuenta-clave" className="text-lg font-bold text-ink-900">
            {conContrasena ? 'Contraseña' : 'Crear una contraseña'}
          </h2>
          {!conContrasena && (
            <p className="mt-1 text-sm text-ink-500">Entrás con Google. Con una contraseña podés entrar también con tu email.</p>
          )}
        </div>
        {soloLectura ? (
          <p className="text-sm text-ink-500">La cuenta de demo no tiene contraseña propia.</p>
        ) : (
          /* Plegado: se cambia muy cada tanto y eran tres campos siempre a la vista. */
          <details className="group" data-cambiar-clave>
          <summary className="kodu-btn-ghost w-fit cursor-pointer list-none group-open:hidden [&::-webkit-details-marker]:hidden">
            {conContrasena ? 'Cambiar contraseña' : 'Crear contraseña'}
          </summary>
          <form onSubmit={guardarClave} className="max-w-md space-y-4">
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
          </details>
        )}
      </section>

      {!soloLectura && (
        <section className={FILA} aria-labelledby="cuenta-sesiones" data-sesiones>
          <div>
            <h2 id="cuenta-sesiones" className="text-lg font-bold text-ink-900">
              Sesiones abiertas
            </h2>
            <p className="mt-1 text-sm text-ink-500">
              ¿Dejaste Kodu abierto en una compu de la escuela?
            </p>
          </div>
          <div className="space-y-4">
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
          </div>
        </section>
      )}

      {!soloLectura && !esAdmin && (
        <section className="py-8" aria-labelledby="cuenta-borrar" data-borrar-cuenta>
          <details className="group">
            <summary className="cursor-pointer list-none">
              <h2 id="cuenta-borrar" className="inline text-lg font-bold text-ink-900">
                Borrar mi cuenta
              </h2>
              <span className="ml-2 text-sm text-ink-500 group-open:hidden">Mostrar</span>
              <p className="mt-1 text-sm text-ink-500">
                Si ya no vas a usar Kodu, podés borrar tu cuenta y todo lo que creaste.
              </p>
            </summary>
            <form onSubmit={borrarCuenta} className="mt-6 max-w-xl space-y-4">
              <div className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-800">
                <p className="font-semibold">Esto no se puede deshacer.</p>
                <ul className="mt-1 list-disc space-y-0.5 pl-5">
                  <li>Se borran tus recursos (también los publicados en la galería), tus reglas y tus ideas del Taller.</li>
                  <li>Los enlaces y códigos QR que compartiste dejan de funcionar.</li>
                  <li>Se cierra tu sesión en todos los dispositivos. Si tenés un plan pago, cancelalo antes en Mi plan.</li>
                </ul>
              </div>
              <div>
                <label className="kodu-label" htmlFor="cuenta-confirmar-borrado">
                  {conContrasena ? 'Para confirmar, escribí tu contraseña' : 'Para confirmar, escribí tu email'}
                </label>
                {conContrasena ? (
                  <CampoContrasena
                    id="cuenta-confirmar-borrado"
                    name="confirmacion"
                    required
                    autoComplete="current-password"
                  />
                ) : (
                  <input
                    id="cuenta-confirmar-borrado"
                    name="confirmacion"
                    type="email"
                    required
                    autoComplete="off"
                    placeholder={email}
                    className="kodu-input"
                  />
                )}
              </div>
              <AvisoLinea aviso={avisoBorrar} />
              <button type="submit" disabled={borrando} data-confirmar-borrado className="kodu-btn bg-red-600 text-white hover:bg-red-700">
                {borrando ? 'Borrando…' : 'Borrar mi cuenta para siempre'}
              </button>
            </form>
          </details>
        </section>
      )}
    </div>
  );
}
