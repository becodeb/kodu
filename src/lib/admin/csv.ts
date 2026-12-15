/**
 * odd/tasks/ahorro-tokens.md (T4): mismo criterio de escape que
 * `src/pages/api/admin/metricas.csv.ts#celdaCsv` (RFC4180 — comillas cuando
 * el valor trae coma, comilla o salto de línea), factoreado acá porque el
 * export de trazas necesita escapar texto LIBRE del docente (`requestText`),
 * que puede traer cualquiera de los tres a la vez.
 */
/**
 * Un texto que empieza con `=`, `+`, `-`, `@`, tab o retorno, Excel y Google
 * Sheets lo leen como FÓRMULA al abrir el CSV. El texto libre de un docente
 * (su nombre, lo que le pidió a la IA) podría traer
 * `=HYPERLINK("https://…";"Ver")` y ejecutarse en la planilla de la
 * administración. Se le antepone un apóstrofo (lo que recomienda OWASP), que
 * la planilla muestra como texto tal cual. Un número negativo escrito como
 * texto ("-0.5") se deja: no es una fórmula y hay que poder sumarlo.
 */
function neutralizarFormula(texto: string): string {
  if (/^[=+@\t\r]/.test(texto)) return `'${texto}`;
  if (texto.startsWith('-') && !/^-\d+([.,]\d+)?$/.test(texto)) return `'${texto}`;
  return texto;
}

export function csvEscape(valor: string | number | boolean | null | undefined): string {
  if (valor === null || valor === undefined) return '';
  const texto = typeof valor === 'string' ? neutralizarFormula(valor) : String(valor);
  if (/["\n\r,]/.test(texto)) {
    return `"${texto.replace(/"/g, '""')}"`;
  }
  return texto;
}

export function filaCsv(valores: Array<string | number | boolean | null | undefined>): string {
  return valores.map(csvEscape).join(',');
}
