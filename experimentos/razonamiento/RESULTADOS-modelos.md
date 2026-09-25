# Resultados: prueba de modelos (verificador y generadores)

Fecha: 25/9/2026, 18:30–23:00 UTC (con un reinicio de la máquina en el medio). Rama `exp/medicion-arnes`, arnés de la ronda 6 (db5ead4), worktree propio con
dev server en el puerto 3100. Las herramientas nuevas son `verificar.ts`, `proxy-go.mjs`, `sonda-generador.ts` y
`resumen-verif.py` (ver `LEEME.md`). El plan de producción y los precios están en `PLAN-produccion.md`.

Gasto en proveedores:

| Cuenta | Gasto | Detalle |
|---|---|---|
| DeepSeek (clave de prueba) | USD 0,10 | 5 verificaciones fallidas de Flash y sondas. Saldo 3,02 → 2,92 |
| OpenAI (clave de echo) | ~USD 0,17 | gpt-6-luna: 16 verificaciones (USD 0,032), 8 generaciones (USD 0,046) y sondas; gpt-6-sol: 2 verificaciones (USD 0,084) |
| OpenCode Go | USD 0 extra | Plan fijo: el resto de los modelos. **Se agotó el cupo de 5 horas** a las ~23:20 UTC |

Los costos "a precio de lista" de las tablas se recalculan con los tokens medidos y el precio público de cada modelo
en su proveedor (ver `resumen-verif.py`). Go no los cobra.

## 1. El verificador

### Qué se midió

Un modelo lee el pedido del docente y el HTML (con el kit plegado) y devuelve problemas concretos en JSON. No usa
herramientas y responde en streaming, con `reasoning_effort: medium`. Se probaron 4 casos de respuesta conocida
(`verificacion-esperada.json`):

- **v1**, estadística: los logros no se revocan.
- **v2**, Revolución de Mayo: Moreno aparece como vocal, pero era secretario.
- **v3**, tiro oblicuo: disparar durante la pausa de victoria suma puntaje infinito.
- **v4**, fracciones: el control sano. Resultó que no estaba sano (ver abajo).

Cada hallazgo de cada modelo se verificó contra el código con un agente por caso. El detalle está en
`resultados/verif-m/adjudicacion.json`.

### Resultado

| Modelo | Corridas | Sin respuesta | Defecto conocido | Hallazgos reales | Falsos | Mediana | Costo de lista por verificación |
|---|---|---|---|---|---|---|---|
| **gpt-6-luna** (OpenAI) | 8 | 0 | 4 de 8 (v3 2/2, v4 2/2) | 12 | 0 | **27 s** | **~USD 0,002** |
| kimi-k3 | 8 | 0 | 3 de 8 + 1 parcial (Moreno 1/2) | 13 | 0 | 35 s (hasta 20 min) | USD 0,04–0,31 |
| mimo-v2.6-pro | 4 | 0 | 2 de 4 + 1 parcial | 11 | 0 | 8,5 min | USD 0,01–0,03 |
| deepseek-v4-pro | 4 | 2 | 2 de 4 (Moreno sí) | 5 | 0 | 4,5 min | ~USD 0,07 |
| glm-5.3 | 4 | 0 | 1 de 4 | 7 | 0 | 2,5 min | ~USD 0,05 |
| qwen3.8-max | 4 | 0 | 1 de 4 | 5 | 0 | 3,4 min | ~USD 0,1 |
| gpt-6-sol (techo) | 2 | 0 | 0 de 2 | 4 | 1 | 45 s | ~USD 0,04 |
| deepseek-v4.1-flash | 5 | **5** | — | 0 | 0 | 2,3 min | USD 0,02 tirados |

- **gpt-6-luna es el único que sirve para el aula.** Responde en 10–50 s, cuesta centavos de centavo y no inventó
  ningún problema. Clavó el puntaje infinito y el orden de los desafíos en las dos pasadas. También encontró un defecto
  de arrastre que ningún evaluador había visto: en estadística, la recta se dibuja de 135 a 175, pero el arrastre
  interpreta de 140 a 170, así que el punto nunca queda bajo el dedo.
- **Su punto débil es el contenido histórico fino.** Moreno como vocal lo encontraron solo DeepSeek V4 Pro y Kimi K3
  (en 1 de 2 pasadas). Luna sí marcó otros errores reales del mismo recurso: la Junta Grande no se formó "enseguida",
  sino en diciembre de 1810.
- **DeepSeek V4.1 Flash no sirve como verificador:** con `medium` y con `low` razona hasta el tope de 32K tokens
  (116K caracteres) sin responder nunca. Como generador anda bien porque la herramienta le da un final concreto.
- **Kimi K3 encuentra lo mismo que Luna, pero es irregular y caro:** 35 s en una pasada, 20 minutos en otra, y a
  USD 3/15 por millón una verificación llegó a USD 0,31.
- **DeepSeek V4 Pro por Go ignora el esfuerzo de razonamiento:** en 2 de 4 casos gastó los 32K tokens sin responder.
- gpt-6-sol no mejora a Luna: cuesta 20 veces más y tuvo el único hallazgo falso.
- **v1 no lo diagnosticó bien ningún modelo.** MiMo tocó el mecanismo, pero lo atribuyó a una prueba mal escrita.
- **v4 no era un control sano.** El pedido dice "tres desafíos en orden" y el recurso los evalúa sueltos (la regla 10
  del arnés lo prohíbe). Lo encontraron los 8 modelos que respondieron, y el evaluador de la ronda 6 le había puesto 8/8.

### Cuánto habría atrapado en la ronda 6

Luna, en una sola pasada sobre los 8 recursos de la ronda 6 (`resultados/verif-ronda6/comparacion.json`):

- De los **9 defectos** que les importan al alumno y que vieron los evaluadores, atrapó **2 completos y 2 parciales**
  (la causa imprecisa de mayo de 1810, la falta de ramificación, los controles durante el vuelo).
- Encontró **7 defectos reales más que los evaluadores no vieron** y 2 menores, sin ningún falso. Por ejemplo: partes
  que solo se pintan de corrido, "la Junta elegida por los vecinos" (la designó el Cabildo) o el Cabildo Abierto
  pedido el 18.
- **Varía mucho entre pasadas.** En el mismo tiro oblicuo, el puntaje infinito apareció en 2 de 3 pasadas. Correr dos
  pasadas en paralelo y unir los resultados cuesta USD 0,004 y no suma tiempo.
- No atrapa los defectos del kit (`ocupado()`, `aria-valuenow`) ni juzga la calidad de las pruebas propias. No es su
  trabajo.

**Conclusión:** el verificador sirve, pero como una segunda mirada que encuentra *otros* defectos, no como un filtro
que atrape todo. Por verificación cuesta USD 0,002 y tarda ~30 s.

## 2. Generadores

Se generaron los 4 pedidos (N1, N2, D1, D3) con 1 muestra y razonamiento `low`, manejando el editor real
(`correr-ui.ts`, autoprueba y corrección incluidas) por OpenCode Go a través de `proxy-go.mjs`. Se evaluaron a ciegas
junto al DeepSeek Flash `low` de la ronda 6 (`resultados/v4b-s1`): letras al azar, un evaluador sonnet por recurso con
Chromium real y la rúbrica de siempre. Puntajes en `resultados/ronda7-modelos-puntajes.json` y clave en
`resultados/clave-ciego-ronda7.json`.

| Pedido | DeepSeek V4.1 Flash `low` (ronda 6) | MiMo V2.6 Pro | DeepSeek V4 Pro |
|---|---|---|---|
| N1 Tiro oblicuo | 7 | 7 | 6 |
| N2 Revolución de Mayo | 6 | 6 | 4 |
| D1 Fracciones | 8 | 7 | 7 |
| D3 Estadística | 5 | 6 | 6 |
| **Promedio (sobre 8)** | **6,5** | **6,5** | 5,75 |
| Tiempo por recurso | 94–216 s (mediana 134) | **505–1.442 s** (mediana ~750) | 154–408 s (mediana ~350) |
| Costo por recurso (lista) | USD 0,012–0,031 (media 0,020, valle) | USD 0,019–0,037 (media 0,029) | USD 0,049–0,127 (media 0,079, valle) |

- **Ningún modelo supera a DeepSeek Flash `low`.** MiMo Pro empata en calidad pero tarda de 8 a 24 minutos por Go
  (~48 tok/s). DeepSeek V4 Pro sale peor, cuesta 4 veces más y tarda casi 3 veces más.
- Los defectos que quedan son del mismo tipo en los tres: casos borde de interacción (arrastre vivo al reiniciar,
  etiquetas superpuestas, el resultado que aparece antes de que termine la animación) y detalles históricos (la
  escarapela de 1812 en 1810, la Junta ofrecida el 22 de mayo). Un modelo más grande no los resuelve.
- gpt-6-luna no se pudo probar como generador. En `/v1/chat/completions` no acepta herramientas con razonamiento; hay
  que usar la Responses API o razonamiento `none`, y sin razonamiento la lógica se rompe (ronda 1). Kimi K3, GLM-5.3 y
  Qwen3.8-Max no se probaron: por velocidad (45–75 tok/s) o por precio (Kimi, USD 15/M de salida) no podían ganar.

## 2b. Ronda 8: roles abiertos (¿alguien reemplaza a DeepSeek como generador?)

El dueño abrió la puerta a cambiar los modelos y los roles. Se probaron como generador:

- **gpt-6-luna** en `low` y en `high`. Va por la Responses API con `proxy-responses.mjs`, que traduce Chat
  Completions a Responses; es la única vía de OpenAI que acepta herramientas y razonamiento juntos.
- **GLM-5.3-Flash** y **MiniMax M3** por Go.
- **Kimi K3**, hasta que se agotó el cupo de Go.

Se evaluaron a ciegas con 4 recursos por pedido, junto a la misma referencia de DeepSeek Flash `low` (ronda 6).
Puntajes en `resultados/ronda8-modelos-puntajes.json` y clave en `resultados/clave-ciego-ronda8.json`.

| Pedido | DeepSeek Flash `low` (ref.) | gpt-6-luna `high` | GLM-5.3-Flash | gpt-6-luna `low` |
|---|---|---|---|---|
| N1 Tiro oblicuo | 6 | 4 | 6 | 3 |
| N2 Revolución de Mayo | 7 | 6 | 3 | 6 |
| D1 Fracciones | 7 | 5 | 4 | 4 |
| D3 Estadística | 5 | 5 | 5 | **0** (roto) |
| **Promedio** | **6,25** | 5,0 | 4,5 | 3,25 |
| Tiempo por recurso | 94–216 s | 86–256 s | 99–173 s | 38–86 s |
| Costo por recurso (lista) | USD 0,020 | USD 0,004–0,015 | USD 0,003–0,007 | USD 0,002–0,006 |
| Recursos con aviso final | 1 de 8 (ronda 6) | 2 de 4 | 1 de 4 | 2 de 4 |

- **DeepSeek Flash `low` sigue siendo el mejor generador.** Es la tercera ronda seguida en que la referencia da
  6,25–6,5 con otro lote de evaluadores.
- **gpt-6-luna genera recursos más chicos y con más lógica rota**, aunque sea 2 veces más rápido y de 2 a 10 veces más
  barato. En `low` casi no razona (0 tokens de razonamiento en el turno principal) y su D3 salió **roto**: un error de
  sintaxis en sus propias pruebas tiró abajo todo el script, y sus 2 correcciones no lo arreglaron. En `high` mejora
  (5,0), pero no alcanza. Su lugar es el de verificador.
- **GLM-5.3-Flash** es barato (USD 0,15 / 0,50 por M, verificado en docs.z.ai), pero en N2 no ramifica y en D1 tiene
  errores de lógica.
- **MiniMax M3:** 2 de 4 recursos salieron en un formato que la app no pudo leer, así que el docente no recibió nada.
  D3 costó 102K tokens (USD 0,12 y 7 min). Descartado.
- **Kimi K3:** hizo 1 de 4 antes de que se agotara el cupo de 5 horas del plan Go ("Go usage limit exceeded", para
  todos los modelos). Ese N1, evaluado aparte, sacó 6/8, igual que la referencia, a 3,5 veces el precio (USD 0,072)
  y en 179 s. Nada indica que un modelo más caro genere mejor con este arnés.
- **Lección para el arnés, sea cual sea el modelo:** una prueba de `__koduPruebas` mal escrita puede romper todo el
  recurso, porque vive en el mismo `<script>`. El kit debería aislarla: bloque aparte, o `try` alrededor de la
  declaración.

## 3. Trampas de esta ronda

- **OpenCode Go** pide `x-opencode-session` estable por conversación y un `User-Agent` propio; sin eso responde
  `400 MissingSessionID`. `proxy-go.mjs` los agrega. gpt-6-luna por Go devolvió 503 toda la tarde: se usó OpenAI directo.
- **Los modelos de razonamiento de OpenAI rechazan `max_tokens` y `temperature`**, que la app manda siempre. Para
  producción, `provider.ts` tiene que distinguirlos.
- **Vite vigila `experimentos/`.** Escribir cualquier archivo ahí durante `correr-ui.ts` (los propios resultados, un
  doc, un verificador que escribe) provoca un "program reload" que recarga el editor a mitad de un pedido. Síntoma: el
  primer pedido de cada tanda sale bien y los siguientes fallan con timeouts de `goto`, `click` o `pressSequentially`.
  Conviene correr un pedido por invocación o sacar los resultados fuera del árbol del proyecto.
- **En un worktree, `node_modules` no puede ser un symlink:** Vite lo sirve fuera de la raíz con 403 y React no
  hidrata. Se usó `cp -al` (hardlinks). También hay que copiar `src/generated/`, el cliente de Prisma que no está en git.
- **La máquina es compartida.** Con otras sesiones corriendo vitest y Chromium, el load llegó a 107 y los tiempos de
  la autoprueba se inflan. Los tiempos de generación son de red y no se ven afectados.
- MiMo Pro y DeepSeek V4 Pro aceptan `reasoning_effort` y tool calling por Go. La herramienta forzada con razonamiento
  da 400, igual que en Flash, y la app ya lo maneja.
