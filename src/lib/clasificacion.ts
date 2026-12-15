/**
 * Materias y niveles con los que se clasifica un recurso (y se filtra la
 * galería). Lista cerrada a propósito: con texto libre, "Mate", "Matemática"
 * y "matemáticas" serían tres filtros distintos.
 */
export const MATERIAS = [
  'Matemática',
  'Lengua y Literatura',
  'Ciencias naturales',
  'Ciencias sociales',
  'Física',
  'Química',
  'Biología',
  'Historia',
  'Geografía',
  'Inglés',
  'Arte y Música',
  'Educación física',
  'Tecnología',
  'Otra',
] as const;

export const NIVELES = ['Inicial', 'Primaria', 'Secundaria', 'Superior'] as const;

export type Materia = (typeof MATERIAS)[number];
export type Nivel = (typeof NIVELES)[number];

export const esMateria = (valor: unknown): valor is Materia =>
  typeof valor === 'string' && (MATERIAS as readonly string[]).includes(valor);

export const esNivel = (valor: unknown): valor is Nivel =>
  typeof valor === 'string' && (NIVELES as readonly string[]).includes(valor);
