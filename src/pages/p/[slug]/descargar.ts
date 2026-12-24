import type { APIRoute } from 'astro';
import { prisma } from '../../../lib/db.ts';
import { espejarCdn } from '../../../lib/cdn-proxy.ts';
import { armarParaDescargar, nombreDeArchivo, type Traer } from '../../../lib/descarga.ts';
import { getEnv } from '../../../lib/env.ts';
import { precompilarTailwind } from '../../../lib/tailwind-precompilado.ts';
import { registrarEvento } from '../../../lib/uso/registrar.ts';
import { asegurarViewport } from '../[slug].ts';

/**
 * GET /p/:slug/descargar — el recurso como un solo .html para usar sin
 * internet (ver src/lib/descarga.ts). Público como /p/:slug: quien tiene el
 * link ya puede ver el mismo HTML.
 *
 * Se entrega como adjunto (el navegador lo guarda, no lo muestra), así que
 * nunca corre en nuestro origen; igual va con `sandbox` por si algún
 * navegador decidiera abrirlo.
 */

const FUENTES = new Set(['fonts.googleapis.com', 'fonts.gstatic.com']);
const MAX_BYTES = 2 * 1024 * 1024;
const cacheFuentes = new Map<string, Uint8Array>();

// Google sólo entrega woff2 (el formato liviano) a navegadores que lo anuncian.
const UA_MODERNO = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';

const traer: Traer = async (url) => {
  const u = new URL(url);
  if (FUENTES.has(u.hostname)) {
    const guardada = cacheFuentes.get(url);
    if (guardada) return guardada;
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA_MODERNO }, signal: AbortSignal.timeout(10_000) });
      if (!res.ok || !FUENTES.has(new URL(res.url).hostname)) return null;
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (bytes.byteLength === 0 || bytes.byteLength > MAX_BYTES) return null;
      if (cacheFuentes.size >= 200) cacheFuentes.delete(cacheFuentes.keys().next().value!);
      cacheFuentes.set(url, bytes);
      return bytes;
    } catch {
      return null;
    }
  }
  const res = await espejarCdn(u.hostname, u.pathname + u.search);
  return res ? new Uint8Array(await res.arrayBuffer()) : null;
};

export const GET: APIRoute = async ({ params, rewrite, locals }) => {
  const project = await prisma.project.findUnique({
    where: { slug: params.slug! },
    select: { id: true, userId: true, currentHtml: true, title: true },
  });
  if (!project) return rewrite('/404');
  if (locals.user?.id === project.userId) {
    void registrarEvento('recurso_descargado', locals.user, { projectId: project.id });
  }

  const html = await armarParaDescargar(
    await precompilarTailwind(asegurarViewport(project.currentHtml)),
    getEnv().PUBLIC_SITE_URL,
    traer,
  );
  const nombre = nombreDeArchivo(project.title);

  return new Response(html, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Disposition': `attachment; filename="recurso.html"; filename*=UTF-8''${encodeURIComponent(nombre)}`,
      'Content-Security-Policy': 'sandbox',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Cache-Control': 'private, max-age=60',
      'X-Robots-Tag': 'noindex',
    },
  });
};
