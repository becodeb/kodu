import { useState } from 'react';
import { apiRequest } from '../../lib/client/api.ts';

interface Props {
  usuarioId: string;
  nombre: string;
  roleInicial: 'DOCENTE' | 'ADMIN';
  aiAccessOverrideInicial: boolean | null;
  accesoIaInicial: string;
}

/**
 * La pestaña "Cuenta" de la ficha de un docente (odd/tasks/admin-ui-redesign.md,
 * T04): las dos acciones que antes sólo vivían en el menú de la fila de
 * `/admin/usuarios` — rol y acceso a la IA —, ahora con una explicación de
 * qué significa cada estado y confirmación antes de promover a admin (una
 * acción que le da a alguien control sobre el resto de los docentes, no
 * algo para un clic accidental).
 */
export default function CuentaDocenteAdmin({ usuarioId, nombre, roleInicial, aiAccessOverrideInicial, accesoIaInicial }: Props) {
  const [role, setRole] = useState(roleInicial);
  const [override, setOverride] = useState(aiAccessOverrideInicial);
  const [accesoIa, setAccesoIa] = useState(accesoIaInicial);
  const [pendiente, setPendiente] = useState<'rol' | 'acceso' | 'enlace' | 'sesiones' | null>(null);
  const [enlace, setEnlace] = useState<string | null>(null);
  const [copiado, setCopiado] = useState(false);
  const [mensaje, setMensaje] = useState<{ tipo: 'ok' | 'error'; texto: string } | null>(null);

  async function cambiarRol() {
    const nuevoRol = role === 'ADMIN' ? 'DOCENTE' : 'ADMIN';
    if (nuevoRol === 'ADMIN') {
      const confirmado = window.confirm(
        `${nombre} va a poder administrar toda la plataforma: otros docentes, organizaciones, motores y facturación. ¿Confirmás?`,
      );
      if (!confirmado) return;
    }

    setMensaje(null);
    setPendiente('rol');
    const rolAnterior = role;
    setRole(nuevoRol); // optimista: se revierte si el servidor rechaza

    const result = await apiRequest<{ usuario: { id: string; role: 'DOCENTE' | 'ADMIN' } }>(
      `/api/admin/users/${usuarioId}`,
      'PATCH',
      { role: nuevoRol },
    );

    setPendiente(null);
    if (!result.ok) {
      setRole(rolAnterior);
      setMensaje({ tipo: 'error', texto: result.error });
      return;
    }
    setMensaje({ tipo: 'ok', texto: nuevoRol === 'ADMIN' ? 'Ahora es administrador.' : 'Ya no es administrador.' });
  }

  async function cambiarAcceso(nuevo: boolean | null) {
    setMensaje(null);
    setPendiente('acceso');

    const result = await apiRequest<{ usuario: { id: string; aiAccessOverride: boolean | null; accesoIa: string } }>(
      `/api/admin/users/${usuarioId}`,
      'PATCH',
      { aiAccessOverride: nuevo },
    );

    setPendiente(null);
    if (!result.ok) {
      setMensaje({ tipo: 'error', texto: result.error });
      return;
    }
    setOverride(result.data.usuario.aiAccessOverride);
    setAccesoIa(result.data.usuario.accesoIa);
    setMensaje({ tipo: 'ok', texto: `Acceso a la IA: ${result.data.usuario.accesoIa}.` });
  }

  async function generarEnlace() {
    setMensaje(null);
    setPendiente('enlace');
    const result = await apiRequest<{ enlace: string }>(`/api/admin/users/${usuarioId}/enlace-recuperacion`, 'POST');
    setPendiente(null);
    if (!result.ok) {
      setMensaje({ tipo: 'error', texto: result.error });
      return;
    }
    setCopiado(false);
    setEnlace(result.data.enlace);
  }

  async function cerrarSesiones() {
    if (!window.confirm(`¿Cerrar todas las sesiones de ${nombre}? En cada dispositivo le va a pedir que ingrese de nuevo.`)) return;
    setMensaje(null);
    setPendiente('sesiones');
    const result = await apiRequest(`/api/admin/users/${usuarioId}/sesiones`, 'POST');
    setPendiente(null);
    setMensaje(
      result.ok
        ? { tipo: 'ok', texto: `Listo: ${nombre} va a tener que ingresar de nuevo en todos sus dispositivos.` }
        : { tipo: 'error', texto: result.error },
    );
  }

  async function copiarEnlace() {
    if (!enlace) return;
    try {
      await navigator.clipboard.writeText(enlace);
      setCopiado(true);
    } catch {
      setCopiado(false);
    }
  }

  return (
    <div className="space-y-6">
      {mensaje && (
        <p
          role="status"
          className={`admin-entra rounded-lg px-3 py-2 text-sm ${
            mensaje.tipo === 'ok' ? 'bg-brand-50 text-brand-700' : 'bg-red-50 text-red-700'
          }`}
        >
          {mensaje.texto}
        </p>
      )}

      <section className="kodu-card p-5">
        <h2 className="text-sm font-semibold text-ink-900">Rol</h2>
        <p className="mt-1 text-sm text-ink-500">
          {role === 'ADMIN'
            ? 'Es administrador: puede entrar a este panel y actuar sobre cualquier cuenta y recurso.'
            : 'Es docente: sólo puede ver y editar sus propios recursos.'}
        </p>
        <button
          type="button"
          disabled={pendiente === 'rol'}
          onClick={() => void cambiarRol()}
          className="kodu-btn-ghost mt-3 disabled:opacity-50"
        >
          {role === 'ADMIN' ? 'Quitar administrador' : 'Hacer administrador'}
        </button>
      </section>

      <section className="kodu-card p-5">
        <h2 className="text-sm font-semibold text-ink-900">Acceso a la IA</h2>
        <p className="mt-1 text-sm text-ink-500">Estado actual: {accesoIa}.</p>
        <div className="mt-3 space-y-2 text-sm">
          <label className="flex items-start gap-2.5">
            <input
              type="radio"
              name="acceso-ia"
              checked={override === null}
              disabled={pendiente === 'acceso'}
              onChange={() => void cambiarAcceso(null)}
              className="mt-0.5"
            />
            <span>
              <span className="font-medium text-ink-900">Por organización</span>
              <span className="block text-xs text-ink-500">Sigue la regla general de su organización (o de cuenta personal si no tiene una).</span>
            </span>
          </label>
          <label className="flex items-start gap-2.5">
            <input
              type="radio"
              name="acceso-ia"
              checked={override === true}
              disabled={pendiente === 'acceso'}
              onChange={() => void cambiarAcceso(true)}
              className="mt-0.5"
            />
            <span>
              <span className="font-medium text-ink-900">Habilitada a mano</span>
              <span className="block text-xs text-ink-500">Puede usar la IA sin importar la regla de su organización.</span>
            </span>
          </label>
          <label className="flex items-start gap-2.5">
            <input
              type="radio"
              name="acceso-ia"
              checked={override === false}
              disabled={pendiente === 'acceso'}
              onChange={() => void cambiarAcceso(false)}
              className="mt-0.5"
            />
            <span>
              <span className="font-medium text-ink-900">Revocada a mano</span>
              <span className="block text-xs text-ink-500">No puede usar la IA, aunque su organización la habilite.</span>
            </span>
          </label>
        </div>
      </section>

      <section className="kodu-card p-5">
        <h2 className="text-sm font-semibold text-ink-900">Contraseña</h2>
        <p className="mt-1 text-sm text-ink-500">
          Si {nombre} se olvidó la contraseña y no le llega el correo, generale un enlace para que elija una nueva y
          pasáselo por un canal de confianza. Vence en una hora y sirve una sola vez.
        </p>
        {enlace ? (
          <div className="mt-3 space-y-2">
            <label className="kodu-label text-xs" htmlFor="enlace-recuperacion">
              Enlace para elegir contraseña
            </label>
            <div className="flex flex-wrap gap-2">
              <input
                id="enlace-recuperacion"
                readOnly
                value={enlace}
                onFocus={(event) => event.currentTarget.select()}
                className="kodu-input min-w-0 flex-[1_1_16rem] font-mono text-xs"
              />
              <button type="button" onClick={() => void copiarEnlace()} className="kodu-btn-ghost shrink-0">
                {copiado ? '¡Copiado!' : 'Copiar'}
              </button>
            </div>
            <p className="text-xs text-ink-500">Se muestra sólo ahora. Si generás otro, este deja de funcionar.</p>
          </div>
        ) : (
          <button
            type="button"
            disabled={pendiente === 'enlace'}
            onClick={() => void generarEnlace()}
            className="kodu-btn-ghost mt-3 disabled:opacity-50"
          >
            {pendiente === 'enlace' ? 'Generando…' : 'Generar enlace para elegir contraseña'}
          </button>
        )}
      </section>

      <section className="kodu-card p-5" data-sesiones-admin>
        <h2 className="text-sm font-semibold text-ink-900">Sesiones</h2>
        <p className="mt-1 text-sm text-ink-500">
          Si {nombre} avisa que alguien más entró a su cuenta, cerrá todas sus sesiones: en cada dispositivo le va a
          pedir que ingrese de nuevo. Si la contraseña se filtró, generale además un enlace para elegir otra.
        </p>
        <button
          type="button"
          disabled={pendiente === 'sesiones'}
          onClick={() => void cerrarSesiones()}
          data-cerrar-sesiones-admin
          className="kodu-btn-ghost mt-3 disabled:opacity-50"
        >
          {pendiente === 'sesiones' ? 'Cerrando…' : 'Cerrar todas sus sesiones'}
        </button>
      </section>
    </div>
  );
}
