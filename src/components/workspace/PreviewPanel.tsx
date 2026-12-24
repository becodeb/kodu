import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { MATERIAS, NIVELES } from '../../lib/clasificacion.ts';
import { reescribirScriptsCdn } from '../../lib/cdn-proxy.ts';
import { CAPTURE_REQUEST, CAPTURE_RESULT, buildPreviewDocument, type OpcionesCaptura } from '../../lib/preview.ts';
import { aplicarKitConRedDeSeguridad, temaDe } from '../../lib/ai/kit.ts';
import { contarChecklistOk, type ItemChecklistConEstado } from '../../lib/client/checklist.ts';
import { textoCantidadProblemas, type EstadoPanelVerificador } from '../../lib/client/verificador.ts';
import { esRecursoInicial } from '../../lib/ai/versiones.ts';
import type { AiPhase } from '../../lib/workspace-types.ts';

import DialogoQr from './DialogoQr.tsx';
import { medir } from '../../lib/client/medir.ts';

const CodeEditor = lazy(() => import('./CodeEditor.tsx'));

/** T3, "Progresivo": a lo sumo un re-render del parcial por segundo. */
const PARTIAL_RENDER_MIN_MS = 1_000;
/** Margen para que el JIT de Tailwind del kit (corre solo, async, apenas
 *  carga el documento) ya haya pintado antes de mostrar el frame. */
const PARTIAL_SWAP_DELAY_MS = 150;

interface PreviewPanelProps {
  html: string;
  /** HTML parcial del turno en curso (T3), ya decodificado pero SIN el kit
   *  aplicado — este componente aplica el kit y decide cuándo mostrarlo.
   *  `null` cuando no hay ningún turno escribiendo código. */
  partialHtml: string | null;
  onHtmlChange: (html: string) => void;
  publicUrl: string;
  title: string;
  description: string;
  subject: string;
  level: string;
  onMetaChange: (meta: { title?: string; description?: string; subject?: string; level?: string }) => void;
  isInGallery: boolean;
  /** Sólo despublica. Publicar entra por la secuencia de captura de abajo. */
  onDespublicar: () => void;
  /** Vacía el guardado pendiente antes de capturar (design §3.2): si no, la
   *  portada retrata código que todavía no se guardó. */
  onAntesDePublicar: () => Promise<void>;
  screenshotUrl: string | null;
  /** `publicar: true` = la captura fue pedida para publicar. */
  onScreenshot: (dataUrl: string, opciones?: { publicar?: boolean }) => Promise<void>;
  onDeleteScreenshot: () => void;
  /** El recurso cambió después de la última portada (design §6). */
  portadaVieja: boolean;
  saving: boolean;
  notice: string | null;
  /**
   * T12 (round 3, "Autoprueba + autocorrección"): la autoprueba automática
   * de este recurso siguió encontrando problemas después de las 2 rondas de
   * corrección permitidas. Discreto y NO bloqueante — el recurso se sigue
   * mostrando igual, esto es sólo una señal para que el docente sepa que
   * conviene revisarlo con más atención. Workspace.tsx lo limpia solo apenas
   * el HTML vuelve a cambiar (nuevo turno, deshacer, edición manual, cambio
   * de versión).
   */
  autopruebaAdvertencia?: boolean;
  /**
   * T18 (round 4, "checklist del docente"): el checklist vigente del
   * recurso, ya cruzado con el resultado de la última autoprueba (T17,
   * Workspace.tsx: `estadoDeChecklist`). `[]` cuando el recurso no tiene
   * checklist (viejo, o el paso T16 nunca corrió) — "Esto es lo que probé"
   * queda oculto entero en ese caso, nunca en "0 de 0".
   */
  checklist: ItemChecklistConEstado[];
  /**
   * T4 (`odd/tasks/verificador.md`): estado del panel del verificador — este
   * componente sólo lo RENDERIZA (Workspace.tsx decide cada transición).
   * `'inactivo'` no dibuja nada (sin motor configurado, o el HTML vigente ya
   * no es el que se verificó): el editor se ve exactamente como si T4 no
   * existiera.
   */
  verificador: EstadoPanelVerificador;
  /** "¿Las arreglo?" — sólo se ofrece cuando `verificador.fase === 'resultado'`
   *  y hay al menos un problema accionable. */
  onArreglarVerificador: () => void;
  /**
   * Hallazgo de revisión (motor-claude, pre-deploy): si HAY un motor
   * verificador configurado (lo que el servidor ya sabía al cargar la
   * página — `project/[id].astro`) — decide si `buildPreviewDocument`
   * inyecta el parche de `preserveDrawingBuffer` en esta vista previa. Sin
   * esto, el parche se inyectaba SIEMPRE, en todo proyecto, aunque nunca se
   * le fuera a pedir una captura.
   */
  verificadorActivo: boolean;
  /**
   * T5 (motor-claude, revisor visual): se llama UNA vez, al montar, con una
   * función que captura el iframe de vista previa VIGENTE (sin tocar el
   * estado de "Guardar portada"/"Publicar" — totalmente aparte de
   * `pedirCaptura`, que sí los toca) y devuelve el data URL, o `null` si no
   * se pudo (iframe no listo, sin respuesta a tiempo, error del
   * capturador). Workspace.tsx guarda esta función en un ref y la usa para
   * mandarle una captura al revisor del verificador — nunca dispara nada
   * visible en este panel.
   */
  onCapturadorListo?: (capturar: (opciones?: OpcionesCaptura) => Promise<string[] | null>) => void;
  /** En qué anda la IA: mientras no sea `idle`, la vista previa se marca
   *  como "en construcción" (ver `CapaGenerando`). */
  aiPhase: AiPhase;
}

type Tab = 'preview' | 'code';

/** La etiqueta que acompaña a la vista previa mientras la IA trabaja. */
function textoFaseGenerando(fase: AiPhase): string {
  if (fase === 'coding') return 'Sin terminar: se sigue armando';
  if (fase === 'probando') return 'Casi listo: lo estoy probando';
  if (fase === 'corrigiendo') return 'Casi listo: corrigiendo detalles';
  return 'Preparando el recurso…';
}

/**
 * Señal de "esto todavía se está armando" en la vista previa. Dos formas:
 * sin código propio todavía (el recurso de arranque), un skeleton opaco que
 * tapa el "Tu recurso aparecerá acá"; con código (el parcial en vivo, o el
 * recurso anterior en un ajuste), sólo el borde: un marco que late y una
 * barra de progreso arriba. El recurso queda a la vista y usable — el
 * docente lo puede ir probando — y nada de esto captura el puntero.
 */
function CapaGenerando({ fase, sinCodigo, enPausa }: { fase: AiPhase; sinCodigo: boolean; enPausa: boolean }) {
  return (
    <>
      {sinCodigo ? (
        <div aria-hidden="true" className="absolute inset-0 z-[5] overflow-hidden bg-superficie p-6">
          <div className="mx-auto flex max-w-2xl flex-col gap-4">
            <span className="kodu-skeleton-bloque h-8 w-2/3 self-center" />
            <span className="kodu-skeleton-bloque h-4 w-5/6 self-center" />
            <div className="mt-4 grid grid-cols-2 gap-4">
              <span className="kodu-skeleton-bloque h-28" />
              <span className="kodu-skeleton-bloque h-28" />
              <span className="kodu-skeleton-bloque h-28" />
              <span className="kodu-skeleton-bloque h-28" />
            </div>
            <span className="kodu-skeleton-bloque mt-2 h-10 w-40 self-center" />
          </div>
        </div>
      ) : (
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-[5] overflow-hidden">
          <span className="kodu-ola-generando" />
          <span className="kodu-brillo-generando" />
          <span className="kodu-marco-generando" />
          <span className="kodu-barra-generando" />
        </div>
      )}
      <div className="pointer-events-none absolute inset-x-0 bottom-3 z-[6] flex justify-center">
        <span
          role="status"
          className="flex items-center gap-2 rounded-full border border-linea bg-superficie px-3 py-1.5 text-xs font-medium text-ink-700 shadow-sm"
        >
          <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-linea border-t-brand-600 motion-reduce:animate-none" />
          {enPausa ? 'Sin terminar · en pausa mientras lo probás' : textoFaseGenerando(fase)}
        </span>
      </div>
    </>
  );
}

/**
 * T18: un ícono chico por estado de ítem del checklist, mismo trazo que el
 * resto del editor (SVG a mano, `currentColor`, sin depender de Lucide en
 * React — ver `ChatPanel.tsx`). El color lo pone quien lo usa (vía
 * `className` del contenedor), acá sólo el dibujo.
 */
function IconoEstadoChecklist({ estado }: { estado: ItemChecklistConEstado['estado'] }) {
  if (estado === 'ok') {
    return (
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="M5 13l4.5 4.5L19 8" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  if (estado === 'falla') {
    return (
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path
          d="M12 3.5 22 20H2L12 3.5Z"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinejoin="round"
        />
        <path d="M12 10v4.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        <circle cx="12" cy="17.3" r="1" fill="currentColor" />
      </svg>
    );
  }
  if (estado === 'sinProbar') {
    return (
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <circle cx="12" cy="12" r="8.5" stroke="currentColor" strokeWidth="2" />
        <path d="M12 7.5V12l3 2" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  // sinPrueba: un guion — "no hay nada que decir acá", ni bien ni mal.
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M6 12h12" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
    </svg>
  );
}

const TEXTO_ESTADO_CHECKLIST: Record<ItemChecklistConEstado['estado'], string> = {
  ok: 'Funciona',
  falla: 'Puede fallar',
  sinPrueba: 'Sin prueba automática',
  sinProbar: 'Se prueba después de cada cambio',
};

/** Color del ícono/texto de cada fila — discreto: sólo `falla` se despega
 *  del gris neutro de siempre (mismo rojo que ya usa el resto del editor
 *  para avisos, p. ej. el botón "Quitar" portada). */
const COLOR_ESTADO_CHECKLIST: Record<ItemChecklistConEstado['estado'], string> = {
  ok: 'text-ink-700',
  falla: 'text-red-600',
  sinPrueba: 'text-ink-500',
  sinProbar: 'text-ink-500',
};

const TABS: Array<[Tab, string]> = [
  ['preview', 'Vista previa'],
  ['code', 'Código'],
];

/** Panel derecho: visor, editor de código y ficha del recurso. */
function PreviewPanel(props: PreviewPanelProps) {
  const [tab, setTab] = useState<Tab>('preview');
  const [capturing, setCapturing] = useState(false);
  // Cuál de los dos gatillos (portada sola, o portada-para-publicar) disparó
  // la captura en curso: los dos comparten el mismo iframe, así que sólo uno
  // corre a la vez, pero cada botón necesita saber si es el suyo.
  const [capturingParaPublicar, setCapturingParaPublicar] = useState(false);
  // Vive desde el click hasta que TODA la secuencia (captura + POST + PATCH)
  // termina, no sólo la captura: el switch no se mueve optimistamente
  // (design §3.2), así que mientras esto es true queda deshabilitado con
  // "Publicando…", sin importar en qué paso de la cadena esté.
  const [publicando, setPublicando] = useState(false);
  const [captureError, setCaptureError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [qrAbierto, setQrAbierto] = useState(false);
  // En el celular, "Copiar URL" abre el menú de compartir del teléfono
  // (WhatsApp, Classroom, mail…): ahí copiar y después ir a pegar son dos
  // pasos de más. Se decide después de montar para no desfasar la hidratación.
  const [puedeCompartir, setPuedeCompartir] = useState(false);
  useEffect(() => {
    setPuedeCompartir(typeof navigator.share === 'function' && window.matchMedia('(pointer: coarse)').matches);
  }, []);
  // Descarga y QR van por ruta relativa: así salen del mismo origen que el
  // editor aunque PUBLIC_SITE_URL apunte a otro dominio.
  const rutaPublica = useMemo(() => new URL(props.publicUrl).pathname, [props.publicUrl]);
  // El iframe renderizó al menos una vez con el HTML actual. Sin esto la
  // captura puede salir de un documento en blanco.
  const [listo, setListo] = useState(false);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const timeoutRef = useRef<number | null>(null);
  // El `id` del pedido de captura de portada en curso, para reconocer su
  // propia respuesta si hubiera más de un mensaje en el aire.
  const proximoIdCapturaRef = useRef(0);
  const pendingIdRef = useRef<string | null>(null);
  // T5 (motor-claude, revisor visual): mismo mecanismo de `pedirCaptura`
  // pero TOTALMENTE aparte — id propio, sin tocar `capturing`/`publicando`
  // — para que una captura silenciosa para el revisor nunca se confunda
  // con la del botón de portada, ni le cambie ningún estado visible.
  const proximoIdRevisorRef = useRef(0);
  const revisorPendingIdRef = useRef<string | null>(null);
  const revisorResolverRef = useRef<((dataUrls: string[] | null) => void) | null>(null);
  const revisorTimeoutRef = useRef<number | null>(null);

  // El srcdoc se recalcula sólo cuando cambia el HTML: así el iframe no se
  // recarga al tipear en otros campos del panel.
  const srcDoc = useMemo(
    () => buildPreviewDocument(props.html, { conRevisor: props.verificadorActivo }),
    [props.html, props.verificadorActivo],
  );

  // El srcdoc recién se le da al iframe DESPUÉS de hidratar. Si viniera ya
  // en el HTML del servidor, el navegador lo carga antes de que React
  // enganche `onLoad`: ese "load" se perdía, `listo` quedaba en `false` y
  // "Publicar" y "Guardar portada" seguían deshabilitados hasta que el HTML
  // cambiara (en un recurso recién abierto, para siempre).
  const [hidratado, setHidratado] = useState(false);
  useEffect(() => setHidratado(true), []);

  // ───────────────────────────────────────────────────────────
  // T3: vista previa que se arma mientras la IA escribe ("Progresivo" en
  // Decisiones del dueño). Doble búfer de dos iframes ocultos-uno-visible-uno:
  // el HTML parcial se carga SIEMPRE en el que no se ve, y sólo se muestra
  // una vez que cargó — así el frame visible nunca muestra un documento a
  // medio pintar. Cuando llega el HTML final, se vuelve al iframe de siempre
  // (con el puente de captura, sin tocar nada de lo de arriba).
  // ───────────────────────────────────────────────────────────

  // El tema previo (T2, mismo criterio que `aplicarKitAlTurno` en
  // stream.ts): si el parcial todavía no declaró su propio tema, se usa el
  // que ya tenía el recurso antes de este turno como respaldo.
  const temaPrevio = useMemo(() => temaDe(props.html), [props.html]);

  // El kit recién se aplica (y se empieza a mostrar) una vez que hay `<body`:
  // antes de eso el documento no tiene nada para pintar todavía.
  //
  // `aplicarKitConRedDeSeguridad` y no `aplicarKit` a secas (T11, "Red de
  // seguridad: tema por defecto"): es pura y barata, así que correrla acá
  // también no cuesta nada, y evita que la vista previa en vivo muestre un
  // instante de clases de Tailwind sin estilos (si el modelo todavía no
  // escribió el meta) para después "saltar" al tema por defecto recién
  // cuando el turno termina y el servidor aplica el mismo respaldo
  // (`aplicarKitAlTurno` en stream.ts) — la vista previa queda consistente
  // con lo que termina guardado.
  const kitParcial = useMemo(() => {
    if (props.partialHtml == null || !/<body[\s>]/i.test(props.partialHtml)) return null;
    // Espejo de CDN: mismo motivo que en `buildPreviewDocument`.
    return reescribirScriptsCdn(aplicarKitConRedDeSeguridad(props.partialHtml, { temaPrevio }));
  }, [props.partialHtml, temaPrevio]);

  const hayParcial = props.partialHtml != null;

  const [dobleBufer, setDobleBufer] = useState<{ frente: 0 | 1; srcDocs: [string, string] }>({
    frente: 0,
    srcDocs: ['', ''],
  });
  const ultimoRenderRef = useRef(0);
  const ultimoValorRef = useRef<string | null>(null);
  const timerParcialRef = useRef<number | null>(null);
  const swapTimerRef = useRef<number | null>(null);

  // Throttle de a lo sumo un render por segundo, quedándose con el ÚLTIMO
  // valor (no el primero) cuando llegan varios mientras se espera. La
  // primera vez dispara enseguida (borde de arranque: `ultimoRenderRef`
  // arranca en 0, así que "pasaron más de 1000ms" es cierto de entrada) —
  // quedarse en blanco un segundo entero apenas hay algo que mostrar se ve
  // peor que un re-render de más.
  useEffect(() => {
    ultimoValorRef.current = kitParcial;
    if (kitParcial == null) return;

    function disparar() {
      ultimoRenderRef.current = Date.now();
      timerParcialRef.current = null;
      const valor = ultimoValorRef.current;
      if (valor == null) return;

      setDobleBufer((actual) => {
        const detras: 0 | 1 = actual.frente === 0 ? 1 : 0;
        const srcDocs: [string, string] = [...actual.srcDocs];
        srcDocs[detras] = valor;
        return { ...actual, srcDocs };
      });
    }

    const transcurrido = Date.now() - ultimoRenderRef.current;
    if (transcurrido >= PARTIAL_RENDER_MIN_MS) {
      disparar();
    } else if (timerParcialRef.current == null) {
      timerParcialRef.current = window.setTimeout(disparar, PARTIAL_RENDER_MIN_MS - transcurrido);
    }
    // Si ya hay un timer pendiente no hace falta programar otro: cuando
    // dispare, lee `ultimoValorRef.current`, que para entonces ya tiene este
    // valor más nuevo.
  }, [kitParcial]);

  // Turno nuevo o recién terminado: se limpia el búfer entero, para no
  // arrastrar el HTML de un turno viejo ni un timer colgado al siguiente.
  useEffect(() => {
    if (hayParcial) return;
    setDobleBufer({ frente: 0, srcDocs: ['', ''] });
    ultimoRenderRef.current = 0;
    ultimoValorRef.current = null;
    if (timerParcialRef.current != null) {
      window.clearTimeout(timerParcialRef.current);
      timerParcialRef.current = null;
    }
    if (swapTimerRef.current != null) {
      window.clearTimeout(swapTimerRef.current);
      swapTimerRef.current = null;
    }
  }, [hayParcial]);

  useEffect(() => {
    return () => {
      if (timerParcialRef.current != null) window.clearTimeout(timerParcialRef.current);
      if (swapTimerRef.current != null) window.clearTimeout(swapTimerRef.current);
      if (revisorTimeoutRef.current != null) window.clearTimeout(revisorTimeoutRef.current);
    };
  }, []);

  /**
   * T5 (motor-claude, revisor visual): captura silenciosa del iframe
   * VIGENTE — `opciones` por defecto manda JPEG ~1280px de ancho, calidad
   * 0.8 (lo que pide el revisor), pero quien llama puede pedir otra cosa.
   * `null` si el iframe no está montado, si no contesta en 8s, o si el
   * capturador reportó un error — nunca tira.
   *
   * T4 round 5 (motor-claude): devuelve un ARRAY (1 elemento salvo
   * `opciones.paginaCompleta` con un documento alto, ver `preview.ts`) —
   * el bridge manda `dataUrls` con eso puesto, o el `dataUrl` único de
   * siempre en cualquier otro caso (se envuelve en un array de 1 acá).
   */
  function capturarParaRevisor(opciones?: OpcionesCaptura): Promise<string[] | null> {
    return new Promise((resolve) => {
      const frame = iframeRef.current?.contentWindow;
      if (!frame) {
        resolve(null);
        return;
      }
      const id = `revisor-${++proximoIdRevisorRef.current}`;
      revisorPendingIdRef.current = id;
      revisorResolverRef.current = resolve;
      frame.postMessage(
        { type: CAPTURE_REQUEST, id, opciones: opciones ?? { formato: 'jpeg', calidad: 0.8, anchoMax: 1280 } },
        '*',
      );
      if (revisorTimeoutRef.current != null) window.clearTimeout(revisorTimeoutRef.current);
      revisorTimeoutRef.current = window.setTimeout(() => {
        if (revisorPendingIdRef.current === id) {
          revisorPendingIdRef.current = null;
          revisorResolverRef.current = null;
          resolve(null);
        }
      }, 8_000);
    });
  }

  useEffect(() => {
    function onMessageRevisor(event: MessageEvent) {
      if (event.source !== iframeRef.current?.contentWindow) return;
      if (!event.data || event.data.type !== CAPTURE_RESULT) return;
      if (revisorPendingIdRef.current === null || event.data.id !== revisorPendingIdRef.current) return;
      revisorPendingIdRef.current = null;
      if (revisorTimeoutRef.current != null) {
        window.clearTimeout(revisorTimeoutRef.current);
        revisorTimeoutRef.current = null;
      }
      const resolve = revisorResolverRef.current;
      revisorResolverRef.current = null;
      if (event.data.error) {
        resolve?.(null);
      } else if (Array.isArray(event.data.dataUrls)) {
        resolve?.(event.data.dataUrls.filter((u: unknown): u is string => typeof u === 'string'));
      } else if (typeof event.data.dataUrl === 'string') {
        resolve?.([event.data.dataUrl]);
      } else {
        resolve?.(null);
      }
    }
    window.addEventListener('message', onMessageRevisor);
    return () => window.removeEventListener('message', onMessageRevisor);
  }, []);

  // Se avisa UNA sola vez, al montar: `capturarParaRevisor` no depende de
  // estado propio (lee `iframeRef`/los refs al momento de llamarse), así
  // que la referencia es estable para toda la vida del componente.
  const onCapturadorListoRef = useRef(props.onCapturadorListo);
  onCapturadorListoRef.current = props.onCapturadorListo;
  useEffect(() => {
    onCapturadorListoRef.current?.(capturarParaRevisor);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /**
   * El frame de atrás terminó de cargar: se muestra, con un margen corto para
   * que el JIT de Tailwind del kit (corre solo, async, apenas carga el
   * documento) ya haya pintado — sin esto se ve un flash sin estilos apenas
   * se muestra. `contenido` viene del render que armó ESTE `onLoad`: si está
   * vacío es el placeholder inicial (todo iframe con `srcDoc=""` dispara
   * "load" igual), no hay nada que mostrar todavía.
   */
  function alCargarParcial(indice: 0 | 1, contenido: string) {
    return () => {
      if (!contenido) return;
      // El docente está probando el parcial de adelante: dar vuelta el búfer
      // le borraría lo que hizo. Queda anotado y se muestra al soltar.
      if (probandoParcialRef.current) {
        parcialEnEsperaRef.current = indice;
        return;
      }
      if (swapTimerRef.current != null) window.clearTimeout(swapTimerRef.current);
      swapTimerRef.current = window.setTimeout(() => {
        swapTimerRef.current = null;
        // La pausa pudo empezar mientras corría este margen.
        if (probandoParcialRef.current) {
          parcialEnEsperaRef.current = indice;
          return;
        }
        setDobleBufer((actual) => (actual.frente === indice ? actual : { ...actual, frente: indice }));
      }, PARTIAL_SWAP_DELAY_MS);
    };
  }

  // Recién se muestra el doble búfer una vez que el frame de adelante tiene
  // contenido real: si no, con el turno recién arrancado (buffer todavía
  // `['','']`) se vería un iframe en blanco tapando al de siempre.
  const parcialListoParaMostrar = hayParcial && dobleBufer.srcDocs[dobleBufer.frente] !== '';

  // Pausa del doble búfer mientras el docente prueba el parcial: un clic
  // adentro le da el foco al iframe de adelante (y la página pierde el
  // suyo); salir del panel o volver a la página la levanta. Mientras tanto
  // los parciales nuevos se siguen cargando en el frame de atrás.
  const [probandoParcial, setProbandoParcial] = useState(false);
  const probandoParcialRef = useRef(false);
  const parcialEnEsperaRef = useRef<0 | 1 | null>(null);
  const parcialesRef = useRef<[HTMLIFrameElement | null, HTMLIFrameElement | null]>([null, null]);
  const contenedorVistaRef = useRef<HTMLDivElement | null>(null);

  function pausarSiPrueba() {
    const activo = document.activeElement;
    const enFrente = parcialesRef.current[dobleBufer.frente];
    if (!parcialListoParaMostrar || activo == null || activo !== enFrente) return;
    probandoParcialRef.current = true;
    setProbandoParcial(true);
  }

  function soltarPrueba() {
    if (!probandoParcialRef.current) return;
    probandoParcialRef.current = false;
    setProbandoParcial(false);
    const enEspera = parcialEnEsperaRef.current;
    parcialEnEsperaRef.current = null;
    if (enEspera != null) setDobleBufer((actual) => ({ ...actual, frente: enEspera }));
  }

  useEffect(() => {
    if (!parcialListoParaMostrar) {
      probandoParcialRef.current = false;
      parcialEnEsperaRef.current = null;
      setProbandoParcial(false);
      return;
    }
    // `blur` llega antes de que `activeElement` apunte al iframe.
    const alPerderFoco = () => window.setTimeout(pausarSiPrueba, 0);
    // Los iframes tapan el panel entero, así que el contenedor nunca recibe
    // `pointerleave`: la salida se nota cuando la página vuelve a ver el
    // puntero sobre algo de afuera. Se le saca el foco al iframe para que un
    // clic nuevo adentro vuelva a pausar (si no, no hay `blur` que lo note).
    const alSalirDelPanel = (event: PointerEvent) => {
      if (!probandoParcialRef.current) return;
      if (contenedorVistaRef.current?.contains(event.target as Node)) return;
      parcialesRef.current.forEach((frame) => frame?.blur());
      soltarPrueba();
    };
    window.addEventListener('blur', alPerderFoco);
    window.addEventListener('focus', soltarPrueba);
    document.addEventListener('pointerover', alSalirDelPanel);
    return () => {
      window.removeEventListener('blur', alPerderFoco);
      window.removeEventListener('focus', soltarPrueba);
      document.removeEventListener('pointerover', alSalirDelPanel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parcialListoParaMostrar, dobleBufer.frente]);

  // Un HTML nuevo es un documento nuevo por renderizar: hasta que no llegue
  // su propio "load", una captura saldría del documento anterior o de uno en
  // blanco.
  useEffect(() => {
    setListo(false);
  }, [srcDoc]);

  useEffect(() => {
    function onMessage(event: MessageEvent) {
      // El iframe es sandbox sin allow-same-origin: su origen es "null", así que
      // se valida por la ventana que emitió, no por el origen.
      if (event.source !== iframeRef.current?.contentWindow) return;
      if (!event.data || event.data.type !== CAPTURE_RESULT) return;
      if (pendingIdRef.current === null || event.data.id !== pendingIdRef.current) return;
      pendingIdRef.current = null;

      if (timeoutRef.current) {
        window.clearTimeout(timeoutRef.current);
        timeoutRef.current = null;
      }
      setCapturing(false);

      if (event.data.error) {
        setCaptureError(String(event.data.error));
        if (capturingParaPublicar) setPublicando(false);
        return;
      }

      setCaptureError(null);
      const publicar = capturingParaPublicar;
      void props
        .onScreenshot(String(event.data.dataUrl), publicar ? { publicar: true } : undefined)
        .finally(() => {
          if (publicar) setPublicando(false);
        });
    }

    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [props, capturingParaPublicar]);

  function pedirCaptura(opciones?: { publicar?: boolean }) {
    const frame = iframeRef.current?.contentWindow;
    if (!frame) return;

    const publicar = !!opciones?.publicar;
    const id = String(++proximoIdCapturaRef.current);
    pendingIdRef.current = id;
    setCapturing(true);
    setCapturingParaPublicar(publicar);
    setCaptureError(null);
    if (publicar) setPublicando(true);
    frame.postMessage({ type: CAPTURE_REQUEST, id }, '*');

    // Si el iframe no contesta (script bloqueado, sin internet), no dejamos el
    // botón colgado para siempre: se levanta como un error reintentable, no
    // como un apagado silencioso.
    if (timeoutRef.current) window.clearTimeout(timeoutRef.current);
    timeoutRef.current = window.setTimeout(() => {
      setCapturing(false);
      setCaptureError('La captura tardó demasiado. Probá de nuevo.');
      if (publicar) setPublicando(false);
    }, 15_000);
  }

  async function copyUrl() {
    if (puedeCompartir) {
      try {
        await navigator.share({ title: props.title, url: props.publicUrl });
        medir('enlace_compartido');
        return;
      } catch (error) {
        // Cerrar el menú sin elegir nada no es un error; cualquier otra falla
        // cae a copiar, que siempre sirve.
        if (error instanceof DOMException && error.name === 'AbortError') return;
      }
    }
    try {
      await navigator.clipboard.writeText(props.publicUrl);
      medir('enlace_copiado');
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1_800);
    } catch {
      setCopied(false);
    }
  }

  return (
    <section className="flex h-full min-h-0 w-full flex-col bg-sutil">
      <header className="flex flex-wrap items-center gap-1.5 border-b border-linea bg-superficie px-3 py-2 sm:gap-2 lg:min-h-13">
        <div className="order-1 flex rounded-lg bg-sutil p-0.5" role="tablist">
          {TABS.map(([value, label]) => (
            <button type="button"
              key={value}
              role="tab"
              aria-selected={tab === value}
              onClick={() => {
                setTab(value);
                if (value === 'code' && tab !== 'code') medir('pestana_codigo');
              }}
              className={`rounded-md px-2.5 py-1.5 text-sm font-medium transition-colors sm:px-3 ${
                tab === value ? 'bg-superficie text-ink-900 shadow-sm' : 'text-ink-500 hover:text-ink-700'
              }`}
            >
              {label}
            </button>
          ))}
        </div>


        {/* Portada y publicación viven acá arriba, al alcance de la mano y no
            escondidas en otra pestaña: son las dos cosas que uno toca justo
            cuando termina de mirar el recurso. En el celular no entran las
            cuatro en un renglón: "Copiar URL" y "Abrir" suben al lado de las
            pestañas y portada + publicar quedan en el renglón de abajo. */}
        <div className="order-3 flex w-full flex-wrap items-center gap-1.5 sm:order-2 sm:ml-auto sm:w-auto">
          <button
            type="button"
            onClick={() => pedirCaptura()}
            disabled={capturing}
            className="relative rounded-lg px-2.5 py-2 text-[13px] font-semibold text-ink-700 transition-colors hover:bg-sutil disabled:opacity-60"
            title={
              props.portadaVieja
                ? 'El recurso cambió después de la última portada.'
                : 'Guarda una foto de la vista previa como portada de la galería'
            }
          >
            {capturing && !capturingParaPublicar
              ? 'Capturando…'
              : props.portadaVieja
                ? 'Actualizar portada'
                : props.screenshotUrl
                  ? 'Cambiar portada'
                  : 'Sacar portada'}
            {props.portadaVieja && (
              <>
                <span
                  aria-hidden="true"
                  className="absolute -top-0.5 -right-0.5 h-1.5 w-1.5 rounded-full bg-brand-600"
                />
                <span className="sr-only">La portada quedó desactualizada.</span>
              </>
            )}
          </button>

          {props.screenshotUrl && (
            <button
              type="button"
              onClick={props.onDeleteScreenshot}
              className="px-1 text-[13px] text-ink-500 underline underline-offset-2 hover:text-red-600"
            >
              Quitar
            </button>
          )}

          <label
            className="flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-[13px] font-semibold text-ink-700 hover:bg-sutil"
            title={props.isInGallery ? 'Publicado en la galería' : 'Publicar en la galería institucional'}
          >
            <input
              type="checkbox"
              checked={props.isInGallery}
              disabled={publicando || (!props.isInGallery && !listo)}
              aria-busy={publicando}
              onChange={(event) => {
                if (event.target.checked) {
                  setPublicando(true);
                  void props.onAntesDePublicar().then(() => pedirCaptura({ publicar: true }));
                } else {
                  props.onDespublicar();
                }
              }}
              className="sr-only"
            />
            <span
              aria-hidden="true"
              className={`flex h-4 w-7 shrink-0 items-center rounded-full p-0.5 transition-colors ${
                props.isInGallery ? 'bg-brand-600' : 'bg-ink-500/45'
              }`}
            >
              <span
                className={`h-3 w-3 rounded-full bg-white shadow-sm transition-transform ${
                  props.isInGallery ? 'translate-x-3' : 'translate-x-0'
                }`}
              />
            </span>
            {/* Visible también en el celular: sin el texto, el interruptor
                quedaba suelto (no se entendía qué prendía) y sin nombre para
                lectores de pantalla. */}
            <span>{publicando ? 'Publicando…' : 'Publicar'}</span>
          </label>

          {/* En el celular va en este renglón: arriba, al lado de las
              pestañas, ya no entraba. */}
          <BotonDescargar href={`${rutaPublica}/descargar`} className="ml-auto sm:hidden" />
        </div>

        {/* Abrir, QR y descargar son íconos con su nombre al pasar por encima;
            el botón lleno es el que más se usa al terminar: llevar el link. */}
        <div className="order-2 ml-auto flex items-center gap-1 sm:order-3 sm:ml-0 sm:border-l sm:border-linea sm:pl-2">
          <a
            href={props.publicUrl}
            target="_blank"
            rel="noopener noreferrer"
            title="Abrir en otra pestaña"
            aria-label="Abrir"
            className="kodu-btn-icono"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M14 4h6v6M20 4l-9 9M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4" />
            </svg>
          </a>
          {/* Para proyectar en clase: en el celular no hace falta. */}
          <button
            type="button"
            onClick={() => {
              setQrAbierto(true);
              medir('qr_abierto');
            }}
            title="Mostrar un código QR para que los chicos entren con el celular"
            aria-label="Mostrar código QR"
            data-abrir-qr
            className="kodu-btn-icono max-sm:hidden"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="3" y="3" width="7" height="7" rx="1" />
              <rect x="14" y="3" width="7" height="7" rx="1" />
              <rect x="3" y="14" width="7" height="7" rx="1" />
              <path d="M14 14h3v3M21 14v.01M14 21h7M21 17v4" />
            </svg>
          </button>
          <BotonDescargar href={`${rutaPublica}/descargar`} className="max-sm:hidden" />
          <button type="button" onClick={copyUrl} className="kodu-btn-primary ml-1 px-3.5 py-2 text-[13px]" data-compartir-link>
            {copied ? '¡Copiada!' : puedeCompartir ? 'Compartir' : 'Copiar URL'}
          </button>
        </div>
      </header>

      <DialogoQr abierto={qrAbierto} onCerrar={() => setQrAbierto(false)} publicUrl={props.publicUrl} titulo={props.title} />

      <div ref={contenedorVistaRef} className="relative min-h-0 flex-1">
        {/* El iframe queda SIEMPRE montado y a tamaño completo; las otras
            pestañas se dibujan ENCIMA, opacas. Dos motivos:
             - desmontarlo reiniciaba el recurso al cambiar de pestaña (adiós al
               quiz que el docente estaba probando a medias);
             - esconderlo con `display:none` le saca el layout, y entonces la
               captura sale de 0×0. Tapado conserva sus medidas y se puede
               capturar desde la ficha.
            `inert` evita que se pueda tabular hacia algo que no se ve. */}
        <iframe
          ref={iframeRef}
          title="Vista previa del recurso"
          srcDoc={hidratado ? srcDoc : undefined}
          onLoad={() => { if (hidratado) setListo(true); }}
          // Sin allow-same-origin: el recurso no puede tocar la sesión del docente.
          sandbox="allow-scripts allow-popups allow-forms allow-modals"
          data-kodu-frente={parcialListoParaMostrar ? 'false' : 'true'}
          className={`absolute inset-0 h-full w-full border-0 bg-superficie ${
            parcialListoParaMostrar ? 'pointer-events-none opacity-0' : ''
          }`}
          inert={tab !== 'preview' || parcialListoParaMostrar}
        />

        {/* T3: doble búfer para la vista previa que se arma mientras la IA
            escribe. Dos iframes SIN el puente de captura (preview.ts) y con
            sandbox más chico: un script a medio escribir puede tirar errores
            sueltos y acá se ignoran a propósito — nada escucha `message` de
            estos frames. Ocupan el mismo lugar que el iframe de arriba
            (mismo `absolute inset-0`), así que alternar entre los tres no
            mueve el layout del panel. */}
        {([0, 1] as const).map((indice) => {
          const esFrente = parcialListoParaMostrar && dobleBufer.frente === indice;
          return (
            <iframe
              key={indice}
              ref={(el) => {
                parcialesRef.current[indice] = el;
              }}
              title={`Vista previa parcial ${indice + 1}`}
              srcDoc={dobleBufer.srcDocs[indice]}
              onLoad={alCargarParcial(indice, dobleBufer.srcDocs[indice])}
              sandbox="allow-scripts"
              data-kodu-frente={esFrente ? 'true' : 'false'}
              className={`absolute inset-0 h-full w-full border-0 bg-superficie ${
                esFrente ? '' : 'pointer-events-none opacity-0'
              }`}
              inert={tab !== 'preview' || !esFrente}
            />
          );
        })}

        {props.aiPhase !== 'idle' && props.aiPhase !== 'uploading' && (
          <CapaGenerando
            fase={props.aiPhase}
            sinCodigo={!parcialListoParaMostrar && esRecursoInicial(props.html)}
            enPausa={probandoParcial}
          />
        )}

        {tab === 'code' && (
          <div className="absolute inset-0 z-10 overflow-auto bg-sutil">
            <Suspense
              fallback={<p className="p-4 text-sm text-ink-500">Cargando editor de código…</p>}
            >
              <CodeEditor value={props.html} onChange={props.onHtmlChange} />
            </Suspense>
          </div>
        )}

      </div>

      {/* Nombre y descripcion se editan acá, a la vista, en vez de vivir en una
          pestaña aparte: son dos campos, no una pantalla. */}
      <footer className="border-t border-linea bg-superficie px-3 py-2">
        {captureError && (
          <p role="alert" className="mb-2 rounded-lg bg-red-50 px-3 py-1.5 text-xs text-red-700">
            {captureError}{' '}
            <button
              type="button"
              onClick={() => setCaptureError(null)}
              className="underline hover:text-red-800"
            >
              Entendido
            </button>
          </p>
        )}

        {/* T12 ("Autoprueba + autocorrección"): discreto a propósito — no es
            un error del docente ni bloquea nada, sólo una señal de que
            conviene mirar el recurso con más atención. Sin botón de cerrar:
            se limpia sola cuando el HTML vuelve a cambiar (ver Workspace.tsx). */}
        {props.autopruebaAdvertencia && (
          <p className="mb-2 rounded-lg bg-sutil px-3 py-1.5 text-xs text-ink-600">
            Probamos el recurso y algo puede no funcionar bien. Si lo notás, contalo en el chat.
          </p>
        )}

        {/* T18 (round 4, "checklist del docente"): "Esto es lo que probé" —
            discreto y PLEGADO por default (design decisions de la tarea: no
            tapa la vista previa), pero visible por default, sin bandera —
            sólo dice lo que se probó. Ausente entero sin checklist (nunca
            "0 de 0"). `<details>` da abrir/cerrar accesible por teclado sin
            armar el manejo de foco a mano — mismo patrón que la lista de
            adjuntos de ChatPanel. */}
        {props.checklist.length > 0 && (
          <details className="mb-2 rounded-lg bg-sutil px-3 py-1.5 text-xs text-ink-600">
            {/* Sin marcador propio: el triángulo nativo de `<summary>` ya es
                accesible y con foco visible en los tres navegadores, mismo
                criterio que la lista de adjuntos de ChatPanel. */}
            <summary className="cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-1">
              Esto es lo que probé · {contarChecklistOk(props.checklist)} de {props.checklist.length}
            </summary>

            <ul className="mt-1.5 space-y-1.5">
              {props.checklist.map((item) => (
                <li key={item.id} className={`flex items-start gap-1.5 ${COLOR_ESTADO_CHECKLIST[item.estado]}`}>
                  <span className="mt-0.5 shrink-0">
                    <IconoEstadoChecklist estado={item.estado} />
                  </span>
                  <span>
                    <span className="sr-only">{TEXTO_ESTADO_CHECKLIST[item.estado]}: </span>
                    {item.texto}
                    {item.estado === 'falla' && item.detalle && (
                      <span className="block text-[0.7rem] text-ink-500">{item.detalle}</span>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </details>
        )}

        {/* T4 (`odd/tasks/verificador.md`): el panel del verificador — misma
            familia visual que "Esto es lo que probé" de arriba (discreto,
            `<details>` plegado por default cuando hay lista para no tapar la
            vista previa). `aria-live="polite"` en el contenedor entero: pasa
            de "corriendo" a "resultado" (y, tras el botón, a "arreglando"/
            "arreglado"/"fallo-arreglo") sin que el docente tenga que estar
            mirando fijo este renglón para enterarse. `'inactivo'` no dibuja
            nada — sin motor configurado, el editor queda idéntico a como
            era antes de T4. */}
        {props.verificador.fase !== 'inactivo' && (
          <div aria-live="polite">
            {props.verificador.fase === 'corriendo' && (
              <p className="mb-2 rounded-lg bg-sutil px-3 py-1.5 text-xs text-ink-600">
                <span className="t-shimmer">Revisando el recurso…</span>
              </p>
            )}

            {/* T15 (motor-claude, "haiku-pulido"): misma pieza visual que
                'corriendo', sólo con otro texto — ver el comentario de la
                fase en verificador.ts. */}
            {props.verificador.fase === 'puliendo' && (
              <p className="mb-2 rounded-lg bg-sutil px-3 py-1.5 text-xs text-ink-600">
                <span className="t-shimmer">Puliendo el diseño…</span>
              </p>
            )}

            {props.verificador.fase === 'resultado' && (
              <>
                {props.verificador.accionables.length === 0 && props.verificador.contenido.length === 0 && (
                  <p className="mb-2 rounded-lg bg-sutil px-3 py-1.5 text-xs text-ink-600">
                    Revisé el recurso y no encontré problemas.
                  </p>
                )}

                {props.verificador.accionables.length > 0 && (
                  <details className="mb-2 rounded-lg bg-sutil px-3 py-1.5 text-xs text-ink-600">
                    <summary className="cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-1">
                      Revisé el recurso y encontré {textoCantidadProblemas(props.verificador.accionables.length)}:
                    </summary>

                    <ul className="mt-1.5 space-y-1.5">
                      {props.verificador.accionables.map((problema, indice) => (
                        <li key={indice}>
                          <span>{problema.que}</span>
                          <span className="block text-[0.7rem] text-ink-500">{problema.como_reproducir}</span>
                        </li>
                      ))}
                    </ul>

                    <button
                      type="button"
                      onClick={props.onArreglarVerificador}
                      title="Aplica los arreglos que encontró el revisor"
                      className="kodu-btn-primary mt-2"
                    >
                      ¿Las arreglo?
                    </button>
                  </details>
                )}

                {props.verificador.contenido.length > 0 && (
                  <div className="mb-2 rounded-lg bg-sutil px-3 py-1.5 text-xs text-ink-600">
                    <p className="font-medium text-ink-700">Revisá este dato:</p>
                    <ul className="mt-1 space-y-1">
                      {props.verificador.contenido.map((problema, indice) => (
                        <li key={indice}>{problema.que}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </>
            )}

            {props.verificador.fase === 'arreglando' && (
              <p className="mb-2 rounded-lg bg-sutil px-3 py-1.5 text-xs text-ink-600">
                <span className="t-shimmer">Aplicando los arreglos…</span>
              </p>
            )}

            {props.verificador.fase === 'arreglado' && (
              <p className="mb-2 rounded-lg bg-sutil px-3 py-1.5 text-xs text-ink-600">
                Aplicamos los arreglos que encontramos.
              </p>
            )}

            {props.verificador.fase === 'fallo-arreglo' && (
              <p className="mb-2 rounded-lg bg-sutil px-3 py-1.5 text-xs text-ink-600">
                No pudimos aplicar los arreglos. Probalo de nuevo desde el chat.
              </p>
            )}
          </div>
        )}

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <input
            value={props.title}
            maxLength={120}
            aria-label="Título del recurso"
            placeholder="Nombre del recurso"
            onChange={(event) => props.onMetaChange({ title: event.target.value })}
            className="w-full rounded-lg border border-transparent bg-transparent px-2 py-1 text-sm font-semibold text-ink-900 transition-colors hover:border-linea focus:border-brand-500 focus:bg-superficie focus:outline-none sm:w-44 xl:w-56"
          />

          <input
            value={props.description}
            maxLength={400}
            aria-label="Descripción del recurso"
            placeholder="Descripción: qué enseña y para qué grado"
            onChange={(event) => props.onMetaChange({ description: event.target.value })}
            className="w-full min-w-0 flex-1 truncate rounded-lg border border-transparent bg-transparent px-2 py-1 text-sm text-ink-700 transition-colors hover:border-linea focus:border-brand-500 focus:bg-superficie focus:outline-none"
          />

          {/* Materia y nivel: lo que usan los filtros de la galería. */}
          <div className="flex shrink-0 gap-2">
            <select
              value={props.subject}
              aria-label="Materia del recurso"
              onChange={(event) => props.onMetaChange({ subject: event.target.value })}
              className={`rounded-lg border ${props.isInGallery && !props.subject ? 'border-amber-600' : 'border-linea'} bg-superficie px-2 py-1.5 text-[13px] text-ink-700 focus:border-brand-500 focus:outline-none sm:max-w-32`}
            >
              <option value="">Materia</option>
              {MATERIAS.map((materia) => (
                <option key={materia} value={materia}>
                  {materia}
                </option>
              ))}
            </select>
            <select
              value={props.level}
              aria-label="Nivel del recurso"
              onChange={(event) => props.onMetaChange({ level: event.target.value })}
              className={`rounded-lg border ${props.isInGallery && !props.level ? 'border-amber-600' : 'border-linea'} bg-superficie px-2 py-1.5 text-[13px] text-ink-700 focus:border-brand-500 focus:outline-none sm:max-w-32`}
            >
              <option value="">Nivel</option>
              {NIVELES.map((nivel) => (
                <option key={nivel} value={nivel}>
                  {nivel}
                </option>
              ))}
            </select>
          </div>

          <span className="shrink-0 text-[13px] text-ink-500">
            {props.saving ? 'Guardando…' : props.notice}
          </span>
          {/* Publicado: un atajo para verlo como lo ven los demás docentes. */}
          {props.isInGallery && (
            <a
              href={`/gallery?orden=nuevos#recurso-${rutaPublica.split('/').pop()}`}
              target="_blank"
              rel="noopener noreferrer"
              className="shrink-0 text-[13px] font-medium text-brand-600 hover:underline"
              data-ver-en-galeria
            >
              Ver en la galería
            </a>
          )}
        </div>

        {props.isInGallery && (!props.subject || !props.level) && (
          <p className="mt-2 rounded-lg bg-amber-50 px-3 py-1.5 text-xs text-amber-800" role="status" data-falta-materia-nivel>
            {!props.subject && !props.level
              ? 'Elegí la materia y el nivel'
              : !props.subject
                ? 'Elegí la materia'
                : 'Elegí el nivel'}{' '}
            para que otros docentes encuentren este recurso con los filtros de la galería.
          </p>
        )}
      </footer>

    </section>
  );
}

export default PreviewPanel;

/** Un solo .html con todo adentro (src/lib/descarga.ts): para el aula sin internet o el pendrive. */
function BotonDescargar({ href, className }: { href: string; className: string }) {
  return (
    <a
      href={href}
      download
      title="Descargar un archivo que se abre sin internet"
      aria-label="Descargar para usar sin internet"
      data-descargar-recurso
      className={`kodu-btn-icono ${className}`}
    >
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M12 4v11M7 10l5 5 5-5M5 20h14" />
      </svg>
    </a>
  );
}
