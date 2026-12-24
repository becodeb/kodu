import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ChatPanel from './ChatPanel.tsx';
import PreviewPanel, { type EstadoCaptura } from './PreviewPanel.tsx';
import BarraEditor from './BarraEditor.tsx';
import DialogoCompartir, { type MetaDelRecurso } from './DialogoCompartir.tsx';
import type { AccionMenu } from '../MenuAcciones.tsx';
import type { DatosDeEspera } from './EsperaCreacion.tsx';
import { accionesDeFeedback } from './feedbackTurno.ts';
import { useGuardadoProyecto } from './useGuardadoProyecto.ts';
import { useTituloPestana } from '../useTituloPestana.ts';
import { medir } from '../../lib/client/medir.ts';
import DivisorChat from './DivisorChat.tsx';
import { ANCHO_RECURSO_MIN } from '../../lib/client/ancho-chat.ts';
import { usePreferenciasEditor } from './usePreferenciasEditor.ts';
import { useVerificador } from './useVerificador.ts';
import { aplicarEventoDelTurno, cerrarTurnoEnMensajes, nuevoEstadoDelTurno, type AccionesDelTurno } from './turnoChat.ts';
import { apiRequest, streamChat, uploadFiles } from '../../lib/client/api.ts';
import { fingerprintHtml } from '../../lib/ai/fingerprint.ts';
import type { ResultadoPrueba } from '../../lib/ai/autoprueba.ts';
import { esRecursoInicial } from '../../lib/ai/versiones.ts';
import { estadoDeChecklist } from '../../lib/client/checklist.ts';
import { tomarPedidoDirecto } from '../../lib/client/pedido-directo.ts';
import { TITULO_SIN_NOMBRE, tituloDesdePedido } from '../../lib/client/titulo-pedido.ts';
import type { ItemChecklist } from '../../lib/ai/checklist.ts';
import type {
  AiPhase,
  CapacidadesEditor,
  ChequeosPosterioresPendientes,
  VersionEnCurso,
  WorkspaceAsset,
  WorkspaceMessage,
  WorkspaceProject,
  WorkspaceThread,
} from '../../lib/workspace-types.ts';

/** La hora del navegador puede no coincidir con la del servidor. */
const MARGEN_DE_RELOJ_MS = 10 * 60_000;

interface WorkspaceProps {
  project: WorkspaceProject;
  threads: WorkspaceThread[];
  activeThreadId: string;
  messages: WorkspaceMessage[];
  siteUrl: string;
  /** Nombre del docente, para previsualizar la tarjeta de la galería. */
  authorName: string;
  /**
   * Lo que el admin permite en esta cuenta — nunca una bandera cruda de
   * `AppSettings` (ver `workspace-types.ts`). T9/T2 ("Varias versiones")
   * lee `puedePedirVersiones` de acá para su propio control.
   */
  capacidades: CapacidadesEditor;
  /**
   * T18 (round 4, "checklist del docente"): el checklist VIGENTE del
   * recurso al abrir la página (`checklistActual`, `project/[id].astro`).
   * `[]` cuando el recurso no tiene uno (viejo, o el paso T16 nunca corrió)
   * — PreviewPanel oculta "Esto es lo que probé" entero en ese caso.
   */
  initialChecklist: ItemChecklist[];
  /**
   * T7 (`odd/tasks/verificador.md`, follow-up 2026-09-26): si hay un motor
   * verificador usable AHORA MISMO (`motorVerificador()`, resuelto una vez
   * en `project/[id].astro`, mismo criterio que ya usa el endpoint). `false`
   * hace que el editor nunca llame a `/api/chat/verificar` — ver
   * `verificadorDesactivadoRef` más abajo. El endpoint sigue devolviendo
   * `{estado:'desactivado'}` como red de seguridad (p. ej. si se apaga a
   * mitad de una sesión ya abierta), pero con esto en `false` esa respuesta
   * nunca llega a pedirse.
   */
  verificadorActivo: boolean;
  /**
   * T15 (motor-claude, "haiku-pulido"): mismo criterio que
   * `verificadorActivo` arriba, resuelto server-side (`project/[id].astro`,
   * `settings.generationMode === 'haiku-pulido'`) — así `ejecutarPulido`
   * (más abajo) nunca tiene que preguntarle al servidor "¿corresponde?"
   * antes de poder intentar el pulido. `engineChosenByTeacher` es un
   * criterio POR PROYECTO que ya filtra `/api/chat/pulir` del lado del
   * servidor, no entra en este prop global.
   */
  pulidoActivo: boolean;
  /**
   * T5 (odd/tasks/generacion-simple-y-reanudable.md): el turno más nuevo que
   * cambió el HTML y todavía no pasó por el self-test/corrección/verificador
   * del navegador (el docente cerró la pestaña antes de que corrieran).
   * `null` en el caso común. Calculado server-side
   * (`pendienteChequeosPosteriores`) — ver el efecto que lo consume, más
   * abajo.
   */
  pendingPostChecks: ChequeosPosterioresPendientes | null;
  /**
   * odd/tasks/taller-de-ideas.md: el recurso se acaba de crear desde el
   * Taller de ideas y todavía no tiene ningún mensaje. Se manda solo al
   * abrir, con las imágenes del Taller adjuntas, como si el docente lo
   * hubiera escrito. `null` en cualquier otro caso.
   */
  pedidoInicial?: { texto: string; adjuntos: string[] } | null;
  /** Cuánto suele tardar una creación y si se puede avisar por mail. */
  espera: DatosDeEspera;
}

/**
 * Editor completo (SPEC §5.1): chat a la izquierda, visor/código a la derecha.
 *
 * Toda la escritura pasa por la API con guardado optimista: la UI refleja el
 * cambio al instante y el PATCH viaja con debounce para no pegarle a la base en
 * cada tecla.
 */
export default function Workspace(props: WorkspaceProps) {
  const projectId = props.project.id;

  const [html, setHtml] = useState(props.project.currentHtml);
  const [title, setTitle] = useState(props.project.title);
  const [description, setDescription] = useState(props.project.description ?? '');
  const [subject, setSubject] = useState(props.project.subject ?? '');
  const [level, setLevel] = useState(props.project.level ?? '');
  const [isInGallery, setIsInGallery] = useState(props.project.isInGallery);
  // Ancho del chat y modo rápido: preferencias de este navegador
  // (`usePreferenciasEditor.ts`).
  const { anchoChat, cambiarAnchoChat, rapido, cambiarRapido } = usePreferenciasEditor();
  const [grillaPaneles, setGrillaPaneles] = useState<HTMLDivElement | null>(null);

  const [screenshotUrl, setScreenshotUrl] = useState(props.project.screenshotUrl);
  // El recurso cambió después de la última portada (design §6). Semilla del
  // SSR; de acá en más sólo la mueve el contenido: la IA devolviendo código,
  // una edición manual, o una nueva captura.
  const [portadaVieja, setPortadaVieja] = useState(props.project.portadaVieja);
  // El servidor ya no usa el motor que manda el editor (lo decide el modo de
  // generación); se sigue mandando el del proyecto por compatibilidad.
  const model = props.project.aiModelId;

  /**
   * T2 ("versiones como opt-in por proyecto"): apagado por default, y ahora
   * persistido en el PROYECTO (`Project.versionsEnabled`, vía el mismo PATCH
   * que el resto del editor), no por navegador — así el interruptor es del
   * proyecto y no de quién lo abrió. El interruptor sólo se OFRECE cuando
   * además el recurso sigue siendo el de arranque (`esRecursoInicial(html)`,
   * recalculado en cada render): server-side, `stream.ts` vuelve a cruzar
   * las condiciones igual, así que este estado nunca alcanza por sí solo
   * para forzar nada.
   */
  const [versiones, setVersiones] = useState(props.project.versionsEnabled);

  function handleVersionesChange(activo: boolean) {
    setVersiones(activo);
    void patchProject({ versionsEnabled: activo }, true);
  }

  /**
   * T9: estado progresivo de un turno de versiones EN CURSO — `null` cuando
   * no hay ninguno. Se llena con los eventos `variant` del SSE (anuncio
   * `ready:false` apenas arranca, `ready:true` cuando cada una termina) y se
   * pliega en el mensaje final una vez que llega "done" — ver `handleSend`.
   */
  const [versionesEnCurso, setVersionesEnCurso] = useState<VersionEnCurso[] | null>(null);

  const [threads, setThreads] = useState(props.threads);
  const [activeThreadId, setActiveThreadId] = useState(props.activeThreadId);
  const [messages, setMessages] = useState(props.messages);

  const [pendingAssets, setPendingAssets] = useState<WorkspaceAsset[]>([]);
  const [uploading, setUploading] = useState(false);

  const [streamingText, setStreamingText] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);
  const [aiPhase, setAiPhase] = useState<AiPhase>('idle');
  const [error, setError] = useState<string | null>(null);
  useTituloPestana(`${title.trim() || 'Recurso sin título'} · Kodu`, isStreaming, error);

  // ¿Se cansan de esperar? El recurso se termina igual en el servidor.
  useEffect(() => {
    if (!isStreaming) return;
    const alSalir = () => medir('salio_esperando');
    window.addEventListener('pagehide', alSalir);
    return () => window.removeEventListener('pagehide', alSalir);
  }, [isStreaming]);

  /**
   * HTML parcial del recurso mientras la IA todavía lo está escribiendo (T3,
   * "Progresivo"): se deriva de los `code_delta` acumulados con
   * `htmlParcialDeArgumentos`. `null` cuando no hay ningún turno escribiendo
   * código en este momento — PreviewPanel usa esto para decidir si mostrar el
   * iframe de doble búfer o el HTML ya confirmado.
   */
  const [partialHtml, setPartialHtml] = useState<string | null>(null);


  /**
   * T12 (round 3, "Autoprueba + autocorrección"): la autoprueba siguió
   * fallando después de las 2 rondas de corrección permitidas (o el
   * endpoint de corrección falló). Aviso discreto y NO bloqueante en el
   * panel de vista previa — se limpia solo apenas el HTML vuelve a cambiar
   * por cualquier vía (nuevo turno, deshacer, edición manual, cambio de
   * versión): ver los `setAutopruebaAdvertencia(false)` repartidos abajo.
   */
  const [autopruebaAdvertencia, setAutopruebaAdvertencia] = useState(false);

  /**
   * T17/T18 (round 4, "checklist del docente"): los resultados de
   * `window.__koduPruebas` de la ÚLTIMA autoprueba corrida sobre el HTML
   * VIGENTE (antes o después de corregir). Tres estados, no dos —
   * `estadoDeChecklist` (`lib/client/checklist.ts`) los distingue:
   *  - `undefined`: todavía no corrió NINGUNA autoprueba sobre este HTML en
   *    esta sesión (recién abierta la página, o el HTML acaba de cambiar y
   *    su autoprueba no terminó) — "sin probar todavía".
   *  - `null`: corrió, pero el recurso no tiene `window.__koduPruebas`.
   *  - un array: corrió y el recurso sí tiene pruebas — sus resultados.
   * Se limpia a `undefined` junto con `autopruebaAdvertencia` en todos los
   * mismos puntos (nuevo turno, deshacer, edición manual, cambio de
   * versión): un resultado de un HTML que ya no es el vigente no le sirve a
   * nadie, y `undefined` (no `null`) es lo correcto ahí — todavía no se
   * volvió a probar ESTE html, no "se probó y no tiene pruebas".
   */
  const [ultimasPruebas, setUltimasPruebas] = useState<ResultadoPrueba[] | null | undefined>(undefined);
  /**
   * T16/T18: el checklist VIGENTE del recurso — arranca con el que ya leyó
   * el servidor (`project/[id].astro`, `checklistActual`) y se actualiza con
   * el evento SSE `checklist` (sólo en un turno que crea un recurso NUEVO) o
   * con lo que devuelve `POST .../undo` (T4: deshacer puede dejar atrás el
   * turno que lo creó). Nunca lo toca un ajuste: el checklist es del
   * recurso, no de cada turno, y un ajuste no manda ninguno nuevo.
   */
  const [checklist, setChecklist] = useState<ItemChecklist[]>(props.initialChecklist);

  /** T18: cruza `checklist` con `ultimasPruebas` para la UI — recalculado
   *  sólo cuando cualquiera de los dos cambia. */
  const checklistConEstado = useMemo(
    () => estadoDeChecklist(checklist, ultimasPruebas),
    [checklist, ultimasPruebas],
  );

  /**
   * T5: el turno pendiente de chequeos posteriores, si hay uno — arranca con
   * el que ya calculó el servidor al cargar la página y se reemplaza por el
   * que devuelve el poll de "retomar un turno" (más abajo) si ESE turno es
   * el que resulta pendiente. El efecto que lo consume vive junto a ese poll.
   */
  const [pendingPostChecks, setPendingPostChecks] = useState(props.pendingPostChecks);
  /** Un solo intento por candidato — recargar la página es lo que reintenta. */
  const intentoPostChecksRef = useRef<string | null>(null);

  const [compartirAbierto, setCompartirAbierto] = useState(false);
  const [verCodigo, setVerCodigo] = useState(false);
  const pedirCapturaRef = useRef<((opciones?: { publicar?: boolean }) => void) | null>(null);
  const [captura, setCaptura] = useState<EstadoCaptura>({ listo: false, capturando: false, publicando: false, error: null });

  const publicUrl = `${props.siteUrl.replace(/\/+$/, '')}/p/${props.project.slug}`;

  /**
   * Marca que el docente escribió o pegó código a mano en la pestaña "Código".
   * Viaja en el próximo pedido para que el prompt le avise a la IA que ESA
   * versión manda sobre la que ella generó; se limpia cuando la IA devuelve
   * código nuevo, que a partir de ahí pasa a ser la versión vigente.
   */
  const codeEditedByTeacher = useRef(false);

  /** Para poder cortar el turno desde el botón "Detener". */
  const abortador = useRef<AbortController | null>(null);
  const resumeTimer = useRef<number | null>(null);

  const {
    verificador,
    capturadorRevisorRef,
    cancelarVerificacion,
    ejecutarAutopruebaYCorreccion,
    iniciarVerificacion,
    handleArreglarVerificador,
  } = useVerificador({
    projectId,
    verificadorActivo: props.verificadorActivo,
    pulidoActivo: props.pulidoActivo,
    html,
    setHtml,
    setAiPhase,
    setUltimasPruebas,
    setAutopruebaAdvertencia,
    screenshotUrl,
    setPortadaVieja,
    abortador,
    codeEditedByTeacher,
  });

  /** Cuándo arrancó el turno en curso (epoch ms), para el cronómetro. */
  const [turnoDesde, setTurnoDesde] = useState<number | null>(null);

  /**
   * Qué panel se ve en pantallas chicas.
   *
   * Apilados no entran: en un celular el visor quedaba con 77 px de alto, o sea
   * el recurso no se veía. Abajo de `lg` se muestra uno u otro a pantalla
   * completa y se conmuta; de `lg` para arriba conviven como siempre.
   */
  const [vistaMovil, setVistaMovil] = useState<'chat' | 'recurso'>('chat');

  /**
   * Último pedido, para el botón de reintentar. La conexión con el motor de IA
   * se corta cada tanto por motivos ajenos al docente (proxy, red, límite del
   * proveedor); obligarlo a reescribir el mensaje era castigarlo por eso.
   */
  const [failedMessage, setFailedMessage] = useState<string | null>(null);

  /** Otro motor sugerido cuando el elegido falló. */
  /** Llega cuando la demo agota su tope (M7): un link real, no sólo texto. */
  const [registerUrl, setRegisterUrl] = useState<string | null>(null);

  // Guardado con debounce, avisos "Guardado" y el flush al salir: ver
  // `useGuardadoProyecto.ts`. Un error del PATCH cae en el mismo `error` que
  // el resto del editor.
  const { saving, setSaving, notice, flashNotice, patchProject, scheduleSave, flushSave } =
    useGuardadoProyecto(projectId, setError);

  /**
   * Retoma un turno que quedó corriendo en el servidor.
   *
   * El turno NO se cancela al recargar: el servidor lo termina y guarda igual
   * (ver el `finally` de /api/chat/stream). Lo que se perdía era el aviso, y el
   * docente quedaba mirando una pantalla que parecía muerta sin saber que en dos
   * minutos iba a estar la respuesta. Acá se detecta que el último mensaje del
   * hilo es suyo y se espera la respuesta, consultando cada tanto.
   */
  useEffect(() => {
    const ultimo = props.messages[props.messages.length - 1];
    if (!ultimo || ultimo.role !== 'user') return;
    // El turno arrancó cuando se guardó el mensaje del docente, no ahora: si no,
    // al recargar el cronómetro volvía a cero y mentía sobre la espera real.
    return esperarRespuestaPendiente(ultimo.content, ultimo.createdAt ?? Date.now());
    // Sólo al montar: es la reanudación después de recargar la página.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /**
   * Consulta hasta que aparezca la respuesta de `pedido`. Sirve al recargar y
   * también cuando se corta la conexión a mitad de un turno: el servidor lo
   * termina igual, y ofrecer "Reintentar" ahí hacía crear el recurso de nuevo.
   */
  function esperarRespuestaPendiente(pedido: string, desde: number): () => void {
    let cancelado = false;
    let intentos = 0;
    let sinNadieTrabajando = 0;
    // 450 intentos × 4 s = 30 minutos. Estaba en 6 y era MUY poco: un recurso
    // grande tarda 15 o 20 minutos, así que el editor se rendía y avisaba que
    // habia fallado justo cuando el turno estaba por terminar bien.
    const MAX_INTENTOS = 450;
    // El servidor dice que no está haciendo nada y la respuesta no aparece: el
    // turno se perdió (un reinicio) o el pedido nunca llegó. Ahí sí, reintentar.
    const MAX_SIN_NADIE = 3;

    setAiPhase('thinking');
    setIsStreaming(true);
    setTurnoDesde(desde);

    const terminar = () => {
      window.clearInterval(timer);
      resumeTimer.current = null;
      setIsStreaming(false);
      setAiPhase('idle');
      setTurnoDesde(null);
    };

    const timer = window.setInterval(() => {
      if (cancelado) return;

      if (++intentos > MAX_INTENTOS) {
        terminar();
        // No se ofrece reenviar: el turno puede seguir corriendo en el servidor
        // y mandarlo de nuevo duplicaría el trabajo. Recargar es lo correcto.
        setError(
          'Después de 30 minutos todavía no llegó la respuesta. Si el recurso era muy grande puede seguir generándose: recargá la página en un rato para ver si llegó.',
        );
        return;
      }

      void apiRequest<{
        messages: WorkspaceMessage[];
        currentHtml: string;
        checklist: ItemChecklist[];
        pendingPostChecks: ChequeosPosterioresPendientes | null;
        enCurso: boolean;
      }>(`/api/projects/${projectId}/threads?threadId=${encodeURIComponent(activeThreadId)}`).then((result) => {
        // Sin conexión no se sabe nada: se sigue probando.
        if (cancelado || resumeTimer.current !== timer || !result.ok) return;

        // El pedido tiene que estar guardado y contestado: si nunca llegó, el
        // último mensaje es la respuesta de otro turno, más vieja.
        const { messages: delServidor, enCurso } = result.data;
        const ultimoPedido = delServidor.findLast((message) => message.role === 'user');
        const llegoRespuesta =
          delServidor.at(-1)?.role === 'assistant' &&
          ultimoPedido?.content.trim() === pedido.trim() &&
          (ultimoPedido.createdAt ?? 0) >= desde - MARGEN_DE_RELOJ_MS;

        if (!llegoRespuesta) {
          sinNadieTrabajando = enCurso ? 0 : sinNadieTrabajando + 1;
          if (sinNadieTrabajando < MAX_SIN_NADIE) return;
          terminar();
          setError('Se cortó antes de terminar. Tu pedido no se perdió: tocá Reintentar.');
          setFailedMessage(pedido);
          return;
        }

        terminar();
        setMessages(delServidor);
        setHtml(result.data.currentHtml);
        setAutopruebaAdvertencia(false);
        setUltimasPruebas(undefined); // T17/T18: mismo criterio, el HTML acá es otro.
        cancelarVerificacion(); // T4: mismo criterio.
        // T18: si el turno que quedó corriendo era de creación, pudo haber
        // guardado un checklist nuevo que esta pestaña nunca vio (llegó por
        // el SSE de la pestaña que se recargó) — se lee del mismo pedido.
        setChecklist(result.data.checklist);
        // T5: el turno que se acaba de reanudar puede ser justo el que
        // necesita el pipeline del navegador — se recalcula acá, con datos
        // frescos, en vez de confiar en lo que se calculó al cargar la
        // página (antes de que este turno existiera).
        setPendingPostChecks(result.data.pendingPostChecks);
        flashNotice('Llegó la respuesta que había quedado en camino');
      });
    }, 4_000);
    resumeTimer.current = timer;

    return () => {
      cancelado = true;
      window.clearInterval(timer);
    };
  }

  /** T5: deja constancia en el servidor de que el self-test, la corrección
   *  y el verificador del navegador YA corrieron para ese turno — si el
   *  docente cierra la pestaña después, no se vuelven a pedir al reabrir
   *  (`pendienteChequeosPosteriores`). En segundo plano, sin esperar. */
  function marcarChequeosPosteriores(messageId: string, htmlFinal: string) {
    void apiRequest('/api/chat/post-checks', 'POST', {
      projectId,
      action: 'complete',
      messageId,
      fingerprint: fingerprintHtml(htmlFinal),
    });
  }

  /**
   * T5 (odd/tasks/generacion-simple-y-reanudable.md): si `pendingPostChecks`
   * señala un turno que nunca corrió el self-test/corrección/verificador del
   * navegador, se intenta correrlo UNA vez.
   *
   * Espera a que el ÚLTIMO mensaje NO sea del docente (chequeado con
   * `messages`, no con `isStreaming`): al montar con un turno todavía en
   * curso, `pendingPostChecks` de las props ya está calculado contra el
   * candidato VIEJO (el turno en curso todavía no existía cuando el servidor
   * lo calculó) y hay que esperar al poll de arriba, que lo recalcula con
   * datos frescos apenas termina — recién ahí este efecto vuelve a evaluar.
   *
   * El reclamo (`POST /api/chat/post-checks`, acción `claim`) es atómico del
   * lado del servidor: si otra pestaña ya se quedó con este turno, o dejó de
   * corresponder, `claimed` vuelve en `false` y acá no se hace nada más.
   */
  useEffect(() => {
    if (!pendingPostChecks) return;
    const ultimoMensaje = messages[messages.length - 1];
    if (ultimoMensaje && ultimoMensaje.role === 'user') return;
    if (intentoPostChecksRef.current === pendingPostChecks.messageId) return;
    intentoPostChecksRef.current = pendingPostChecks.messageId;

    const candidato = pendingPostChecks;

    void (async () => {
      const reclamo = await apiRequest<{ claimed: boolean }>('/api/chat/post-checks', 'POST', {
        projectId,
        action: 'claim',
        messageId: candidato.messageId,
      });
      if (!reclamo.ok || !reclamo.data.claimed) return;

      const esInicial = esRecursoInicial(candidato.htmlAntes);
      const htmlTrasAutoprueba = await ejecutarAutopruebaYCorreccion(html);
      setAiPhase('idle'); // mismo reseteo que hace el `finally` de handleSend tras un turno normal.
      void iniciarVerificacion(candidato.htmlAntes, htmlTrasAutoprueba, esInicial);

      marcarChequeosPosteriores(candidato.messageId, htmlTrasAutoprueba);
    })();
    // `html` a propósito NO está en las dependencias: este efecto sólo tiene
    // que dispararse cuando cambia el CANDIDATO (montaje, o el poll de
    // reanudación de arriba), nunca por un cambio de HTML que no venga de
    // ahí — el valor de `html` que importa es el que hay en el momento en
    // que el candidato queda fijado, capturado por closure más arriba.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingPostChecks, messages]);

  /**
   * odd/tasks/taller-de-ideas.md: el pedido que armó el Taller se manda solo,
   * UNA vez, al montar. La condición "sin mensajes" la decide el servidor
   * (`pedidoInicial` sólo llega con el hilo vacío), así que recargar después
   * de que se mandó no lo repite: ya hay un mensaje del docente guardado.
   *
   * Lo mismo para el pedido escrito en "Crear recurso → Ya sé lo que quiero"
   * (NewProjectButton.tsx), que llega por sessionStorage y se borra al leerlo.
   */
  const pedidoInicialEnviado = useRef(false);
  useEffect(() => {
    if (pedidoInicialEnviado.current || props.messages.length > 0) return;
    const pedidoDirecto = tomarPedidoDirecto(props.project.id);
    if (props.pedidoInicial) {
      pedidoInicialEnviado.current = true;
      void handleSend(props.pedidoInicial.texto, false, props.pedidoInicial.adjuntos);
    } else if (pedidoDirecto) {
      pedidoInicialEnviado.current = true;
      void handleSend(pedidoDirecto);
    }
    // Sólo al montar.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleSend(message: string, isRetry = false, adjuntosForzados?: string[]) {
    setError(null);
    setFailedMessage(null);
    setRegisterUrl(null);
    const arranque = Date.now();
    let seCorto = false;
    // T12: un turno nuevo empieza de cero — el aviso de la autoprueba, si
    // había quedado uno del turno anterior, ya no aplica al recurso que
    // está por escribirse.
    setAutopruebaAdvertencia(false);
    setUltimasPruebas(undefined); // T17/T18: mismo criterio.
    cancelarVerificacion(); // T4: mismo criterio.
    setTurnoDesde(arranque);
    setIsStreaming(true);
    setAiPhase('thinking');
    setStreamingText('');

    // Sincroniza cualquier edición manual pendiente antes de que la IA lea el
    // HTML: el prompt se arma en el servidor con `project.currentHtml`.
    await flushSave();

    // `adjuntosForzados`: el pedido inicial del Taller de ideas trae sus
    // propias imágenes, que nunca pasaron por `pendingAssets`.
    const attachmentUrls = adjuntosForzados ?? pendingAssets.map((asset) => asset.url);

    // Id provisorio: todavía no existe la fila del lado del servidor. Se
    // reemplaza por el id real (T4) apenas llega "done" — sin eso, un
    // "Deshacer" posterior sobre ESTE turno nunca podría reconocer a este
    // mensaje puntual en pantalla (el id que compara `undoneMessageIds` no
    // sería el mismo que quedó acá).
    const localUserMessageId = `local-${Date.now()}`;

    // En un reintento el mensaje ya está en la lista: repetirlo haría creer que
    // se mandó dos veces.
    if (!isRetry) {
      setMessages((current) => [
        ...current,
        { id: localUserMessageId, role: 'user', content: message, attachments: attachmentUrls },
      ]);
    }
    setPendingAssets([]);

    // Sin nombre todavía: se lo pone el pedido, así no queda un "Nuevo Recurso" más.
    if (title.trim() === TITULO_SIN_NOMBRE && esRecursoInicial(html)) {
      const tituloNuevo = tituloDesdePedido(message);
      setTitle(tituloNuevo);
      void patchProject({ title: tituloNuevo }, true);
    }

    // Lo que el turno va acumulando (texto, parcial, último HTML, versiones):
    // ver `aplicarEventoDelTurno` en turnoChat.ts.
    const turno = nuevoEstadoDelTurno(html);
    const htmlAlInicioDelTurno = turno.htmlInicial;

    /**
     * T9/T2 ("Varias versiones al crear un recurso", opt-in por proyecto):
     * lo que este turno le pide al servidor — capacidad (admin × proyecto) Y
     * el interruptor prendido Y el recurso todavía en blanco. El servidor
     * vuelve a cruzar las mismas condiciones con SUS propios datos
     * (`variantesEfectivas`, `stream.ts`): esto sólo decide si vale la pena
     * mandar `variants: 3`, nunca fuerza nada.
     */
    const pedirVersiones = props.capacidades.puedePedirVersiones && versiones && esRecursoInicial(html);

    const accionesDelTurno: AccionesDelTurno = {
      texto: setStreamingText,
      fase: setAiPhase,
      aviso: flashNotice,
      htmlParcial: setPartialHtml,
      htmlFinal: (nuevoHtml) => {
        setHtml(nuevoHtml);
        // La versión de la IA pasa a ser la vigente: lo que el docente había
        // escrito a mano ya quedó incorporado en este HTML.
        codeEditedByTeacher.current = false;
        // La IA cambió el recurso: si ya había portada, quedó vieja (design §6).
        if (screenshotUrl) setPortadaVieja(true);
      },
      checklist: setChecklist,
      versiones: setVersionesEnCurso,
      error: (evento) => {
        setError(evento.message);
        setFailedMessage(message);
        if (evento.registerUrl) setRegisterUrl(evento.registerUrl);
      },
      cerrar: (evento, cierre) => {
        setMessages((current) => cerrarTurnoEnMensajes(current, localUserMessageId, evento, cierre));
        if (evento.codeUpdated) flashNotice('Recurso actualizado');
      },
    };

    let cerro = false;
    try {
      // T5: si el pipeline de chequeos reanudados (el efecto de arriba)
      // estaba corriendo en segundo plano sobre un turno VIEJO, un turno
      // NUEVO lo corta acá — mismo espíritu que "Detener" ("cancel it
      // exactly as today's post-turn pipeline gets cancelled"). No-op si no
      // había nada corriendo (`abortador.current` ya es `null` en el caso
      // normal).
      abortador.current?.abort();
      abortador.current = new AbortController();

      for await (const event of streamChat(
        {
          projectId,
          threadId: activeThreadId,
          message,
          model,
          rapido: rapido || undefined,
          attachmentUrls: attachmentUrls.length > 0 ? attachmentUrls : undefined,
          codeEditedByTeacher: codeEditedByTeacher.current,
          // El servidor la ignora sin las condiciones (admin × proyecto ×
          // recurso todavía en blanco), así que siempre es seguro mandarla.
          variants: pedirVersiones ? 3 : undefined,
        },
        abortador.current.signal,
      )) {
        aplicarEventoDelTurno(turno, event, accionesDelTurno);
        if (event.type === 'done' || event.type === 'error') cerro = true;
      }
      // El proxy también puede cortar sin error: el stream termina y ya.
      seCorto = !cerro;

      // T12 (round 3, "Autoprueba + autocorrección"): el ÚLTIMO chequeo
      // antes de soltarle el recurso al docente (es el gate final sobre lo
      // que el docente ve de verdad). Se salta en un turno de versiones
      // (T9): la autoprueba corre sobre UN HTML — con 3 versiones en
      // paralelo no hay "el" recurso vigente todavía hasta que el docente
      // elige una, y probarlas las 3 triplicaría costo y tiempo.
      const htmlParaAutoprueba = turno.ultimoHtml;
      const mensajeIdDelTurno = turno.mensajeId;
      if (turno.cambioElHtml && !pedirVersiones && htmlParaAutoprueba && mensajeIdDelTurno) {
        const htmlTrasAutoprueba = await ejecutarAutopruebaYCorreccion(htmlParaAutoprueba);
        // El turno que crea el recurso deja portada sola. Se ESPERA la
        // captura antes de arrancar el verificador: los dos usan el mismo
        // capturador silencioso, que atiende un pedido a la vez.
        if (!screenshotUrl && esRecursoInicial(htmlAlInicioDelTurno)) await sacarPortadaAutomatica();
        // T4 (`odd/tasks/verificador.md`): en SEGUNDO PLANO — a propósito
        // NUNCA esperada (`void`): el chat se reactiva en el `finally` de
        // abajo sin importar cuánto tarde el verificador (hasta 150s por
        // pasada). `esRecursoInicial(htmlAlInicioDelTurno)` es la MISMA
        // noción que ya usa el servidor para el checklist (T16/T18).
        void iniciarVerificacion(htmlAlInicioDelTurno, htmlTrasAutoprueba, esRecursoInicial(htmlAlInicioDelTurno));
        // T5: deja constancia de que los chequeos posteriores YA corrieron
        // para este turno — si el docente cierra la pestaña ahora, no se
        // vuelven a pedir al reabrir (`pendienteChequeosPosteriores`). Los
        // turnos de versiones (`pedirVersiones`, arriba) no pasan por acá:
        // T2/T9 los saltea "by design" y `stream.ts` ya los marca solo.
        marcarChequeosPosteriores(mensajeIdDelTurno, htmlTrasAutoprueba);
      }
    } catch (error) {
      // Un abort es el docente tocando "Detener": no es una falla que reportar.
      // Y con el turno ya cerrado, lo que falló fue algo de después (la
      // autoprueba): la respuesta está en pantalla.
      if ((error as Error)?.name !== 'AbortError') seCorto = !cerro;
    } finally {
      abortador.current = null;
      setIsStreaming(false);
      setAiPhase('idle');
      setStreamingText('');
      setTurnoDesde(null);
      // Red de seguridad (T3): cubre `done` sin `code` previo, error y abort
      // — los otros dos casos (`code`, `code_reset`) ya lo limpiaron arriba,
      // así que esto es un no-op en esos casos.
      setPartialHtml(null);
      // T9: el progreso EN CURSO siempre se limpia acá — si el turno terminó
      // bien, ya quedó plegado en el mensaje nuevo (arriba, en "done"); si se
      // cortó por error o "Detener", no hay nada que ofrecer y no debe
      // quedar una fila pendiente colgada para el próximo turno.
      setVersionesEnCurso(null);
      if (seCorto) {
        flashNotice('Se cortó la conexión, pero Kodu sigue trabajando');
        esperarRespuestaPendiente(message, arranque);
      }
    }
  }

  /**
   * Corta el turno en curso.
   *
   * Además de abortar el pedido, deja constancia en el hilo: si el último
   * mensaje sigue siendo el del docente, cada recarga vuelve a ponerse a
   * esperar la misma respuesta que ya no va a llegar, y no hay forma de salir.
   */
  async function handleStop() {
    abortador.current?.abort();
    abortador.current = null;

    if (resumeTimer.current) {
      window.clearInterval(resumeTimer.current);
      resumeTimer.current = null;
    }

    setIsStreaming(false);
    setAiPhase('idle');
    setStreamingText('');
    setTurnoDesde(null);

    const result = await apiRequest<{ messageId?: string; content?: string }>(
      '/api/chat/cancel',
      'POST',
      { projectId, threadId: activeThreadId },
    );

    if (result.ok && result.data.messageId && result.data.content) {
      setMessages((current) => [
        ...current,
        { id: result.data.messageId!, role: 'assistant', content: result.data.content!, attachments: [] },
      ]);
    }
  }

  /**
   * Deshace el turno de la IA que cerró `messageId` (T4). `ChatPanel` sólo
   * ofrece el botón en el más nuevo deshacible (`mensajeParaDeshacer`), así
   * que acá no hace falta volver a decidir cuál es.
   */
  async function handleUndo(messageId: string) {
    // Si el docente tocó el código a mano DESPUÉS de este turno, deshacer se
    // lo lleva puesto: se avisa antes de mandar el pedido, no después.
    if (
      codeEditedByTeacher.current &&
      !window.confirm('Vas a perder los cambios que hiciste a mano en el código después de este pedido.')
    ) {
      return;
    }

    const result = await apiRequest<{ currentHtml: string; undoneMessageIds: string[]; checklist: ItemChecklist[] }>(
      `/api/projects/${projectId}/undo`,
      'POST',
      { messageId },
    );

    if (!result.ok) {
      setError(result.error);
      return;
    }

    // Se aplica igual que el código que manda la IA (no como una edición a
    // mano vía `onHtmlChange`): si no, el PRÓXIMO turno vería
    // `codeEditedByTeacher: true` sin que el docente haya tocado nada.
    setHtml(result.data.currentHtml);
    codeEditedByTeacher.current = false;
    if (screenshotUrl) setPortadaVieja(true);
    setAutopruebaAdvertencia(false); // T12: deshacer cambió el recurso, cualquier aviso viejo ya no aplica.
    setUltimasPruebas(undefined); // T17/T18: mismo criterio.
    cancelarVerificacion(); // T4: mismo criterio.
    // T18: el turno deshecho puede haber sido el que creó el checklist
    // vigente — el servidor ya recalculó cuál es el actual (o `[]` si no
    // queda ninguno), nunca se infiere del lado del cliente.
    setChecklist(result.data.checklist);

    const ahora = Date.now();
    setMessages((current) =>
      current.map((message) =>
        result.data.undoneMessageIds.includes(message.id)
          ? { ...message, undoneAt: ahora, canUndo: false }
          : message,
      ),
    );

    flashNotice('Deshecho');
  }

  /**
   * T9 ("Varias versiones al crear un recurso"): activa la versión `index`
   * del mensaje `messageId`. Mismo patrón que `handleUndo` de arriba —
   * siempre confirma contra el servidor (nunca aplica el cambio a partir de
   * un HTML que ya tuviera en memoria): ni siquiera la versión 1, que ya se
   * vio completa por `code`, se aplica sin este viaje — así elegir siempre
   * queda persistido y consistente, sin un estado "elegido en el cliente
   * pero no en la base" posible.
   */
  async function handleElegirVersion(messageId: string, index: number) {
    const result = await apiRequest<{ html: string }>(`/api/projects/${projectId}/variant`, 'POST', {
      messageId,
      index,
    });

    if (!result.ok) {
      setError(result.error);
      return;
    }

    setHtml(result.data.html);
    codeEditedByTeacher.current = false;
    if (screenshotUrl) setPortadaVieja(true);
    setAutopruebaAdvertencia(false); // T12: cambio de versión, cualquier aviso viejo ya no aplica.
    setUltimasPruebas(undefined); // T17/T18: mismo criterio.
    cancelarVerificacion(); // T4: mismo criterio.

    setMessages((current) =>
      current.map((existente) => (existente.id === messageId ? { ...existente, chosenVariant: index } : existente)),
    );
  }

  // La pregunta corta que a veces deja un turno: `feedbackTurno.ts`.
  const feedback = accionesDeFeedback(projectId, setMessages);

  async function handleNewThread() {
    const result = await apiRequest<{ thread: WorkspaceThread }>(
      `/api/projects/${projectId}/threads`,
      'POST',
      {},
    );
    if (!result.ok) {
      setError(result.error);
      return;
    }

    setThreads((current) => [...current, result.data.thread]);
    setActiveThreadId(result.data.thread.id);
    setMessages([]);
  }

  async function handleThreadChange(threadId: string) {
    setActiveThreadId(threadId);
    setMessages([]);

    const result = await apiRequest<{ messages: WorkspaceMessage[] }>(
      `/api/projects/${projectId}/threads?threadId=${encodeURIComponent(threadId)}`,
    );
    if (result.ok) setMessages(result.data.messages);
    else setError(result.error);
  }

  async function handleAttach(files: File[]) {
    setUploading(true);
    setAiPhase('uploading');
    const result = await uploadFiles(projectId, files);
    setUploading(false);
    setAiPhase('idle');

    if (!result.ok) {
      setError(result.error);
      return;
    }

    setPendingAssets((current) => [...current, ...result.data.assets]);
  }

  /**
   * Único escritor de la secuencia de captura (design §3.2, §3.3): guarda la
   * portada y, sólo cuando `opciones.publicar` lo pide, sigue con el PATCH
   * que publica. El switch de PreviewPanel nunca se mueve hasta que esto
   * termina — ver `publicando` allá.
   */
  async function handleScreenshot(dataUrl: string, opciones?: { publicar?: boolean }) {
    setSaving(true);
    const guardada = await apiRequest<{ screenshotUrl: string }>(
      `/api/projects/${projectId}/screenshot`,
      'POST',
      { dataUrl },
    );
    setSaving(false);

    if (!guardada.ok) {
      setError(guardada.error);
      return;
    }

    setScreenshotUrl(guardada.data.screenshotUrl);
    setPortadaVieja(false);

    if (!opciones?.publicar) {
      flashNotice('Portada guardada');
      return;
    }

    if (await patchProject({ isInGallery: true })) {
      setIsInGallery(true);
      flashNotice('Publicado en la galería');
    }
    // patchProject ya dejó el error en pantalla si falló; el switch queda
    // como estaba, nunca se mueve optimistamente.
  }

  /**
   * Portada automática del primer turno: misma foto que "Sacar portada"
   * (webp a `SNAPSHOT_WIDTH`), pero silenciosa. Si la captura o el guardado
   * fallan no se avisa nada: el recurso queda sin portada, como antes, y el
   * botón sigue ahí. Sólo espera la captura; el POST va en segundo plano.
   */
  async function sacarPortadaAutomatica(): Promise<void> {
    const captura = await (capturadorRevisorRef.current?.({ formato: 'webp' }) ?? Promise.resolve(null));
    const dataUrl = captura?.[0];
    if (!dataUrl) return;
    void apiRequest<{ screenshotUrl: string }>(`/api/projects/${projectId}/screenshot`, 'POST', { dataUrl }).then(
      (guardada) => {
        if (!guardada.ok) return;
        setScreenshotUrl(guardada.data.screenshotUrl);
        setPortadaVieja(false);
      },
    );
  }

  /** Sólo despublica: un PATCH, un gesto, sin captura (design §3.2). */
  function handleDespublicar() {
    setIsInGallery(false);
    void patchProject({ isInGallery: false }).then((okResult) => {
      if (okResult) flashNotice('Quitado de la galería');
    });
  }

  /** La foto de la portada sale del recurso a la vista: en el celular hay que mostrarlo antes. */
  function mostrarRecurso() {
    setVistaMovil('recurso');
    setVerCodigo(false);
  }

  function abrirCompartir() {
    mostrarRecurso();
    setCompartirAbierto(true);
    medir('compartir_abierto');
  }

  function cambiarMeta(meta: MetaDelRecurso) {
    if (meta.title !== undefined) {
      setTitle(meta.title);
      // El PATCH rechaza el título vacío: si lo mandáramos, borrar para
      // reescribir tiraría un error que el docente no provocó.
      if (meta.title.trim()) scheduleSave({ title: meta.title });
    }
    if (meta.description !== undefined) {
      setDescription(meta.description);
      scheduleSave({ description: meta.description });
    }
    if (meta.subject !== undefined) {
      setSubject(meta.subject);
      scheduleSave({ subject: meta.subject || null });
    }
    if (meta.level !== undefined) {
      setLevel(meta.level);
      scheduleSave({ level: meta.level || null });
    }
  }

  const acciones: AccionMenu[] = [
    { id: 'alumno', etiqueta: 'Ver como alumno', href: publicUrl, soloCelular: true },
    {
      id: 'chat',
      etiqueta: 'Empezar otro chat',
      detalle: 'El recurso queda como está.',
      deshabilitada: isStreaming,
      onSelect: () => {
        setVistaMovil('chat');
        void handleNewThread();
      },
    },
    {
      id: 'portada',
      etiqueta: captura.capturando ? 'Sacando la portada…' : portadaVieja ? 'Actualizar portada' : screenshotUrl ? 'Cambiar portada' : 'Sacar portada',
      detalle: 'Una foto del recurso como se ve ahora.',
      deshabilitada: captura.capturando || !captura.listo,
      onSelect: () => {
        mostrarRecurso();
        // Un respiro para que el recurso tenga tamaño antes de la foto.
        window.setTimeout(() => pedirCapturaRef.current?.(), 60);
      },
    },
    {
      id: 'rapido',
      etiqueta: 'Modo rápido',
      detalle: 'Responde antes, un poco menos prolijo.',
      marcada: rapido,
      separada: true,
      onSelect: () => cambiarRapido(!rapido),
    },
    {
      id: 'codigo',
      etiqueta: verCodigo ? 'Volver al recurso' : 'Ver el código',
      onSelect: () => {
        setVistaMovil('recurso');
        if (!verCodigo) medir('pestana_codigo');
        setVerCodigo(!verCodigo);
      },
    },
  ];

  const creando = isStreaming && esRecursoInicial(html);
  // Recién creado: un solo pedido en todo el recurso y ya hay algo para mostrar.
  const recienCreado =
    !isStreaming &&
    !error &&
    !esRecursoInicial(html) &&
    threads.length === 1 &&
    messages.filter((message) => message.role === 'user').length === 1 &&
    messages.at(-1)?.role === 'assistant' &&
    !messages.at(-1)?.undoneAt;

  return (
    // El alto lo reparte la página (`pantallaCompleta` en BaseLayout): el
    // editor se queda con todo lo que dejan el encabezado y los avisos.
    <div className="flex min-h-[28rem] flex-1 flex-col">
      <BarraEditor
        titulo={title}
        onTitulo={(titulo) => cambiarMeta({ title: titulo })}
        estado={saving ? 'Guardando…' : notice}
        publicUrl={publicUrl}
        acciones={acciones}
        onCompartir={abrirCompartir}
      />
      {captura.error && !compartirAbierto && (
        <p role="alert" className="mx-3 mb-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 lg:mx-5">
          {captura.error}
        </p>
      )}
      <DialogoCompartir
        abierto={compartirAbierto}
        onCerrar={() => setCompartirAbierto(false)}
        publicUrl={publicUrl}
        titulo={title}
        enGaleria={isInGallery}
        publicando={captura.publicando}
        puedePublicar={captura.listo && !captura.capturando}
        onPublicar={(publicar) => {
          if (publicar) void flushSave().then(() => pedirCapturaRef.current?.({ publicar: true }));
          else handleDespublicar();
        }}
        error={captura.error}
        descripcion={description}
        materia={subject}
        nivel={level}
        onMetaChange={cambiarMeta}
      />

      {/* Conmutador de pantallas chicas. */}
      <div className="mx-3 mb-2 flex rounded-[10px] bg-sutil p-1 lg:hidden" role="tablist">
        {(
          [
            ['chat', 'Chat'],
            ['recurso', 'Recurso'],
          ] as const
        ).map(([valor, etiqueta]) => (
          <button
            key={valor}
            type="button"
            role="tab"
            aria-selected={vistaMovil === valor}
            onClick={() => setVistaMovil(valor)}
            className={`flex-1 rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
              vistaMovil === valor ? 'bg-superficie text-ink-900 shadow-sm' : 'text-ink-500'
            }`}
          >
            {etiqueta}
          </button>
        ))}
      </div>

      {/* El `min()` acota también al achicar la ventana: el chat nunca le
          come al recurso más de lo que deja `ANCHO_RECURSO_MIN`. */}
      <div
        ref={setGrillaPaneles}
        style={
          {
            '--ancho-chat': `${anchoChat}px`,
            '--ancho-recurso-min': `${ANCHO_RECURSO_MIN}px`,
          } as React.CSSProperties
        }
        className="grid min-h-0 flex-1 grid-cols-1 overflow-hidden border-t border-linea bg-superficie lg:mx-5 lg:mb-5 lg:rounded-2xl lg:border lg:grid-cols-[min(var(--ancho-chat),calc(100%_-_var(--ancho-recurso-min)))_1fr]"
      >
      <div className={`relative min-h-0 min-w-0 ${vistaMovil === 'chat' ? 'flex' : 'hidden'} lg:flex`}>
      <DivisorChat
        ancho={anchoChat}
        contenedor={grillaPaneles}
        onCambio={cambiarAnchoChat}
      />
      <ChatPanel
        messages={messages}
        streamingText={streamingText}
        isStreaming={isStreaming}
        aiPhase={aiPhase}
        turnoDesde={turnoDesde}
        espera={creando ? { ...props.espera, projectId, threadId: activeThreadId } : null}
        recienCreado={recienCreado}
        onCompartir={abrirCompartir}
        onVerRecurso={() => setVistaMovil('recurso')}
        onDetener={() => void handleStop()}
        error={error}
        canRetry={failedMessage !== null && !isStreaming}
        onRetry={() => {
          if (failedMessage) void handleSend(failedMessage, true);
        }}
        registerUrl={registerUrl && !isStreaming ? registerUrl : null}
        threads={threads}
        activeThreadId={activeThreadId}
        onThreadChange={(id) => void handleThreadChange(id)}
        pendingAssets={pendingAssets}
        uploading={uploading}
        onAttach={(files) => void handleAttach(files)}
        onRemovePending={(assetId) =>
          setPendingAssets((current) => current.filter((asset) => asset.id !== assetId))
        }
        onSend={(message) => void handleSend(message)}
        onUndo={(messageId) => void handleUndo(messageId)}
        puedePedirVersiones={props.capacidades.puedePedirVersiones}
        esRecursoInicial={esRecursoInicial(html)}
        versiones={versiones}
        onVersionesChange={handleVersionesChange}
        versionesEnCurso={versionesEnCurso}
        onElegirVersion={(messageId, index) => void handleElegirVersion(messageId, index)}
        onPreguntaFeedback={feedback.onPreguntaFeedback}
        onNoPreguntarMasFeedback={feedback.onNoPreguntarMas}
      />
      </div>

      <div className={`min-h-0 ${vistaMovil === 'recurso' ? 'flex' : 'hidden'} lg:flex`}>

      <PreviewPanel
        html={html}
        partialHtml={partialHtml}
        aiPhase={aiPhase}
        onHtmlChange={(value) => {
          setHtml(value);
          // Sólo llega acá la edición manual: el HTML que manda la IA se aplica
          // con setHtml directo, sin pasar por este callback.
          codeEditedByTeacher.current = true;
          // El docente cambió el recurso a mano: si ya había portada, quedó
          // vieja (design §6).
          if (screenshotUrl) setPortadaVieja(true);
          setAutopruebaAdvertencia(false); // T12: edición manual, cualquier aviso viejo ya no aplica.
          setUltimasPruebas(undefined); // T17/T18: mismo criterio.
          cancelarVerificacion(); // T4: mismo criterio.
          scheduleSave({ currentHtml: value });
        }}
        onScreenshot={handleScreenshot}
        verCodigo={verCodigo}
        onCerrarCodigo={() => setVerCodigo(false)}
        onPedirCapturaListo={(pedir) => {
          pedirCapturaRef.current = pedir;
        }}
        onEstadoCaptura={setCaptura}
        // Hallazgo de revisión (motor-claude, pre-deploy): el valor de
        // CONFIGURACIÓN (lo que el servidor ya sabía al cargar la página,
        // no `verificadorDesactivadoRef` — eso es un ref mutable, no
        // reactivo, y recién se sabe DESPUÉS del primer intento). Con esto
        // en `false`, `PreviewPanel` nunca inyecta el parche de WebGL: no
        // tiene sentido pagar ese parche en ninguna vista previa de un
        // proyecto sin verificador configurado, nunca se le va a pedir una
        // captura.
        verificadorActivo={props.verificadorActivo}
        autopruebaAdvertencia={autopruebaAdvertencia}
        checklist={checklistConEstado}
        verificador={verificador}
        onArreglarVerificador={() => void handleArreglarVerificador()}
        onCapturadorListo={(capturar) => {
          capturadorRevisorRef.current = capturar;
        }}
      />
      </div>
      </div>
    </div>
  );
}
