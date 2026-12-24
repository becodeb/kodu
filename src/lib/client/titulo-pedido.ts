export const TITULO_SIN_NOMBRE = 'Nuevo Recurso';
const LARGO_MAXIMO = 60;

/**
 * Un título provisorio a partir de lo que pidió el docente. Antes se preguntaba
 * en un cuadro aparte antes de crear nada; ahora sale del pedido y se cambia
 * cuando quiera, abajo del recurso.
 */
export function tituloDesdePedido(pedido: string): string {
  const frase = pedido.trim().split(/\n|(?<=[.!?])\s/)[0]!.replace(/[.:;,\s]+$/, '').replace(/\s+/g, ' ');
  if (!frase) return TITULO_SIN_NOMBRE;

  let titulo = frase;
  if (frase.length > LARGO_MAXIMO) {
    const corte = frase.lastIndexOf(' ', LARGO_MAXIMO - 1);
    titulo = `${frase.slice(0, corte > 20 ? corte : LARGO_MAXIMO - 1).replace(/[,;:\s]+$/, '')}…`;
  }
  return titulo.charAt(0).toLocaleUpperCase('es-AR') + titulo.slice(1);
}
