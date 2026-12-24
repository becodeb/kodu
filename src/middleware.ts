import { defineMiddleware } from 'astro:middleware';
import { clearSessionCookie, readSessionFromCookies, sesionRevocada, type SessionUser } from './lib/auth/session.ts';
import { fail } from './lib/http.ts';
import { crossOriginForbiddenResponse, isForbiddenCrossOrigin } from './lib/csrf.ts';
import { requireAdmin, requireFreshAdmin } from './lib/auth/guards.ts';
import { prisma } from './lib/db.ts';
import { medirPedido } from './lib/uso/registrar.ts';

/**
 * Resuelve la sesion en cada request y protege las areas privadas.
 *
 * Publico: "/", "/login", "/register", "/gallery", "/p/[slug]", "/uploads/*"
 * y "/api/auth/*".
 * Privado: todo lo que cuelgue de "/app" y "/admin", y las APIs de trabajo.
 */

// odd/tasks/organizaciones.md (T4): "/org" y "/api/org" quedan gateados (sesión
// + identidad fresca) pero NO admin-only acá — el admin de organización es un
// DOCENTE (decisión del dueño), así que la autorización puntual de CADA
// organización pasa por el chokepoint de `orgs/alcance.ts`
// (`requireOrgAdmin`/`requireFreshOrgAdmin`), nunca por este middleware.
const PROTECTED_PAGE_PREFIXES = ['/app', '/admin', '/org'];
const PROTECTED_API_PREFIXES = [
  '/api/projects',
  '/api/cuenta',
  '/api/chat',
  '/api/rules',
  '/api/uploads',
  '/api/eventos',
  '/api/admin',
  '/api/org',
  // odd/tasks/taller-de-ideas.md: las páginas del Taller viven bajo /app.
  '/api/taller',
  // odd/tasks/planes-y-cobros.md (T4): checkout/cancelación de cobro y las
  // acciones de la página simulada — SIEMPRE con sesión. El webhook real
  // (`/api/billing/webhook/*`) queda AFUERA a propósito: lo llama Mercado
  // Pago server-to-server, sin cookie de sesión posible.
  '/api/billing/org',
  '/api/billing/individual',
  '/api/billing/pago-simulado',
  // odd/tasks/planes-y-cobros.md (T5): el alta propia de instituciones exige
  // `requireFreshUser` (crea una organización + licencia de verdad) — igual
  // que `/api/billing/*`, necesita que `identityFresh` se calcule en este
  // mismo request. `/instituciones/alta` (la PÁGINA) queda AFUERA a
  // propósito: sin sesión muestra su propio cartel de "entrá primero" en vez
  // de un redirect ciego a /login (decisión de T5).
  '/api/instituciones',
];
const ADMIN_PAGE_PREFIXES = ['/admin'];
const ADMIN_API_PREFIXES = ['/api/admin'];
const GUEST_ONLY_PATHS = ['/login', '/register', '/recuperar'];

function matches(pathname: string, prefixes: string[]): boolean {
  return prefixes.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

/**
 * Vuelve a leer el rol desde la base en cada request a una ruta protegida,
 * en vez de confiar en el rol grabado en el JWT hasta 168 horas atrás: la
 * identidad deja de ser una afirmación y pasa a ser una lectura. Si la
 * lectura falla se degrada al JWT existente — las páginas de solo lectura
 * toleran un dato viejo, las mutaciones de /api/admin no (ver
 * requireFreshAdmin).
 *
 * `aiAccessOverride` tiene columna propia desde M6 e `isDemo` desde M7; las
 * dos se releen acá en cada pedido gateado. Esto es lo que hace que apagar
 * el interruptor de la demo (`AppSettings.demoEnabled`, chequeado en
 * `chat/stream.ts`) surta efecto en el PRÓXIMO pedido de la cuenta de demo
 * sin ningún re-login: no cambia `isDemo` en sí (la cuenta sigue siendo la
 * cuenta de demo), lo que cambia es que el gate de `stream.ts` vuelve a leer
 * `demoEnabled` en ese pedido nuevo.
 *
 */
async function resolverIdentidadFresca(
  sesion: SessionUser,
): Promise<{ user: SessionUser | null; fresh: boolean }> {
  try {
    const fila = await prisma.user.findUnique({
      where: { id: sesion.id },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        aiAccessOverride: true,
        isDemo: true,
        organizationId: true,
        sessionsValidFrom: true,
        deletedAt: true,
      },
    });

    if (!fila) {
      // La cuenta fue borrada: la cookie ya no representa a nadie.
      return { user: null, fresh: false };
    }

    // Cambió la contraseña o cerró las otras sesiones después de emitirse
    // este JWT: la cookie quedó vieja (ver `User.sessionsValidFrom`).
    // Una cuenta borrada no tiene sesión válida, la haya emitido quien la
    // haya emitido (ver `lib/auth/borrar-cuenta.ts`).
    if (fila.deletedAt || sesionRevocada(sesion.issuedAt, fila.sessionsValidFrom)) {
      return { user: null, fresh: false };
    }

    return {
      user: {
        id: fila.id,
        email: fila.email,
        name: fila.name,
        role: fila.role,
        aiAccessOverride: fila.aiAccessOverride,
        isDemo: fila.isDemo,
        // odd/tasks/organizaciones.md (T1/T2): igual que aiAccessOverride/isDemo,
        // se relee acá en cada request a una ruta gateada — nunca se firma en
        // el JWT (ver session.ts).
        organizationId: fila.organizationId,
        issuedAt: sesion.issuedAt,
      },
      fresh: true,
    };
  } catch {
    // Base caída o lenta: si todo lo demás también está roto, negarle la
    // entrada a un admin no soluciona nada. Lo que sí importa es no dejar
    // que ese dato viejo autorice una escritura (requireFreshAdmin se
    // encarga con identityFresh=false).
    return { user: sesion, fresh: false };
  }
}

export const onRequest = defineMiddleware(async (context, next) => {
  const { pathname } = context.url;

  // Reemplaza a security.checkOrigin de Astro, que detras de un proxy TLS
  // rechaza todo POST de formulario (ver src/lib/csrf.ts).
  if (isForbiddenCrossOrigin(context)) {
    return crossOriginForbiddenResponse(context);
  }

  context.locals.user = await readSessionFromCookies(context.cookies);
  context.locals.identityFresh = false;

  const esRutaGateada =
    matches(pathname, PROTECTED_PAGE_PREFIXES) || matches(pathname, PROTECTED_API_PREFIXES);

  // Solo las rutas gateadas pagan la lectura extra a la base; las públicas
  // (/, /gallery, /p/[slug], /uploads/*, /login, /register, /api/auth/*)
  // se quedan con la identidad del JWT y no llaman a resolverIdentidadFresca.
  if (context.locals.user && esRutaGateada) {
    const { user, fresh } = await resolverIdentidadFresca(context.locals.user);
    if (!user) {
      clearSessionCookie(context.cookies);
      context.locals.user = null;
    } else {
      context.locals.user = user;
      context.locals.identityFresh = fresh;
    }
  }

  // Las APIs privadas responden 401 en JSON; nunca redirigen (romperia el fetch).
  if (!context.locals.user && matches(pathname, PROTECTED_API_PREFIXES)) {
    return fail('Sesión no válida o expirada', 401);
  }

  if (!context.locals.user && matches(pathname, PROTECTED_PAGE_PREFIXES)) {
    const redirectTo = encodeURIComponent(pathname + context.url.search);
    return context.redirect(`/login?next=${redirectTo}`, 302);
  }

  // Si ya inicio sesion, no tiene sentido mostrarle login/registro.
  if (context.locals.user && GUEST_ONLY_PATHS.includes(pathname)) {
    return context.redirect('/app', 302);
  }

  // A esta altura, si la ruta es de /admin o /api/admin, ya hay sesión
  // (si no, ya se redirigió o se devolvió 401 más arriba).
  if (matches(pathname, ADMIN_PAGE_PREFIXES)) {
    const resultado = requireAdmin(context.locals);
    if (resultado instanceof Response) {
      // Nunca 404 ni pantalla en blanco: un docente que llega acá vuelve a lo suyo.
      return context.redirect('/app', 302);
    }
  }

  if (matches(pathname, ADMIN_API_PREFIXES)) {
    const esMutacion = context.request.method !== 'GET' && context.request.method !== 'HEAD';
    const resultado = esMutacion ? requireFreshAdmin(context.locals) : requireAdmin(context.locals);
    if (resultado instanceof Response) return resultado;
  }

  const respuesta = await next();
  medirPedido(context, respuesta);
  return respuesta;
});
