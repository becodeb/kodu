# motor-claude — tooling de experimento

Herramienta del experimento para `odd/tasks/motor-claude.md` (T2): corre el
set de pedidos docentes (`prompts.json`) contra el editor REAL en Chromium
(Playwright), usando el proveedor nativo Anthropic de la otra rama
(`feat/motor-claude`, T1).

No se toca nada de `src/` ni `prisma/` acá: todo vive en
`experimentos/motor-claude/` (este worktree, `exp/motor-claude`) y usa la
app real que corre en el OTRO worktree.

## Antes de arrancar

- La app bajo prueba corre en `~/projects/kodu-wt/claude` (branch
  `feat/motor-claude`), puerto **3400**, contra la base `koduedu_claude` — NO
  en el 3000 por default de `e2e/harness.ts`. Hay que exportar
  `KODU_BASE_URL` siempre, en toda terminal donde se corra algo de esta
  carpeta:

  ```bash
  export KODU_BASE_URL=http://localhost:3400
  ```

- La clave NUNCA va en este repo ni en `.env`: vive en
  `~/.credentials/anthropic-kodu.env` y se carga en el shell antes de correr
  `correr.ts`:

  ```bash
  set -a; . ~/.credentials/anthropic-kodu.env; set +a
  ```

  `correr.ts` sólo la lee de `process.env.ANTHROPIC_KODU_API_KEY`, nunca la
  imprime ni la escribe a disco (va al cifrado normal de `AiProvider` del
  lado del servidor).

## `correr.ts` — genera los recursos

```bash
npx tsx experimentos/motor-claude/correr.ts \
  --etiqueta <nombre> \
  --motor claude-haiku-5-5 \
  --esfuerzo none \
  --casos all \
  --repeticiones 1
```

- `--etiqueta <nombre>`: nombre de la corrida (carpeta bajo `resultados/`).
- `--motor <providerModel>`: `claude-haiku-5-5`, `claude-sonnet-5-5` o
  `claude-opus-5-5`.
- `--esfuerzo <none|low|medium|high>`: nivel de razonamiento (`AiModel.
  reasoningEffort`, con `reasoningParam: "effort"` — el dialecto nativo de
  Anthropic, no `reasoning_effort` de DeepSeek).
- `--casos <all|duros|id1,id2,...>`: `all` corre los 8 casos; `duros` sólo
  los marcados `"duro": true` (H1–H5); una lista explícita corre sólo esos
  ids.
- `--repeticiones N`: cuántas veces correr cada caso (proyecto nuevo cada
  vez).
- `--asesor <providerModel>`: sólo se GUARDA en `corrida.json` por ahora — el
  asesor de verdad (Haiku con una segunda pasada de Opus) es trabajo de T6,
  todavía no existe del lado de la app. Ver el TODO en `correr.ts`.
- `--limpiar`: deshabilita los motores de esta etiqueta y le saca la clave a
  sus cuentas de proveedor. No borra nada de `resultados/` ni del ledger.
- `--tope <usd>`: tope de gasto sólo para ESTA corrida (además del tope duro
  global, ver abajo).

Por cada `caso × repetición`: crea (o reutiliza) un `AiProvider`
(`apiFormat: "anthropic"`, `https://api.anthropic.com`) y un `AiModel` por
`(motor, esfuerzo)` bajo una cuenta de prueba separada (nunca docentes
reales), crea un proyecto nuevo como una cuenta DOCENTE sin prime, fija el
motor con `PATCH /api/projects/:id`, y manda los 3 turnos del caso (pedido
inicial + 2 seguimientos) EN EL MISMO CHAT, por el editor real — así corre
de verdad el ciclo completo de autoprueba + autocorrección (T12/T13), igual
que lo vería un docente.

Por cada turno guarda, bajo `resultados/<etiqueta>/<caso>-r<n>/`:

- `turno-<k>.html`: el HTML final de ese turno (después de cualquier
  corrección).
- `turno-<k>-1280.png` / `turno-<k>-1920.png`: capturas del recurso en
  notebook (1280×800) y proyector (1920×1080) — nunca más chico, Chromium
  headless clampea el viewport por debajo de los 500px.

Y, al final de cada `caso × repetición`, `corrida.json` con, por turno:
segundos (mandar → compositor listo), caracteres de HTML, errores de
consola, si corrió autocorrección y cuántas rondas, si quedó el aviso
discreto final, tokens crudos (prompt, cacheados, cache-write, salida) y el
costo real de ESE turno (`TokenUsage.costUsd` de las filas que aparecieron
durante ese turno, correcciones incluidas).

Al final de toda la corrida, `resultados/<etiqueta>/resumen.json`: totales
en USD y segundos, por caso — reconstruido leyendo TODOS los `corrida.json`
que ya existan bajo esa etiqueta (no sólo los de esta invocación), así que
reanudar una corrida interrumpida deja un resumen correcto.

### Presupuesto

- `gasto.json` (en esta misma carpeta): ledger acumulado de **todas** las
  corridas de este experimento, de cualquier etiqueta o motor, desde
  siempre. Tope duro **global**: USD 15.00. Antes de cada `caso ×
  repetición` se estima el costo (a precio de lista: Haiku USD 0.05, Sonnet
  USD 0.80, Opus USD 1.60 por corrida de caso) y, si el ledger acumulado más
  ese estimado superaría el tope, la corrida corta limpio ahí — no manda
  nada más, pero deja todo lo ya generado intacto.
- `--tope <usd>`: un tope ADICIONAL, sólo para esta corrida puntual (no se
  guarda en ningún lado).
- El costo que entra al ledger es siempre el REAL medido
  (`TokenUsage.costUsd`), nunca el estimado.

### Probar el plan sin gastar nada (`--simular`)

```bash
npx tsx experimentos/motor-claude/correr.ts --simular \
  --motor claude-haiku-5-5 --casos all --repeticiones 2

npx tsx experimentos/motor-claude/correr.ts --simular \
  --motor claude-opus-5-5 --casos duros --repeticiones 1
```

No hace ninguna llamada de red ni de base de datos: sólo lee `prompts.json`
y `gasto.json` (locales) e imprime el plan (cuántas corridas, cuántos
turnos) y el estimado en USD contra el tope duro global.

## `ciego.ts` — empaquetar una evaluación a ciegas

```bash
npx tsx experimentos/motor-claude/ciego.ts \
  --ronda <nombre> --etiquetas <et1,et2,...> [--casos all|duros|id1,id2,...]
```

Copia, por cada `caso × repetición` de las etiquetas indicadas, el HTML y
las capturas de cada turno a `ciego/<ronda>/<id-al-azar>/` — sin el nombre
de la etiqueta ni del motor en ningún archivo copiado. El mapeo
`id-al-azar → (etiqueta, caso, repetición)` queda en
`ciego/<ronda>/clave.json`: **moverlo fuera del repo** (por ejemplo
`~/.cache/kodu-ciego/`) antes de mandarle la carpeta a quien evalúa, mismo
criterio que `experimentos/razonamiento/LEEME.md` § "Evaluación a ciegas".

## Reutilizado de `experimentos/razonamiento/`

- `comun.ts`: sesión admin/docente, cliente HTTP mínimo, `asegurarDocente`,
  `requerido`, `prisma`, parseo de SSE.
- `e2e/harness.ts`: `BASE_URL` (ver arriba — por qué hay que exportar
  `KODU_BASE_URL`), `abrirNavegador`, `iniciarSesion` de navegador.
- `evaluar.ts` y `galeria.ts` de `experimentos/razonamiento/` se pueden
  seguir usando tal cual sobre `resultados/<etiqueta>/` de esta carpeta (los
  dos sólo asumen `<id>__<nivel>/recurso.html` + `meta.json` por carpeta);
  no hace falta copiarlos porque la convención de nombres de carpeta de
  `correr.ts` (`<caso>-r<n>/turno-<k>.html`) es distinta — si hace falta esa
  galería en algún momento de T3+, conviene un `galeria.ts` propio que lea
  `corrida.json`/`resumen.json` en vez de adaptar la convención de nombres.

## Pendiente (TODO, fuera de T2)

- `--asesor`: sólo guardado en `corrida.json`, el soporte del lado de la app
  es T6.
- `AiModel.priceCacheWritePerMToken` / `TokenUsage.cacheWriteTokens`: este
  worktree todavía no tiene esas columnas en el cliente de Prisma generado
  (las agrega `feat/motor-claude`, T1, en paralelo, en la misma base de
  datos) — `correr.ts` las escribe/lee con SQL crudo guardado por un chequeo
  de existencia de columna (ver `escribirPrecioCacheWriteSiExiste` y
  `sumaCacheWriteTokensPorIds`); una vez que T1 las agregue al esquema, esas
  dos funciones se pueden borrar y volver a Prisma normal.
