import { useState, type FormEvent } from 'react';

type Campo = 'name' | 'email' | 'password';

/**
 * Lo mismo que valida el servidor (src/lib/auth/schemas.ts), chequeado antes
 * de mandar: así el error aparece al lado del campo que hay que corregir, y no
 * en un cartel genérico al pie después de un viaje al servidor. Sin zod a
 * propósito: esta isla es lo primero que carga un docente nuevo en el celular.
 */
function validar(datos: Record<string, string>, isRegister: boolean): Partial<Record<Campo, string>> {
  const errores: Partial<Record<Campo, string>> = {};
  if (isRegister && (datos.name ?? '').trim().length < 2) errores.name = 'El nombre debe tener al menos 2 caracteres';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test((datos.email ?? '').trim())) errores.email = 'Ingresá un email válido';
  const contrasena = datos.password ?? '';
  if (isRegister && contrasena.length < 8) errores.password = 'La contraseña debe tener al menos 8 caracteres';
  if (!isRegister && contrasena.length === 0) errores.password = 'Ingresá tu contraseña';
  return errores;
}

interface AuthFormProps {
  mode: 'login' | 'register';
  /** Ruta a la que volver despues de iniciar sesion (?next=...). */
  nextUrl?: string;
}

interface AuthResponse {
  ok: boolean;
  error?: string;
  redirect?: string;
}

/**
 * Isla React de autenticacion. Habla con /api/auth/login | /api/auth/register
 * por fetch y redirige del lado del cliente cuando el backend confirma.
 */
export default function AuthForm({ mode, nextUrl }: AuthFormProps) {
  const isRegister = mode === 'register';
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errores, setErrores] = useState<Partial<Record<Campo, string>>>({});
  const [verContrasena, setVerContrasena] = useState(false);

  // Props de accesibilidad de cada campo: marcado como inválido y unido a su
  // mensaje, para que el lector de pantalla lo lea al enfocarlo.
  const propsDeCampo = (campo: Campo) => ({
    'aria-invalid': errores[campo] ? true : undefined,
    'aria-describedby': errores[campo] ? `${campo}-error` : undefined,
    onInput: () => errores[campo] && setErrores((previos) => ({ ...previos, [campo]: undefined })),
  });
  const mensajeDeCampo = (campo: Campo) =>
    errores[campo] && (
      <p id={`${campo}-error`} className="mt-1.5 text-sm text-red-700" data-error-campo={campo}>
        {errores[campo]}
      </p>
    );

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setPending(true);

    const formulario = event.currentTarget;
    const formData = new FormData(formulario);
    const payload = Object.fromEntries(formData.entries()) as Record<string, string>;

    const encontrados = validar(payload, isRegister);
    setErrores(encontrados);
    const primero = (['name', 'email', 'password'] as const).find((campo) => encontrados[campo]);
    if (primero) {
      setPending(false);
      formulario.querySelector<HTMLInputElement>(`#${primero}`)?.focus();
      return;
    }

    try {
      const response = await fetch(`/api/auth/${mode}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = (await response.json()) as AuthResponse;

      if (!response.ok || !data.ok) {
        setError(data.error ?? 'No pudimos completar la operación.');
        setPending(false);
        return;
      }

      window.location.href = nextUrl || data.redirect || '/app';
    } catch {
      setError('Error de conexión con el servidor.');
      setPending(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4" noValidate>
      {isRegister && (
        <div>
          <label className="kodu-label" htmlFor="name">
            Nombre y apellido
          </label>
          <input
            id="name"
            name="name"
            type="text"
            autoComplete="name"
            required
            disabled={pending}
            className="kodu-input"
            placeholder="Ana Pérez"
            {...propsDeCampo('name')}
          />
          {mensajeDeCampo('name')}
        </div>
      )}

      <div>
        <label className="kodu-label" htmlFor="email">
          Email
        </label>
        <input
          id="email"
          name="email"
          type="email"
          autoComplete="email"
          required
          disabled={pending}
          className="kodu-input"
          placeholder="docente@tuescuela.edu.ar"
          {...propsDeCampo('email')}
        />
        {mensajeDeCampo('email')}
      </div>

      <div>
        {isRegister ? (
          <label className="kodu-label" htmlFor="password">
            Contraseña
          </label>
        ) : (
          <div className="flex items-baseline justify-between gap-3">
            <label className="kodu-label" htmlFor="password">
              Contraseña
            </label>
            <a href="/recuperar" className="text-xs font-medium text-brand-600 hover:underline">
              ¿Te olvidaste la contraseña?
            </a>
          </div>
        )}
        <div className="relative">
          <input
            id="password"
            name="password"
            type={verContrasena ? 'text' : 'password'}
            autoComplete={isRegister ? 'new-password' : 'current-password'}
            required
            minLength={isRegister ? 8 : undefined}
            disabled={pending}
            className="kodu-input pr-20"
            placeholder={isRegister ? 'Mínimo 8 caracteres' : '••••••••'}
            {...propsDeCampo('password')}
          />
          {/* En el celular, tipear a ciegas una contraseña nueva es la forma
              más fácil de equivocarse. */}
          <button
            type="button"
            onClick={() => setVerContrasena((visible) => !visible)}
            aria-pressed={verContrasena}
            aria-controls="password"
            className="absolute inset-y-0 right-1.5 my-auto h-8 rounded-md px-2.5 text-xs font-semibold text-ink-500 hover:bg-sutil hover:text-ink-900"
            data-ver-contrasena
          >
            {verContrasena ? 'Ocultar' : 'Mostrar'}
          </button>
        </div>
        {mensajeDeCampo('password')}
      </div>

      {error && (
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}

      <button type="submit" disabled={pending} className="kodu-btn-primary w-full">
        {pending ? 'Procesando…' : isRegister ? 'Crear cuenta' : 'Ingresar'}
      </button>
    </form>
  );
}
