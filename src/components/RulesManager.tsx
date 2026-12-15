import { useEffect, useState, type FormEvent } from 'react';
import { apiRequest } from '../lib/client/api.ts';

export interface Rule {
  id: string;
  title: string;
  content: string;
  isGlobal: boolean;
  isActive: boolean;
}

interface RulesManagerProps {
  initialRules: Rule[];
  isAdmin: boolean;
}

/**
 * Ideas para arrancar cuando el docente todavía no tiene reglas: un toque
 * llena el formulario y el docente lo ajusta antes de guardar.
 */
const SUGERENCIAS: { title: string; content: string }[] = [
  {
    title: 'Paleta accesible para primaria',
    content: 'Usar siempre colores de alto contraste y tipografía grande, pensando en primer ciclo.',
  },
  {
    title: 'Consignas en tono lúdico',
    content: 'Redactar las consignas en un tono cercano y lúdico, hablándole al estudiante de vos.',
  },
  {
    title: 'Devolución en cada respuesta',
    content: 'Cada actividad tiene que dar una devolución breve que explique por qué la respuesta es correcta o no.',
  },
];

function IconoLapiz() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
    </svg>
  );
}

function IconoTacho() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2m3 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
    </svg>
  );
}

/**
 * Panel de reglas y contexto (README §3).
 *
 * El docente crea, edita y prende/apaga sus directivas; el ADMIN además maneja
 * las reglas institucionales que se le inyectan a todos.
 *
 * Cada regla es una tarjeta que se LEE (no un textarea siempre abierto que
 * cortaba el texto): el interruptor la prende o apaga, y "Editar" abre el
 * formulario en el lugar, con Guardar y Cancelar explícitos.
 */
export default function RulesManager({ initialRules, isAdmin }: RulesManagerProps) {
  const [rules, setRules] = useState(initialRules);
  const [formAbierto, setFormAbierto] = useState(false);
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [asGlobal, setAsGlobal] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editando, setEditando] = useState<string | null>(null);
  /** Regla con el tacho "armado": el primer toque arma, el segundo borra
   *  (mismo gesto que el tacho de Mis recursos, sin `confirm()` del navegador). */
  const [borrarArmado, setBorrarArmado] = useState<string | null>(null);

  // Armado no es para siempre: se desarma solo, con Escape o al tocar afuera.
  useEffect(() => {
    if (!borrarArmado) return;
    function afuera(event: MouseEvent) {
      if (!(event.target as Element | null)?.closest?.('[data-borrar-regla]')) setBorrarArmado(null);
    }
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape') setBorrarArmado(null);
    }
    const timer = window.setTimeout(() => setBorrarArmado(null), 4_000);
    document.addEventListener('click', afuera);
    document.addEventListener('keydown', escape);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('click', afuera);
      document.removeEventListener('keydown', escape);
    };
  }, [borrarArmado]);
  const [borrador, setBorrador] = useState({ title: '', content: '' });

  const mine = rules.filter((rule) => !rule.isGlobal);
  const global = rules.filter((rule) => rule.isGlobal);

  function abrirForm(sugerencia?: { title: string; content: string }) {
    setTitle(sugerencia?.title ?? '');
    setContent(sugerencia?.content ?? '');
    setFormAbierto(true);
    // El foco va al primer campo una vez que el formulario está en pantalla.
    requestAnimationFrame(() => document.getElementById('rule-title')?.focus());
  }

  function cerrarForm() {
    setFormAbierto(false);
    setTitle('');
    setContent('');
    setAsGlobal(false);
    setError(null);
  }

  async function create(event: FormEvent) {
    event.preventDefault();
    setPending(true);
    setError(null);

    const result = await apiRequest<{ rule: Rule }>('/api/rules', 'POST', {
      title,
      content,
      isGlobal: asGlobal,
    });
    setPending(false);

    if (!result.ok) {
      setError(result.error);
      return;
    }

    setRules((current) => [...current, result.data.rule]);
    cerrarForm();
  }

  async function toggle(rule: Rule) {
    const next = !rule.isActive;
    setRules((current) =>
      current.map((item) => (item.id === rule.id ? { ...item, isActive: next } : item)),
    );

    const result = await apiRequest(`/api/rules/${rule.id}`, 'PATCH', { isActive: next });
    if (!result.ok) {
      // Revertimos el optimismo si el servidor dijo que no.
      setRules((current) =>
        current.map((item) => (item.id === rule.id ? { ...item, isActive: rule.isActive } : item)),
      );
      setError(result.error);
    }
  }

  async function remove(rule: Rule) {
    if (borrarArmado !== rule.id) {
      setBorrarArmado(rule.id);
      return;
    }
    setBorrarArmado(null);

    const result = await apiRequest(`/api/rules/${rule.id}`, 'DELETE');
    if (result.ok) setRules((current) => current.filter((item) => item.id !== rule.id));
    else setError(result.error);
  }

  function empezarEdicion(rule: Rule) {
    setEditando(rule.id);
    setBorrador({ title: rule.title, content: rule.content });
    setError(null);
  }

  async function guardarEdicion(event: FormEvent, rule: Rule) {
    event.preventDefault();
    const cambios: Partial<Pick<Rule, 'title' | 'content'>> = {};
    if (borrador.title.trim() !== rule.title) cambios.title = borrador.title.trim();
    if (borrador.content.trim() !== rule.content) cambios.content = borrador.content.trim();
    if (Object.keys(cambios).length === 0) {
      setEditando(null);
      return;
    }

    setPending(true);
    const result = await apiRequest<{ rule: Rule }>(`/api/rules/${rule.id}`, 'PATCH', cambios);
    setPending(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setRules((current) => current.map((item) => (item.id === rule.id ? result.data.rule : item)));
    setEditando(null);
  }

  function renderRule(rule: Rule, editable: boolean) {
    const enEdicion = editando === rule.id;
    const idTitulo = `regla-${rule.id}`;

    return (
      <li
        key={rule.id}
        className={`kodu-card flex flex-col rounded-[14px] p-5 transition-opacity ${
          rule.isActive || enEdicion ? '' : 'opacity-70'
        }`}
      >
        {enEdicion ? (
          <form onSubmit={(event) => void guardarEdicion(event, rule)} className="space-y-3">
            <div>
              <label className="kodu-label" htmlFor={`${idTitulo}-titulo`}>
                Título
              </label>
              <input
                id={`${idTitulo}-titulo`}
                value={borrador.title}
                onChange={(event) => setBorrador((actual) => ({ ...actual, title: event.target.value }))}
                required
                minLength={2}
                maxLength={120}
                className="kodu-input"
              />
            </div>
            <div>
              <label className="kodu-label" htmlFor={`${idTitulo}-contenido`}>
                Directiva para la IA
              </label>
              <textarea
                id={`${idTitulo}-contenido`}
                value={borrador.content}
                onChange={(event) => setBorrador((actual) => ({ ...actual, content: event.target.value }))}
                required
                minLength={5}
                rows={5}
                className="kodu-input resize-y leading-relaxed"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setEditando(null)} className="kodu-btn-ghost">
                Cancelar
              </button>
              <button type="submit" disabled={pending} className="kodu-btn-primary">
                {pending ? 'Guardando…' : 'Guardar'}
              </button>
            </div>
          </form>
        ) : (
          <>
            <div className="flex items-start gap-3">
              <div className="min-w-0 flex-1">
                <h3 id={idTitulo} className="text-base leading-snug font-bold text-ink-900">
                  {rule.title}
                </h3>
                <p className="mt-1 flex flex-wrap items-center gap-2 text-xs">
                  <span
                    className={`rounded-full px-2 py-0.5 font-semibold ${
                      rule.isGlobal ? 'bg-brand-50 text-brand-700' : 'bg-sutil text-ink-700'
                    }`}
                  >
                    {rule.isGlobal ? 'Institucional' : 'Personal'}
                  </span>
                  <span className="text-ink-500">{rule.isActive ? 'Activa' : 'Apagada'}</span>
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={rule.isActive}
                aria-labelledby={idTitulo}
                disabled={!editable}
                title={rule.isActive ? 'Apagar la regla' : 'Prender la regla'}
                onClick={() => void toggle(rule)}
                className="kodu-switch mt-0.5"
              />
            </div>

            <p className="mt-3 text-sm leading-relaxed whitespace-pre-wrap text-ink-700">{rule.content}</p>

            {editable && (
              <div className="mt-auto flex justify-end gap-1 pt-3">
                <button
                  type="button"
                  onClick={() => empezarEdicion(rule)}
                  className="kodu-btn-icono"
                  aria-label={`Editar la regla ${rule.title}`}
                  title="Editar"
                >
                  <IconoLapiz />
                </button>
                <button
                  type="button"
                  data-borrar-regla
                  onClick={() => void remove(rule)}
                  className={
                    borrarArmado === rule.id
                      ? 'flex h-9 shrink-0 items-center gap-1.5 rounded-lg bg-red-600 px-2.5 text-xs font-semibold text-white transition-colors hover:bg-red-700'
                      : 'kodu-btn-icono hover:bg-red-50 hover:text-red-700'
                  }
                  aria-label={
                    borrarArmado === rule.id
                      ? `Confirmar: borrar la regla ${rule.title}`
                      : `Borrar la regla ${rule.title}`
                  }
                  title="Borrar"
                >
                  <IconoTacho />
                  {borrarArmado === rule.id && <span aria-hidden="true">¿Borrar?</span>}
                </button>
              </div>
            )}
          </>
        )}
      </li>
    );
  }

  return (
    <div className="space-y-10">
      {error && !formAbierto && (
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}

      <section aria-labelledby="mis-reglas">
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <h2 id="mis-reglas" className="text-xl font-bold text-ink-900">
            Mis reglas <span className="font-medium text-ink-500">· {mine.length}</span>
          </h2>
          {!formAbierto && mine.length > 0 && (
            <button type="button" onClick={() => abrirForm()} className="kodu-btn-primary ml-auto">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true">
                <path d="M12 5v14M5 12h14" />
              </svg>
              Nueva regla
            </button>
          )}
        </div>

        {formAbierto && (
          <form onSubmit={create} className="kodu-card kodu-elev mb-5 space-y-4 rounded-[14px] p-5 sm:p-6">
            <h3 className="font-display text-lg text-ink-900">Nueva regla</h3>

            <div>
              <label className="kodu-label" htmlFor="rule-title">
                Título
              </label>
              <input
                id="rule-title"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                required
                minLength={2}
                maxLength={120}
                placeholder="Ej.: Paleta accesible para primaria"
                className="kodu-input"
              />
            </div>

            <div>
              <label className="kodu-label" htmlFor="rule-content">
                Directiva para la IA
              </label>
              <textarea
                id="rule-content"
                value={content}
                onChange={(event) => setContent(event.target.value)}
                required
                minLength={5}
                rows={4}
                placeholder="Ej.: Usar siempre colores de alto contraste y tipografía grande, pensando en primer ciclo."
                className="kodu-input resize-y leading-relaxed"
              />
            </div>

            {isAdmin && (
              <label className="flex cursor-pointer items-center gap-2 text-sm text-ink-700">
                <input
                  type="checkbox"
                  checked={asGlobal}
                  onChange={(event) => setAsGlobal(event.target.checked)}
                  className="h-4 w-4 accent-brand-600"
                />
                Crear como regla institucional (se aplica a todos los docentes)
              </label>
            )}

            {error && (
              <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
                {error}
              </p>
            )}

            <div className="flex justify-end gap-2">
              <button type="button" onClick={cerrarForm} className="kodu-btn-ghost">
                Cancelar
              </button>
              <button type="submit" disabled={pending} className="kodu-btn-primary">
                {pending ? 'Guardando…' : 'Agregar regla'}
              </button>
            </div>
          </form>
        )}

        {mine.length === 0 && !formAbierto ? (
          <div className="kodu-card flex flex-wrap items-center gap-6 rounded-[14px] p-6 sm:p-8">
            <span
              className="grid h-16 w-16 shrink-0 place-items-center rounded-2xl bg-brand-50 text-brand-600"
              aria-hidden="true"
            >
              <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M4 6h10M4 12h7M4 18h10" />
                <path d="M18 9c.6 2 1.3 2.7 3.3 3.3-2 .6-2.7 1.3-3.3 3.3-.6-2-1.3-2.7-3.3-3.3 2-.6 2.7-1.3 3.3-3.3z" fill="currentColor" />
              </svg>
            </span>
            <div className="min-w-0 flex-[1_1_20rem]">
              <h3 className="font-display text-xl text-ink-900">Enseñale a Kodu cómo trabajás</h3>
              <p className="mt-1.5 max-w-xl text-[15px] leading-relaxed text-ink-500">
                Tus reglas se suman a cada pedido, en todos tus recursos. Escribí la tuya o arrancá con una idea:
              </p>
              <div className="mt-4 flex flex-wrap gap-2">
                {SUGERENCIAS.map((sugerencia) => (
                  <button
                    key={sugerencia.title}
                    type="button"
                    onClick={() => abrirForm(sugerencia)}
                    className="rounded-full border border-brand-200 bg-brand-50 px-3.5 py-1.5 text-sm font-semibold text-brand-700 transition-colors hover:border-brand-400"
                  >
                    + {sugerencia.title}
                  </button>
                ))}
                <button type="button" onClick={() => abrirForm()} className="kodu-btn-primary rounded-full py-1.5">
                  Escribir la mía
                </button>
              </div>
            </div>
          </div>
        ) : (
          mine.length > 0 && (
            <ul className="grid gap-4 md:grid-cols-2">{mine.map((rule) => renderRule(rule, true))}</ul>
          )
        )}
      </section>

      <section aria-labelledby="reglas-institucionales">
        <h2 id="reglas-institucionales" className="text-xl font-bold text-ink-900">
          Reglas institucionales <span className="font-medium text-ink-500">· {global.length}</span>
        </h2>
        <p className="mt-1 mb-4 max-w-2xl text-sm text-ink-500">
          {isAdmin
            ? 'Las editás vos como administrador; se inyectan en todas las conversaciones de la red.'
            : 'Las define el equipo administrador y se aplican siempre. Las ves para saber con qué criterios trabaja la IA.'}
        </p>
        {isAdmin ? (
          <ul className="grid gap-4 md:grid-cols-2">{global.map((rule) => renderRule(rule, isAdmin))}</ul>
        ) : (
          /* Para el docente quedan plegadas: son instrucciones técnicas para
             la IA ("autoportante", CDN, iframe) que no puede cambiar, y
             abiertas ocupaban más que sus propias reglas. Siguen a un clic,
             para quien quiera saber con qué criterios trabaja Kodu. */
          global.length > 0 && (
            <details className="group" data-reglas-institucionales>
              <summary className="inline-flex cursor-pointer list-none items-center gap-1.5 rounded-lg text-sm font-semibold text-brand-700 hover:underline [&::-webkit-details-marker]:hidden">
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.25"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                  className="transition-transform group-open:rotate-90"
                >
                  <path d="m9 6 6 6-6 6" />
                </svg>
                <span className="group-open:hidden">Ver las {global.length} reglas</span>
                <span className="hidden group-open:inline">Ocultar las reglas</span>
              </summary>
              <ul className="mt-4 grid gap-4 md:grid-cols-2">{global.map((rule) => renderRule(rule, isAdmin))}</ul>
            </details>
          )
        )}
      </section>
    </div>
  );
}
