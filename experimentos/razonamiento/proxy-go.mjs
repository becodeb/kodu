// Local pass-through proxy so the real app can use OpenCode Go as a provider
// during experiments. Go requires a client user agent and a stable
// `x-opencode-session` per conversation, which src/lib/ai/provider.ts does not
// send (and should not: Go is for testing only).
//
//   node experimentos/razonamiento/proxy-go.mjs            # listens on 127.0.0.1:4791
//   AiProvider.baseUrl = http://127.0.0.1:4791   (the app appends /v1/chat/completions)
//
// The session id is a hash of the system prompt + first user message, so every
// request of one project thread shares it. Each request is logged to
// /tmp/proxy-go.jsonl (model, status, seconds, bytes) — never the key or body.
import http from 'node:http';
import { createHash } from 'node:crypto';
import { appendFileSync } from 'node:fs';

// PROXY_DESTINO=https://api.openai.com PROXY_OPENAI=1 turns this into an
// adapter for OpenAI reasoning models, which reject `max_tokens` and
// `temperature` (the app sends both). Production would need that in
// src/lib/ai/provider.ts instead.
const DESTINO = process.env.PROXY_DESTINO ?? 'https://opencode.ai/zen/go';
const OPENAI = process.env.PROXY_OPENAI === '1';
const PUERTO = Number(process.env.PROXY_GO_PORT ?? 4791);

http
  .createServer(async (req, res) => {
    const trozos = [];
    for await (const t of req) trozos.push(t);
    const cuerpo = Buffer.concat(trozos);
    let sesion = 'kodu-experimento';
    let modelo = '?';
    let cuerpoFinal = cuerpo;
    try {
      const json = JSON.parse(cuerpo.toString('utf-8'));
      if (OPENAI) {
        if (json.max_tokens !== undefined) json.max_completion_tokens = json.max_tokens;
        delete json.max_tokens;
        delete json.temperature;
        cuerpoFinal = Buffer.from(JSON.stringify(json));
      }
      modelo = json.model;
      const primeros = (json.messages ?? []).slice(0, 2).map((m) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content)));
      sesion = createHash('sha256').update(primeros.join('\n')).digest('hex').slice(0, 32);
    } catch {
      /* non-JSON bodies pass through untouched */
    }
    const t0 = Date.now();
    const encabezados = { ...req.headers };
    delete encabezados.host;
    delete encabezados['content-length'];
    delete encabezados['accept-encoding'];
    encabezados['user-agent'] = 'kodu-experimento/1.0';
    encabezados['x-opencode-session'] = sesion;
    try {
      const r = await fetch(DESTINO + req.url, { method: req.method, headers: encabezados, body: req.method === 'GET' ? undefined : cuerpoFinal });
      res.writeHead(r.status, { 'content-type': r.headers.get('content-type') ?? 'application/json' });
      let bytes = 0;
      if (r.body) {
        for await (const t of r.body) {
          bytes += t.length;
          res.write(t);
        }
      }
      res.end();
      appendFileSync(`/tmp/proxy-${PUERTO}.jsonl`, JSON.stringify({ t: new Date().toISOString(), modelo, status: r.status, segundos: (Date.now() - t0) / 1000, bytes }) + '\n');
    } catch (e) {
      res.writeHead(502, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: `proxy-go: ${e.message}` } }));
    }
  })
  .listen(PUERTO, '127.0.0.1', () => console.log(`proxy-go listening on http://127.0.0.1:${PUERTO}`));
