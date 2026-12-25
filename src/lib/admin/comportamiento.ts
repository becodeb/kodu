import type { Prisma } from '../../generated/prisma/client.ts';
import { prisma } from '../db.ts';
import { normalizarTexto } from '../feedback/clasificador.ts';
import { mediana } from './uso.ts';
import { DEFAULT_HTML } from '../ai/versiones.ts';

/**
 * Cómo usan Kodu los docentes: dónde se traban, qué no usan, qué le corrigen a
 * la IA y qué pasa con los recursos. Lo muestran `/admin/comportamiento` y
 * `GET /api/stats/comportamiento.json`.
 *
 * `cargarDatos` lee la base y `armarInforme` es pura (se prueba con fixtures en
 * `e2e/unidad-comportamiento.ts`). Siempre quedan afuera la demo, los
 * administradores, las cuentas borradas y las del equipo.
 *
 * Dos fuentes con historias distintas: lo que ya dejaba rastro en otras tablas
 * vale desde siempre; lo que sale de `UsageEvent` recién se mide desde el
 * primer evento guardado. El informe nunca dice "nadie lo usa" de algo que se
 * mide hace menos de una semana.
 */

export const RANGOS_COMPORTAMIENTO = [7, 30, 90, 0] as const;
/** Días hacia atrás; `0` = desde siempre. */
export type RangoComportamiento = (typeof RANGOS_COMPORTAMIENTO)[number];

export function parsearRangoComportamiento(valor: string | null): RangoComportamiento {
  const rango = RANGOS_COMPORTAMIENTO.find((opcion) => String(opcion) === valor);
  return rango ?? 90;
}

const DIA_MS = 24 * 60 * 60 * 1000;
/** Con menos casos que esto un porcentaje no dice nada: no se sacan conclusiones. */
export const MUESTRA_MINIMA = 5;
const DIAS_PARA_DECIR_NADIE = 7;
/** Recién creada, una cuenta todavía puede estar por arrancar. */
const GRACIA_CUENTA_NUEVA_MS = DIA_MS;

export interface DatosComportamiento {
  usuarios: Array<{ id: string; nombre: string; createdAt: Date }>;
  proyectos: Array<{ id: string; userId: string; createdAt: Date; isInGallery: boolean; visitas: number; vacio: boolean }>;
  /** Un turno = un pedido del docente a la IA (sin correcciones ni verificaciones automáticas). */
  turnos: Array<{
    userId: string;
    projectId: string | null;
    createdAt: Date;
    esAjuste: boolean;
    fallo: boolean;
    duracionMs: number | null;
    pedido: string;
    deshecho: boolean;
    defecto: boolean;
    codigoEditado: boolean;
  }>;
  /** Todo consumo de IA, incluso el anterior a que existieran las trazas. */
  usosIa: Array<{ userId: string; createdAt: Date }>;
  ideas: Array<{ userId: string; createdAt: Date }>;
  reglas: Array<{ userId: string; createdAt: Date }>;
  adjuntos: Array<{ userId: string; createdAt: Date }>;
  eventos: Array<{ nombre: string; userId: string | null; projectId: string | null; detalle: string | null; createdAt: Date }>;
  /** Aperturas sin sesión, ya contadas por página. */
  anonimas: Record<string, number>;
  /** Primer evento guardado: desde cuándo se mide lo que sale de `UsageEvent`. */
  midiendoDesde: Date | null;
}

export interface PasoEmbudo {
  nombre: string;
  docentes: number;
  /** Sobre las cuentas creadas en el período. */
  porcentaje: number | null;
}

export interface FilaFuncion {
  nombre: string;
  docentes: number;
  usos: number;
  porcentaje: number | null;
  estado: 'usada' | 'sin_uso' | 'midiendo';
}

export interface Hallazgo {
  titulo: string;
  sugerencia: string;
}

export interface InformeComportamiento {
  rango: RangoComportamiento;
  midiendoDesde: string | null;
  docentesTotal: number;
  docentesActivos: number;
  visitantes: { portada: number; precios: number; registro: number; cuentasNuevas: number };
  embudo: PasoEmbudo[];
  sinHacerNada: { total: number; volvieron: number; bloqueadas: number };
  funciones: FilaFuncion[];
  correcciones: {
    turnos: number;
    recursos: number;
    recursosAjustados: number;
    medianaAjustes: number | null;
    seQuejaron: number;
    deshechos: number;
    codigoAMano: number;
    fallidos: number;
    temas: Array<{ nombre: string; pedidos: number; porcentaje: number }>;
  };
  /** `segundosTipicos` = mediana de lo que tarda en crearse un recurso. */
  espera: { segundosTipicos: number | null; creaciones: number; seFueron: number };
  recursos: { creados: number; vacios: number; terminados: number; guardados: number; conVisitas: number; visitas: number };
  bloqueos: Array<{ motivo: string; docentes: number; veces: number }>;
  hallazgos: Hallazgo[];
}

/** Con nombres: sólo para la pantalla de administración, nunca para el endpoint con token. */
export interface CuentaQuieta {
  id: string;
  nombre: string;
  dias: number;
  volvio: boolean;
  bloqueada: boolean;
}

const ESPERA_LARGA_S = 120;

/** "45 segundos", "4 min 11 s". */
export function textoEspera(segundos: number): string {
  if (segundos < 60) return `${segundos} segundos`;
  const resto = segundos % 60;
  return `${Math.floor(segundos / 60)} min${resto > 0 ? ` ${resto} s` : ''}`;
}

function porcentaje(parte: number, total: number): number | null {
  return total === 0 ? null : Math.round((parte / total) * 100);
}

const formatoDia = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' });
function dia(fecha: Date): string {
  return formatoDia.format(fecha);
}

/**
 * De qué se tratan los ajustes, por palabras clave. Es una aproximación para
 * ver dónde mirar, no una clasificación exacta: un pedido puede caer en más de
 * un tema, y lo que no matchea ninguno va a "Otros cambios".
 */
const TEMAS: Array<[string, RegExp]> = [
  ['Algo no funciona', /no funciona|no anda|error|arregla|se rompi|no hace nada|no aparece|sigue igual|no sirve|esta roto|esta mal|\bbug/],
  ['Colores y diseño', /color|fondo|diseno|estetic|lindo|fuente|tipografia|letra|estilo|imagen|dibujo|icono|emoji/],
  ['Tamaño y ubicación', /mas grande|mas chic|agrand|achic|tamano|centr[ae]|margen|espacio|no entra|se corta|se superpone|tapa|\bmov(e|er|elo)\b/],
  ['Celular', /celular|telefono|movil|tablet|pantalla chica/],
  ['Textos y contenido', /texto|palabra|consigna|titulo|pregunta|respuesta|explicacion|ortografia|contenido|ejemplo|traduc/],
  ['Dificultad y nivel', /dificil|facil|nivel|grado|simple|complej|edad/],
  ['Juego y puntaje', /punto|puntaje|tiempo|reloj|vidas|juego|ganar|perder|intento|sonido|animacion/],
];

export function temasDelPedido(pedido: string): string[] {
  const texto = normalizarTexto(pedido);
  const temas = TEMAS.filter(([, patron]) => patron.test(texto)).map(([nombre]) => nombre);
  return temas.length > 0 ? temas : ['Otros cambios'];
}

const DONDE: Record<string, string> = {
  inicio: 'Entró y no podía crear',
  crear: 'Quiso crear un recurso',
  pedido: 'Le pidió algo a la IA',
  taller: 'Usó el Taller de ideas',
  adjunto: 'Subió un archivo',
};
const PORQUE: Record<string, string> = {
  no_credits: 'sin créditos',
  override_false: 'cuenta sin permiso para la IA',
  org_archived: 'institución dada de baja',
  license_missing: 'institución sin licencia',
  '413': 'demasiado largo o pesado',
  '422': 'dato inválido',
  '429': 'llegó al tope de uso',
  '503': 'la IA no estaba disponible',
};

export function motivoLegible(detalle: string | null): string {
  const [donde = '', codigo = ''] = (detalle ?? '').split(':');
  const porque = PORQUE[codigo] ?? (codigo.startsWith('license_') ? 'licencia de la institución vencida o sin pagar' : `error ${codigo}`);
  return `${DONDE[donde] ?? donde}: ${porque}`;
}

const EVENTOS_DE_LLEVAR_AL_AULA = new Set([
  'enlace_copiado',
  'enlace_compartido',
  'qr_abierto',
  'whatsapp',
  'codigo_insertar',
  'recurso_abierto',
  'recurso_descargado',
]);

export function armarInforme(
  datos: DatosComportamiento,
  rango: RangoComportamiento,
  ahora: Date = new Date(),
): { informe: InformeComportamiento; cuentasQuietas: CuentaQuieta[] } {
  const desde = rango === 0 ? 0 : ahora.getTime() - rango * DIA_MS;
  const enRango = (fila: { createdAt: Date }) => fila.createdAt.getTime() >= desde;

  // ── Qué hizo cada docente, desde siempre ──
  const diasActivos = new Map<string, Set<string>>();
  const marcarDia = (userId: string, fecha: Date) => {
    const dias = diasActivos.get(userId) ?? new Set<string>();
    dias.add(dia(fecha));
    diasActivos.set(userId, dias);
  };
  const crearon = new Set<string>();
  const usaronIa = new Set<string>();
  const llevaron = new Set<string>();
  const conIdeas = new Set(datos.ideas.map((idea) => idea.userId));
  const bloqueados = new Set<string>();
  const proyectosUsados = new Set<string>();

  for (const proyecto of datos.proyectos) {
    crearon.add(proyecto.userId);
    marcarDia(proyecto.userId, proyecto.createdAt);
    if (proyecto.visitas > 0 || proyecto.isInGallery) {
      llevaron.add(proyecto.userId);
      proyectosUsados.add(proyecto.id);
    }
  }
  for (const uso of datos.usosIa) {
    usaronIa.add(uso.userId);
    marcarDia(uso.userId, uso.createdAt);
  }
  for (const evento of datos.eventos) {
    if (!evento.userId) continue;
    marcarDia(evento.userId, evento.createdAt);
    if (evento.nombre === 'recurso_borrado') crearon.add(evento.userId);
    if (evento.nombre === 'bloqueado') bloqueados.add(evento.userId);
    if (EVENTOS_DE_LLEVAR_AL_AULA.has(evento.nombre)) {
      llevaron.add(evento.userId);
      if (evento.projectId) proyectosUsados.add(evento.projectId);
    }
  }

  // ── Embudo: las cuentas creadas en el período, paso a paso ──
  const nuevas = datos.usuarios.filter(enRango);
  const volvio = (id: string) => (diasActivos.get(id)?.size ?? 0) > 1;
  const pasos: Array<[string, (id: string) => boolean]> = [
    ['Creó su cuenta', () => true],
    ['Creó un recurso', (id) => crearon.has(id)],
    ['Le pidió algo a la IA', (id) => usaronIa.has(id)],
    ['Lo compartió, publicó o abrió para la clase', (id) => llevaron.has(id)],
    ['Volvió otro día', volvio],
  ];
  let quedan = nuevas.map((usuario) => usuario.id);
  const embudo: PasoEmbudo[] = pasos.map(([nombre, cumple]) => {
    quedan = quedan.filter(cumple);
    return { nombre, docentes: quedan.length, porcentaje: porcentaje(quedan.length, nuevas.length) };
  });

  const cuentasQuietas: CuentaQuieta[] = nuevas
    .filter((usuario) => ahora.getTime() - usuario.createdAt.getTime() >= GRACIA_CUENTA_NUEVA_MS)
    .filter((usuario) => !crearon.has(usuario.id) && !usaronIa.has(usuario.id) && !conIdeas.has(usuario.id))
    .map((usuario) => ({
      id: usuario.id,
      nombre: usuario.nombre,
      dias: Math.floor((ahora.getTime() - usuario.createdAt.getTime()) / DIA_MS),
      volvio: [...(diasActivos.get(usuario.id) ?? [])].some((fecha) => fecha > dia(usuario.createdAt)),
      bloqueada: bloqueados.has(usuario.id),
    }))
    .sort((a, b) => a.dias - b.dias);

  // ── Qué se usa y qué no ──
  const proyectos = datos.proyectos.filter(enRango);
  const turnos = datos.turnos.filter(enRango);
  const eventos = datos.eventos.filter(enRango);
  const usosIa = datos.usosIa.filter(enRango);
  const activos = new Set([...proyectos, ...usosIa, ...eventos].flatMap((fila) => (fila.userId ? [fila.userId] : [])));
  const diasMidiendo = datos.midiendoDesde ? (ahora.getTime() - datos.midiendoDesde.getTime()) / DIA_MS : 0;

  const deTabla = (nombre: string, filas: Array<{ userId: string }>) => ({ nombre, filas, medido: true });
  const deEvento = (nombre: string, ...nombres: string[]) => ({
    nombre,
    filas: eventos.flatMap((evento) => (evento.userId && nombres.includes(evento.nombre) ? [{ userId: evento.userId }] : [])),
    medido: diasMidiendo >= DIAS_PARA_DECIR_NADIE,
  });
  const funciones: FilaFuncion[] = [
    deTabla('Crear un recurso', proyectos),
    deTabla('Pedirle cambios a la IA', turnos.filter((turno) => turno.esAjuste)),
    deTabla('Taller de ideas', datos.ideas.filter(enRango)),
    deTabla('Adjuntar archivos', datos.adjuntos.filter(enRango)),
    deTabla('Reglas propias de la IA', datos.reglas.filter(enRango)),
    deTabla('Deshacer un cambio', turnos.filter((turno) => turno.deshecho)),
    deTabla('Editar el código a mano', turnos.filter((turno) => turno.codigoEditado)),
    deEvento('Mirar la galería', 'pagina_galeria'),
    deEvento('Copiar un recurso', 'recurso_copiado'),
    deEvento('Publicar en la galería', 'recurso_publicado'),
    deEvento('Abrir Compartir', 'compartir_abierto'),
    deEvento('Copiar o compartir el link', 'enlace_copiado', 'enlace_compartido', 'whatsapp'),
    deEvento('Código QR', 'qr_abierto'),
    deEvento('Insertar en el aula virtual', 'codigo_insertar'),
    deEvento('Descargar sin internet', 'recurso_descargado'),
    deEvento('Abrir el recurso para la clase', 'recurso_abierto'),
    deEvento('Modo rápido', 'modo_rapido'),
    deEvento('Crear desde Mis recursos', 'inicio_rapido'),
    deEvento('Pedir aviso al terminar', 'aviso_pedido'),
    deEvento('Usar en clase, recién creado', 'siguiente_clase'),
    deEvento('Ajuste sugerido, recién creado', 'siguiente_ajuste'),
    deEvento('Mirar el código', 'pestana_codigo'),
  ]
    .map(({ nombre, filas, medido }): FilaFuncion => {
      const docentes = new Set(filas.map((fila) => fila.userId)).size;
      return {
        nombre,
        docentes,
        usos: filas.length,
        porcentaje: porcentaje(docentes, activos.size),
        estado: filas.length > 0 ? 'usada' : medido ? 'sin_uso' : 'midiendo',
      };
    })
    .sort((a, b) => b.docentes - a.docentes || b.usos - a.usos);

  // ── Qué le corrigen a la IA ──
  const ajustesPorRecurso = new Map<string, number>();
  for (const turno of turnos) {
    if (!turno.projectId) continue;
    ajustesPorRecurso.set(turno.projectId, (ajustesPorRecurso.get(turno.projectId) ?? 0) + (turno.esAjuste ? 1 : 0));
  }
  const ajustes = turnos.filter((turno) => turno.esAjuste);
  const porTema = new Map<string, number>();
  for (const ajuste of ajustes) {
    for (const tema of temasDelPedido(ajuste.pedido)) porTema.set(tema, (porTema.get(tema) ?? 0) + 1);
  }
  const contar = (cumple: (turno: DatosComportamiento['turnos'][number]) => boolean) => turnos.filter(cumple).length;
  const correcciones: InformeComportamiento['correcciones'] = {
    turnos: turnos.length,
    recursos: ajustesPorRecurso.size,
    recursosAjustados: [...ajustesPorRecurso.values()].filter((cantidad) => cantidad > 0).length,
    medianaAjustes: mediana([...ajustesPorRecurso.values()]),
    seQuejaron: contar((turno) => turno.defecto),
    deshechos: contar((turno) => turno.deshecho),
    codigoAMano: contar((turno) => turno.codigoEditado),
    fallidos: contar((turno) => turno.fallo),
    temas: [...porTema.entries()]
      .map(([nombre, pedidos]) => ({ nombre, pedidos, porcentaje: porcentaje(pedidos, ajustes.length) ?? 0 }))
      .sort((a, b) => b.pedidos - a.pedidos),
  };

  const duraciones = turnos.flatMap((turno) => (!turno.esAjuste && turno.duracionMs !== null ? [turno.duracionMs] : []));
  const duracionTipica = mediana(duraciones);
  const espera: InformeComportamiento['espera'] = {
    segundosTipicos: duracionTipica === null ? null : Math.round(duracionTipica / 1000),
    creaciones: duraciones.length,
    seFueron: eventos.filter((evento) => evento.nombre === 'salio_esperando').length,
  };

  // ── Qué pasa con los recursos ──
  const terminados = proyectos.filter((proyecto) => !proyecto.vacio);
  const recursos: InformeComportamiento['recursos'] = {
    creados: proyectos.length,
    vacios: proyectos.length - terminados.length,
    terminados: terminados.length,
    guardados: terminados.filter((proyecto) => !proyectosUsados.has(proyecto.id)).length,
    conVisitas: proyectos.filter((proyecto) => proyecto.visitas > 0).length,
    visitas: proyectos.reduce((suma, proyecto) => suma + proyecto.visitas, 0),
  };

  // ── Dónde Kodu les dijo que no ──
  const porMotivo = new Map<string, { docentes: Set<string>; veces: number }>();
  for (const evento of eventos) {
    if (evento.nombre !== 'bloqueado' || !evento.userId) continue;
    const motivo = motivoLegible(evento.detalle);
    const fila = porMotivo.get(motivo) ?? { docentes: new Set<string>(), veces: 0 };
    fila.docentes.add(evento.userId);
    fila.veces += 1;
    porMotivo.set(motivo, fila);
  }
  const bloqueos = [...porMotivo.entries()]
    .map(([motivo, fila]) => ({ motivo, docentes: fila.docentes.size, veces: fila.veces }))
    .sort((a, b) => b.docentes - a.docentes || b.veces - a.veces);

  const base = {
    rango,
    midiendoDesde: datos.midiendoDesde?.toISOString() ?? null,
    docentesTotal: datos.usuarios.length,
    docentesActivos: activos.size,
    visitantes: {
      portada: datos.anonimas.pagina_portada ?? 0,
      precios: datos.anonimas.pagina_precios ?? 0,
      registro: datos.anonimas.pagina_registro ?? 0,
      cuentasNuevas: nuevas.length,
    },
    embudo,
    sinHacerNada: {
      total: cuentasQuietas.length,
      volvieron: cuentasQuietas.filter((cuenta) => cuenta.volvio).length,
      bloqueadas: cuentasQuietas.filter((cuenta) => cuenta.bloqueada).length,
    },
    funciones,
    correcciones,
    espera,
    recursos,
    bloqueos,
  };
  return { informe: { ...base, hallazgos: sacarHallazgos(base) }, cuentasQuietas };
}

/** Las señales que ya justifican hacer algo, la más importante primero. */
function sacarHallazgos(informe: Omit<InformeComportamiento, 'hallazgos'>): Hallazgo[] {
  const hallazgos: Hallazgo[] = [];
  const { embudo, sinHacerNada, correcciones, recursos, bloqueos, funciones } = informe;
  const nuevas = embudo[0]!.docentes;

  const trabados = bloqueos.reduce((max, bloqueo) => Math.max(max, bloqueo.docentes), 0);
  if (trabados >= 2) {
    hallazgos.push({
      titulo: `${trabados} docentes se toparon con "${bloqueos[0]!.motivo}"`,
      sugerencia: 'Querían usar Kodu y no pudieron. Es lo primero para revisar.',
    });
  }

  if (nuevas >= MUESTRA_MINIMA) {
    if (sinHacerNada.total / nuevas >= 0.3) {
      hallazgos.push({
        titulo: `${sinHacerNada.total} de ${nuevas} cuentas nuevas no hicieron nada`,
        sugerencia: 'Conviene acortar el camino entre registrarse y tener el primer recurso.',
      });
    }
    let peor = { desde: '', hasta: '', perdidos: 0, de: 0 };
    for (let i = 2; i < embudo.length; i++) {
      const perdidos = embudo[i - 1]!.docentes - embudo[i]!.docentes;
      if (perdidos > peor.perdidos) peor = { desde: embudo[i - 1]!.nombre, hasta: embudo[i]!.nombre, perdidos, de: embudo[i - 1]!.docentes };
    }
    if (peor.de >= MUESTRA_MINIMA && peor.perdidos / peor.de >= 0.4) {
      hallazgos.push({
        titulo: `${peor.perdidos} de ${peor.de} se quedan antes de "${peor.hasta}"`,
        sugerencia: `Llegan a "${peor.desde}" y ahí frenan. Hay que mirar qué ven en ese momento.`,
      });
    }
  }

  const { segundosTipicos, creaciones } = informe.espera;
  if (segundosTipicos !== null && creaciones >= MUESTRA_MINIMA && segundosTipicos >= ESPERA_LARGA_S) {
    hallazgos.push({
      titulo: `Crear un recurso tarda ${textoEspera(segundosTipicos)}`,
      sugerencia: 'Es mucho para esperar frente a la pantalla. Conviene acortarlo o mostrar mejor cómo avanza.',
    });
  }

  if (recursos.terminados >= MUESTRA_MINIMA && recursos.guardados / recursos.terminados >= 0.5) {
    hallazgos.push({
      titulo: `${recursos.guardados} de ${recursos.terminados} recursos nunca salieron del editor`,
      sugerencia: 'Los crean pero no los comparten ni los abren en clase. Falta empujar ese último paso.',
    });
  }
  if (recursos.creados >= MUESTRA_MINIMA && recursos.vacios / recursos.creados >= 0.25) {
    hallazgos.push({
      titulo: `${recursos.vacios} de ${recursos.creados} recursos quedaron vacíos`,
      sugerencia: 'Abren el editor y no saben qué pedir. Ayudarían ejemplos de pedidos a la vista.',
    });
  }

  if (correcciones.turnos >= MUESTRA_MINIMA * 2) {
    const malos = correcciones.seQuejaron + correcciones.deshechos;
    if (malos / correcciones.turnos >= 0.2) {
      hallazgos.push({
        titulo: `Reclamaron o deshicieron ${malos} veces en ${correcciones.turnos} pedidos`,
        sugerencia: 'La IA no está acertando de primera. Mirá qué le piden cambiar más abajo.',
      });
    }
    if (correcciones.fallidos / correcciones.turnos >= 0.05) {
      hallazgos.push({
        titulo: `${correcciones.fallidos} pedidos no se pudieron aplicar`,
        sugerencia: 'El docente esperó y no obtuvo el cambio. El detalle está en Trazas.',
      });
    }
  }

  const sinUso = funciones.filter((funcion) => funcion.estado === 'sin_uso');
  if (informe.docentesActivos >= MUESTRA_MINIMA && sinUso.length > 0) {
    const nombres = sinUso.map((funcion) => funcion.nombre);
    hallazgos.push({
      titulo: nombres.length > 3 ? `Hay ${nombres.length} funciones que nadie usó` : `Nadie usó: ${nombres.join(', ')}`,
      sugerencia: 'O no se encuentran, o no hacen falta. Con la lista de más abajo se decide cuál mostrar mejor y cuál sacar.',
    });
  }
  return hallazgos;
}

const RETENCION_DIAS = 400;

/**
 * Las cuentas del equipo (confirmado por Becode el 25-dic-2026) se reconocen
 * por el email. No se borran ni pierden nada: sólo no cuentan como docentes acá.
 */
const EMAIL_PROPIO = [
  { email: { contains: 'becod', mode: 'insensitive' } },
  { email: { contains: 'kodu', mode: 'insensitive' } },
] satisfies Prisma.UserWhereInput[];
const CUENTA_DOCENTE = { role: 'DOCENTE', isDemo: false, deletedAt: null } satisfies Prisma.UserWhereInput;

async function cargarDatos(desde: Date | null): Promise<DatosComportamiento> {
  const docente = { ...CUENTA_DOCENTE, NOT: { OR: EMAIL_PROPIO } } satisfies Prisma.UserWhereInput;
  const [usuarios, proyectos, vacios, trazas, usosIa, ideas, reglas, adjuntos, eventos, anonimas, primero] = await Promise.all([
    prisma.user.findMany({ where: docente, select: { id: true, name: true, createdAt: true } }),
    prisma.project.findMany({
      where: { user: docente },
      select: { id: true, userId: true, createdAt: true, isInGallery: true, visitas: true },
    }),
    // Por el HTML y no por el consumo: hasta septiembre el consumo no guardaba
    // a qué recurso pertenecía, y esos recursos parecerían vacíos sin serlo.
    prisma.project.findMany({ where: { user: docente, currentHtml: { in: [DEFAULT_HTML, ''] } }, select: { id: true } }),
    prisma.aiTrace.findMany({
      where: { user: docente, turnKind: { in: ['GENERATION', 'ADJUSTMENT'] }, ...(desde ? { createdAt: { gte: desde } } : {}) },
      select: {
        userId: true,
        projectId: true,
        createdAt: true,
        turnKind: true,
        editOutcome: true,
        durationMs: true,
        requestText: true,
        undoneSignal: true,
        suspectedDefect: true,
        codeEditedByTeacherSignal: true,
      },
    }),
    prisma.tokenUsage.findMany({ where: { user: docente }, select: { userId: true, createdAt: true } }),
    prisma.ideaSession.findMany({ where: { user: docente }, select: { userId: true, createdAt: true } }),
    prisma.customRule.findMany({ where: { user: docente }, select: { userId: true, createdAt: true } }),
    prisma.projectAsset.findMany({
      where: { project: { user: docente } },
      select: { createdAt: true, project: { select: { userId: true } } },
    }),
    prisma.usageEvent.findMany({
      where: { user: docente },
      select: { name: true, userId: true, projectId: true, detail: true, createdAt: true },
    }),
    prisma.usageEvent.groupBy({
      by: ['name'],
      where: { userId: null, ...(desde ? { createdAt: { gte: desde } } : {}) },
      _count: { _all: true },
    }),
    prisma.usageEvent.aggregate({ _min: { createdAt: true } }),
  ]);

  const idsVacios = new Set(vacios.map((proyecto) => proyecto.id));
  return {
    usuarios: usuarios.map((usuario) => ({ id: usuario.id, nombre: usuario.name, createdAt: usuario.createdAt })),
    proyectos: proyectos.map((proyecto) => ({ ...proyecto, vacio: idsVacios.has(proyecto.id) })),
    turnos: trazas.map((traza) => ({
      userId: traza.userId,
      projectId: traza.projectId,
      createdAt: traza.createdAt,
      esAjuste: traza.turnKind === 'ADJUSTMENT',
      fallo: traza.editOutcome === 'FAILED',
      duracionMs: traza.durationMs,
      pedido: traza.requestText,
      deshecho: traza.undoneSignal,
      defecto: traza.suspectedDefect,
      codigoEditado: traza.codeEditedByTeacherSignal,
    })),
    usosIa,
    ideas,
    reglas: reglas.flatMap((regla) => (regla.userId ? [{ userId: regla.userId, createdAt: regla.createdAt }] : [])),
    adjuntos: adjuntos.map((adjunto) => ({ userId: adjunto.project.userId, createdAt: adjunto.createdAt })),
    eventos: eventos.map(({ name, detail, ...evento }) => ({ ...evento, nombre: name, detalle: detail })),
    anonimas: Object.fromEntries(anonimas.map((fila) => [fila.name, fila._count._all])),
    midiendoDesde: primero._min.createdAt,
  };
}

export async function informeDeComportamiento(rango: RangoComportamiento, ahora: Date = new Date()) {
  // La limpieza va acá y no en un cron: alcanza con que corra cada tanto.
  await prisma.usageEvent.deleteMany({ where: { createdAt: { lt: new Date(ahora.getTime() - RETENCION_DIAS * DIA_MS) } } });
  const desde = rango === 0 ? null : new Date(ahora.getTime() - rango * DIA_MS);
  const [datos, cuentasPropias] = await Promise.all([
    cargarDatos(desde),
    prisma.user.count({ where: { ...CUENTA_DOCENTE, OR: EMAIL_PROPIO } }),
  ]);
  return { ...armarInforme(datos, rango, ahora), cuentasPropias };
}
