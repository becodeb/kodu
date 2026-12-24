/**
 * Vocabulario de lo que Kodu mide sobre cómo se usa. Isomórfico y sin
 * dependencias: lo importan el servidor (`registrar.ts`) y el navegador
 * (`src/lib/client/medir.ts`).
 *
 * Sólo se mide lo que la base NO sabe ya. Crear, ajustar, deshacer, corregir,
 * poner caritas o sumar reglas deja su propia fila en otra tabla, y el informe
 * (`src/lib/admin/comportamiento.ts`) la lee de ahí: así también cubre lo que
 * pasó antes de que existiera esta medición.
 */

/** Los que manda el navegador: cosas del editor que no pasan por el servidor. */
export const EVENTOS_DEL_NAVEGADOR = [
  'compartir_abierto',
  'enlace_copiado',
  'enlace_compartido',
  'qr_abierto',
  'whatsapp',
  'codigo_insertar',
  'pestana_codigo',
  /** Cerró o dejó el editor con la IA todavía trabajando. */
  'salio_esperando',
  /** Pidió que le avisen cuando termine de crearse. */
  'aviso_pedido',
  /** Los botones de "¿Cómo seguimos?", apenas se crea un recurso. */
  'siguiente_clase',
  'siguiente_ajuste',
  /** Creó desde la pregunta "¿Qué tema vas a dar?" de Mis recursos. */
  'inicio_rapido',
] as const;

export type EventoDelNavegador = (typeof EVENTOS_DEL_NAVEGADOR)[number];

/** Páginas: se registra que se abrieron, con o sin sesión. */
export type EventoDePagina =
  | 'pagina_portada'
  | 'pagina_precios'
  | 'pagina_galeria'
  | 'pagina_registro'
  | 'pagina_ingreso'
  | 'pagina_recursos'
  | 'pagina_taller'
  | 'pagina_reglas'
  | 'pagina_plan'
  | 'pagina_cuenta'
  | 'editor_abierto';

export type EventoDelServidor =
  | 'recurso_copiado'
  | 'recurso_borrado'
  | 'recurso_publicado'
  | 'recurso_despublicado'
  | 'recurso_abierto'
  | 'recurso_descargado'
  | 'modo_rapido'
  /** Kodu le dijo que no: sin créditos, licencia vencida, mensaje muy largo, IA caída… */
  | 'bloqueado';

export type Evento = EventoDelNavegador | EventoDePagina | EventoDelServidor;

const PAGINAS: Record<string, EventoDePagina> = {
  '/': 'pagina_portada',
  '/precios': 'pagina_precios',
  '/gallery': 'pagina_galeria',
  '/register': 'pagina_registro',
  '/login': 'pagina_ingreso',
  '/app': 'pagina_recursos',
  '/app/taller': 'pagina_taller',
  '/app/rules': 'pagina_reglas',
  '/app/plan': 'pagina_plan',
  '/app/cuenta': 'pagina_cuenta',
};

const ID = '([0-9a-f-]{36})';
const EDITOR = new RegExp(`^/app/project/${ID}$`);
const COPIAR = new RegExp(`^/api/projects/${ID}/duplicate$`);
const RECURSO = new RegExp(`^/api/projects/${ID}$`);

/** Dónde un rechazo significa "quiso y Kodu no lo dejó". */
const PUNTOS_DE_BLOQUEO: Array<[RegExp, string]> = [
  [/^\/api\/projects$/, 'crear'],
  [/^\/api\/chat\/stream$/, 'pedido'],
  [/^\/api\/taller$/, 'taller'],
  [/^\/api\/taller\/[^/]+\/turno$/, 'taller'],
  [/^\/api\/uploads$/, 'adjunto'],
];

function sinBarraFinal(ruta: string): string {
  return ruta.length > 1 && ruta.endsWith('/') ? ruta.slice(0, -1) : ruta;
}

export function eventoDePagina(ruta: string): { evento: EventoDePagina; projectId: string | null } | null {
  const limpia = sinBarraFinal(ruta);
  const pagina = PAGINAS[limpia];
  if (pagina) return { evento: pagina, projectId: null };
  const editor = EDITOR.exec(limpia);
  return editor ? { evento: 'editor_abierto', projectId: editor[1]! } : null;
}

export function eventoDeAccion(metodo: string, ruta: string): { evento: EventoDelServidor; projectId: string } | null {
  if (metodo === 'POST') {
    const copia = COPIAR.exec(ruta);
    if (copia) return { evento: 'recurso_copiado', projectId: copia[1]! };
  }
  if (metodo === 'DELETE') {
    const borrado = RECURSO.exec(ruta);
    if (borrado) return { evento: 'recurso_borrado', projectId: borrado[1]! };
  }
  return null;
}

export function puntoDeBloqueo(metodo: string, ruta: string): string | null {
  if (metodo !== 'POST') return null;
  return PUNTOS_DE_BLOQUEO.find(([patron]) => patron.test(ruta))?.[1] ?? null;
}
