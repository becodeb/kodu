import { useRef, useState, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import { streamAutocorreccion } from '../../lib/client/api.ts';
import { ejecutarAutopruebaEnIframe, type ResultadoAutopruebaCliente } from '../../lib/client/autoprueba.ts';
import {
  decidirTipoVerificacion,
  separarProblemasParaPanel,
  verificarRecurso,
  type EstadoPanelVerificador,
} from '../../lib/client/verificador.ts';
import { empeoroTrasPulido, pulirRecurso, revertirPulido } from '../../lib/client/pulido.ts';
import { fingerprintHtml } from '../../lib/ai/fingerprint.ts';
import { necesitaCorreccion, type ResultadoPrueba } from '../../lib/ai/autoprueba.ts';
import type { OpcionesCaptura } from '../../lib/preview.ts';
import type { Problema } from '../../lib/ai/verificador.ts';
import type { AiPhase } from '../../lib/workspace-types.ts';

/**
 * Todo lo que corre DESPUÉS de que el modelo devuelve el HTML de un turno:
 * autoprueba en un iframe oculto (con hasta dos rondas de corrección), el
 * verificador (revisor visual o de texto, con su arreglo silencioso o el
 * botón "¿Las arreglo?") y el pulido visual de "haiku-pulido".
 *
 * Vivía dentro de `Workspace.tsx`. Se llama en cada render, igual que antes
 * se redefinían estas funciones en el cuerpo del componente: cada función
 * ve los valores de `deps` del render en que se creó, el mismo cierre que
 * tenían. Lo que es sólo de este pipeline (estado del panel, controladores
 * de cada paso) vive acá; lo que comparte con el resto del editor llega por
 * `deps`.
 */
export interface DependenciasVerificador {
  projectId: string;
  verificadorActivo: boolean;
  pulidoActivo: boolean;
  /** El HTML vigente de ESTE render (sólo lo usa "¿Las arreglo?"). */
  html: string;
  setHtml: Dispatch<SetStateAction<string>>;
  setAiPhase: Dispatch<SetStateAction<AiPhase>>;
  setUltimasPruebas: Dispatch<SetStateAction<ResultadoPrueba[] | null | undefined>>;
  setAutopruebaAdvertencia: Dispatch<SetStateAction<boolean>>;
  screenshotUrl: string | null;
  setPortadaVieja: Dispatch<SetStateAction<boolean>>;
  /** El `AbortController` del turno, compartido con "Detener". */
  abortador: MutableRefObject<AbortController | null>;
  codeEditedByTeacher: MutableRefObject<boolean>;
}

export function useVerificador(deps: DependenciasVerificador) {
  const {
    projectId,
    html,
    setHtml,
    setAiPhase,
    setUltimasPruebas,
    setAutopruebaAdvertencia,
    screenshotUrl,
    setPortadaVieja,
    abortador,
    codeEditedByTeacher,
  } = deps;


  /**
   * T4 (`odd/tasks/verificador.md`): estado del panel del verificador —
   * `PreviewPanel` sólo lo renderiza, nunca decide una transición por su
   * cuenta. Se resetea a `{fase:'inactivo'}` en los MISMOS puntos que
   * `autopruebaAdvertencia`/`ultimasPruebas` de arriba (nuevo turno,
   * deshacer, cambio de versión, edición a mano — ver `cancelarVerificacion`
   * más abajo): un resultado de un HTML que ya no es el vigente no le sirve
   * a nadie.
   */
  const [verificador, setVerificador] = useState<EstadoPanelVerificador>({ fase: 'inactivo' });

  /** La verificación EN CURSO (si hay una): su huella y el `AbortController`
   *  para poder cortarla si el HTML cambia mientras tanto (T4: "abort the
   *  fetch on any of those"). `null` cuando no hay ninguna corriendo. */
  const verificacionRef = useRef<{ fingerprint: string; controller: AbortController } | null>(null);

  /** T11 (motor-claude): cuánto tardó la ÚLTIMA autoprueba del navegador en
   *  este turno (`resultado.detalles.duracionMs`, medida con
   *  `performance.now()` dentro del iframe sandboxeado) — `iniciarVerificacion`
   *  la lee y la manda en el mismo pedido a `/api/chat/verificar` (ningún
   *  viaje de red nuevo), y la vacía después de leerla para que un turno sin
   *  self-test medible nunca reuse el valor de uno anterior. */
  const ultimoSelfTestDuracionRef = useRef<number | null>(null);

  /** T5 (motor-claude, revisor visual): la captura silenciosa que
   *  `PreviewPanel` registra una vez al montar (`onCapturadorListo`). `null`
   *  hasta que el panel monta — `iniciarVerificacion` lo trata como "no se
   *  pudo capturar" en ese caso, nunca como un error que avisar. */
  const capturadorRevisorRef = useRef<((opciones?: OpcionesCaptura) => Promise<string[] | null>) | null>(null);

  /** T4 (item 4, "con no verifier engine ... nada se renderiza"): una vez
   *  que el motor contestó "desactivado" en ESTA sesión, no tiene sentido
   *  volver a llamarlo en cada turno — se cachea hasta que se recargue la
   *  página (si el admin lo prende mientras tanto, un refresh alcanza para
   *  que se note).
   *
   *  T7 (follow-up 2026-09-26, "el verificador es estrictamente opcional"):
   *  arranca en `true` directamente cuando `verificadorActivo` (el servidor)
   *  ya dijo que no hay motor — así `iniciarVerificacion` corta en su PRIMERA
   *  línea, antes de tocar `setVerificador`/`fetch`, y nunca hay un pedido a
   *  `/api/chat/verificar`, nunca se pinta el panel, nunca hay nada que
   *  loguear. Mismo mecanismo que ya existía para "el motor contestó
   *  desactivado", sólo que ahora también arranca prendido cuando el
   *  servidor ya lo sabía de antemano. */
  const verificadorDesactivadoRef = useRef(!deps.verificadorActivo);

  /**
   * Hallazgo de revisión (motor-claude, pre-deploy): el arreglo SILENCIOSO
   * del revisor visual (T5, dentro de `iniciarVerificacion` más abajo) usa
   * su PROPIO `AbortController` (`controllerArreglo`) — para cuando ese
   * bloque arranca, `verificacionRef.current` YA se vació (la verificación
   * que lo disparó ya terminó), así que `cancelarVerificacion` no tenía
   * ninguna referencia para cortarlo. Un mensaje nuevo, un deshacer o una
   * edición a mano mientras ese arreglo silencioso seguía corriendo en
   * segundo plano lo dejaban terminar igual — y terminaba llamando
   * `setHtml` con un resultado calculado sobre HTML que ya no es el
   * vigente (ver el guard de `signal.aborted` en
   * `aplicarCorreccionDesdeVerificador`, más abajo). `null` cuando no hay
   * ningún arreglo silencioso corriendo.
   */
  const correccionSilenciosaRef = useRef<AbortController | null>(null);

  /**
   * T15 (motor-claude, "haiku-pulido", client wiring): el `AbortController`
   * del pulido visual EN CURSO (si hay uno) — mismo tratamiento que
   * `correccionSilenciosaRef`: un mensaje nuevo, un deshacer o una edición
   * a mano mientras el pulido todavía corre en segundo plano lo corta
   * (`cancelarVerificacion`, abajo), y `ejecutarPulido` nunca aplica un
   * resultado calculado sobre HTML que ya no es el vigente.
   */
  const pulidoRef = useRef<AbortController | null>(null);

  /** Corta cualquier verificación en curso y deja el panel como si nunca
   *  hubiera arrancado — mismo punto en el que ya se limpiaban
   *  `autopruebaAdvertencia`/`ultimasPruebas` (T4: "drop the result if the
   *  current HTML changed meanwhile"). */
  function cancelarVerificacion() {
    verificacionRef.current?.controller.abort();
    verificacionRef.current = null;
    correccionSilenciosaRef.current?.abort();
    correccionSilenciosaRef.current = null;
    pulidoRef.current?.abort();
    pulidoRef.current = null;
    setVerificador({ fase: 'inactivo' });
  }

  /**
   * T12 (round 3, "Autoprueba + autocorrección"): el último paso, opcional,
   * de un turno que cambió el recurso — `handleSend` la llama sobre el HTML
   * final del turno. Corre la autoprueba de T11 en un iframe oculto; si
   * encuentra errores reales o un reinicio roto, pide hasta 2 rondas de
   * corrección puntual (razonamiento "low", server-side) y vuelve a probar
   * cada una.
   *
   * Discreta: nunca toca el chat. Si la autoprueba
   * no se pudo correr (timeout, "Detener") no hay NADA que avisar — no es
   * que el recurso esté mal, es que no se llegó a saber. El aviso discreto
   * en el panel de vista previa (`autopruebaAdvertencia`) es SÓLO para
   * "se probó y sigue fallando después de corregir dos veces".
   *
   * T4 (`odd/tasks/verificador.md`): devuelve el HTML con el que termina
   * (`htmlActual` en cada salida, incluidas las tempranas) — `handleSend` lo
   * necesita para arrancar el verificador sobre el HTML VIGENTE después del
   * self-test/corrección, nunca sobre el que había antes.
   */
  async function ejecutarAutopruebaYCorreccion(htmlInicial: string): Promise<string> {
    const MAX_RONDAS_CORRECCION = 2;
    let htmlActual = htmlInicial;
    let rondasUsadas = 0;

    for (;;) {
      setAiPhase('probando');
      abortador.current = new AbortController();
      const resultado: ResultadoAutopruebaCliente | null = await ejecutarAutopruebaEnIframe(htmlActual, {
        signal: abortador.current.signal,
      });
      abortador.current = null;

      if (!resultado) return htmlActual; // timeout o "Detener": no se pudo probar, nada que avisar.

      // T11 (motor-claude): se guarda la duración de ESTA pasada de la
      // autoprueba (la última ronda gana, si hubo más de una) — ver el
      // comentario del ref.
      ultimoSelfTestDuracionRef.current = resultado.detalles.duracionMs ?? null;

      // T17: se guarda ANTES de decidir si hace falta corregir — así, si
      // esta era la última ronda (sana o no), T18 tiene el resultado real
      // de ESTE recurso, no el de una ronda anterior.
      setUltimasPruebas(resultado.pruebas);

      if (!necesitaCorreccion(resultado)) {
        setAutopruebaAdvertencia(false); // sano: por si quedaba un aviso de una ronda anterior de ESTE turno.
        return htmlActual;
      }

      // motor-claude: when the ONLY failure is the model's own checklist tests
      // (no runtime errors, reset OK), a second round rarely helps — measured
      // on Haiku 5.5 the tests themselves are usually what's wrong — so cap it
      // at one round to save ~30 s and a full rewrite.
      const soloPruebasFallan =
        resultado.errores.length === 0 && resultado.reinicioOk !== false;
      const maxRondas = soloPruebasFallan ? 1 : MAX_RONDAS_CORRECCION;
      if (rondasUsadas >= maxRondas) {
        setAutopruebaAdvertencia(true);
        return htmlActual;
      }

      rondasUsadas++;
      setAiPhase('corrigiendo');
      abortador.current = new AbortController();

      let htmlCorregido: string | null = null;
      try {
        for await (const event of streamAutocorreccion(
          {
            projectId,
            fingerprint: fingerprintHtml(htmlActual),
            ronda: rondasUsadas as 1 | 2,
            errores: resultado.errores,
            reinicioOk: resultado.reinicioOk,
            exitoVisibleAlInicio: resultado.exitoVisibleAlInicio,
            diferencias: resultado.detalles.diferencias,
            // T17 ("checklist del docente"): el servidor carga el checklist
            // vigente por su cuenta (`checklistActual`) para citar el TEXTO
            // de cada ítem — acá sólo van los resultados crudos.
            pruebas: resultado.pruebas,
          },
          abortador.current.signal,
        )) {
          if (event.type === 'code') {
            // Mismo tratamiento que un "code" del turno normal: la vista
            // previa cambia, sin pasar por el chat.
            setHtml(event.html);
            htmlCorregido = event.html;
            codeEditedByTeacher.current = false;
            if (screenshotUrl) setPortadaVieja(true);
          } else if (event.type === 'error') {
            console.warn('[autoprueba] la corrección respondió con un error:', event.message);
          }
        }
      } catch (error) {
        abortador.current = null;
        // "Detener": se deja el recurso como estaba, sin aviso — el docente
        // cortó a propósito, no es una falla del recurso.
        if ((error as Error)?.name === 'AbortError') return htmlActual;
        console.warn('[autoprueba] se cortó la conexión de la corrección:', error);
        setAutopruebaAdvertencia(true); // el endpoint falló: mismo tratamiento que "sigue fallando".
        return htmlActual;
      }
      abortador.current = null;

      if (!htmlCorregido) {
        // El endpoint no aplicó nada (huella vencida, el modelo no devolvió
        // código, etc.): no hay un HTML nuevo para volver a probar.
        setAutopruebaAdvertencia(true);
        return htmlActual;
      }

      htmlActual = htmlCorregido;
      // Vuelve al principio del for(;;): se re-prueba lo que acaba de corregir.
    }
  }

  /**
   * T4 (`odd/tasks/verificador.md`): arranca DESPUÉS de que
   * `ejecutarAutopruebaYCorreccion` termina (pase lo que pase) — `handleSend`
   * NUNCA la espera (`void`), así el chat se reactiva en su `finally` sin
   * importar cuánto tarde el verificador (hasta 150s por pasada, dos pasadas
   * en paralelo para un recurso nuevo).
   *
   * `htmlDespues` es el HTML vigente en ESE momento (con el self-test/
   * corrección ya aplicados si hizo falta) — la huella que se manda es la
   * de ÉSE, nunca la de `htmlAntes`. Si mientras se espera la respuesta el
   * HTML cambia por cualquier vía (nuevo turno, deshacer, versión, edición a
   * mano, un "¿Las arreglo?"), `cancelarVerificacion` ya abortó el
   * `AbortController` de ESTA llamada y vació `verificacionRef` — la
   * respuesta que llegue después de eso se descarta sola (comentario más
   * abajo).
   */
  async function iniciarVerificacion(
    htmlAntes: string,
    htmlDespues: string,
    esRecursoInicialAlEmpezar: boolean,
  ): Promise<void> {
    if (verificacionRef.current) return; // defensivo (T4: "nunca dos a la vez"): no debería poder pasar.

    /**
     * T15 (motor-claude, "haiku-pulido", client wiring): el pulido es un
     * modo INDEPENDIENTE del verificador (T5) — "no hay verificador
     * configurado" no le cuesta el pulido a "haiku-pulido". Cada punto de
     * salida de esta función (sin motor, tipo que no aplica, sin cupo,
     * desactivado, o el camino normal con/sin arreglo silencioso) dispara
     * el pulido con el HTML que le corresponde a ESE punto antes de
     * retornar, en vez de un único `finally` — evita reindentar todo el
     * cuerpo de la función sólo para esto.
     */
    const dispararPulido = (htmlBase: string) => {
      if (esRecursoInicialAlEmpezar) void ejecutarPulido(htmlBase);
    };

    if (verificadorDesactivadoRef.current) {
      dispararPulido(htmlDespues); // ya se sabe que no hay motor: ni un pedido más esta sesión.
      return;
    }

    const tipo = decidirTipoVerificacion({ esRecursoInicialAlEmpezar, htmlAntes, htmlDespues });
    if (!tipo) {
      dispararPulido(htmlDespues); // ni "nuevo" ni un ajuste que haya tocado el <script> propio.
      return;
    }

    const controller = new AbortController();
    const fingerprint = fingerprintHtml(htmlDespues);
    verificacionRef.current = { fingerprint, controller };
    setVerificador({ fase: 'corriendo' });

    // T5 (motor-claude, revisor visual): captura best-effort del recurso
    // YA renderizado con `htmlDespues` (el iframe vigente ya lo muestra —
    // nadie lo toca entre que termina el self-test/corrección y este
    // punto). Se salta la captura entera para un ajuste tan chico que sólo
    // parece texto (heurística barata por longitud, documentada acá: no es
    // un diff estructural real, sólo evita gastar una captura+imagen en un
    // typo) — el verificador sigue corriendo igual, sólo que sin imagen.
    const cambioMinimo = tipo === 'ajuste' && Math.abs(htmlDespues.length - htmlAntes.length) < 40;
    // T4 round 5 (motor-claude): página completa, no sólo el primer
    // viewport — un "agregá X al final" puede caer fuera de 1280×800 y el
    // revisor nunca lo vería (ver el defecto de H2 en la ronda 4).
    const captura = cambioMinimo
      ? null
      : await (capturadorRevisorRef.current?.({ formato: 'jpeg', calidad: 0.8, anchoMax: 1280, paginaCompleta: true }) ??
          Promise.resolve(null));

    // T11 (motor-claude): se lee y se vacía ACÁ (no al final): si esta
    // verificación se aborta más abajo y una posterior arranca sin haber
    // corrido un self-test nuevo, no hay que dejarle un valor viejo.
    const selfTestDurationMs = ultimoSelfTestDuracionRef.current;
    ultimoSelfTestDuracionRef.current = null;

    const resultado = await verificarRecurso({ projectId, fingerprint, tipo, captura, selfTestDurationMs }, controller.signal);

    // Si mientras tanto el HTML cambió, `cancelarVerificacion` ya abortó
    // ESTE `controller` y vació `verificacionRef` (o lo reemplazó por el de
    // una verificación más nueva) — una respuesta que llega después de eso
    // no le sirve a nadie.
    if (verificacionRef.current?.controller !== controller) return;
    verificacionRef.current = null;

    if (!resultado || resultado.estado === 'sin-cupo' || resultado.estado === 'error') {
      setVerificador({ fase: 'inactivo' }); // T4: nunca una alarma por esto — ver el comentario del endpoint.
      dispararPulido(htmlDespues);
      return;
    }
    if (resultado.estado === 'desactivado') {
      verificadorDesactivadoRef.current = true; // T4 (item 4): cachear "sin motor" para el resto de la sesión.
      setVerificador({ fase: 'inactivo' });
      dispararPulido(htmlDespues);
      return;
    }

    const { accionables, contenido } = separarProblemasParaPanel(resultado.problemas);

    /**
     * T5: el revisor VISUAL (miró la captura de verdad, `usoVision`) arregla
     * lo accionable (alta/media, no "contenido") en silencio — sin mostrar
     * el panel con esos hallazgos ni esperar un click del docente. UNA sola
     * ronda de corrección (`aplicarCorreccionDesdeVerificador`) y UN solo
     * self-test (nunca otra corrección, nunca se vuelve a llamar al
     * verificador — "never loop more than once"). El revisor de SÓLO TEXTO
     * (sin captura, o motor sin visión) sigue el camino de siempre: se
     * muestra el panel y el docente decide con "¿Las arreglo?".
     *
     * T4 round 6 (motor-claude): `banderaDeterministica` entra por la MISMA
     * puerta que `usoVision` — el chequeo determinístico de `turno-diff.ts`
     * ("el pedido pedía agregar y el diff mide casi nada") es evidencia tan
     * dura como una captura, y el defecto que lo motivó (ronda 5: "al final
     * agregá 3 preguntas" no agregó ninguna) es justo el que un docente
     * nunca notaría sin abrir el código — amerita el mismo arreglo
     * silencioso, con el mismo tope de una sola ronda.
     */
    if ((resultado.usoVision || resultado.banderaDeterministica) && accionables.length > 0) {
      const controllerArreglo = new AbortController();
      // Hallazgo de revisión (motor-claude, pre-deploy): registrado para que
      // `cancelarVerificacion` (nuevo mensaje, deshacer, edición a mano)
      // pueda cortar ESTE arreglo también — ver el comentario de
      // `correccionSilenciosaRef` más arriba.
      correccionSilenciosaRef.current = controllerArreglo;
      let htmlCorregido: string | null = null;
      try {
        htmlCorregido = await aplicarCorreccionDesdeVerificador(accionables, controllerArreglo.signal, htmlDespues);
      } catch (error) {
        if ((error as Error)?.name !== 'AbortError') {
          console.warn('[verificador] el arreglo automático del revisor visual falló:', error);
        }
      }

      // Si mientras tanto `cancelarVerificacion` cortó este mismo arreglo,
      // el ref ya no apunta a ESTE controller (lo vació o lo reemplazó otra
      // verificación) — no hay nada más para tocar: el panel ya quedó en
      // 'inactivo' por esa misma llamada, y pisarlo acá reviviría un
      // resultado que ya no corresponde.
      if (correccionSilenciosaRef.current !== controllerArreglo) return;
      correccionSilenciosaRef.current = null;

      if (htmlCorregido) {
        try {
          const resultadoPrueba = await ejecutarAutopruebaEnIframe(htmlCorregido, {
            signal: new AbortController().signal,
          });
          if (resultadoPrueba) {
            setUltimasPruebas(resultadoPrueba.pruebas);
            if (necesitaCorreccion(resultadoPrueba)) setAutopruebaAdvertencia(true);
          }
        } catch (error) {
          console.warn('[verificador] el self-test posterior al arreglo automático falló:', error);
        }
      }
      // Quieto: sólo se muestra lo que ya se mostraba antes de T5 (los
      // problemas de "contenido", nunca auto-arreglados) — nada nuevo.
      setVerificador(contenido.length > 0 ? { fase: 'resultado', accionables: [], contenido } : { fase: 'inactivo' });
      // T15: pulir sobre el HTML YA arreglado por el revisor silencioso, si
      // aplicó algo — nunca sobre el que quedó obsoleto.
      dispararPulido(htmlCorregido ?? htmlDespues);
      return;
    }

    setVerificador({ fase: 'resultado', accionables, contenido });
    dispararPulido(htmlDespues);
  }

  /**
   * T15 (motor-claude, "haiku-pulido", client wiring): el paso de pulido
   * visual — se llama SIEMPRE desde el final de `iniciarVerificacion`
   * (`dispararPulido`, arriba) para un turno de CREACIÓN, nunca para un
   * ajuste (T15: "right after the existing self-test/revisor cycle for a
   * brand-new resource"). `htmlBase` es el HTML que ya está guardado en la
   * base al momento de llamar (el de la generación, o el que dejó el
   * arreglo silencioso del revisor si aplicó algo) — la huella que se manda
   * es la de ESE HTML, mismo criterio que el resto del pipeline.
   *
   * Completamente silencioso, de punta a punta (T15: "Failures must be
   * silent"): la fase `'puliendo'` del panel es sólo cosmética — se
   * restaura el estado de ANTES al terminar, se haya aplicado, revertido,
   * o no correspondido nada. Nunca reintenta, nunca llama de nuevo al
   * verificador, nunca muestra un mensaje de éxito/error.
   */
  async function ejecutarPulido(htmlBase: string): Promise<void> {
    if (!deps.pulidoActivo) return;
    if (pulidoRef.current) return; // defensivo: nunca dos pulidos a la vez.

    const controller = new AbortController();
    pulidoRef.current = controller;
    const estadoPrevio = verificador;
    setVerificador({ fase: 'puliendo' });

    try {
      const fingerprint = fingerprintHtml(htmlBase);
      // Baseline self-test of the pre-polish HTML: the revert below must only
      // fire on failures the polish INTRODUCED, not on warnings the resource
      // already carried (smoke-pulido: every polish was discarded because the
      // creation turn had ended with residual console errors).
      const baseline = await ejecutarAutopruebaEnIframe(htmlBase, { signal: controller.signal }).catch(() => null);
      if (pulidoRef.current !== controller) return;
      // T15: misma llamada de captura que usa el revisor visual (T5) —
      // página completa, mismo formato/calidad/ancho — nunca una captura
      // "distinta" sólo porque la pide otro paso.
      const captura = await (capturadorRevisorRef.current?.({
        formato: 'jpeg',
        calidad: 0.8,
        anchoMax: 1280,
        paginaCompleta: true,
      }) ?? Promise.resolve(null));

      const resultado = await pulirRecurso({ projectId, fingerprint, captura }, controller.signal);
      if (pulidoRef.current !== controller) return; // superado por otra cosa mientras corría.

      if (!resultado?.aplicado || !resultado.html) return; // "no corresponde": `finally` restaura el panel.

      const htmlPulido = resultado.html;
      // Igual que `aplicarCorreccionDesdeVerificador`: la vista cambia sin
      // pasar por el chat — el servidor YA guardó este HTML (`pulir.ts`,
      // conditional update), así que esto sólo sincroniza lo que se ve.
      setHtml(htmlPulido);
      codeEditedByTeacher.current = false;
      if (screenshotUrl) setPortadaVieja(true);

      // T15 ("self-test ONCE; if it fails or new errors appear, revert"):
      // una sola pasada, nunca un segundo intento ni una nueva ronda de
      // corrección — si no sale limpia, se deshace entero.
      let revertir = false;
      try {
        const resultadoPrueba = await ejecutarAutopruebaEnIframe(htmlPulido, { signal: controller.signal });
        revertir = !resultadoPrueba || empeoroTrasPulido(baseline, resultadoPrueba);
      } catch {
        revertir = true; // timeout, abort, o cualquier otra cosa: tratarlo como "no salió limpio".
      }

      if (pulidoRef.current !== controller) return; // superado mientras corría el self-test.

      if (revertir) {
        setHtml(htmlBase);
        codeEditedByTeacher.current = false;
        // Servidor: mismo `updateMany` condicionado que `pulir.ts` usó para
        // guardar — si el docente ya movió el piso mientras tanto, esto es
        // un no-op silencioso (ver el comentario de `pulir-revertir.ts`).
        await revertirPulido({ projectId, htmlPulido, htmlOriginal: htmlBase }, controller.signal).catch(() => false);
      }
    } catch (error) {
      if ((error as Error)?.name !== 'AbortError') {
        console.warn('[pulido] la pasada de pulido visual falló:', error);
      }
    } finally {
      if (pulidoRef.current === controller) pulidoRef.current = null;
      // Si mientras tanto `cancelarVerificacion` ya puso 'inactivo' (y
      // abortó este mismo controller), no hay que pisarlo con el estado
      // previo — ESE 'inactivo' es más nuevo que `estadoPrevio`.
      if (!controller.signal.aborted) setVerificador(estadoPrevio);
    }
  }

  /**
   * T4/T5: UNA corrección a partir de los problemas ACCIONABLES del
   * verificador (`streamAutocorreccion` con `problemasVerificador`, en vez
   * del informe de la autoprueba) — compartida por el botón manual
   * ("¿Las arreglo?") y por el arreglo automático del revisor visual (T5):
   * las dos corren esto UNA sola vez por ronda de verificación. `null` si
   * no se aplicó nada (el endpoint no devolvió código, huella vencida).
   * Puede tirar `AbortError`: quien llama decide qué hacer con eso.
   */
  async function aplicarCorreccionDesdeVerificador(
    problemas: Problema[],
    signal: AbortSignal,
    /**
     * T4 round 3 (motor-claude): el HTML real sobre el que se calcula la
     * huella — NUNCA el cierre de `html` (estado de React). `iniciarVerificacion`
     * es una función de render NO memoizada: cuando se la invoca desde
     * `handleSend` (justo después de `setHtml(htmlTrasAutoprueba)`, sin
     * esperar a que React vuelva a renderizar), su cuerpo todavía ve el
     * `html` de ESE render — el de ANTES de este turno, no `htmlDespues`.
     * `aplicarCorreccionDesdeVerificador`, definida en el mismo cuerpo del
     * componente, hereda el mismo cierre viejo. El resultado: la huella que
     * se mandaba NUNCA coincidía con `project.currentHtml` (que stream.ts ya
     * había actualizado a `htmlDespues`) — todo arreglo automático del
     * revisor visual terminaba en 409 ("El recurso cambió después de la
     * autoprueba"), SIEMPRE, no por una carrera real. Medido contra Haiku
     * 5.5 real: 8 de 9 correcciones disparadas por el revisor terminaron así
     * antes de este fix. Cada llamador pasa el HTML que sabe que es el
     * vigente de verdad (ver los dos call sites).
     */
    htmlBase: string,
  ): Promise<string | null> {
    let htmlCorregido: string | null = null;
    for await (const event of streamAutocorreccion(
      {
        projectId,
        fingerprint: fingerprintHtml(htmlBase),
        ronda: 1,
        errores: [],
        reinicioOk: null,
        exitoVisibleAlInicio: true,
        diferencias: { textoQueFalta: [], textoQueSobra: [], controles: [] },
        pruebas: null,
        problemasVerificador: problemas,
      },
      signal,
    )) {
      if (event.type === 'code') {
        /**
         * Hallazgo de revisión (motor-claude, pre-deploy): `signal.aborted`
         * se puede volver `true` ENTRE que el servidor manda este evento y
         * que este bucle lo procesa (el `AbortController` del arreglo
         * silencioso recién se registra en `correccionSilenciosaRef` —
         * `cancelarVerificacion` lo corta ahí). JS es de un solo hilo: este
         * chequeo, hecho ANTES de `setHtml`, es la última oportunidad de no
         * aplicar un resultado que ya no corresponde — nunca puede haber
         * una ejecución concurrente que lo vuelva obsoleto entre el chequeo
         * y el `setHtml` de la línea siguiente.
         */
        if (signal.aborted) break;
        // Mismo tratamiento que un "code" de la autoprueba: la vista
        // previa cambia, sin pasar por el chat.
        setHtml(event.html);
        htmlCorregido = event.html;
        codeEditedByTeacher.current = false;
        if (screenshotUrl) setPortadaVieja(true);
      } else if (event.type === 'error') {
        console.warn('[verificador] la corrección respondió con un error:', event.message);
      }
    }
    return htmlCorregido;
  }

  /**
   * T4 ("¿Las arreglo?"): aplica los problemas ACCIONABLES que ya mostró el
   * panel del verificador, por el MISMO camino que la corrección de la
   * autoprueba (`streamAutocorreccion`, ahora con `problemasVerificador` en
   * vez del informe de la autoprueba — ver `POST /api/chat/autocorreccion`).
   * Corre el self-test una vez más sobre lo que quedó (con su propio bucle
   * de hasta 2 rondas, como siempre) pero NUNCA vuelve a llamar al
   * verificador — T4 pide explícitamente "no loop".
   *
   * Usa un `AbortController` PROPIO (no el `abortador` compartido del
   * turno): esto corre con `isStreaming` ya en `false` — el chat está
   * habilitado — así que no tiene sentido que un "Detener" de un turno
   * nuevo (que sí usa `abortador.current`) se lleve puesta esta corrección
   * por compartir la misma referencia.
   */
  async function handleArreglarVerificador() {
    if (verificador.fase !== 'resultado' || verificador.accionables.length === 0) return;
    const accionables = verificador.accionables;

    setVerificador({ fase: 'arreglando' });
    const controller = new AbortController();

    let htmlCorregido: string | null = null;
    try {
      htmlCorregido = await aplicarCorreccionDesdeVerificador(accionables, controller.signal, html);
    } catch (error) {
      if ((error as Error)?.name === 'AbortError') {
        setVerificador({ fase: 'inactivo' });
        return;
      }
      console.warn('[verificador] se cortó la conexión de la corrección:', error);
      setVerificador({ fase: 'fallo-arreglo' });
      return;
    }

    if (!htmlCorregido) {
      // El endpoint no aplicó nada (huella vencida, el modelo no devolvió
      // código, etc.): no hay nada nuevo que ofrecer.
      setVerificador({ fase: 'fallo-arreglo' });
      return;
    }

    setVerificador({ fase: 'arreglado' });
    // El self-test corre una vez más sobre lo corregido (con su propio
    // bucle de hasta 2 rondas, como siempre) — pero esto NUNCA dispara una
    // nueva verificación (T4: sin loop): a propósito no se llama a
    // `iniciarVerificacion` acá.
    void ejecutarAutopruebaYCorreccion(htmlCorregido);
  }

  return {
    verificador,
    capturadorRevisorRef,
    cancelarVerificacion,
    ejecutarAutopruebaYCorreccion,
    iniciarVerificacion,
    handleArreglarVerificador,
  };
}
