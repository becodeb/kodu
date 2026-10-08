// Experiment-only adapter: lets the app (which speaks Chat Completions) use
// OpenAI models through the Responses API, the only OpenAI endpoint that
// accepts function tools together with reasoning for gpt-6-luna and
// gpt-5.4-mini. Production would need the same translation in
// src/lib/ai/provider.ts.
//
//   node experimentos/razonamiento/proxy-responses.mjs     # 127.0.0.1:4793
//   AiProvider.baseUrl = http://127.0.0.1:4793
//
// Request: messages/tools/tool_choice/reasoning_effort/max_tokens are mapped
// to input/tools/tool_choice/reasoning/max_output_tokens; temperature is
// dropped (reasoning models reject it) and store=false. Response: Responses
// SSE events are re-emitted as chat.completion.chunk events, including tool
// call deltas and a final usage chunk. Each call is logged to
// /tmp/proxy-4793.jsonl (model, status, seconds, tokens) — never keys or bodies.
import http from 'node:http';
import { appendFileSync } from 'node:fs';

const DESTINO = 'https://api.openai.com/v1/responses';
const PUERTO = Number(process.env.PROXY_RESPONSES_PORT ?? 4793);

function texto(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map((p) => (p.type === 'text' ? p.text : '')).join('');
}

function partes(content) {
  if (typeof content === 'string') return content;
  return content.map((p) =>
    p.type === 'image_url'
      ? { type: 'input_image', image_url: typeof p.image_url === 'string' ? p.image_url : p.image_url.url }
      : { type: 'input_text', text: p.text ?? '' },
  );
}

export function aResponses(chat) {
  const input = [];
  for (const m of chat.messages ?? []) {
    if (m.role === 'system' || m.role === 'developer') input.push({ role: 'system', content: texto(m.content) });
    else if (m.role === 'user') input.push({ role: 'user', content: partes(m.content) });
    else if (m.role === 'assistant') {
      const t = texto(m.content);
      if (t) input.push({ role: 'assistant', content: t });
      for (const tc of m.tool_calls ?? []) {
        input.push({ type: 'function_call', call_id: tc.id, name: tc.function.name, arguments: tc.function.arguments ?? '' });
      }
    } else if (m.role === 'tool') {
      input.push({ type: 'function_call_output', call_id: m.tool_call_id, output: texto(m.content) });
    }
  }
  const cuerpo = { model: chat.model, input, stream: chat.stream !== false, store: false };
  if (chat.tools) {
    cuerpo.tools = chat.tools.map((t) => ({
      type: 'function',
      name: t.function.name,
      description: t.function.description,
      parameters: t.function.parameters,
    }));
  }
  if (chat.tool_choice) {
    cuerpo.tool_choice =
      typeof chat.tool_choice === 'string' ? chat.tool_choice : { type: 'function', name: chat.tool_choice.function.name };
  }
  if (chat.reasoning_effort) cuerpo.reasoning = { effort: chat.reasoning_effort };
  const max = chat.max_completion_tokens ?? chat.max_tokens;
  if (max) cuerpo.max_output_tokens = max;
  return cuerpo;
}

function usoChat(u) {
  if (!u) return undefined;
  return {
    prompt_tokens: u.input_tokens,
    completion_tokens: u.output_tokens,
    total_tokens: u.total_tokens,
    prompt_tokens_details: { cached_tokens: u.input_tokens_details?.cached_tokens ?? 0 },
    completion_tokens_details: { reasoning_tokens: u.output_tokens_details?.reasoning_tokens ?? 0 },
  };
}

http
  .createServer(async (req, res) => {
    const trozos = [];
    for await (const t of req) trozos.push(t);
    let chat;
    try {
      chat = JSON.parse(Buffer.concat(trozos).toString('utf-8'));
    } catch {
      res.writeHead(400, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'proxy-responses: body is not JSON' } }));
      return;
    }
    const t0 = Date.now();
    let r;
    try {
      r = await fetch(DESTINO, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: req.headers.authorization ?? '' },
        body: JSON.stringify(aResponses(chat)),
      });
    } catch (e) {
      res.writeHead(502, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: `proxy-responses: ${e.message}` } }));
      return;
    }
    const registrar = (extra) =>
      appendFileSync(`/tmp/proxy-${PUERTO}.jsonl`, JSON.stringify({ t: new Date().toISOString(), modelo: chat.model, status: r.status, segundos: (Date.now() - t0) / 1000, ...extra }) + '\n');

    if (!r.ok || !r.body) {
      const cuerpo = await r.text();
      res.writeHead(r.status, { 'content-type': 'application/json' });
      res.end(cuerpo);
      registrar({ error: cuerpo.slice(0, 200) });
      return;
    }

    const id = `chatcmpl-${Date.now()}`;
    if (chat.stream === false) {
      const resp = await r.json();
      const llamadas = (resp.output ?? []).filter((o) => o.type === 'function_call');
      const contenido = (resp.output ?? [])
        .filter((o) => o.type === 'message')
        .flatMap((o) => o.content ?? [])
        .map((c) => c.text ?? '')
        .join('');
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          id,
          object: 'chat.completion',
          model: chat.model,
          choices: [
            {
              index: 0,
              message: {
                role: 'assistant',
                content: contenido || null,
                tool_calls: llamadas.length
                  ? llamadas.map((c) => ({ id: c.call_id, type: 'function', function: { name: c.name, arguments: c.arguments } }))
                  : undefined,
              },
              finish_reason: llamadas.length ? 'tool_calls' : resp.status === 'incomplete' ? 'length' : 'stop',
            },
          ],
          usage: usoChat(resp.usage),
        }),
      );
      registrar({ tokens: resp.usage?.output_tokens });
      return;
    }

    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
    const enviar = (delta, finish = null) =>
      res.write(`data: ${JSON.stringify({ id, object: 'chat.completion.chunk', model: chat.model, choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
    const indicePorItem = new Map();
    let hayLlamadas = false;
    let resto = '';
    let usage;
    let terminado = false;
    const dec = new TextDecoder();
    enviar({ role: 'assistant', content: '' });
    for await (const trozo of r.body) {
      resto += dec.decode(trozo, { stream: true });
      const lineas = resto.split('\n');
      resto = lineas.pop() ?? '';
      for (const l of lineas) {
        if (!l.startsWith('data:')) continue;
        let ev;
        try {
          ev = JSON.parse(l.slice(5));
        } catch {
          continue;
        }
        if (ev.type === 'response.output_text.delta') enviar({ content: ev.delta });
        else if (ev.type === 'response.output_item.added' && ev.item?.type === 'function_call') {
          const indice = indicePorItem.size;
          indicePorItem.set(ev.item.id, indice);
          hayLlamadas = true;
          enviar({ tool_calls: [{ index: indice, id: ev.item.call_id, type: 'function', function: { name: ev.item.name, arguments: '' } }] });
        } else if (ev.type === 'response.function_call_arguments.delta') {
          enviar({ tool_calls: [{ index: indicePorItem.get(ev.item_id) ?? 0, function: { arguments: ev.delta } }] });
        } else if (ev.type === 'response.completed' || ev.type === 'response.incomplete' || ev.type === 'response.failed') {
          usage = ev.response?.usage;
          const finish = ev.type === 'response.incomplete' ? 'length' : hayLlamadas ? 'tool_calls' : 'stop';
          enviar({}, finish);
          terminado = true;
        } else if (ev.type === 'error') {
          enviar({}, 'stop');
          terminado = true;
        }
      }
    }
    if (!terminado) enviar({}, 'stop');
    res.write(`data: ${JSON.stringify({ id, object: 'chat.completion.chunk', model: chat.model, choices: [], usage: usoChat(usage) })}\n\n`);
    res.write('data: [DONE]\n\n');
    res.end();
    registrar({ tokens: usage?.output_tokens, razonamiento: usage?.output_tokens_details?.reasoning_tokens });
  })
  .listen(PUERTO, '127.0.0.1', () => console.log(`proxy-responses listening on http://127.0.0.1:${PUERTO}`));
