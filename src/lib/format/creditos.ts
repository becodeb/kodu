/**
 * Créditos con separador de miles a la argentina ("2.500", no "2500"), en
 * todas las pantallas que muestran saldos, topes o movimientos.
 */
const formateador = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 0 });

export function formatearCreditos(creditos: number): string {
  return formateador.format(creditos);
}
