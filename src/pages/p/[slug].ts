import type { APIRoute } from 'astro';
import { prisma } from '../../lib/db.ts';
import { ALLOWED_CDNS } from '../../lib/cdn-allowlist.ts';
import { CELULA_EJEMPLO_ID, ejemplos } from '../../lib/ejemplos.ts';
import { agregarMetaParaCompartir } from '../../lib/meta-compartir.ts';
import { leerCelulaEjemplo } from '../../lib/ejemplos-servidor.ts';
import { getEnv } from '../../lib/env.ts';
import { reescribirScriptsCdn } from '../../lib/cdn-proxy.ts';
import { precompilarTailwind } from '../../lib/tailwind-precompilado.ts';
import { esNavegacion, registrarEvento } from '../../lib/uso/registrar.ts';
import { contarVisita, esVisitaContable } from '../../lib/visitas.ts';

/**
 * GET /p/:slug — vista pública del recurso (SPEC §5.4).
 *
 * Sirve el HTML guardado tal cual, sin barras ni paneles: está pensado para
 * proyector o para el dispositivo del alumno. El enlace es permanente y no
 * depende de que el recurso esté publicado en la galería: la galería es sólo el
 * listado, el link se comparte igual.
 *
 * ── Por qué la CSP ──
 * Este HTML lo generó una IA a pedido de un docente y se sirve desde NUESTRO
 * origen, así que sin restricciones podría hacer `fetch('/api/...')` con la
 * cookie de sesión de quien lo esté mirando. La CSP corta eso: permite los CDN
 * didácticos y bloquea cualquier conexión o envío de formulario hacia la app.
 *
 * Además de los CDN, se permite la ruta pública y cerrada de assets de la
 * célula. No se habilitan conexiones generales al origen de la aplicación.
 */

export const resourceCsp = (origin: string) => [
  `default-src 'self' 'unsafe-inline' 'unsafe-eval' data: blob: ${ALLOWED_CDNS.join(' ')}`,
  `img-src 'self' data: blob: https:`,
  // Sin 'self': el recurso no puede llamar a la API de KoduEdu.
  `connect-src ${ALLOWED_CDNS.join(' ')} ${origin}/recursos/celula/ ${new URL(getEnv().PUBLIC_SITE_URL).origin}/recursos/celula/`,
  `form-action 'none'`,
  `base-uri 'none'`,
].join('; ');

const META_VIEWPORT = '<meta name="viewport" content="width=device-width, initial-scale=1">';

/**
 * Red de seguridad de viewport (odd/tasks/responsive-celulares.md, T2): si el
 * HTML generado por la IA se olvidó de `<meta name="viewport">`, el celular
 * lo renderiza a 980px de ancho y lo aleja. Igual que `aplicarKit` en
 * `src/lib/ai/kit.ts`, insertamos justo después de `<head…>` si existe, si no
 * después de `<html…>`, y si no hay ninguno de los dos, al principio.
 *
 * Idempotente: si ya hay un meta viewport (sea cual sea su contenido), el
 * html vuelve sin tocar — no pisamos una decisión del docente o del modelo.
 */
export function asegurarViewport(html: string): string {
  if (/<meta[^>]+name=["']viewport["']/i.test(html)) return html;

  const headMatch = /<head[^>]*>/i.exec(html);
  if (headMatch) {
    const hasta = headMatch.index + headMatch[0].length;
    return html.slice(0, hasta) + '\n' + META_VIEWPORT + html.slice(hasta);
  }

  const htmlMatch = /<html[^>]*>/i.exec(html);
  if (htmlMatch) {
    const hasta = htmlMatch.index + htmlMatch[0].length;
    return html.slice(0, hasta) + '\n' + META_VIEWPORT + html.slice(hasta);
  }

  return META_VIEWPORT + '\n' + html;
}

export const GET: APIRoute = async ({ params, url, rewrite, request, locals }) => {
  const project = params.slug === CELULA_EJEMPLO_ID
    ? {
        currentHtml: await leerCelulaEjemplo(),
        title: ejemplos[0].titulo,
        description: ejemplos[0].descripcion,
        screenshotUrl: ejemplos[0].imagen,
        isInGallery: true,
      }
    : await prisma.project.findUnique({
    where: { slug: params.slug! },
    select: { id: true, userId: true, currentHtml: true, title: true, description: true, screenshotUrl: true, isInGallery: true },
  });

  // Mismo 404 que el resto del sitio (barra, explicación y salidas), en vez
  // de una página suelta sin estilos.
  if (!project) return rewrite('/404');

  // Sin esperar: la página no se demora por el contador.
  if ('userId' in project && esVisitaContable(request, project.userId, locals.user?.id)) {
    void contarVisita(project.id);
  }
  // El dueño abriendo lo suyo no es una visita, pero sí un uso: así lo proyecta en clase.
  if ('userId' in project && locals.user?.id === project.userId && esNavegacion(request)) {
    void registrarEvento('recurso_abierto', locals.user, { projectId: project.id });
  }

  // Las URLs absolutas salen de PUBLIC_SITE_URL (detrás del proxy, `url` cree
  // que el sitio es http://localhost), mismo criterio que la og:image del sitio.
  const sitio = getEnv().PUBLIC_SITE_URL;
  const conMeta = agregarMetaParaCompartir(asegurarViewport(project.currentHtml), {
    titulo: project.title,
    descripcion: project.description,
    imagen: new URL(project.screenshotUrl ?? '/brand/og.png', sitio).href,
    url: new URL(`/p/${params.slug}`, sitio).href,
  });
  const html = await precompilarTailwind(conMeta);

  return new Response(reescribirScriptsCdn(html), {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': resourceCsp(url.origin),
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Cache-Control': 'public, max-age=60',
      // Un recurso privado se comparte por link (con un curso, con una
      // familia), pero eso no es publicarlo: que no aparezca en buscadores
      // aunque alguien pegue el link en una página abierta.
      ...(project.isInGallery ? {} : { 'X-Robots-Tag': 'noindex' }),
    },
  });
};
