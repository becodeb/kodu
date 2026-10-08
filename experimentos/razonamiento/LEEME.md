# Prueba de nivel de razonamiento

Herramienta para el experimento de `odd/tasks/prueba-razonamiento-deepseek.md`:
generar recursos reales con Kodu (`POST /api/chat/stream`, como una cuenta
DOCENTE común) en distintos niveles de razonamiento, evaluarlos con una
batería automática en el navegador y armar una galería para revisarlos.

No hay que tocar nada de `src/` ni `prisma/`: todo vive acá, en
`experimentos/razonamiento/`, y usa la app real corriendo en desarrollo.

## Antes de arrancar

- La pila de desarrollo tiene que estar levantada: Postgres (`docker compose
  up -d db`) y `npm run dev` en el puerto 3000.
- La clave del proveedor NUNCA va en este repo ni en `.env`: vive en
  `~/.credentials/deepseek-kodu-prueba.env` y se carga en el shell antes de
  correr `correr.ts` (`source ~/.credentials/deepseek-kodu-prueba.env` o
  similar). El runner sólo la lee de `process.env`, nunca la imprime ni la
  escribe a disco.

## Variables de entorno de `correr.ts`

| Variable | Obligatoria | Qué es |
|---|---|---|
| `KODU_BASE_URL` | no (default `http://localhost:3000`) | Base de la app de Kodu. |
| `PROVIDER_KIND` | sí | Slug del proveedor (minúsculas, ej. `deepseek`). |
| `PROVIDER_BASE_URL` | sí | `baseUrl` del `AiProvider` (SIN `/v1/chat/completions`, eso lo agrega `src/lib/ai/provider.ts`). |
| `PROVIDER_API_KEY` | sí | La clave, sólo en el entorno. |
| `PROVIDER_MODEL` | sí | El `providerModel` exacto que espera la API (ej. `deepseek-flash`). |
| `REASONING_PARAM` | no (default `reasoning_effort`) | `reasoning_effort` (DeepSeek, dialecto OpenAI) o `thinking` (MiniMax y similares). |
| `PRICE_INPUT` | sí | USD por millón de tokens de entrada. |
| `PRICE_CACHED` | no | USD por millón de tokens de entrada cacheados. Sin esto, se factura a la tarifa de entrada normal (ver `src/lib/ai/usage.ts`). |
| `PRICE_OUTPUT` | sí | USD por millón de tokens de salida. |
| `BALANCE_URL` | no | GET con `Authorization: Bearer <PROVIDER_API_KEY>` que devuelve `{balance_infos:[{currency:"USD",total_balance:"4.62"}]}` (formato DeepSeek). Sin esto, el runner no puede frenar por saldo real — sólo por el estimado. |
| `BUDGET_USD` | no | Tope duro. Con `BALANCE_URL`, se corta por la diferencia de saldo real; siempre corta también por la suma estimada de `TokenUsage.costUsd`. |
| `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` | no | Ya tienen default (mismos que `.env`). |

## Los tres scripts

### 1. `correr.ts` — genera los recursos

```
npx tsx experimentos/razonamiento/correr.ts \
  --etiqueta <etiqueta> \
  --niveles none,low,high,max \
  --prompts all \
  [--forzar] [--limpiar]
```

- `--etiqueta <nombre>`: nombre de la corrida (y de la carpeta bajo `resultados/`). Obligatorio.
- `--niveles none,low,high,max`: cuáles correr. Con `REASONING_PARAM=thinking` también acepta `disabled,enabled` (se traducen a `none`/`high`, que es lo que `src/lib/ai/provider.ts` ya sabe mapear a `{type:"disabled"|"enabled"}`).
- `--prompts all` o una lista de ids (`N1-tiro-oblicuo,D2-osmosis`, ver `prompts.json`).
- `--forzar`: rehace generaciones que ya tienen `meta.json` (por default se saltan).
- `--limpiar`: deshabilita los motores de esta etiqueta, le saca la clave a la cuenta de proveedor (`apiKey: null`) y la deshabilita. No borra nada de `resultados/`.

Por cada `prompt × nivel` (orden: nivel por afuera, prompt por adentro — así
una corrida en etapas por nivel no mezcla niveles a mitad de camino): crea un
`AiProvider`/`AiModel` por etiqueta y nivel (si no existen, los crea; si
existen, actualiza baseUrl/clave/precios), un proyecto nuevo como una cuenta
DOCENTE sin prime, manda el prompt como primer turno por la API real, lee el
SSE, y guarda `resultados/<etiqueta>/<promptId>__<nivel>/recurso.html` +
`meta.json` (tokens, costo desde `TokenUsage.costUsd` — que ya sale
calculado con los precios cargados —, tiempos, avisos, errores). También
agrega una línea a `resultados/<etiqueta>/corridas.jsonl`.

Con `BALANCE_URL`, la primera vez guarda `saldo-inicial.json` (nunca se
pisa) y, al final de cada corrida, `saldo-final.json` (sí se pisa) — de ahí
sale la línea de gasto real de la galería.

### Corrida en etapas (T2 del plan)

```
# etapa 1: none y low, los seis prompts
npx tsx experimentos/razonamiento/correr.ts --etiqueta ds-flash-2026-09 --niveles none,low --prompts all

# etapa 2: high, los seis prompts (si el presupuesto lo permite)
npx tsx experimentos/razonamiento/correr.ts --etiqueta ds-flash-2026-09 --niveles high --prompts all

# etapa 3: max, sólo los prompts que piden lógica/cálculo (logica:true en prompts.json)
npx tsx experimentos/razonamiento/correr.ts --etiqueta ds-flash-2026-09 --niveles max --prompts N1-tiro-oblicuo,D1-fracciones-equivalentes,D2-osmosis,D3-media-mediana-moda
```

Cada invocación respeta lo ya generado (se salta salvo `--forzar`) y sigue
frenando por presupuesto si `BUDGET_USD`/`BALANCE_URL` están seteadas.

**Horario**: el plan pide correr los turnos pagos sólo fuera de las horas
pico de DeepSeek (evitar 01-04 y 06-10 UTC en días de semana) — el runner no
lo bloquea solo, es criterio de quien lo invoca.

### Corrida con el editor real (`correr-ui.ts`)

`correr.ts` le pega directo a `POST /api/chat/stream`: nunca pasa por el
ciclo de autoprueba + autocorrección de T12/T13 (`ejecutarAutopruebaYCorreccion`
en `src/components/workspace/Workspace.tsx`), que sólo corre del lado del
CLIENTE, después de que el navegador termina de leer el SSE del turno.
`correr-ui.ts` es el mismo experimento pero manejando el editor real en
Chromium (Playwright), como si fuera un docente común: abre
`/app/project/:id`, escribe el prompt, aprieta "Enviar" y espera a que el
turno ENTERO termine (normal + autoprueba + hasta 2 rondas de corrección).

Comparte con `correr.ts` todo el setup (`comun.ts`): mismo `AiProvider`/
`AiModel` por nivel, misma cuenta docente (no-prime), mismo guardia de
presupuesto, mismo `--limpiar`. Usa los MISMOS flags:

```
npx tsx experimentos/razonamiento/correr-ui.ts \
  --etiqueta <etiqueta> \
  --niveles none,low,high,max \
  --prompts all \
  [--forzar] [--limpiar]
```

El motor de cada turno se fija con `PATCH /api/projects/:id { aiModelId }`
(la misma llamada que dispara el desplegable de motor de la UI al elegir
uno) ANTES de navegar al proyecto — no se automatiza el `<SelectorDeMotor>`
en sí (es un desplegable propio, no un `<select>` nativo): sería frágil
contra cambios de layout/texto sin ejercitar nada que esta llamada no
ejercite ya.

Por cada `prompt × nivel` guarda, además de `recurso.html` (el HTML FINAL,
después de cualquier corrección) y `meta.json` de siempre:

- `recurso-primera-pasada.html`: el HTML tal cual lo dejó el turno normal,
  ANTES de la autoprueba/corrección — se lee del propio evento `code` de la
  respuesta de `/api/chat/stream` que intercepta Playwright (nunca puede
  haber una corrección de por medio: la autoprueba recién arranca en el
  cliente después de que esa respuesta ya terminó).
- en `meta.json`: `rondasCorreccion` (cuántas veces se llamó a
  `/api/chat/autocorreccion`, contado por red), `autopruebaRondas` (un
  resumen por ronda: cantidad de errores, `reinicioOk`,
  `exitoVisibleAlInicio` — del body que mandó el cliente), `avisoFinal`
  (si quedó el aviso discreto "Probamos el recurso y algo puede no
  funcionar bien." después de agotar las 2 rondas), `segundosHastaListo`
  (desde que se apretó "Enviar" hasta que el ciclo ENTERO terminó) y
  `costoCorreccionesUsd` (sólo el costo de las rondas de corrección — el
  `costUsd` de siempre sigue siendo el total, turno + correcciones).

**Aviso sobre `AppSettings` global**: si `autoReviewForAll`/
`deepModeForAll`/`primeEnabled` están prendidos en esta instancia de
desarrollo, `correr-ui.ts` lo avisa por consola pero NO los apaga solo (son
interruptores de TODA la instancia, no de este experimento) — con
`autoReviewForAll` prendido, `stream.ts` corre su PROPIA corrección
automática por lint (T7, distinta de la de T12) DENTRO del mismo turno,
antes de que este runner lea "primera pasada", así que esa captura ya no
sería el HTML crudo del modelo sino el que dejó esa corrección previa.

**Probarlo con el mock**: el mock standalone (`npx tsx
e2e/mock-proveedor.ts`, ver más abajo) sólo sirve la respuesta por
defecto (`htmlDeEjemplo()`, sano) — alcanza para un healthy run, pero para
scriptear "roto → corregido" hace falta un proceso que programe
`mock.programarRespuesta`/`programarRespuestaCondicional` ANTES de invocar
el turno (mismo patrón que `e2e/t11-autoprueba.ts`); `correr-ui.ts` expone
`correrUi(opts, cfg)` (exportada) para que un script así la llame directo,
en el mismo proceso que arrancó el mock, sin pasar por `argv`.

### 2. `evaluar.ts` — batería automática

```
npx tsx experimentos/razonamiento/evaluar.ts --etiqueta <etiqueta> [--forzar]
```

Abre cada `recurso.html` en Chromium headless (`/usr/bin/chromium`, el mismo
binario que usa `e2e/harness.ts`), en dos anchos (escritorio 1280×800,
tablet 820×1180 — nunca por debajo de 500px, que es donde Chromium headless
clampea el viewport), junta errores de consola/página y pedidos de red
fallidos, hace una interacción mínima (mueve cada `<input type="range">`,
clickea hasta 8 botones visibles, tapea un par de puntos en cada
`<canvas>`/`<svg>`) y saca tres capturas. Guarda todo en `eval.json` junto al
`recurso.html`, con un timeout por recurso para no colgarse.

### 3. `galeria.ts` — la vista para revisar

```
npx tsx experimentos/razonamiento/galeria.ts --etiqueta <etiqueta>
```

Arma `resultados/<etiqueta>/index.html`: una tabla resumen (costo, tiempo,
tokens de salida, errores JS, rúbrica manual) arriba, y abajo una sección por
prompt (texto, materia, checklist) con una tarjeta por nivel (capturas,
métricas, link "Abrir recurso", errores). Es HTML/CSS puro, sin ninguna
dependencia — abre en cualquier navegador, incluido el del celular en la
LAN.

Para la rúbrica manual (funciona / cumple el pedido / lógica correcta /
calidad de UI, cada una 0-2, más una nota libre), crear a mano
`resultados/<etiqueta>/evaluacion-manual.json`:

```json
{
  "N1-tiro-oblicuo__none": { "funciona": 2, "cumple": 1, "logica": 2, "ui": 1, "nota": "..." },
  "N1-tiro-oblicuo__high": { "funciona": 2, "cumple": 2, "logica": 2, "ui": 2, "nota": "..." }
}
```

y volver a correr `galeria.ts` (no hace falta rehacer nada de `correr.ts`/`evaluar.ts`).

### Servir la galería en la LAN

```
python3 -m http.server 8765 --directory experimentos/razonamiento/resultados/<etiqueta>
```

y abrir `http://<ip-de-la-lan>:8765/` desde cualquier dispositivo de la red.

## Limpieza al terminar

```
npx tsx experimentos/razonamiento/correr.ts --etiqueta <etiqueta> --limpiar
```

Deja los motores de esa etiqueta deshabilitados y la cuenta de proveedor sin
clave (`apiKeyCipher = null`) y deshabilitada. Los resultados ya generados
(`resultados/<etiqueta>/`) no se tocan.

## Repetir con otro motor (ejemplo: MiMo V2.6 Flash)

```bash
export PROVIDER_KIND=mimo
export PROVIDER_BASE_URL=https://<host-del-proveedor>          # placeholder, dialecto OpenAI
export PROVIDER_API_KEY=$(cat ~/.credentials/mimo-kodu-prueba.env)  # o `source` el archivo y usar la variable
export PROVIDER_MODEL=mimo-v2.6-flash
export REASONING_PARAM=thinking
export PRICE_INPUT=0.14
export PRICE_CACHED=0.0028
export PRICE_OUTPUT=0.28

npx tsx experimentos/razonamiento/correr.ts --etiqueta mimo-2026-XX --niveles disabled,enabled --prompts all
```

Con `REASONING_PARAM=thinking`, `src/lib/ai/provider.ts` (`razonamiento()` /
`razonamientoEfectivo()`) traduce sólo por el valor guardado en
`AiModel.reasoningEffort`: `"none"` → `{thinking:{type:"disabled"}}`,
cualquier otro valor → `{thinking:{type:"enabled"}}` — por eso alcanza con
correr dos niveles (`disabled`→`none`, `enabled`→`high`) en vez de los
cuatro.

## Cómo probarlo sin gastar nada (mock)

```bash
# en una terminal aparte
npx tsx e2e/mock-proveedor.ts    # escucha en http://127.0.0.1:4790

# en otra
export PROVIDER_KIND=kodu-mock-t3
export PROVIDER_BASE_URL=http://127.0.0.1:4790
export PROVIDER_API_KEY=mock-key
export PROVIDER_MODEL=mock-t3
export PRICE_INPUT=1
export PRICE_OUTPUT=2

npx tsx experimentos/razonamiento/correr.ts --etiqueta prueba-local --niveles none,high --prompts N1-tiro-oblicuo
npx tsx experimentos/razonamiento/evaluar.ts --etiqueta prueba-local
npx tsx experimentos/razonamiento/galeria.ts --etiqueta prueba-local
python3 -m http.server 8765 --directory experimentos/razonamiento/resultados/prueba-local
```

## Evaluación a ciegas

El puerto 8000 lo usa Coolify en esta máquina: por eso los ejemplos usan el 8765.

La primera corrida (`ds-flash`) se evaluó a ciegas. El procedimiento está en `RESULTADOS.md`:

1. Copiar el `recurso.html` de cada nivel a `/tmp/ciego/<promptId>/<letra>.html`, con letras al azar.
2. Guardar la clave letra → nivel fuera del repo, por ejemplo en `~/.cache/kodu-ciego/clave.json`.
3. Un evaluador por pedido prueba los recursos en Chromium y puntúa funciona, cumple, lógica y UI de 0 a 2.
4. Recién después se revela la clave y se carga `resultados/<etiqueta>/evaluacion-manual.json`.

Para comparar otro motor, conviene mezclar sus recursos con los de `ds-flash` en la misma evaluación a ciegas.

## Verificador y otros proveedores (`RESULTADOS-modelos.md`)

- `verificar.ts`: manda el pedido del docente y el HTML plegado a un modelo, sin herramientas, y guarda los problemas
  que devuelve junto con el tiempo y los tokens. `--casos v1,v2,v3,v4` corre los casos de respuesta conocida
  (`verificacion-esperada.json`) y `--dirs v4b-s1,v4b-s2` corre todos los recursos de esas corridas. `--sonda` hace
  una sola llamada real mínima. `--volcar <dir>` escribe los prompts en texto plano para probarlos en un chat web.
- `resumen-verif.py resultados/<etiqueta> [--problemas]`: vista compacta, con los costos recalculados a precio de lista.
- `proxy-go.mjs`: proxy local para que la app use proveedores que piden algo que `provider.ts` no manda.
  - Por defecto apunta a OpenCode Go (puerto 4791) y agrega `x-opencode-session` y el `User-Agent`.
  - Con `PROXY_DESTINO=https://api.openai.com PROXY_OPENAI=1 PROXY_GO_PORT=4792` adapta los modelos de razonamiento
    de OpenAI (`max_completion_tokens` y sin `temperature`).
  - El `baseUrl` del proveedor es `http://127.0.0.1:<puerto>`.
- `proxy-responses.mjs` (puerto 4793): traduce Chat Completions a la Responses API de OpenAI, la única que acepta
  herramientas y razonamiento juntos en gpt-6-luna y gpt-5.4-mini. Registra en `/tmp/proxy-4793.jsonl`.
- `sonda-generador.ts <modelo>`: antes de una tanda, prueba tool calling (auto y forzado), streaming y el parámetro
  de razonamiento con una llamada real barata por forma de pedido.

**Ojo con `correr-ui.ts`:** Vite vigila `experimentos/`. Si algo escribe en esa carpeta mientras corre (incluidos los
resultados del pedido anterior), el editor se recarga y el pedido siguiente falla por timeout. Corré un pedido por
invocación o no escribas nada en el árbol mientras corre.
