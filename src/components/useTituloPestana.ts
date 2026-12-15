import { useEffect, useRef, useState } from 'react';

/**
 * El título de la pestaña acompaña lo que hace la IA (editor y Taller de ideas):
 *
 * - `base` es el título de siempre ("<recurso> · Kodu"); `null` deja el que
 *   armó el servidor al cargar la página.
 * - Mientras la IA trabaja: "Generando… · <base>".
 * - Si el turno termina con la pestaña de fondo (el docente se fue a otra
 *   mientras esperaba): "✓ Listo · …" o "Hubo un problema · …", hasta que
 *   vuelve a la pestaña. Así se entera sin tener que ir a mirar.
 */
export function useTituloPestana(base: string | null, generando: boolean, error: string | null): void {
  const delServidor = useRef<string | null>(null);
  const [aviso, setAviso] = useState<'listo' | 'problema' | null>(null);
  const generabaAntes = useRef(generando);

  useEffect(() => {
    const termino = generabaAntes.current && !generando;
    generabaAntes.current = generando;
    if (termino && document.hidden) setAviso(error ? 'problema' : 'listo');
    if (generando) setAviso(null);
  }, [generando, error]);

  useEffect(() => {
    if (!aviso) return;
    function alVolver() {
      if (!document.hidden) setAviso(null);
    }
    document.addEventListener('visibilitychange', alVolver);
    return () => document.removeEventListener('visibilitychange', alVolver);
  }, [aviso]);

  useEffect(() => {
    delServidor.current ??= document.title;
    const titulo = base ?? delServidor.current;
    document.title = generando
      ? `Generando… · ${titulo}`
      : aviso === 'listo'
        ? `✓ Listo · ${titulo}`
        : aviso === 'problema'
          ? `Hubo un problema · ${titulo}`
          : titulo;
  }, [base, generando, aviso]);
}
