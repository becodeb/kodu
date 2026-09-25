/**
 * One cheap real call per request shape the app sends, before a paid batch:
 * tool calling with update_resource_code (auto and forced), streaming, and the
 * reasoning parameter at the levels the app uses (low for turns, none for the
 * checklist call without tools). A mock cannot catch dialect bugs; this can.
 *
 *   PROVIDER_BASE_URL=http://127.0.0.1:4791 PROVIDER_API_KEY=… \
 *     npx tsx experimentos/razonamiento/sonda-generador.ts mimo-v2.6-pro [reasoning_effort|thinking]
 */
import { RESOURCE_TOOLS, UPDATE_RESOURCE_CODE } from '../../src/lib/ai/tools.ts';

const [modelo, dialecto = 'reasoning_effort'] = process.argv.slice(2);
const base = process.env.PROVIDER_BASE_URL;
const clave = process.env.PROVIDER_API_KEY;
if (!modelo || !base || !clave) throw new Error('usage: sonda-generador.ts <model> [dialect], with PROVIDER_BASE_URL and PROVIDER_API_KEY');

const nivel = (n: 'none' | 'low') =>
  dialecto === 'thinking' ? { thinking: { type: n === 'none' ? 'disabled' : 'enabled' } } : { reasoning_effort: n };

const pedido = [
  { role: 'system', content: 'Generás recursos HTML. Escribí el recurso SIEMPRE con la herramienta update_resource_code.' },
  { role: 'user', content: 'Un botón que cuente clics y muestre el total. Mínimo, menos de 30 líneas.' },
];

const casos: { nombre: string; cuerpo: Record<string, unknown> }[] = [
  { nombre: 'tools auto + low', cuerpo: { tools: RESOURCE_TOOLS, tool_choice: 'auto', ...nivel('low') } },
  { nombre: 'tools forced + low', cuerpo: { tools: RESOURCE_TOOLS, tool_choice: { type: 'function', function: { name: UPDATE_RESOURCE_CODE } }, ...nivel('low') } },
  { nombre: 'no tools + none', cuerpo: { ...nivel('none') } },
];

for (const c of casos) {
  const t0 = Date.now();
  const res = await fetch(`${base}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${clave}` },
    body: JSON.stringify({ model: modelo, messages: pedido, stream: true, temperature: 0.6, max_tokens: 3000, stream_options: { include_usage: true }, ...c.cuerpo }),
  });
  if (!res.ok || !res.body) {
    console.log(`${c.nombre}: HTTP ${res.status} ${(await res.text()).slice(0, 300)}`);
    continue;
  }
  const texto = await res.text();
  let args = '';
  let contenido = '';
  let razon = 0;
  let uso: unknown;
  let finish: unknown;
  for (const l of texto.split('\n')) {
    if (!l.startsWith('data:') || l.includes('[DONE]')) continue;
    try {
      const ev = JSON.parse(l.slice(5));
      if (ev.usage) uso = ev.usage;
      const d = ev.choices?.[0]?.delta;
      if (ev.choices?.[0]?.finish_reason) finish = ev.choices[0].finish_reason;
      for (const tc of d?.tool_calls ?? []) args += tc.function?.arguments ?? '';
      contenido += d?.content ?? '';
      razon += (d?.reasoning_content ?? d?.reasoning ?? '').length;
    } catch {
      /* ignore keep-alives */
    }
  }
  console.log(
    JSON.stringify({
      caso: c.nombre,
      segundos: (Date.now() - t0) / 1000,
      finish,
      toolArgsChars: args.length,
      toolArgsValidJson: (() => { try { return 'html' in JSON.parse(args) || Object.keys(JSON.parse(args)); } catch { return false; } })(),
      contenidoChars: contenido.length,
      razonamientoChars: razon,
      uso,
    }),
  );
}
