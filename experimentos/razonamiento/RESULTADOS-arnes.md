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
