import { useState, type InputHTMLAttributes } from 'react';

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & { id: string };

/**
 * Un campo de contraseña con "Mostrar/Ocultar". En el celular, tipear a ciegas
 * una contraseña nueva es la forma más fácil de equivocarse. Recibe las mismas
 * props que un `<input>` (menos `type`, que maneja él).
 */
export default function CampoContrasena({ id, className = 'kodu-input', ...props }: Props) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="relative">
      <input {...props} id={id} type={visible ? 'text' : 'password'} className={`${className} pr-20`} />
      <button
        type="button"
        onClick={() => setVisible((antes) => !antes)}
        aria-pressed={visible}
        aria-controls={id}
        className="absolute inset-y-0 right-1.5 my-auto h-8 rounded-md px-2.5 text-xs font-semibold text-ink-500 hover:bg-sutil hover:text-ink-900"
        data-ver-contrasena
      >
        {visible ? 'Ocultar' : 'Mostrar'}
      </button>
    </div>
  );
}
