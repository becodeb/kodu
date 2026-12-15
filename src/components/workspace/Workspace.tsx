import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ChatPanel from './ChatPanel.tsx';
import PreviewPanel from './PreviewPanel.tsx';
import FichaDialog from './FichaDialog.tsx';
import { accionesDeFeedback } from './feedbackTurno.ts';
import { useGuardadoProyecto } from './useGuardadoProyecto.ts';
import DivisorChat from './DivisorChat.tsx';
import { ANCHO_RECURSO_MIN } from '../../lib/client/ancho-chat.ts';
import { usePreferenciasEditor } from './usePreferenciasEditor.ts';
import { useVerificador } from './useVerificador.ts';
import { actualizarVersionEnCurso, cerrarTurnoEnMensajes } from './turnoChat.ts';
import { apiRequest, streamChat, uploadFiles } from '../../lib/client/api.ts';
import { htmlParcialDeArgumentos } from '../../lib/client/html-parcial.ts';
import { fingerprintHtml } from '../../lib/ai/fingerprint.ts';
import type { ResultadoPrueba } from '../../lib/ai/autoprueba.ts';
import { esRecursoInicial } from '../../lib/ai/versiones.ts';
import { estadoDeChecklist } from '../../lib/client/checklist.ts';
import { tomarPedidoDirecto } from '../../lib/client/pedido-directo.ts';
import type { ItemChecklist } from '../../lib/ai/checklist.ts';
import type {
  AiPhase,
  CapacidadesEditor,
  ChequeosPosterioresPendientes,
  MotorPublico,
  VersionEnCurso,
  WorkspaceAsset,
  WorkspaceMessage,
  WorkspaceProject,
  WorkspaceThread,
} from '../../lib/workspace-types.ts';

interface WorkspaceProps {
  project: WorkspaceProject;
  threads: WorkspaceThread[];
  activeThreadId: string;
  messages: WorkspaceMessage[];
  assets: WorkspaceAsset[];
  siteUrl: string;
  /** Nombre del docente, para previsualizar la tarjeta de la galería. */
  authorName: string;
  /** Motores habilitados y elegibles por un docente, ya en orden de catálogo. */
  motoresDisponibles: MotorPublico[];
  /**
   * Aviso quieto para mostrar una sola vez al abrir la página (por ahora,
   * sólo el repunteo de motor apagado — spec `ai-model-catalog`,
   * "Fallback when a project's model is disabled"). `null` cuando no hay
   * nada que avisar. Reusa el mismo `flashNotice` que "Guardado" o los
   * avisos del chat: no es un modal ni una alarma.
   */
  initialNotice: string | null;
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
  const [model, setModel] = useState<string>(props.project.aiModelId);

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

  const [assets, setAssets] = useState(props.assets);
  const [pendingAssets, setPendingAssets] = useState<WorkspaceAsset[]>([]);
  const [uploading, setUploading] = useState(false);

  const [streamingText, setStreamingText] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);
  const [aiPhase, setAiPhase] = useState<AiPhase>('idle');
  const [error, setError] = useState<string | null>(null);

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
  const [fallback, setFallback] = useState<{ model: string; label: string } | null>(null);
  /** Llega cuando la demo agota su tope (M7): un link real, no sólo texto. */
  const [registerUrl, setRegisterUrl] = useState<string | null>(null);

  /**
   * La ficha se pide al abrir un recurso recién creado: título y descripción
   * son lo que lo hace encontrable, y pedírselos al final —cuando el docente ya
   * consiguió lo que quería— es asegurarse de que queden vacíos.
   */
  const [fichaAbierta, setFichaAbierta] = useState(
    props.messages.length === 0 && props.project.title === 'Nuevo Recurso',
  );

  // Guardado con debounce, avisos "Guardado" y el flush al salir: ver
  // `useGuardadoProyecto.ts`. Un error del PATCH cae en el mismo `error` que
  // el resto del editor.
  const { saving, setSaving, notice, flashNotice, patchProject, scheduleSave, flushSave } =
    useGuardadoProyecto(projectId, setError);

  /**
   * El aviso de repunteo de motor (o cualquier otro aviso de "una sola vez al
   * abrir") lo calcula el servidor en el frontmatter de la página, porque ahí
   * es donde se sabe si `aiModelId` cambió. Acá sólo se dispara una vez al
   * montar — no en cada cambio de `props`, porque la página no vuelve a
   * evaluar el frontmatter sin una recarga completa.
   */
  useEffect(() => {
    if (props.initialNotice) flashNotice(props.initialNotice);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);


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

    let cancelado = false;
    let intentos = 0;
    // 450 intentos × 4 s = 30 minutos. Estaba en 6 y era MUY poco: un recurso
    // grande tarda 15 o 20 minutos, así que el editor se rendía y avisaba que
    // habia fallado justo cuando el turno estaba por terminar bien.
    const MAX_INTENTOS = 450;

    setAiPhase('thinking');
    setIsStreaming(true);
    // El turno arrancó cuando se guardó el mensaje del docente, no ahora: si no,
    // al recargar el cronómetro volvía a cero y mentía sobre la espera real.
    setTurnoDesde(ultimo.createdAt ?? Date.now());

    const timer = window.setInterval(() => {
      if (cancelado) return;

      if (++intentos > MAX_INTENTOS) {
        window.clearInterval(timer);
        resumeTimer.current = null;
        setIsStreaming(false);
        setAiPhase('idle');
        setTurnoDesde(null);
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
      }>(`/api/projects/${projectId}/threads?threadId=${encodeURIComponent(activeThreadId)}`).then((result) => {
        if (cancelado || !result.ok) return;

        const llegoRespuesta = result.data.messages.at(-1)?.role === 'assistant';
        if (!llegoRespuesta) return;

        window.clearInterval(timer);
        resumeTimer.current = null;
        setMessages(result.data.messages);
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
        setIsStreaming(false);
        setAiPhase('idle');
        setTurnoDesde(null);
        flashNotice('Llegó la respuesta que había quedado en camino');
      });
    }, 4_000);
    resumeTimer.current = timer;

    return () => {
      cancelado = true;
      window.clearInterval(timer);
    };
    // Sólo al montar: es la reanudación después de recargar la página.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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
    setFallback(null);
    setRegisterUrl(null);
    // T12: un turno nuevo empieza de cero — el aviso de la autoprueba, si
    // había quedado uno del turno anterior, ya no aplica al recurso que
    // está por escribirse.
    setAutopruebaAdvertencia(false);
    setUltimasPruebas(undefined); // T17/T18: mismo criterio.
    cancelarVerificacion(); // T4: mismo criterio.
    setTurnoDesde(Date.now());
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

    let assistantText = '';
    // Buffer crudo de los `code_delta` del turno en curso (T3): se acumula
    // acá y se decodifica en cada tanda, igual que `assistantText` de abajo
    // con el texto — no hace falta guardarlo en un estado, sólo lo que ya se
    // pudo decodificar de él (`partialHtml`).
    let rawArgsBuffer = '';
    // T4 ("Deshacer cambios de la IA"): el HTML con el que arranca ESTE
    // turno, para saber en vivo (sin esperar a la próxima carga del hilo) si
    // terminó cambiando el recurso — mismo criterio que usa el servidor para
    // decidir si crea una instantánea. Sólo importa el ÚLTIMO "code" que
    // llegue: por eso se reasigna entero en vez de acumularse con `||`.
    const htmlAlInicioDelTurno = html;
    let cambioElHtml = false;
    // El HTML con el que terminó este turno (el de "código" más reciente).
    // Se lee recién DESPUÉS del `for await`, nunca adentro.
    let ultimoHtmlDelTurno: string | null = null;

    /**
     * T9/T2 ("Varias versiones al crear un recurso", opt-in por proyecto):
     * lo que este turno le pide al servidor — capacidad (admin × proyecto) Y
     * el interruptor prendido Y el recurso todavía en blanco. El servidor
     * vuelve a cruzar las mismas condiciones con SUS propios datos
     * (`variantesEfectivas`, `stream.ts`): esto sólo decide si vale la pena
     * mandar `variants: 3`, nunca fuerza nada.
     */
    const pedirVersiones = props.capacidades.puedePedirVersiones && versiones && esRecursoInicial(html);
    // Progreso de las versiones de ESTE turno, si el servidor confirma que
    // corresponde (primer evento "variant") — plano y no sólo estado de
    // React por el mismo motivo que `cambioElHtml`/`ultimoHtmlDelTurno` de
    // arriba: hace falta leerlo de forma síncrona después del `for await`,
    // en el manejo de "done".
    let versionesDelTurno: VersionEnCurso[] | null = null;
    // T5: id del mensaje "assistant" que va a cerrar este turno, para poder
    // marcar los chequeos posteriores sobre ÉL cuando el pipeline termine
    // (se completa en el manejo de "done", más abajo).
    let mensajeIdDelTurno: string | null = null;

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
        if (event.type === 'text') {
          assistantText += event.delta;
          setStreamingText(assistantText);
          setAiPhase('writing');
        } else if (event.type === 'notice') {
          // No es un error: el turno sigue vivo, sólo está esperando.
          flashNotice(event.message);
        } else if (event.type === 'phase') {
          // T7: por ahora sólo 'revisando'. La vista previa NO se toca acá
          // (sigue mostrando el último "code" recibido): esta pasada nunca
          // manda code_delta, sólo un "code" al final si corrige algo.
          setAiPhase(event.phase);
        } else if (event.type === 'code_start') {
          // Llega apenas arranca el tool call. Sin esto el chat seguía diciendo
          // "escribiéndote la respuesta" durante todo el rato en que en realidad
          // ya estaba armando el código.
          setAiPhase('coding');
        } else if (event.type === 'code_delta') {
          // T3: se va armando la vista previa mientras la IA todavía escribe.
          rawArgsBuffer += event.delta;
          setPartialHtml(htmlParcialDeArgumentos(rawArgsBuffer));
        } else if (event.type === 'code_reset') {
          // El parcial que se venía mostrando quedó obsoleto (reintento,
          // cambio de motor, re-pedido forzado): se tira y se espera uno nuevo.
          rawArgsBuffer = '';
          setPartialHtml(null);
        } else if (event.type === 'code') {
          // El código nunca entra al chat: va derecho al visor.
          setHtml(event.html);
          // T4: se recalcula en cada "code" del turno (reintento, salto de
          // motor); sólo el último importa, igual que `html` mismo.
          cambioElHtml = event.html !== htmlAlInicioDelTurno;
          // Mismo criterio: tener a mano el HTML final del turno sin
          // depender del estado `html` (que además todavía no se pudo haber
          // vuelto a renderizar en este punto del loop).
          ultimoHtmlDelTurno = event.html;
          setAiPhase('coding');
          // La versión de la IA pasa a ser la vigente: lo que el docente había
          // escrito a mano ya quedó incorporado en este HTML.
          codeEditedByTeacher.current = false;
          // La IA cambió el recurso: si ya había portada, quedó vieja (design §6).
          if (screenshotUrl) setPortadaVieja(true);
          // El HTML final reemplaza al parcial: PreviewPanel vuelve al iframe
          // de siempre (con el puente de captura incluido).
          rawArgsBuffer = '';
          setPartialHtml(null);
        } else if (event.type === 'checklist') {
          // T16/T18: sólo llega en un turno que crea un recurso NUEVO, antes
          // de cualquier "code" de este turno — nunca trae el HTML, sólo los
          // ítems. Reemplaza entero al checklist anterior (un recurso
          // recién creado no tenía ninguno todavía).
          setChecklist(event.items);
        } else if (event.type === 'variant') {
          // T9 ("Varias versiones"): `ready: false` es el anuncio de que
          // este índice va a existir (las tres llegan juntas, apenas el
          // servidor confirma el turno de versiones); `ready: true` es que
          // ya terminó. Nunca se infiere esto del lado del cliente, siempre
          // confirmado por el servidor.
          versionesDelTurno = actualizarVersionEnCurso(versionesDelTurno, event.index, event.ready);
          setVersionesEnCurso(versionesDelTurno);
        } else if (event.type === 'error') {
          setError(event.message);
          setFailedMessage(message);
          if (event.fallbackModel && event.fallbackLabel) {
            setFallback({ model: event.fallbackModel, label: event.fallbackLabel });
          }
          if (event.registerUrl) setRegisterUrl(event.registerUrl);
        } else if (event.type === 'done') {
          mensajeIdDelTurno = event.messageId;
          const cierre = { cambioElHtml, versionesDelTurno };
          setMessages((current) => cerrarTurnoEnMensajes(current, localUserMessageId, event, cierre));
          if (event.codeUpdated) flashNotice('Recurso actualizado');
        }
      }

      // T12 (round 3, "Autoprueba + autocorrección"): el ÚLTIMO chequeo
      // antes de soltarle el recurso al docente (es el gate final sobre lo
      // que el docente ve de verdad). Se salta en un turno de versiones
      // (T9): la autoprueba corre sobre UN HTML — con 3 versiones en
      // paralelo no hay "el" recurso vigente todavía hasta que el docente
      // elige una, y probarlas las 3 triplicaría costo y tiempo.
      const htmlParaAutoprueba = ultimoHtmlDelTurno;
      if (cambioElHtml && !pedirVersiones && htmlParaAutoprueba && mensajeIdDelTurno) {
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
      if ((error as Error)?.name !== 'AbortError') {
        setError('Se cortó la conexión con el servidor.');
        setFailedMessage(message);
      }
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

  /**
   * odd/tasks/ahorro-tokens.md (T5): carita de feedback. Optimista —
   * actualiza el estado local de una, y manda el tap al servidor sin
   * esperarlo (es feedback opcional, nunca algo que valga la pena bloquear
   * el chat por una red lenta). Un segundo tap sobre la misma carita la
   * borra (mismo criterio que decide el servidor en `feedback.ts`).
   */
  // Carita, comentario y pregunta inline de cada turno: `feedbackTurno.ts`.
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

    setAssets((current) => [...current, ...result.data.assets]);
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

  async function handleDeleteScreenshot() {
    const result = await apiRequest<{ screenshotUrl: null; despublicado: boolean }>(
      `/api/projects/${projectId}/screenshot`,
      'DELETE',
    );
    if (result.ok) {
      setScreenshotUrl(null);
      if (result.data.despublicado) {
        setIsInGallery(false);
        flashNotice('Portada borrada. El recurso salió de la galería.');
      } else {
        flashNotice('Captura borrada');
      }
    } else {
      setError(result.error);
    }
  }

  return (
    // T5 (odd/tasks/responsive-celulares.md): 8.5rem en mobile porque el
    // `<main>` de esta página ahora usa `compactMobile` (padding chico), la
    // fila del "volver" y su margen — medido a 390×664, sin eso el composer
    // quedaba bajo el pliegue. En `lg` el `<main>` vuelve a `py-8` de
    // siempre, por eso ahí sigue siendo un valor distinto.
    <div className="flex h-[calc(100dvh-8.5rem)] min-h-[28rem] flex-col lg:h-[calc(100dvh-8.5rem)]">
      {/* Conmutador de pantallas chicas. */}
      <div className="mb-2 flex rounded-lg bg-sutil p-0.5 lg:hidden" role="tablist">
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
        className="grid min-h-0 flex-1 grid-cols-1 overflow-hidden rounded-2xl border border-linea bg-superficie shadow-sm lg:grid-cols-[min(var(--ancho-chat),calc(100%_-_var(--ancho-recurso-min)))_1fr]"
      >
      <FichaDialog
        abierto={fichaAbierta}
        tituloInicial={props.project.title}
        onOmitir={() => setFichaAbierta(false)}
        onGuardar={(datos) => {
          setFichaAbierta(false);
          setTitle(datos.title);
          setDescription(datos.description);
          setSubject(datos.subject);
          setLevel(datos.level);
          void patchProject({
            title: datos.title,
            description: datos.description || null,
            subject: datos.subject || null,
            level: datos.level || null,
          }).then((okResult) => {
            if (okResult) flashNotice('Ficha guardada');
          });
        }}
      />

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
        onDetener={() => void handleStop()}
        error={error}
        canRetry={failedMessage !== null && !isStreaming}
        onRetry={() => {
          if (failedMessage) void handleSend(failedMessage, true);
        }}
        fallbackLabel={fallback && !isStreaming ? fallback.label : null}
        registerUrl={registerUrl && !isStreaming ? registerUrl : null}
        onUseFallback={() => {
          if (!fallback || !failedMessage) return;
          // Se cambia el modelo del proyecto Y se reintenta: si sólo se cambiara
          // el selector, el docente tendría que volver a mandar el mensaje.
          setModel(fallback.model);
          void patchProject({ aiModelId: fallback.model }, true);
          const pedido = failedMessage;
          setFallback(null);
          void handleSend(pedido, true);
        }}
        model={model}
        rapido={rapido}
        onRapidoChange={cambiarRapido}
        motoresDisponibles={props.motoresDisponibles}
        onModelChange={(value) => {
          setModel(value);
          // T7 (motor-claude): esto SÍ es el docente tocando el selector —
          // marca `engineChosenByTeacher` para que el modo de generación
          // activo deje de reencaminar este proyecto. El swap automático de
          // respaldo (`onUseFallback`, arriba) deliberadamente NO manda esto.
          void patchProject({ aiModelId: value, engineChosenByTeacher: true }, true);
        }}
        threads={threads}
        activeThreadId={activeThreadId}
        onThreadChange={(id) => void handleThreadChange(id)}
        onNewThread={() => void handleNewThread()}
        assets={assets}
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
        onFaceRating={feedback.onFaceRating}
        onFaceComment={feedback.onFaceComment}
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
        publicUrl={publicUrl}
        title={title}
        description={description}
        subject={subject}
        level={level}
        onMetaChange={(meta) => {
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
        }}
        isInGallery={isInGallery}
        onDespublicar={handleDespublicar}
        onAntesDePublicar={flushSave}
        screenshotUrl={screenshotUrl}
        onScreenshot={handleScreenshot}
        onDeleteScreenshot={() => void handleDeleteScreenshot()}
        portadaVieja={portadaVieja}
        saving={saving}
        notice={notice}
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
