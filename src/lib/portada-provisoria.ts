/**
 * Dic 2026: la "portada provisoria" de un recurso que todavía no tiene
 * captura (VistaPrevia.astro). Antes era un bloque gris con "Sin captura";
 * ahora es una tapa con el título sobre un tono de la materia, así la
 * galería y Mis recursos no se llenan de cajas vacías.
 *
 * Los tonos son claros a propósito: van sobre el "papel" blanco del marco,
 * que es blanco también en modo oscuro (ver VistaPrevia.astro).
 */
export interface TonoPortada {
  fondo: string;
  tinta: string;
}

const TONOS: Record<string, TonoPortada> = {
  Matemática: { fondo: '#EEF0FF', tinta: '#3B2CE7' },
  'Lengua y Literatura': { fondo: '#FFF1E6', tinta: '#9A4A0B' },
  'Ciencias naturales': { fondo: '#E9F7EF', tinta: '#1D6E45' },
  'Ciencias sociales': { fondo: '#FFF5D9', tinta: '#7A5600' },
  Física: { fondo: '#E6F2FF', tinta: '#0B56A3' },
  Química: { fondo: '#F3EAFF', tinta: '#6E28B0' },
  Biología: { fondo: '#E6F7EE', tinta: '#17704B' },
  Historia: { fondo: '#FBEDE4', tinta: '#8F3E16' },
  Geografía: { fondo: '#E4F5F5', tinta: '#0E6464' },
  Inglés: { fondo: '#FDE8EF', tinta: '#A3204F' },
  'Arte y Música': { fondo: '#FFE9F6', tinta: '#95206F' },
  'Educación física': { fondo: '#FFECE4', tinta: '#A23615' },
  Tecnología: { fondo: '#EAF0F6', tinta: '#2F4A66' },
};

const SIN_MATERIA = Object.values(TONOS);

/**
 * El tono de la tapa: el de la materia si tiene una conocida; si no, uno fijo
 * derivado del título (el mismo recurso cae siempre en el mismo tono).
 */
export function tonoDePortada(materia: string | null | undefined, titulo: string): TonoPortada {
  if (materia && TONOS[materia]) return TONOS[materia];
  let hash = 0;
  for (const caracter of titulo) hash = (hash * 31 + caracter.codePointAt(0)!) >>> 0;
  return SIN_MATERIA[hash % SIN_MATERIA.length]!;
}
