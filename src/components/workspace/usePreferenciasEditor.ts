import { useCallback, useEffect, useState } from 'react';
import { ANCHO_CHAT_INICIAL, guardarAnchoChat, leerAnchoChat } from '../../lib/client/ancho-chat.ts';

const CLAVE_MODO_RAPIDO = 'kodu:modo-rapido';

/**
 * Preferencias del editor que son de ESTE navegador (no del proyecto): el
 * ancho del chat (DivisorChat) y el modo rápido (Haiku).
 *
 * Las dos arrancan en su valor por defecto y recién al montar leen lo
 * guardado: el HTML del servidor no conoce el localStorage del docente, y
 * leerlo durante el render desalinearía la hidratación.
 */
export function usePreferenciasEditor() {
  const [anchoChat, setAnchoChat] = useState(ANCHO_CHAT_INICIAL);
  const [rapido, setRapido] = useState(false);

  useEffect(() => {
    setAnchoChat(leerAnchoChat());
    try {
      if (window.localStorage.getItem(CLAVE_MODO_RAPIDO) === '1') setRapido(true);
    } catch {
      // Sin almacenamiento: arranca en modo normal.
    }
  }, []);

  const cambiarAnchoChat = useCallback((ancho: number) => {
    setAnchoChat(ancho);
    guardarAnchoChat(ancho);
  }, []);

  const cambiarRapido = useCallback((valor: boolean) => {
    setRapido(valor);
    try {
      window.localStorage.setItem(CLAVE_MODO_RAPIDO, valor ? '1' : '0');
    } catch {
      // Sin almacenamiento (navegación privada): vale sólo para esta sesión.
    }
  }, []);

  return { anchoChat, cambiarAnchoChat, rapido, cambiarRapido };
}
