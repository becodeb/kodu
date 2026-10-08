# Resultados: nivel de razonamiento con DeepSeek V4.1 Flash

Fecha: 24/9/2026, 04:00–04:40 UTC (tarifa valle de DeepSeek). Rama `exp/razonamiento-deepseek`.
Galería con capturas, métricas y enlaces a cada recurso: `resultados/ds-flash/index.html`
(ver `LEEME.md` para servirla).

## Conclusión

1. **Sin razonamiento (`none`) no alcanza para recursos con lógica.** En 3 de los 4 pedidos
   con cálculo o simulación, la función central salió rota: el tiro oblicuo no deja acertar,
   los puntos de estadística no se pueden arrastrar y la ósmosis se congela a los 20 s. Un
   pedido detallado no lo salvó: el de estadística era el más detallado y fue el peor.
2. **`high` fue el mejor nivel.** 4 de 6 recursos salieron sin ningún defecto, contra 1 de 6
   en `none` y 1 de 6 en `low`. Cuesta unos USD 0,018 por recurso y tarda unos 2 minutos.
3. **`max` no mejora a `high`.** En los mismos 4 pedidos obtuvo el mismo puntaje promedio,
   con el doble de costo y hasta 7 minutos de espera. Se descarta.
4. **`low` queda cerca de `high` en promedio**, pero con más defectos chicos. Con una sola
   muestra por combinación, la diferencia entre `low` y `high` no es concluyente (ver
   Limitaciones).
5. **Los temas narrativos no necesitan razonamiento.** El recurso de historia salió
   perfecto en `none`. El de inglés, en cambio, tuvo errores en `none` y en `low`.

**Recomendación:** usar `high` para crear un recurso nuevo o hacer un cambio grande, y
`none` para ajustes chicos (colores, textos, tamaños). La decisión la toma el sistema, no el
docente. Ver "Router o elección del docente".

## Método

- Seis pedidos de docente en `prompts.json`. Tres **normales**, escritos como los escribiría
  un docente (cortos, ambiguos, con errores de tipeo), y tres **detallados**, que son un
  buen pedido con todo especificado.
- Cada pedido se mandó como primer mensaje de un recurso nuevo, a través del arnés real de
  Kodu (`POST /api/chat/stream`), como docente común (no prime, sin revisión automática).
  Una sola llamada al modelo por generación.
- Niveles `none`, `low` y `high` en los 6 pedidos. `max` solo en los 4 pedidos con lógica.
  En total, 22 generaciones.
- Evaluación **a ciegas**: los recursos de cada pedido se renombraron A, B, C, D al azar.
  Un evaluador por recurso los usó de verdad en Chromium (arrastres, toques, partidas
  completas, casos borde), revisó el código y puntuó de 0 a 2 cuatro criterios:
  funciona, cumple el pedido, lógica correcta y calidad de UI. Recién después se reveló
  qué nivel generó cada uno.
- Gasto medido por diferencia de saldo del proveedor: **USD 0,35** (de 4,62 a 4,27), igual al
  cálculo por tokens.

## Resultados por nivel

| Nivel | Recursos | Puntaje promedio (sobre 8) | Sin defectos | Costo promedio | Espera promedio | Tokens de salida |
|---|---|---|---|---|---|---|
| none | 6 | 5,3 | 1 | USD 0,0037 | 19 s | 6.000 |
| low | 6 | 6,8 | 1 | USD 0,0129 | 82 s | 21.200 |
| **high** | 6 | **7,3** | **4** | USD 0,0177 | 112 s | 29.200 |
| max | 4 | 7,0 | 2 | USD 0,0368 | 246 s | 61.000 |

Solo en los 4 pedidos con lógica: `none` 4,8 · `low` 7,0 · `high` 7,0 · `max` 7,0.

## Resultados por pedido

| Pedido | Tipo | none | low | high | max |
|---|---|---|---|---|---|
| N1 Tiro oblicuo (Física) | normal | 4 — no se puede acertar | 6 — el blanco cambia en pleno vuelo | **8** | **8** |
| N2 Revolución de Mayo (Sociales) | normal | **8** | 7 — una fecha corrida un día | **8** | — |
| N3 Past simple vs present perfect (Inglés) | normal | 5 — ítems mal armados | 6 — una oración rota | **8** | — |
| D1 Fracciones equivalentes (Matemática) | detallado | 5 — desafíos desconectados de las barras | 7 — visualmente pobre | 6 — cartel final visible desde el inicio | 5 — arranca ya resuelto |
| D2 Ósmosis (Biología) | detallado | 7 — se congela a los 20 s | **8** | 6 — reiniciar no vuelve a la predicción | **8** |
| D3 Media, mediana y moda (Matemática) | detallado | 3 — no se puede arrastrar | 7 — desafíos que quedan trabados | **8** | 7 — desafíos que quedan trabados |

El detalle de cada defecto, con cómo se reprodujo, está en la galería y en
`resultados/ds-flash/evaluacion-manual.json`.

### ¿Importa cómo escribe el pedido el docente?

Importa para que el recurso tenga lo que el docente imaginaba: los pedidos detallados
salieron más completos en todos los niveles. **No reemplaza al razonamiento para que la
lógica funcione:** el pedido más detallado (D3) fue el peor sin razonamiento. Y los pedidos
normales, con `high`, salieron perfectos los tres. La herramienta para ayudar a escribir el
pedido suma, pero no es la palanca principal de calidad.

## Defectos que se repiten y se arreglan en el arnés

Varios errores aparecieron en distintos niveles y con distintos temas. Son patrones, no
mala suerte, y se corrigen con reglas en el prompt base o en el kit, sin cambiar de modelo:

1. **Íconos de Lucide.** `lucide.createIcons()` reemplaza cada `<i data-lucide>` por un
   `<svg>`, pero el código después busca el `<i>` (`querySelector('i')`) y explota. Fue lo
   que congeló la ósmosis en `none`. Regla: para cambiar un ícono, reemplazar el elemento
   completo y volver a llamar a `createIcons()`.
2. **`hidden` más `flex` de Tailwind.** El atributo `hidden` pierde contra la clase `flex`,
   y el cartel de "completaste todo" quedó visible desde el inicio (fracciones, `high`).
   Regla: ocultar con la clase `hidden`, no con el atributo, o no combinar ambos.
3. **Logros que se traban.** Los desafíos se marcan como cumplidos en cualquier estado
   intermedio y nunca se desmarcan (estadística en `low` y `max`). Regla: evaluar cada
   consigna contra el estado actual, al terminar la acción y no durante el arrastre.
4. **Temporizadores que pisan el estado.** Un `setTimeout` de "siguiente ronda" corre
   mientras hay otro tiro en el aire (tiro oblicuo, `low`). Regla: cancelar los
   temporizadores pendientes al iniciar una acción nueva.
5. **Capas que tapan los clics.** Una capa decorativa encima de los elementos que se
   arrastran bloquea el mouse y el dedo (estadística, `none`). Regla: `pointer-events: none`
   en toda capa decorativa.
6. **El reinicio que no reinicia.** "Reiniciar" deja partes del estado viejo (ósmosis
   `high`, fracciones `max`). Regla: una sola función que vuelve todo al estado inicial.

Hay una mejora de arnés que atraparía varios de estos casos: **una prueba automática en
navegador después de generar.** El servidor ya tiene Playwright para las capturas. Alcanza
con cargar el recurso, hacer clic en los botones, mover los controles y juntar los errores
de JavaScript. Si aparece alguno, un turno de corrección sin razonamiento cuesta menos de
medio centavo.

## Router o elección del docente

- **No conviene que el docente elija el razonamiento.** No hay forma de anticipar cuándo
  hace falta: historia salió perfecta sin razonar e inglés no. Tampoco se puede esperar que
  un docente evalúe la lógica de una simulación.
- **Conviene una regla automática simple**, sin un clasificador con IA:
  - Recurso nuevo, o pedido de cambio grande o de algo que no funciona → `high`.
  - Ajuste visual o de texto sobre un recurso que ya existe → `none`.
  - Pregunta sobre el recurso, sin cambios → `none`.
  Kodu ya distingue pregunta de cambio (`pideCambio`), y ya tiene el mecanismo rápido o a
  fondo (`speed`), hoy reservado a prime. Falta decidir el nivel por tipo de turno.
- **La espera de `high` (~2 minutos) necesita acompañamiento en la interfaz:** que el
  docente vea que se está pensando el recurso, no una pantalla quieta.

## Costo por sede con la recomendación

Tarifa valle de DeepSeek (todo el horario escolar argentino). Sede de ejemplo con 860
pedidos por mes: 30% creaciones con `high` a USD 0,018 y 70% ajustes con `none` a
~USD 0,005, porque un ajuste lleva el HTML actual en la entrada:

- 258 × 0,018 + 602 × 0,005 ≈ **USD 7,6 por mes por sede.**
- En horario pico sería el doble. Sigue siendo un costo menor frente al precio por sede.

## Limitaciones

- **Una muestra por combinación.** Los modelos no son deterministas, y la diferencia entre
  `low` y `high` puede ser ruido. La diferencia entre `none` y los niveles con razonamiento
  sí es consistente en los 4 pedidos con lógica.
- Solo primer turno. No se probaron conversaciones de varios turnos ni la revisión visual.
- La evaluación la hicieron agentes con navegador, no docentes con alumnos. La galería
  permite revisarla a mano.

## Próximos pasos

1. Sumar las 6 reglas de "Defectos que se repiten" al prompt base y repetir `low` y `high`
   con 2 o 3 muestras por pedido. Con las reglas, `low` podría alcanzar.
2. Repetir con **MiMo V2.6 Flash** (razonamiento con `thinking`) y **MiMo V2.6 Pro**. Los
   comandos están en `LEEME.md`, sección de otro motor.
3. Evaluar la prueba automática en navegador después de generar.
