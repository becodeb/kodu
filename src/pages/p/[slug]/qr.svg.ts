import type { APIRoute } from 'astro';
import QRCode from 'qrcode';
import { prisma } from '../../../lib/db.ts';
import { CELULA_EJEMPLO_ID } from '../../../lib/ejemplos.ts';
import { getEnv } from '../../../lib/env.ts';

/**
 * GET /p/:slug/qr.svg — el código QR del link público, para proyectarlo en
 * clase y que los chicos entren con el celular sin tipear nada.
 *
 * Público como /p/:slug (codifica el mismo link que ya se comparte). Se
 * dibuja en el servidor como SVG: nítido a cualquier tamaño de proyector y
 * sin sumar una librería al navegador. El link sale de PUBLIC_SITE_URL, no de
 * la URL del pedido (detrás del proxy sería http://localhost).
 */
export const GET: APIRoute = async ({ params }) => {
  const slug = params.slug!;
  const existe =
    slug === CELULA_EJEMPLO_ID || (await prisma.project.findUnique({ where: { slug }, select: { id: true } })) !== null;
  if (!existe) return new Response('Not found', { status: 404 });

  const url = new URL(`/p/${slug}`, getEnv().PUBLIC_SITE_URL).href;
  const svg = await QRCode.toString(url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#111827', light: '#ffffff' } });

  return new Response(svg, {
    headers: {
      'Content-Type': 'image/svg+xml; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
      'X-Robots-Tag': 'noindex',
      'Cache-Control': 'public, max-age=86400',
    },
  });
};
