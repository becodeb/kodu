# Resultados: arnés de robustez (ronda 2)

Fecha: 24/9/2026, 16:30–17:30 UTC (tarifa valle). Rama `exp/medicion-arnes` = `feat/arnes-robustez`
(kit con `[hidden]`, `window.kodu` y 6 reglas de funcionamiento en el prompt) + las herramientas del
experimento. Gasto de DeepSeek: ~USD 0,33.

## Qué se midió

Con el arnés nuevo se generaron `high` con 2 muestras y `low` con 1 muestra, en los 6 pedidos.
La evaluación fue **a ciegas y en la misma ronda** que los recursos `low` y `high` de ayer, sin el
arnés nuevo: 5 recursos por pedido, letras al azar, un evaluador por recurso con navegador real. La
ronda 2 fue más exigente que la primera (reinicios, clics rápidos, casos borde). Por eso los recursos
de ayer bajaron de puntaje, y la comparación válida es dentro de esta ronda.

Puntajes en `resultados/ronda2-puntajes.json`. Clave del ciego en `resultados/clave-ciego-ronda2.json`.

## Resultado (sobre 8)

| Pedido | antes low | antes high | arnés low | arnés high 1 | arnés high 2 |
|---|---|---|---|---|---|
| N1 Tiro oblicuo | 7 | 5 | **1** | **8** | **8** |
| N2 Revolución de Mayo | 7 | 6 | 8 | 6 | 7 |
| N3 Inglés | 5 | 8 | 8 | 8 | 5 |
| D1 Fracciones | 5 | 4 | 6 | 5 | 6 |
| D2 Ósmosis | 6 | 4 | 5 | 7 | 5 |
| D3 Estadística | 5 | 6 | 6 | 4 | **2** |
| **Promedio** | 5,8 | 5,5 | 5,7 | **6,3** | 5,5 |

El promedio de `high` con arnés es 5,9, contra 5,5 de `high` sin arnés.

## Conclusión

1. **Mejoró donde las reglas apuntaban.** El tiro oblicuo pasó de 5 a 8 y 8, y la ósmosis y las
   fracciones subieron. Los errores de ayer que el kit atacaba (`hidden` contra `flex`, el `<i>` de
   Lucide en la pausa) no volvieron a aparecer en los recursos nuevos.
2. **El helper de arrastre provocó una regresión en estadística** (6 → 4 y 2). Es un problema de
   diseño de la API, no del modelo:
   - `mover` recibe un objeto y el modelo lo usó como número: el dato quedó en `NaN`;
   - el recurso agregó su propio `keydown` además del del helper, y cada flecha movía el doble;
   - el paso de teclado en píxeles no alcanza para mover un centímetro cuando el recurso redondea.
3. **`low` sigue sin ser confiable**, aun con el arnés: salió perfecto en dos pedidos y roto en otro
   (el radio del blanco quedó guardado como una función). Se mantiene `high`.
4. **Los errores de contenido no dependen del arnés.** Siguen apareciendo fechas históricas mal en
   ambas versiones (1807 por 1806, el 23 por el 24 de mayo, la frase del 25 ubicada el 22).
5. **Con una o dos muestras, diferencias de medio punto son ruido.** Lo que sí es consistente: la
   mejora en los patrones atacados y la regresión del arrastre.

## Patrones nuevos que aparecieron

- **Confeti que sigue cayendo después de reiniciar**, o que se dispara aunque el alumno saque 0.
- **La respuesta correcta siempre en la misma posición** (la primera opción en las 5 escenas).
- **El reinicio no restaura los controles** (sliders) ni borra el mensaje del intento anterior.
- **Referencias guardadas a íconos de Lucide:** los `<i>` se reemplazan de forma asíncrona y el
  recurso sigue apuntando a los nodos viejos.
- **Zonas de arrastre superpuestas:** con dos datos iguales apilados se mueve el punto equivocado.
- **Estado inicial desincronizado:** contadores en 0 antes de arrancar, o un botón con la etiqueta
  invertida (dice "Reanudar" cuando está corriendo).
- **Controles o resultado debajo de la pantalla** en 1280×800 o en tablet.
- **Efecto secundario de la regla 2:** "un desafío puede volver a pendiente" llevó a recalcular
  logros en vivo, y con dos barras los tres desafíos nunca quedan resueltos a la vez. Hay que
  distinguir entre un logro, que queda, y una condición sobre el estado actual, que se reevalúa.

## Siguiente paso

Sesión 2 del arnés: helpers a prueba de mal uso (arrastre en unidades del problema, festejo
cancelable, mezclar opciones, íconos), ajuste de las reglas y nuevas reglas para estos patrones.
Después, medir solo con los pedidos afectados (D3, D1, N2 y N1), `high` con 2 muestras y `low`
con 1.

`chequeo-rapido.mjs` es un chequeo sin IA (errores de JS, éxito visible al inicio, si el reinicio
vuelve al estado inicial) para usar como filtro barato antes de la evaluación completa.

# Ronda 3: arnés vuelta 2

Fecha: 24/9/2026, 19:30–20:10 UTC. Arnés `feat/arnes-robustez` en 9596dfe: arrastre en unidades del problema,
íconos dibujados antes del script, `festejar`, `mezclar` y 10 reglas. Solo los pedidos afectados: D3, D1, N2 y N1.
`high` con 2 muestras y `low` con 1. Referencia a ciegas: el `high` de la vuelta 1. Gasto de DeepSeek: ~USD 0,24.
Puntajes en `resultados/ronda3-puntajes.json` y clave en `resultados/clave-ciego-ronda3.json`.

| Pedido | vuelta 1 high | vuelta 2 low | vuelta 2 high 1 | vuelta 2 high 2 |
|---|---|---|---|---|
| D3 Estadística | 5 | **8** | 7 | 4 |
| D1 Fracciones | 4 | 6 | 6 | 4 |
| N2 Revolución de Mayo | 5 | 7 | 7 | 5 |
| N1 Tiro oblicuo | 7 | 6 | 7 | **8** |
| **Promedio** | 5,25 | **6,75** | 6,75 | 5,25 |

Promedio de `high` en la vuelta 2: 6,0, contra 5,25 en la vuelta 1. `low` en la vuelta 2: 6,75, a USD 0,013 y 79 s, contra
USD 0,024 y 152 s de `high`.

## Conclusión

1. **La regresión del arrastre se corrigió.** Estadística pasó de 2 a 8 en `low` y de 4 a 7 en `high`. Los errores que apuntaba la
   vuelta 2 no volvieron a aparecer en los recursos nuevos: confeti que sigue, respuesta siempre en la misma posición,
   íconos con referencias viejas, desafíos trabados y teclado doble.
2. **`low` rindió igual que `high` en esta ronda.** Cuesta la mitad y tarda la mitad. En la ronda 2 había salido roto una
   vez. Con 4 muestras no alcanza para cambiar el nivel por defecto; hay que confirmarlo con 2 muestras más.
3. **Defectos que quedan:**
   - el arrastre en unidades no mueve solo el elemento, y un recurso se olvidó de hacerlo;
   - `textContent` con HTML adentro;
   - un `hover` que tapa el color del estado;
   - puntos de 34 px, chicos para el dedo;
   - el mensaje anterior que no se borra (la regla 3 no siempre se cumple).
4. **Ningún recurso de fracciones parece chocolate, en ninguna versión.** Probablemente las reglas de diseño y los tokens
   del tema le ganan a la metáfora visual que pidió la docente. Es un conflicto del arnés.
5. **Los errores de contenido persisten:** la junta del 24 que aparece el 23, Moreno como vocal. El arnés no los arregla.
6. **Revolución de Mayo nunca ramifica:** todas las versiones son un cuestionario con devolución.

# Ronda 4: arnés vuelta 3, con el editor real

Fecha: 25/9/2026, 13:30–14:10 UTC. Arnés en b47d075: helper de arrastre que mueve solo el elemento, área táctil de 44 px,
colores del contenido según el pedido, 3 reglas nuevas, y el centinela más la autoprueba con corrección automática en el
editor. Generado con `correr-ui.ts`, que maneja el editor real, así que la autoprueba corre como la vería un docente.
Pedidos D3, D1, N2 y N1: `low` ×2 y `high` ×1. Referencia a ciegas: el `high` de la vuelta 2. Gasto de DeepSeek: ~USD 0,22.

**La autoprueba corrió en las 12 generaciones y ninguna necesitó corrección.** Se verificó aparte, con el mismo
protocolo del kit: cero errores de JS y el reinicio vuelve al inicio en todas. Es una red de seguridad contra roturas,
no detecta errores de lógica.

| Pedido | vuelta 2 high | vuelta 3 high | vuelta 3 low 1 | vuelta 3 low 2 |
|---|---|---|---|---|
| D3 Estadística | 8 | 7 | 6 | 5 |
| D1 Fracciones | 6 | **8** | 6 | 6 |
| N2 Revolución de Mayo | 4 | 5 | 5 | 6 |
| N1 Tiro oblicuo | 7 | 6 | **8** | 7 |
| **Promedio** | 6,25 | 6,5 | 6,25 | 6,0 |

## Conclusión

1. **`low` y `high` rinden igual con este arnés.** Sumando las rondas 3 y 4, con 12 muestras de cada uno: `low` 6,3 y
   `high` 6,2. Ningún `low` volvió a salir roto desde la vuelta 2 (el peor sacó 5). `low` cuesta la mitad y tarda la mitad.
2. **Se arreglaron el chocolate y la ramificación.** Las tres fracciones de la vuelta 3 salieron marrones, y la
   Revolución de Mayo empezó a ramificar de verdad: dos de las tres versiones tienen caminos y finales distintos.
3. **La vuelta 3 no mejora el promedio frente a la vuelta 2** (6,5 contra 6,25, dentro del ruido). Los defectos que quedan son
   de lógica fina y de UX, y ni las reglas ni la autoprueba los atrapan:
   - un desafío trabado cuando después se mueven dos datos;
   - una consigna ya cumplida que no se marca al entrar;
   - con doble clic, el segundo toque cae en la pantalla siguiente;
   - un contador de progreso fijo en un recorrido que ramifica;
   - festejo en un final negativo;
   - disparar con Espacio durante la pausa de victoria;
   - etiquetas superpuestas.
4. **Contenido histórico:** siguen apareciendo imprecisiones (la causa de mayo de 1810 atribuida a la prisión del rey,
   Moreno como vocal). No es un problema del arnés.

# Ronda 5 (abortada): arnés vuelta 4

Fecha: 25/9/2026, 16:25 UTC. Arnés en 5d376c6: checklist y `__koduPruebas`, `kodu.pantalla` y reglas de la parte B.
`low` ×2 en D3, D1, N2 y N1 con el editor real. Gasto: ~USD 0,15. **No se evaluó a ciegas porque el checklist nunca se
generó.**

- **Defecto:** la llamada del checklist (`generarChecklist` en `stream.ts`) sale con `tools: RESOURCE_TOOLS` y
  `tool_choice: auto`. Con `reasoning_effort: none`, DeepSeek llama a `update_resource_code` y empieza a escribir el HTML.
  A los 400 tokens (`CHECKLIST_MAX_TOKENS`) se corta, `parsearChecklist` devuelve `[]` y el turno sigue sin checklist y
  sin avisar. Se reprodujo con una llamada directa: 556 de entrada, 400 de salida, `finish_reason: length` y un tool_call
  con el HTML. Sin `tools`, el mismo pedido devuelve 6 ítems en 188 tokens.
- En las 8 generaciones: 8 llamadas de checklist de 400 tokens y ningún `ChatMessage.checklist` guardado.
- Aun sin checklist, 2 de los 8 recursos escribieron `__koduPruebas` por la regla del prompt, con ids propios en lugar
  de c1…cN. En estadística, una de esas pruebas (el reinicio de los logros) falló en la primera pasada y **la corrección
  automática la arregló en una ronda**. Es la primera corrección real, por USD 0,008.
- Los tests con mock no lo detectaron porque el mock no llama herramientas.

# Ronda 6: arnés vuelta 4 con el checklist arreglado

Fecha: 25/9/2026, 17:15–18:00 UTC. Arnés en db5ead4. Antes de la tanda se hizo una generación real de control: el checklist
salió bien (6 ítems, 174 tokens). `low` ×2 en D3, D1, N2 y N1 con el editor real. Referencia a ciegas: el `low` de la
vuelta 3. Gasto de DeepSeek: ~USD 0,18.

| Pedido | vuelta 3 low | vuelta 4 low 1 | vuelta 4 low 2 |
|---|---|---|---|
| D3 Estadística | 8 | 7 | 5 |
| D1 Fracciones | 7 | **8** | **8** |
| N2 Revolución de Mayo | 4 | 6 | 4 |
| N1 Tiro oblicuo | 7 | 6 | 6 |
| **Promedio** | 6,5 | 6,75 | 5,75 |

El promedio de `low` en la vuelta 4 es 6,25, contra 6,5 de la vuelta 3: **no cambia**, dentro del ruido.

## Checklist y pruebas propias

- Los 8 recursos tienen checklist y pruebas con los ids `c1…cN`. Costo: ~200 tokens por recurso, despreciable.
- Calidad de las pruebas, según los evaluadores: la mayoría son correctas. Hubo 2 mal escritas (probaban otra cosa) y
  1 floja (no distinguía lo lineal de v²).
- **3 correcciones automáticas:**
  - tiro oblicuo: se arregló;
  - estadística: la prueba detectó un defecto real (logros que no se revocan), la corrección no lo arregló y el docente ve un
    **aviso verdadero**;
  - Revolución de Mayo: **falsa alarma provocada por el kit**, porque `kodu.ocupado()` absorbe los clics sintéticos de las
    pruebas justo después de `reiniciar()`.
- El checklist sale de una llamada sin razonamiento y puede traer errores. Un ítem decía "alcance proporcional a la
  velocidad", y el recurso igual implementó v² bien, con una prueba que lo verifica.
- **Las pruebas solo cubren lo que el checklist enumera.** Los defectos que siguen apareciendo (doble clic, puntaje en la
  pausa de victoria, controles sin bloquear en vuelo, falta de ramificación) no estaban en ningún checklist.

## Conclusión general del experimento

- Con cualquier nivel del arnés nuevo (vueltas 2 a 4), los recursos quedan en **~6,3 de 8** con una vara de evaluación muy
  exigente. Los defectos que quedan son casos borde de interacción y detalles de contenido, no roturas.
- **Rendimientos decrecientes:** cada vuelta de reglas arregla lo que apunta, pero aparecen casos borde nuevos y distintos.
  Seguir iterando con evaluaciones sintéticas aporta cada vez menos.
- **Recomendación:** arreglar los dos defectos del kit que aparecieron (`ocupado()` contra los clics de las pruebas y
  `aria-valuenow` en `arrastrar`), mergear, usar `low` por defecto y pasar a iterar con señales reales: los avisos de la
  autoprueba en producción y lo que reporten los docentes.
