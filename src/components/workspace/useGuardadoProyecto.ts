import { useCallback, useEffect, useRef, useState } from 'react';
import { apiRequest } from '../../lib/client/api.ts';

/** El navegador corta los `fetch` con `keepalive` de más de 64 KB; dejamos margen. */
const TOPE_KEEPALIVE_BYTES = 60 * 1024;

/**
 * Guardado del proyecto en el editor, sacado de `Workspace.tsx` para que el
 * componente no cargue también con la mecánica del debounce.
 *
 * Toda la escritura es optimista: la UI ya refleja el cambio y el PATCH viaja
 * después. Devuelve:
 * - `patchProject`: un PATCH inmediato (con `quiet`, sin el "Guardando…").
 * - `scheduleSave`: acumula cambios y los manda juntos a los 700 ms.
 * - `flushSave`: manda ya lo pendiente (antes de hablar con la IA, o con
 *   Ctrl+S). Devuelve false si el PATCH falló.
 * - `saving` / `notice` / `flashNotice`: lo que muestra el pie del visor.
 *
 * `onError` recibe el mensaje del servidor cuando un PATCH falla.
 */
export function useGuardadoProyecto(projectId: string, onError: (mensaje: string) => void) {
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const saveTimer = useRef<number | null>(null);
  const pendingSave = useRef<Record<string, unknown> | null>(null);

  const flashNotice = useCallback((text: string) => {
    setNotice(text);
    window.setTimeout(() => setNotice(null), 2_500);
  }, []);

  const patchProject = useCallback(
    async (data: Record<string, unknown>, quiet = false) => {
      if (!quiet) setSaving(true);
      const result = await apiRequest(`/api/projects/${projectId}`, 'PATCH', data);
      if (!quiet) setSaving(false);

      if (!result.ok) {
        onError(result.error);
        return false;
      }
      return true;
    },
    [projectId, onError],
  );

  /**
   * Agrupa las ediciones seguidas (tipear en el código o el título) en un PATCH.
   *
   * Los cambios se ACUMULAN en `pendingSave`: si no, editar el título y la
   * descripción con menos de 700 ms de diferencia haría que el segundo pisara al
   * primero y se perdiera un campo.
   */
  const scheduleSave = useCallback(
    (data: Record<string, unknown>) => {
      pendingSave.current = { ...(pendingSave.current ?? {}), ...data };

      if (saveTimer.current) window.clearTimeout(saveTimer.current);
      saveTimer.current = window.setTimeout(() => {
        const payload = pendingSave.current;
        pendingSave.current = null;
        saveTimer.current = null;
        if (!payload) return;

        void patchProject(payload).then((okResult) => {
          if (okResult) flashNotice('Guardado');
        });
      }, 700);
    },
    [patchProject, flashNotice],
  );

  /**
   * Fuerza el guardado pendiente antes de hablar con la IA: el prompt se arma en
   * el servidor con `project.currentHtml`, así que una edición manual sin
   * sincronizar haría que la IA trabaje sobre código viejo.
   */
  const flushSave = useCallback(async () => {
    if (saveTimer.current) {
      window.clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }

    const payload = pendingSave.current;
    pendingSave.current = null;
    // true = no quedó nada sin guardar (no había nada pendiente o el PATCH anduvo).
    return payload ? await patchProject(payload, true) : true;
  }, [patchProject]);

  /**
   * Ctrl+S / Cmd+S: muchos docentes lo aprietan por costumbre, y el navegador
   * abría "Guardar página como…" (que baja el editor, no el recurso). Ahora
   * guarda ya lo pendiente y lo confirma en el pie del visor.
   */
  useEffect(() => {
    function alGuardar(event: KeyboardEvent) {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.key.toLowerCase() !== 's') return;
      event.preventDefault();
      void flushSave().then((guardado) => {
        if (guardado) flashNotice('Guardado');
      });
    }
    window.addEventListener('keydown', alGuardar, { capture: true });
    return () => window.removeEventListener('keydown', alGuardar, { capture: true });
  }, [flushSave, flashNotice]);

  useEffect(() => {
    return () => {
      if (saveTimer.current) window.clearTimeout(saveTimer.current);
    };
  }, []);

  /**
   * Si el docente cierra la pestaña o navega dentro de la ventana del debounce,
   * el cambio se perdía. `keepalive` deja que el request sobreviva a la
   * navegación, pero el navegador le pone un tope de 64 KB al body, y la
   * mayoría de los recursos lo pasa (la mediana ronda los 70 KB).
   *
   * Por eso hay dos caminos:
   * - Lo pendiente entra en el tope: sale con `keepalive` en `pagehide`, sin
   *   preguntar nada.
   * - No entra: en `beforeunload` se arranca el guardado normal y se pide el
   *   aviso del navegador ("¿Salir del sitio? Es posible que no se guarden los
   *   cambios"). Si el docente se queda, el guardado termina; sólo aparece si
   *   salió menos de un segundo después de tipear en el código.
   */
  useEffect(() => {
    function cuerpoPendiente(): string | null {
      const payload = pendingSave.current;
      return payload ? JSON.stringify(payload) : null;
    }

    function avisarSiNoEntra(event: BeforeUnloadEvent) {
      const cuerpo = cuerpoPendiente();
      if (!cuerpo || new Blob([cuerpo]).size <= TOPE_KEEPALIVE_BYTES) return;

      void flushSave();
      event.preventDefault();
      // Chrome viejo y Safari todavía piden `returnValue` para mostrar el aviso.
      event.returnValue = '';
    }

    function flushOnExit() {
      const cuerpo = cuerpoPendiente();
      if (!cuerpo) return;

      pendingSave.current = null;
      void fetch(`/api/projects/${projectId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: cuerpo,
        keepalive: true,
      }).catch(() => {});
    }

    window.addEventListener('beforeunload', avisarSiNoEntra);
    window.addEventListener('pagehide', flushOnExit);
    return () => {
      window.removeEventListener('beforeunload', avisarSiNoEntra);
      window.removeEventListener('pagehide', flushOnExit);
    };
  }, [projectId, flushSave]);

  return { saving, setSaving, notice, flashNotice, patchProject, scheduleSave, flushSave };
}
