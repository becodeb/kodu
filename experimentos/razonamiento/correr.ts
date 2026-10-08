import { mkdir, readFile, writeFile, appendFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import {
  RESULTADOS_DIR,
  type Nivel,
  leerConfig,
  cargarPrompts,
  parseArgsComunes,
  iniciarSesion,
  asegurarProveedor,
  asegurarMotorNivel,
  asegurarDocente,
  crearProyecto,
  etiquetaMotor,
  leerBalanceUsd,
  presupuestoAgotado,
  limpiar,
  prisma,
  DOCENTE_EMAIL,
  DOCENTE_PASSWORD,
} from './comun.ts';

/**
 * Runner del experimento "nivel de razonamiento" (odd/tasks/prueba-razonamiento-deepseek.md).
 *
 * Maneja UN motor (DeepSeek V4.1 Flash, u otro con el mismo dialecto OpenAI)
 * en varios niveles de razonamiento, cada uno como un `AiModel` propio del
 * catálogo real de Kodu, y manda cada prompt como PRIMER turno de un
 * proyecto nuevo, por la API real (`POST /api/chat/stream`), como una cuenta
 * DOCENTE común (no-prime, sin `speed`, sin auto-revisión) — exactamente el
 * camino que recorre un docente real.
 *
 * Llama directo a `/api/chat/stream`: la autoprueba + autocorrección de T12
 * (`ejecutarAutopruebaYCorreccion`, Workspace.tsx) sólo corre del lado del
 * CLIENTE (Workspace.tsx la dispara después de terminar de leer el SSE del
 * turno), así que este runner nunca la ejercita. `correr-ui.ts` (mismo
 * setup, importado de `comun.ts`) maneja el editor real en Chromium para
 * cubrir ese ciclo completo — ver LEEME.md, sección "Corrida con el editor
 * real (--ui)".
 *
 * No hay test runner en este repo (openspec/context.md): se corre con
 * `npx tsx experimentos/razonamiento/correr.ts --etiqueta <etiqueta> ...`.
 * Ver LEEME.md para el detalle de variables de entorno y ejemplos.
 */

// ─────────────────────────────────────────────────────────────
// El turno: SSE crudo, leído incrementalmente (para poder medir "hasta el
// primer code_start"), igual dialecto que consume el navegador
// (src/pages/api/chat/stream.ts).
// ─────────────────────────────────────────────────────────────

interface ResultadoTurno {
  ok: boolean;
  segundosTotal: number;
  segundosHastaCodeStart: number | null;
  notices: string[];
  errores: string[];
  assistantText: string;
  html: string | null;
  eventos: string[];
}

async function leerSse(response: Response, onEvento: (evento: Record<string, unknown>) => void): Promise<void> {
  if (!response.body) throw new Error('La respuesta no trae body (¿no es streaming?).');

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer = (buffer + decoder.decode(value, { stream: true })).replace(/\r\n/g, '\n');

      let separador = buffer.indexOf('\n\n');
      while (separador !== -1) {
        const bloque = buffer.slice(0, separador);
        buffer = buffer.slice(separador + 2);
        separador = buffer.indexOf('\n\n');

        const payload = bloque
          .split('\n')
          .filter((linea) => linea.startsWith('data:'))
          .map((linea) => linea.slice(5).trim())
          .join('');

        // Comentarios SSE (": abierto", ": keepalive") y "[DONE]" no traen
        // "data:" útil o no son JSON — se ignoran en silencio.
        if (!payload || payload === '[DONE]') continue;

        try {
          onEvento(JSON.parse(payload));
        } catch {
          continue;
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
}

async function enviarTurno(
  baseUrl: string,
  cookieDocente: string,
  args: { projectId: string; threadId: string; message: string; modelId: string },
): Promise<ResultadoTurno> {
  const inicio = Date.now();
  let codeStartAt: number | null = null;
  let assistantText = '';
  let html: string | null = null;
  let contenidoDone: string | null = null;
  const notices: string[] = [];
  const errores: string[] = [];
  const eventos: string[] = [];

  const resp = await fetch(`${baseUrl}/api/chat/stream`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookieDocente },
    body: JSON.stringify({
      projectId: args.projectId,
      threadId: args.threadId,
      message: args.message,
      model: args.modelId,
      // Sin `speed` ni `variants`: primer turno liso, como haría un docente
      // común (sin el permiso, igual se ignorarían — ver capacidades.ts).
    }),
  });

  if (!resp.ok) {
    const texto = await resp.text().catch(() => '');
    throw new Error(`POST /api/chat/stream → ${resp.status}: ${texto.slice(0, 500)}`);
  }

  await leerSse(resp, (evento) => {
    const tipo = String(evento.type ?? '?');
    eventos.push(tipo);

    if (tipo === 'code_start' && codeStartAt === null) codeStartAt = Date.now();
    else if (tipo === 'text' && typeof evento.delta === 'string') assistantText += evento.delta;
    else if (tipo === 'code' && typeof evento.html === 'string') html = evento.html;
    else if (tipo === 'notice' && typeof evento.message === 'string') notices.push(evento.message);
    else if (tipo === 'error' && typeof evento.message === 'string') errores.push(evento.message);
    else if (tipo === 'done' && typeof evento.content === 'string') contenidoDone = evento.content;
  });

  const fin = Date.now();

  return {
    ok: errores.length === 0 && html !== null,
    segundosTotal: (fin - inicio) / 1000,
    segundosHastaCodeStart: codeStartAt !== null ? ((codeStartAt as number) - inicio) / 1000 : null,
    notices,
    errores,
    assistantText: assistantText || contenidoDone || '',
    html,
    eventos,
  };
}

// ─────────────────────────────────────────────────────────────
// main
// ─────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  const opts = parseArgsComunes(process.argv.slice(2));
  const baseUrl = process.env.KODU_BASE_URL ?? 'http://localhost:3000';
  const adminEmail = process.env.SEED_ADMIN_EMAIL ?? 'admin@rededucativa.edu.ar';
  const adminPassword = process.env.SEED_ADMIN_PASSWORD ?? 'Kodu.Admin.2026';

  const cookieAdmin = await iniciarSesion(baseUrl, adminEmail, adminPassword);
  console.log(`✔ sesión admin iniciada (${adminEmail})`);

  if (opts.limpiar) {
    await limpiar(baseUrl, cookieAdmin, opts.etiqueta);
    return;
  }

  const cfg = leerConfig();
  const prompts = await cargarPrompts(opts.prompts);
  console.log(`✔ ${prompts.length} prompt(s) seleccionados, ${opts.niveles.length} nivel(es): ${opts.niveles.join(', ')}`);

  const carpetaEtiqueta = path.join(RESULTADOS_DIR, opts.etiqueta);
  await mkdir(carpetaEtiqueta, { recursive: true });

  // Una cuenta de proveedor POR NIVEL (ver el comentario de `etiquetaProveedor`).
  const modelIdPorNivel = new Map<Nivel, string>();
  for (const nivel of opts.niveles) {
    const providerId = await asegurarProveedor(baseUrl, cookieAdmin, cfg, opts.etiqueta, nivel);
    const modelId = await asegurarMotorNivel(baseUrl, cookieAdmin, providerId, cfg, opts.etiqueta, nivel);
    modelIdPorNivel.set(nivel, modelId);
    console.log(`✔ motor "${etiquetaMotor(opts.etiqueta, nivel)}" listo (proveedor ${providerId}, motor ${modelId})`);
  }

  await asegurarDocente(prisma);
  const cookieDocente = await iniciarSesion(baseUrl, DOCENTE_EMAIL, DOCENTE_PASSWORD);
  console.log(`✔ sesión docente (no-prime) iniciada (${DOCENTE_EMAIL})`);

  // Saldo inicial: se registra UNA sola vez por etiqueta y nunca se pisa —
  // así "spent" siempre se mide contra el saldo de ANTES de la primera
  // corrida, aunque este script se vuelva a invocar más tarde (--forzar o
  // prompts/niveles nuevos).
  const rutaSaldoInicial = path.join(carpetaEtiqueta, 'saldo-inicial.json');
  let saldoInicialUsd: number | null = null;
  if (cfg.balanceUrl) {
    if (existsSync(rutaSaldoInicial)) {
      const previo = JSON.parse(await readFile(rutaSaldoInicial, 'utf8')) as { balanceUsd: number };
      saldoInicialUsd = previo.balanceUsd;
      console.log(`✔ saldo inicial ya registrado: USD ${saldoInicialUsd.toFixed(4)}`);
    } else {
      saldoInicialUsd = await leerBalanceUsd(cfg.balanceUrl, cfg.providerApiKey);
      await writeFile(
        rutaSaldoInicial,
        JSON.stringify({ balanceUsd: saldoInicialUsd, currency: 'USD', checkedAt: new Date().toISOString() }, null, 2),
        'utf8',
      );
      console.log(`✔ saldo inicial registrado: USD ${saldoInicialUsd.toFixed(4)}`);
    }
  }

  let gastoEstimadoAcumulado = 0;
  let agotado = false;

  recorrido: for (const nivel of opts.niveles) {
    for (const prompt of prompts) {
      const carpetaResultado = path.join(carpetaEtiqueta, `${prompt.id}__${nivel}`);
      const rutaMeta = path.join(carpetaResultado, 'meta.json');

      if (!opts.forzar && existsSync(rutaMeta)) {
        console.log(`○ ${prompt.id} · ${nivel} — ya existe, se salta (--forzar para rehacer)`);
        continue;
      }

      const chequeo = await presupuestoAgotado(cfg, saldoInicialUsd, gastoEstimadoAcumulado);
      if (chequeo.agotado) {
        console.log(`■ ${chequeo.motivo}. Corte limpio, no se manda nada más.`);
        agotado = true;
        break recorrido;
      }

      const modelId = modelIdPorNivel.get(nivel)!;
      const proyecto = await crearProyecto(baseUrl, cookieDocente, `Prueba razonamiento — ${prompt.id} — ${nivel}`);
      const inicioISO = new Date().toISOString();

      let resultado: ResultadoTurno;
      try {
        resultado = await enviarTurno(baseUrl, cookieDocente, {
          projectId: proyecto.id,
          threadId: proyecto.threadId,
          message: prompt.texto,
          modelId,
        });
      } catch (error) {
        console.error(`✗ ${prompt.id} · ${nivel} — error de red/servidor: ${(error as Error).message}`);
        resultado = {
          ok: false,
          segundosTotal: 0,
          segundosHastaCodeStart: null,
          notices: [],
          errores: [(error as Error).message],
          assistantText: '',
          html: null,
          eventos: [],
        };
      }

      // Fallback: si por lo que sea no llegó un evento "code" con HTML
      // completo, se lee el estado persistido del proyecto (puede haber
      // quedado aplicado igual, por ejemplo si el turno se cortó después de
      // persistir pero antes de que este cliente terminara de leer el SSE).
      if (resultado.html === null) {
        const proyectoDb = await prisma.project.findUnique({ where: { id: proyecto.id }, select: { currentHtml: true } });
        resultado.html = proyectoDb?.currentHtml ?? null;
      }

      // `recordUsage` (src/lib/ai/usage.ts) se llama sin esperarlo desde
      // `stream.ts` salvo en el camino principal, donde sí se espera antes
      // de que termine `consumir(...)` — pero por las dudas (revisión
      // automática corriendo aparte, versiones, etc.) se da un respiro corto
      // antes de leer TokenUsage.
      await new Promise((resolve) => setTimeout(resolve, 300));

      const filasUso = await prisma.tokenUsage.findMany({
        where: { projectId: proyecto.id },
        orderBy: { createdAt: 'asc' },
      });
      const promptTokens = filasUso.reduce((total, fila) => total + fila.promptTokens, 0);
      const cachedInputTokens = filasUso.reduce((total, fila) => total + fila.cachedInputTokens, 0);
      const completionTokens = filasUso.reduce((total, fila) => total + fila.completionTokens, 0);
      const llamadas = filasUso.length;
      const algunaSinCosto = filasUso.some((fila) => fila.costUsd === null);
      const costUsd = filasUso.length === 0 || algunaSinCosto ? null : filasUso.reduce((total, fila) => total + Number(fila.costUsd), 0);
      if (costUsd !== null) gastoEstimadoAcumulado += costUsd;

      await mkdir(carpetaResultado, { recursive: true });
      await writeFile(path.join(carpetaResultado, 'recurso.html'), resultado.html ?? '', 'utf8');

      const meta = {
        promptId: prompt.id,
        tipo: prompt.tipo,
        materia: prompt.materia,
        logica: prompt.logica,
        etiqueta: opts.etiqueta,
        nivel,
        modelId,
        providerModel: cfg.providerModel,
        projectId: proyecto.id,
        inicioISO,
        finISO: new Date().toISOString(),
        segundosTotal: resultado.segundosTotal,
        segundosHastaCodeStart: resultado.segundosHastaCodeStart,
        ok: resultado.ok,
        notices: resultado.notices,
        errores: resultado.errores,
        assistantText: resultado.assistantText,
        htmlChars: (resultado.html ?? '').length,
        eventos: resultado.eventos,
        tokens: { promptTokens, cachedInputTokens, completionTokens, llamadas },
        costUsd,
      };
      await writeFile(path.join(carpetaResultado, 'meta.json'), JSON.stringify(meta, null, 2), 'utf8');
      await appendFile(
        path.join(carpetaEtiqueta, 'corridas.jsonl'),
        `${JSON.stringify({ ts: new Date().toISOString(), ...meta })}\n`,
        'utf8',
      );

      const costoTxt = costUsd !== null ? `USD ${costUsd.toFixed(4)}` : 'sin precio';
      console.log(
        `✔ ${prompt.id} · ${nivel} — ${llamadas} llamada(s), ${promptTokens + completionTokens} tokens (${completionTokens} de salida), ${costoTxt}, ${resultado.segundosTotal.toFixed(1)}s${resultado.errores.length > 0 ? ` — ⚠ ${resultado.errores.join(' | ')}` : ''}`,
      );
    }
  }

  // Saldo final: se pisa en cada corrida (a diferencia del inicial, que nunca
  // se toca) — así `galeria.ts` puede mostrar el gasto real por diferencia de
  // saldo apenas exista, y no sólo la suma estimada de `TokenUsage.costUsd`.
  if (cfg.balanceUrl) {
    try {
      const saldoFinalUsd = await leerBalanceUsd(cfg.balanceUrl, cfg.providerApiKey);
      await writeFile(
        path.join(carpetaEtiqueta, 'saldo-final.json'),
        JSON.stringify({ balanceUsd: saldoFinalUsd, currency: 'USD', checkedAt: new Date().toISOString() }, null, 2),
        'utf8',
      );
      console.log(`✔ saldo final registrado: USD ${saldoFinalUsd.toFixed(4)}`);
    } catch (error) {
      console.warn(`⚠ no se pudo leer el saldo final: ${(error as Error).message}`);
    }
  }

  if (!agotado) console.log(`\n✔ correr.ts terminado (etiqueta "${opts.etiqueta}")`);
}

main()
  .catch((error) => {
    console.error('[correr] error fatal:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
