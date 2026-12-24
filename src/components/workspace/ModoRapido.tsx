interface ModoRapidoProps {
  activo: boolean;
  onChange: (activo: boolean) => void;
}

/**
 * Nov 2026: el docente ya no elige motor de IA. Elige si quiere el modo
 * rápido (Haiku, más veloz y un poco menos prolijo) o el normal, en el que
 * Kodu decide el motor (ver src/lib/billing/cuenta-gratuita.ts y el modo de
 * generación de /admin/generacion).
 */
export default function ModoRapido(props: ModoRapidoProps) {
  const ayuda = props.activo
    ? 'Responde más rápido, pero el resultado puede salir un poco menos prolijo.'
    : 'Apagado: Kodu elige el motor que mejor resultado da. Prendido: responde más rápido, un poco menos prolijo.';

  return (
    <span className="flex items-center gap-2" title={ayuda}>
      <button
        type="button"
        role="switch"
        aria-checked={props.activo}
        aria-labelledby="modo-rapido-etiqueta"
        aria-describedby="modo-rapido-ayuda"
        onClick={() => props.onChange(!props.activo)}
        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
          props.activo ? 'bg-brand-600' : 'bg-ink-500/45'
        }`}
      >
        <span
          aria-hidden="true"
          className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${
            props.activo ? 'translate-x-4.5' : 'translate-x-0.5'
          }`}
        />
      </button>
      <span
        id="modo-rapido-etiqueta"
        onClick={() => props.onChange(!props.activo)}
        className="cursor-pointer text-[13px] font-medium whitespace-nowrap text-ink-700"
      >
        Modo rápido
      </span>
      <span id="modo-rapido-ayuda" className="sr-only">
        {ayuda}
      </span>
    </span>
  );
}
