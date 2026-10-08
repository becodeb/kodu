# Plan de producción y precios para colegios

Fecha: 25/9/2026. Se apoya en las mediciones de `RESULTADOS.md`, `RESULTADOS-arnes.md` (rondas 1-6) y
`RESULTADOS-modelos.md`. Precios de proveedores consultados el 25/9/2026 en sus páginas; lo que viene de agregadores
está marcado.

## 1. Modelos

| Rol | Modelo | Por qué |
|---|---|---|
| **Generador por defecto** | DeepSeek V4.1 Flash, razonamiento `low`, con el arnés de `feat/arnes-robustez` | 6,25–6,5/8 a ciegas en las rondas 6 a 8; ninguno de los 7 modelos probados lo superó; USD 0,020 por recurso nuevo y ~2 min (134 s de mediana, máximo 216 s). Ninguno de los probados lo supera en calidad sin costar de 3 a 6 veces más o tardar de 3 a 24 minutos |
| **Verificador** | gpt-6-luna (OpenAI), `reasoning_effort: medium`, 2 pasadas en paralelo | Encuentra defectos reales que ni el arnés ni los evaluadores vieron, sin inventar ninguno en 16 corridas. USD 0,002 por pasada y ~30 s |
| **Fallback** | El mismo DeepSeek V4.1 Flash en un segundo host | Ningún otro modelo probado sirve como reemplazo directo (ver abajo). El campo `fallbackModelId` ya existe |
| Correcciones | DeepSeek V4.1 Flash `low` (el endpoint actual `/api/chat/autocorreccion`) | Ya medido en las rondas 4-6 |

Descartados como generador:

- **MiMo V2.6 Pro:** misma calidad a ciegas (6,5), pero de 8 a 24 minutos por recurso (~48 tok/s por Go). Aun con un
  host 4 veces más rápido, seguiría por encima de 2 minutos.
- **DeepSeek V4 Pro:** peor a ciegas (5,75), de 2,5 a 7 minutos y de USD 0,05 a 0,13 por recurso, o sea 4 veces Flash.
- **gpt-6-luna:** probado por la Responses API (ronda 8): 5,0 en `high` y 3,25 en `low` contra 6,25 de DeepSeek, con un
  recurso roto. Es más rápido y barato, pero genera peor.
- **Kimi K3:** una muestra (se agotó el cupo de Go) sacó 6/8, igual que DeepSeek, a 3,5 veces el precio.
- **GLM-5.3-Flash:** 4,5 a ciegas. **MiniMax M3:** 2 de 4 recursos en un formato ilegible.
- **GLM-5.3 y Qwen3.8-Max:** entre 45 y 60 tok/s, más de 4 minutos por recurso.

Descartado como verificador:

- **DeepSeek V4.1 Flash:** nunca termina de razonar sin una herramienta que le marque el final.

## 2. El verificador: cuándo y cómo

**Sí, pero como ayuda al docente, no como filtro silencioso.**

1. Corre **después de la autoprueba**, en segundo plano, mientras el docente ya ve el recurso. No suma espera.
2. Corre en cada **recurso nuevo** (2 pasadas en paralelo, que se unen) y en los **ajustes que tocan el `<script>`**
   (1 pasada). Los ajustes de texto o de color no lo necesitan.
3. Si encuentra problemas de lógica, de pedido o de uso con gravedad alta o media, el editor muestra: "Revisé el recurso
   y encontré 2 cosas para mejorar: … ¿Las arreglo?". Un botón manda esos problemas a la corrección existente. Los
   problemas de **contenido** se muestran como "Revisá este dato" y decide el docente: el verificador acierta mucho,
   pero no conviene reescribir historia sin que el docente lo vea.
4. No corrige solo, por dos motivos:
   - Cada corrección suma entre 60 y 90 s y puede romper otra cosa. Todavía no está medido el ciclo
     verificar → corregir → reevaluar a ciegas; es el próximo experimento.
   - Con el botón, el docente entiende qué mejoró y el costo sigue bajo control.

Trabajo en `src/` que hace falta, estimado en 2 o 3 tareas ODD:

- Soporte de OpenAI en `provider.ts` (`max_completion_tokens` y sin `temperature` para los modelos de razonamiento; es
  lo mismo que hace hoy `proxy-go.mjs`).
- Un endpoint `/api/chat/verificar`: el prompt de `verificar.ts`, el pedido y el HTML plegado, sin herramientas.
- El panel en el editor.
- Una fila de `TokenUsage` por verificación.

## 3. Dónde contratar cada modelo

**Privacidad.** DeepSeek directo y MiMo sirven desde China. Por eso conviene que la oferta a colegios diga "los datos
se procesan en EE.UU., sin retención ni entrenamiento". Kodu manda al modelo el pedido del docente y el HTML; los
recursos no guardan datos de alumnos (lo prohíbe el prompt). Aun así, es lo primero que va a preguntar un colegio.

| Modelo | Producción (recomendado) | Alternativa | Nota |
|---|---|---|---|
| DeepSeek V4.1 Flash | Host de EE.UU. con retención cero: Fireworks, Together, DeepInfra o Baseten, a precio cercano al de lista (~0,30/1,20 por M) | **Vercel AI Gateway** (0% de recargo, verificado; pide tarjeta) u **OpenRouter** con `provider: {zdr: true}`: una clave y failover automático entre hosts | Fuera de DeepSeek no hay tarifa valle: cuesta ~2 veces más, igual centavos. **Falta medir la velocidad y el tool calling en ese host** antes de cambiar: ver §6. UE: Nebius (Finlandia/París), precio de agregador |
| gpt-6-luna (verificador) | OpenAI directo, con **una cuenta propia de Kodu** (no la de echo) | Vercel AI Gateway | La API no entrena con los datos; retiene 30 días para control de abuso, salvo que se pida retención cero |
| Fallback | El mismo DeepSeek Flash en otro host del gateway | DeepSeek directo (China, el más barato) solo con acuerdo explícito del colegio | Pendiente: probar MiniMax M3 en un host de EE.UU. como segundo modelo |
| Pruebas | OpenCode Go (plan fijo del dueño) | — | Solo para pruebas: pide `x-opencode-session` y es "para agentes de programación" |

## 4. Costo mensual por sede

Supuestos:

- 50% de los docentes activos en el mes. Cada docente activo hace 6 recursos nuevos y 18 ajustes.
- Recurso nuevo: USD 0,020, medido en la ronda 6 (tarifa valle de DeepSeek, que cubre todo el horario escolar
  argentino). Ajuste: USD 0,010 (supuesto; **medir en producción** con `TokenUsage`).
- Verificador: 2 pasadas por recurso nuevo y 1 por ajuste.
- Corrección: en la mitad de los recursos nuevos y en el 20% de los ajustes.
- "Peor caso": host de EE.UU. a precio de lista y un margen de seguridad ×2 para docentes intensivos y reintentos.

Por docente activo por mes: USD 0,43 con DeepSeek directo, 0,79 con host de EE.UU. y 1,58 en el peor caso.

| Sede | Docentes | Activos | IA, DeepSeek directo | IA, host EE.UU. | Peor caso |
|---|---|---|---|---|---|
| Chica | 20 | 10 | USD 4 | USD 8 | USD 16 |
| Mediana (≈ Northfield) | 50 | 25 | USD 11 | USD 20 | USD 40 |
| Grande | 100 | 50 | USD 21 | USD 40 | USD 79 |
| Red de 5 sedes medianas | 250 | 125 | USD 53 | USD 99 | USD 198 |

A eso se suman unos USD 15 por sede y por mes de infraestructura (VPS y base compartidos, backups) más el soporte.
**La IA no es el costo que manda: lo que manda es el tiempo de soporte y la capacitación.**

## 5. Planes y precios

| Plan | Para quién | Precio | Incluye | Costo del peor caso | Margen (peor / típico) |
|---|---|---|---|---|---|
| **Esencial** | 1 sede, hasta 25 docentes | **USD 150/mes** (USD 1.500/año) | Generador + autoprueba + verificador; cupo por docente; soporte por mail | USD 35 | 77% / 87% |
| **Pro** | 1 sede, hasta 60 docentes (USD 4 por docente extra) | **USD 300/mes** (USD 3.000/año) | Todo lo de Esencial + biblioteca institucional compartida, capacitación inicial (2 encuentros), soporte prioritario por WhatsApp | USD 63 | 79% / 92% |
| **Red** | 5 sedes o más | **USD 240 por sede y por mes** (5 sedes = USD 1.200) | Todo lo de Pro + panel central, reportes de uso por sede, reglas institucionales comunes, SSO, contrato de datos | USD 313 | 74% / 89% |

Comparación por docente con precios verificados en las páginas oficiales el 25/9/2026:

- **MagicSchool Plus:** USD 8,33 por docente por mes con pago anual (12,99 mensual). Enterprise se cotiza aparte.
- **Padlet School & District:** desde USD 300/año por 10 docentes, o sea ~USD 2,50 por docente por mes. Padlet es un
  muro colaborativo, no genera recursos. Su plan Classroom sale USD 50/año para 2 docentes.
- **Kodu Pro con 50 docentes:** USD 6 por docente por mes. Queda 28% debajo de MagicSchool y por encima de Padlet, que
  hace otra cosa.
- **Kodu Red:** USD 4 a 5 por docente.

La cifra de "Padlet ~USD 8 por docente" no aparece en su página. Lo más parecido es Padlet Platinum individual, a USD 5
por mes.

**Northfield Puertos** (1 sede, ~45 a 60 docentes) entra en **Pro**. Le pareció "re barato" pagar USD 100. Propuesta:

- Precio de cliente fundador: **USD 200/mes el primer año**, a cambio de feedback mensual y de ser caso de estudio.
- Después, USD 300.
- Si se suma otra sede de la red, pasa a Red.

Protecciones de margen, que ya existen o son baratas de agregar:

- `userTokenLimit` por docente, para que un docente intensivo no se coma el cupo de la sede.
- Tope mensual por sede, con aviso al 80%.
- Nada de razonamiento `high` ni de modelos premium sin que lo decida el sistema.

## 6. Antes de salir a producción (en orden)

1. Mergear `feat/arnes-robustez`. La otra sesión lo dejó listo (`43003bd`, una migración segura). Poner el motor
   DeepSeek en `low` desde /admin.
2. **Medir el costo real de un ajuste** con `TokenUsage` durante 2 semanas en Northfield. Es el supuesto más débil de
   §4.
3. Crear la cuenta del gateway o del host de EE.UU. Hacer una llamada real con tool calling y streaming, y medir los
   tok/s: con menos de ~150 tok/s, el recurso pasa de 2 minutos.
4. Implementar el verificador (§2) y medir el ciclo verificar → corregir → reevaluar a ciegas con 4 pedidos.
5. Aislar `window.__koduPruebas` en el kit (bloque `<script>` aparte o `try` alrededor de la declaración): en la ronda 8,
   una prueba mal escrita rompió un recurso entero y la corrección no lo arregló. Vale para cualquier modelo.
6. Rotar las claves de prueba (DeepSeek de prueba y la de echo que se usó para gpt-6-luna y gpt-6-sol).
