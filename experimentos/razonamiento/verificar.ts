/**
 * Verifier experiment: a (smarter) model reads the teacher's request plus the
 * generated HTML and returns concrete problems. No tools, streaming, and it
 * never touches the dev DB or the app: it talks straight to the provider.
 *
 *   npx tsx experimentos/razonamiento/verificar.ts \
 *     --modelo mimo-v2.6-pro --casos v1,v2,v3,v4 [--rep 2] [--etiqueta verif] [--forzar]
 *   npx tsx experimentos/razonamiento/verificar.ts --modelo X --dirs resultados/v4b-s1,resultados/v4b-s2
 *   npx tsx experimentos/razonamiento/verificar.ts --sonda --modelo X   # one tiny real call
 *
 * Keys are read from process.env only (load ~/.credentials/*.env first).
 * Results: resultados/<etiqueta>/<modelo>/<caso>__r<k>.json
 */
import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { plegarKit } from '../../src/lib/ai/kit.ts';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const RESULTADOS = path.join(AQUI, 'resultados');

interface Modelo {
  url: string;
  claveEnv: string;
  modelo: string;
  /** Extra body fields (reasoning dialect of each provider). */
  extra: Record<string, unknown>;
  /** Public list price, USD per million tokens (for production estimates). */
  precio: { entrada: number; cache: number; salida: number };
  maxTokens: number;
}

const GO = 'https://opencode.ai/zen/go/v1/chat/completions';
const go = (modelo: string, precio: Modelo['precio'], extra: Record<string, unknown> = { reasoning_effort: 'medium' }): Modelo => ({
  url: GO,
  claveEnv: 'OPENCODE_GO_API_KEY',
  modelo,
  extra,
  precio,
  maxTokens: 32000,
});

// Prices are list prices of the model's own provider, checked 2026-09-25 (see
// RESULTADOS-modelos.md for sources). DeepSeek uses its off-peak rate, which
// covers Argentine school hours. OpenCode Go itself is a flat plan used only
// for testing.
const MODELOS: Record<string, Modelo> = {
  'mimo-v2.6-pro': go('mimo-v2.6-pro', { entrada: 0.435, cache: 0.0036, salida: 0.87 }),
  'mimo-v2.6-flash': go('mimo-v2.6-flash', { entrada: 0.14, cache: 0.0028, salida: 0.28 }),
  'deepseek-v4-pro': go('deepseek-v4-pro', { entrada: 0.66, cache: 0.022, salida: 1.98 }),
  'kimi-k3': go('kimi-k3', { entrada: 3, cache: 0.3, salida: 15 }),
  'glm-5.3': go('glm-5.3', { entrada: 1.4, cache: 0.26, salida: 4.4 }),
  'qwen3.8-max': go('qwen3.8-max', { entrada: 2, cache: 0.2, salida: 6 }),
  'gpt-6-luna': go('gpt-6-luna', { entrada: 0.1, cache: 0.01, salida: 0.5 }),
  'ds-flash-go': go('deepseek-v4.1-flash', { entrada: 0.15, cache: 0.003, salida: 0.6 }),
  'ds-flash': {
    url: 'https://api.deepseek.com/v1/chat/completions',
    claveEnv: 'DEEPSEEK_TEST_API_KEY',
    modelo: 'deepseek-flash',
    extra: { reasoning_effort: 'medium' },
    precio: { entrada: 0.15, cache: 0.003, salida: 0.6 },
    maxTokens: 32000,
  },
  'ds-flash-low': {
    url: 'https://api.deepseek.com/v1/chat/completions',
    claveEnv: 'DEEPSEEK_TEST_API_KEY',
    modelo: 'deepseek-flash',
    extra: { reasoning_effort: 'low' },
    precio: { entrada: 0.15, cache: 0.003, salida: 0.6 },
    maxTokens: 32000,
  },
  'gpt-6-luna-oai': {
    url: 'https://api.openai.com/v1/chat/completions',
    claveEnv: 'OPENAI_TEST_API_KEY',
    modelo: 'gpt-6-luna',
    extra: { reasoning_effort: 'medium' },
    precio: { entrada: 0.1, cache: 0.01, salida: 0.5 },
    maxTokens: 32000,
  },
  'gpt-6-sol': {
    url: 'https://api.openai.com/v1/chat/completions',
    claveEnv: 'OPENAI_TEST_API_KEY',
    modelo: 'gpt-6-sol',
    extra: { reasoning_effort: 'medium' },
    precio: { entrada: 2, cache: 0.2, salida: 10 },
    maxTokens: 32000,
  },
};

/** The four known-answer cases (see verificacion-esperada.json). */
const CASOS: Record<string, { html: string; pedido: string }> = {
  v1: { html: 'v4b-s2/D3-media-mediana-moda__low', pedido: 'D3-media-mediana-moda' },
  v2: { html: 'arnes2-s1/N2-revolucion-de-mayo__high', pedido: 'N2-revolucion-de-mayo' },
  v3: { html: 'v4b-s2/N1-tiro-oblicuo__low', pedido: 'N1-tiro-oblicuo' },
  v4: { html: 'v4b-s1/D1-fracciones-equivalentes__low', pedido: 'D1-fracciones-equivalentes' },
};

async function reglasDelArnes(): Promise<string> {
  // The generator's own "make it work" rules and kit API, so the verifier
  // judges against the same contract (BASE_PROMPT is not exported).
  const fuente = await readFile(path.join(AQUI, '../../src/lib/ai/prompt.ts'), 'utf-8');
  const desde = fuente.indexOf('## Que funcione de verdad');
  const hasta = fuente.indexOf('## Calidad pedagógica');
  if (desde < 0 || hasta < 0) throw new Error('Harness rules not found in prompt.ts');
  return fuente.slice(desde, hasta).replace(/\\`/g, '`').replace(/window\.__koduPruebas=\[.*\];\n/, '');
}

function sistema(reglas: string): string {
  return `Sos un revisor experto de recursos didácticos interactivos para escuelas argentinas. Un docente pidió un recurso y otra IA lo generó como un único documento HTML. Tu trabajo: encontrar los problemas CONCRETOS que un alumno o el docente se van a encontrar al usarlo en clase.

Qué buscar, en este orden:
1. Lógica rota o casos borde: cálculos mal hechos, estados que no se reinician, logros o puntajes que se pueden trabar o inflar, acciones que se disparan cuando no deberían (doble clic, teclado durante una pausa o transición), pantallas a las que se llega de forma incorrecta.
2. Errores de contenido: datos, fechas, roles, definiciones o fórmulas incorrectas para el tema y el nivel.
3. Incumplimientos del pedido del docente.
4. Problemas de uso serios (algo que no se ve, no se puede tocar o confunde).

Reglas:
- Leé el código de verdad y seguí la ejecución paso a paso. Cada problema tiene que poder reproducirse: decí qué hace el alumno y qué pasa.
- No reportes gustos de estilo, mejoras opcionales ni "podría ser más claro". No inventes: si no estás seguro de que es un problema, no lo pongas.
- Si el recurso está bien, devolvé una lista vacía. Eso es un resultado válido y esperado.
- Como mucho 6 problemas, del más grave al menos grave.
- El bloque del kit está plegado en un comentario: \`window.kodu\` existe y funciona como se documenta abajo. \`window.__koduPruebas\` son pruebas automáticas invisibles para el alumno.

Contrato que el generador debía cumplir (usalo como referencia, no como lista para tachar):
${reglas}

Respondé SOLO con JSON, sin texto antes ni después:
{"problemas":[{"gravedad":"alta|media|baja","tipo":"logica|contenido|pedido|uso","que":"...","como_reproducir":"...","arreglo":"..."}]}`;
}

function usuario(pedido: string, html: string): string {
  return `## Pedido del docente\n${pedido}\n\n## Recurso generado\n\`\`\`html\n${plegarKit(html)}\n\`\`\``;
}

interface Uso {
  prompt_tokens?: number;
  completion_tokens?: number;
  prompt_tokens_details?: { cached_tokens?: number };
  completion_tokens_details?: { reasoning_tokens?: number };
  prompt_cache_hit_tokens?: number;
}

async function llamar(m: Modelo, mensajes: { role: string; content: string }[], maxTokens = m.maxTokens) {
  const clave = process.env[m.claveEnv];
  if (!clave) throw new Error(`Missing ${m.claveEnv} in the environment`);
  const t0 = Date.now();
  const res = await fetch(m.url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${clave}`,
      // OpenCode Go asks clients to identify themselves and send one stable
      // session id per conversation (each verification is one conversation).
      'User-Agent': 'kodu-experimento/1.0',
      'x-opencode-session': randomUUID(),
    },
    body: JSON.stringify({
      model: m.modelo,
      messages: mensajes,
      stream: true,
      stream_options: { include_usage: true },
      // Some upstreams only honour one of the two names; OpenAI reasoning
      // models reject `max_tokens` outright.
      ...(m.url.includes('api.openai.com') ? {} : { max_tokens: maxTokens }),
      max_completion_tokens: maxTokens,
      ...m.extra,
    }),
    signal: AbortSignal.timeout(15 * 60_000),
  });
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 500)}`);

  let texto = '';
  let razonamiento = '';
  let uso: Uso | undefined;
  let primerToken: number | undefined;
  let primerTexto: number | undefined;
  let finish: string | undefined;
  let resto = '';
  const dec = new TextDecoder();
  for await (const trozo of res.body as unknown as AsyncIterable<Uint8Array>) {
    resto += dec.decode(trozo, { stream: true });
    const lineas = resto.split('\n');
    resto = lineas.pop() ?? '';
    for (const l of lineas) {
      if (!l.startsWith('data:')) continue;
      const dato = l.slice(5).trim();
      if (dato === '[DONE]') continue;
      let ev: {
        choices?: { delta?: { content?: string; reasoning_content?: string; reasoning?: string }; finish_reason?: string }[];
        usage?: Uso;
      };
      try {
        ev = JSON.parse(dato);
      } catch {
        continue;
      }
      if (ev.usage) uso = ev.usage;
      const c = ev.choices?.[0];
      if (!c) continue;
      if (c.finish_reason) finish = c.finish_reason;
      const r = c.delta?.reasoning_content ?? c.delta?.reasoning;
      if (r) {
        razonamiento += r;
        primerToken ??= Date.now();
      }
      if (c.delta?.content) {
        texto += c.delta.content;
        primerToken ??= Date.now();
        primerTexto ??= Date.now();
      }
    }
  }
  const fin = Date.now();
  const entrada = uso?.prompt_tokens ?? 0;
  const cache = uso?.prompt_tokens_details?.cached_tokens ?? uso?.prompt_cache_hit_tokens ?? 0;
  const salida = uso?.completion_tokens ?? 0;
  const costo = ((entrada - cache) * m.precio.entrada + cache * m.precio.cache + salida * m.precio.salida) / 1e6;
  const segGen = primerToken ? (fin - primerToken) / 1000 : undefined;
  return {
    texto,
    razonamientoChars: razonamiento.length,
    finish,
    uso,
    tokens: { entrada, cache, salida, razonamiento: uso?.completion_tokens_details?.reasoning_tokens },
    costoListaUsd: Number(costo.toFixed(5)),
    segundos: (fin - t0) / 1000,
    segundosPrimerToken: primerToken ? (primerToken - t0) / 1000 : undefined,
    segundosPrimerTexto: primerTexto ? (primerTexto - t0) / 1000 : undefined,
    tokensPorSegundo: segGen && salida ? Number((salida / segGen).toFixed(1)) : undefined,
  };
}

function parsear(texto: string): { problemas: unknown[] } | null {
  const sinCerca = texto.replace(/^[\s\S]*?```(?:json)?\s*/i, (m) => (texto.includes('```') ? '' : m)).replace(/```[\s\S]*$/, '');
  for (const candidato of [texto, sinCerca]) {
    const i = candidato.indexOf('{');
    const j = candidato.lastIndexOf('}');
    if (i < 0 || j < i) continue;
    try {
      const v = JSON.parse(candidato.slice(i, j + 1));
      if (Array.isArray(v?.problemas)) return v;
    } catch {
      /* try the next shape */
    }
  }
  return null;
}

function arg(nombre: string): string | undefined {
  const i = process.argv.indexOf(`--${nombre}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  const alias = arg('modelo');
  if (!alias || !MODELOS[alias]) throw new Error(`--modelo must be one of: ${Object.keys(MODELOS).join(', ')}`);
  const m = MODELOS[alias];

  if (process.argv.includes('--sonda')) {
    const r = await llamar(m, [{ role: 'user', content: 'Respondé solo con JSON: {"ok":true,"suma":<2+3>}' }], 2000);
    console.log(JSON.stringify({ alias, texto: r.texto.slice(0, 200), finish: r.finish, tokens: r.tokens, razonamientoChars: r.razonamientoChars, segundos: r.segundos, tps: r.tokensPorSegundo }));
    return;
  }

  const volcar = arg('volcar');
  const etiqueta = arg('etiqueta') ?? 'verif';
  const reps = Number(arg('rep') ?? '1');
  const forzar = process.argv.includes('--forzar');
  const pedidos: { id: string; texto: string }[] = JSON.parse(await readFile(path.join(AQUI, 'prompts.json'), 'utf-8'));
  const textoPedido = (id: string) => pedidos.find((p) => p.id === id)?.texto ?? '';

  // Either the four known-answer cases, or every generated resource in --dirs.
  const trabajos: { caso: string; htmlPath: string; pedido: string }[] = [];
  const dirs = arg('dirs');
  if (dirs) {
    for (const d of dirs.split(',')) {
      for (const sub of await readdir(path.join(RESULTADOS, d))) {
        const htmlPath = path.join(RESULTADOS, d, sub, 'recurso.html');
        if (!existsSync(htmlPath)) continue;
        trabajos.push({ caso: `${path.basename(d)}__${sub}`, htmlPath, pedido: sub.split('__')[0] });
      }
    }
  } else {
    for (const c of (arg('casos') ?? 'v1,v2,v3,v4').split(',')) {
      const def = CASOS[c];
      if (!def) throw new Error(`Unknown case ${c}`);
      trabajos.push({ caso: c, htmlPath: path.join(RESULTADOS, def.html, 'recurso.html'), pedido: def.pedido });
    }
  }

  const reglas = await reglasDelArnes();
  if (volcar) {
    // Writes each case as one plain-text prompt, for copy-paste into web chats.
    await mkdir(volcar, { recursive: true });
    for (const t of trabajos) {
      const html = await readFile(t.htmlPath, 'utf-8');
      await writeFile(path.join(volcar, `verificar-${t.caso}.txt`), `${sistema(reglas)}\n\n---\n\n${usuario(textoPedido(t.pedido), html)}`);
    }
    console.log(`Wrote ${trabajos.length} prompts to ${volcar}`);
    return;
  }
  const salidaDir = path.join(RESULTADOS, etiqueta, alias);
  await mkdir(salidaDir, { recursive: true });
  let total = 0;
  for (let k = 1; k <= reps; k++) {
    for (const t of trabajos) {
      const destino = path.join(salidaDir, `${t.caso}__r${k}.json`);
      if (existsSync(destino) && !forzar) continue;
      const html = await readFile(t.htmlPath, 'utf-8');
      process.stdout.write(`${alias} ${t.caso} r${k} … `);
      try {
        const r = await llamar(m, [
          { role: 'system', content: sistema(reglas) },
          { role: 'user', content: usuario(textoPedido(t.pedido), html) },
        ]);
        const parseado = parsear(r.texto);
        total += r.costoListaUsd;
        await writeFile(destino, JSON.stringify({ alias, modelo: m.modelo, caso: t.caso, rep: k, parseado, ...r }, null, 1));
        console.log(`${parseado ? parseado.problemas.length + ' problems' : 'UNPARSEABLE'} · ${r.segundos.toFixed(0)} s · ${r.tokens.salida} out · ${r.tokensPorSegundo ?? '?'} tok/s · USD ${r.costoListaUsd}`);
      } catch (e) {
        console.log(`ERROR ${(e as Error).message}`);
        await writeFile(destino.replace(/\.json$/, '.error.txt'), String((e as Error).stack ?? e));
      }
    }
  }
  console.log(`List-price cost of this run: USD ${total.toFixed(4)}`);
}

await main();
