/**
 * La "portada provisoria" de un recurso que todavía no tiene captura
 * (VistaPrevia.astro): una tapa de cuaderno con el título sobre el color de la
 * materia y un dibujo suyo (una parábola, una hélice, una cancha). Así la
 * galería y Mis recursos se leen por color de un vistazo, en vez de llenarse
 * de cajas vacías.
 *
 * Los fondos son plenos y van igual en los dos temas. La tinta blanca da más
 * de 4.5:1 sobre todos ellos; el dibujo es decorativo y va en el tono de al
 * lado.
 */
export interface TonoPortada {
  fondo: string;
  /** Color del dibujo: el mismo tono, más claro. */
  trazo: string;
  /** Contenido de un <svg viewBox="0 0 160 100">, pintado con currentColor. */
  dibujo: string;
}

const linea = 'fill="none" stroke="currentColor" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"';

const DIBUJOS = {
  parabola: `<path d="M70 96h86M112 14v86" fill="none" stroke="currentColor" stroke-width="2"/><path d="M78 6c14 96 54 96 68 0" ${linea}/><circle cx="112" cy="78" r="6" fill="currentColor"/>`,
  comillas: `<path d="M92 84c-14 0-22-9-22-22 0-20 12-36 30-42l4 9c-9 4-14 10-15 17 10 0 18 8 18 18s-6 20-15 20zM138 84c-14 0-22-9-22-22 0-20 12-36 30-42l4 9c-9 4-14 10-15 17 10 0 18 8 18 18s-6 20-15 20z" fill="currentColor"/>`,
  hoja: `<path d="M82 92C70 46 100 12 158 10c4 58-26 90-76 82z" fill="currentColor"/><path d="M74 100C94 70 112 52 138 32" fill="none" stroke="var(--fondo)" stroke-width="4" stroke-linecap="round"/><path d="M104 62l-3-22M104 62l24 4M120 47l-2-16M120 47l18 2" fill="none" stroke="var(--fondo)" stroke-width="3" stroke-linecap="round"/>`,
  celula: `<ellipse cx="118" cy="56" rx="50" ry="42" ${linea}/><circle cx="106" cy="50" r="17" fill="currentColor"/><ellipse cx="142" cy="72" rx="12" ry="6" transform="rotate(-28 142 72)" ${linea}/><circle cx="140" cy="36" r="5" fill="currentColor"/><circle cx="104" cy="82" r="4" fill="currentColor"/>`,
  orbitas: `<ellipse cx="114" cy="52" rx="50" ry="18" ${linea}/><ellipse cx="114" cy="52" rx="50" ry="18" transform="rotate(60 114 52)" ${linea}/><ellipse cx="114" cy="52" rx="50" ry="18" transform="rotate(120 114 52)" ${linea}/><circle cx="114" cy="52" r="8" fill="currentColor"/>`,
  hexagonos: `<path d="M98 8l22 12v26l-22 12-22-12V20zM142 8l22 12v26l-22 12-22-12V20zM120 46l22 12v26l-22 12-22-12V58z" ${linea}/><circle cx="98" cy="8" r="6" fill="currentColor"/><circle cx="120" cy="96" r="6" fill="currentColor"/>`,
  arcos: `<path d="M66 100V56a17 17 0 0 1 34 0v44zM106 100V56a17 17 0 0 1 34 0v44zM146 100V56a17 17 0 0 1 34 0v44zM60 14h110v14H60z" fill="currentColor"/>`,
  relieve: `<path d="M60 96c20-40 34-6 52-34s34-30 58-34M76 104c18-28 30-4 48-28s26-18 46-20M58 72c18-34 30-8 46-32s36-30 66-32M66 44c12-20 24-6 36-22S130 0 150-2" ${linea}/>`,
  globos: `<path d="M74 14h56a10 10 0 0 1 10 10v24a10 10 0 0 1-10 10H96L82 70V58h-8a10 10 0 0 1-10-10V24a10 10 0 0 1 10-10z" fill="currentColor"/><path d="M112 66v6a8 8 0 0 0 8 8h18l12 12V80h4a8 8 0 0 0 8-8V52a8 8 0 0 0-8-8h-4" ${linea}/>`,
  ritmo: `<path d="M72 66V44M86 82V28M100 70V40M114 94V14M128 74V36M142 86V24M156 64V46" fill="none" stroke="currentColor" stroke-width="8" stroke-linecap="round"/>`,
  cancha: `<path d="M68 12h110v78H68zM118 12v78M68 34h16v34H68z" ${linea}/><circle cx="118" cy="51" r="15" ${linea}/>`,
  circuito: `<path d="M94 32h40v40H94zM104 32V12M124 32V12M104 72v24M124 72v24M94 42H70M94 62H78M134 42h30M134 62h18" ${linea}/><circle cx="114" cy="52" r="7" fill="currentColor"/>`,
  chispa: `<path d="M116 4c7 30 17 40 46 48-29 8-39 18-46 48-7-30-17-40-46-48 29-8 39-18 46-48z" fill="currentColor"/>`,
} as const;

const TONOS: Record<string, TonoPortada> = {
  Matemática: { fondo: '#3b2ce7', trazo: '#7d72ff', dibujo: DIBUJOS.parabola },
  'Lengua y Literatura': { fondo: '#b3420f', trazo: '#e8763f', dibujo: DIBUJOS.comillas },
  'Ciencias naturales': { fondo: '#10693f', trazo: '#3da56f', dibujo: DIBUJOS.hoja },
  'Ciencias sociales': { fondo: '#85530a', trazo: '#c98b2c', dibujo: DIBUJOS.arcos },
  Física: { fondo: '#0f4c9c', trazo: '#4a8be0', dibujo: DIBUJOS.orbitas },
  Química: { fondo: '#6a26ad', trazo: '#a468e0', dibujo: DIBUJOS.hexagonos },
  Biología: { fondo: '#0c6660', trazo: '#3ba79d', dibujo: DIBUJOS.celula },
  Historia: { fondo: '#8c3218', trazo: '#cb6a48', dibujo: DIBUJOS.arcos },
  Geografía: { fondo: '#0b6278', trazo: '#3a9db5', dibujo: DIBUJOS.relieve },
  Inglés: { fondo: '#ad1d4e', trazo: '#e4638e', dibujo: DIBUJOS.globos },
  'Arte y Música': { fondo: '#97216f', trazo: '#d562ad', dibujo: DIBUJOS.ritmo },
  'Educación física': { fondo: '#a63a12', trazo: '#e07a4c', dibujo: DIBUJOS.cancha },
  Tecnología: { fondo: '#33475f', trazo: '#6f8aa8', dibujo: DIBUJOS.circuito },
};

const SIN_MATERIA = Object.values(TONOS);

/**
 * El tono de la tapa: el de la materia si tiene una conocida; si no, uno fijo
 * derivado del título (el mismo recurso cae siempre en el mismo tono), con la
 * chispa de Kodu en vez del dibujo de una materia que no eligió.
 */
export function tonoDePortada(materia: string | null | undefined, titulo: string): TonoPortada {
  if (materia && TONOS[materia]) return TONOS[materia];
  let hash = 0;
  for (const caracter of titulo) hash = (hash * 31 + caracter.codePointAt(0)!) >>> 0;
  return { ...SIN_MATERIA[hash % SIN_MATERIA.length]!, dibujo: DIBUJOS.chispa };
}
