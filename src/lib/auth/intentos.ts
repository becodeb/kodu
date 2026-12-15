/**
 * Freno a quien prueba contraseñas: después de `MAX_FALLOS` intentos fallidos
 * con el mismo email dentro de `VENTANA_MS`, el login de ese email responde
 * 429 hasta que el fallo más viejo de la ventana vence.
 *
 * Vive en memoria a propósito: Kodu corre en un solo proceso de Node, y un
 * reinicio que borra la cuenta sólo le regala unos intentos más a alguien que
 * igual tendría que adivinar. Se cuenta por email (no por IP) porque detrás
 * del proxy la IP es fácil de falsear y lo que se protege es la cuenta.
 *
 * Que alguien ajeno pueda frenar el login de un docente durante unos minutos
 * es el precio conocido de este esquema; el mensaje le ofrece recuperar la
 * contraseña, que no pasa por acá.
 */

export const MAX_FALLOS = 8;
export const VENTANA_MS = 15 * 60_000;
/** Tope de emails guardados: pasado esto se limpian los que ya vencieron. */
const TOPE_ENTRADAS = 5_000;

const fallos = new Map<string, number[]>();

function vigentes(email: string, ahora: number): number[] {
  const lista = (fallos.get(email) ?? []).filter((t) => ahora - t < VENTANA_MS);
  if (lista.length === 0) fallos.delete(email);
  else fallos.set(email, lista);
  return lista;
}

/** Minutos que faltan para poder volver a probar, o `null` si puede probar ya. */
export function minutosDeEspera(email: string, ahora = Date.now()): number | null {
  const lista = vigentes(email, ahora);
  if (lista.length < MAX_FALLOS) return null;
  const libre = lista[lista.length - MAX_FALLOS] + VENTANA_MS;
  return Math.max(1, Math.ceil((libre - ahora) / 60_000));
}

export function registrarFallo(email: string, ahora = Date.now()): void {
  if (fallos.size > TOPE_ENTRADAS) {
    for (const clave of [...fallos.keys()]) vigentes(clave, ahora);
  }
  fallos.set(email, [...vigentes(email, ahora), ahora]);
}

/** Entró bien: los fallos anteriores ya no cuentan. */
export function olvidarFallos(email: string): void {
  fallos.delete(email);
}
