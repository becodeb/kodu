/**
 * Vista previa al compartir un recurso: cuando un docente pega el enlace
 * `/p/:slug` en WhatsApp, un mail o el aula virtual, la tarjeta que se arma
 * sale de estas etiquetas. El HTML del recurso lo escribe la IA y casi nunca
 * las trae, así que la tarjeta quedaba sin imagen y con un título genérico.
 *
 * Se insertan justo después de `<head…>` (o de `<html…>`, o al principio),
 * igual que `asegurarViewport`. Si el recurso ya trae su propio `og:title`,
 * no se toca nada: no pisamos una decisión del docente.
 */

export interface DatosParaCompartir {
  titulo: string;
  descripcion?: string | null;
  /** URL absoluta de la portada, o de la imagen genérica de Kodu. */
  imagen: string;
  /** URL absoluta del enlace público. */
  url: string;
}

function escaparAtributo(valor: string): string {
  return valor.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function etiquetasParaCompartir(datos: DatosParaCompartir): string {
  const descripcion = (datos.descripcion ?? '').trim() || 'Un recurso interactivo hecho con Kodu.';
  const pares: [string, string][] = [
    ['og:title', datos.titulo],
    ['og:description', descripcion],
    ['og:image', datos.imagen],
    ['og:url', datos.url],
    ['og:type', 'website'],
    ['og:site_name', 'Kodu'],
  ];
  return [
    ...pares.map(([propiedad, valor]) => `<meta property="${propiedad}" content="${escaparAtributo(valor)}">`),
    '<meta name="twitter:card" content="summary_large_image">',
  ].join('\n');
}

export function agregarMetaParaCompartir(html: string, datos: DatosParaCompartir): string {
  if (/<meta[^>]+property=["']og:title["']/i.test(html)) return html;
  const etiquetas = etiquetasParaCompartir(datos);

  for (const patron of [/<head[^>]*>/i, /<html[^>]*>/i]) {
    const match = patron.exec(html);
    if (match) {
      const hasta = match.index + match[0].length;
      return html.slice(0, hasta) + '\n' + etiquetas + html.slice(hasta);
    }
  }
  return etiquetas + '\n' + html;
}
