/**
 * Minúsculas y sin acentos, para comparar lo que se tipea en un buscador con
 * títulos y nombres: "celula" encuentra "La célula animal" y "Lucía" se
 * encuentra escribiendo "lucia" (y al revés). Sirve igual en el servidor y en
 * los scripts del navegador.
 */
export function normalizarBusqueda(texto: string): string {
  return texto.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
}

/** Une varias partes (las vacías se saltean) en un solo texto ya normalizado. */
export function textoBuscable(...partes: (string | null | undefined)[]): string {
  return normalizarBusqueda(partes.filter(Boolean).join(' '));
}
