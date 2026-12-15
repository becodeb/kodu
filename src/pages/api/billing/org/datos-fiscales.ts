import type { APIRoute } from 'astro';
import { z } from 'zod';
import { fail, ok, readBody } from '../../../../lib/http.ts';
import { requireFreshUser } from '../../../../lib/auth/guards.ts';
import { requireFreshOrgBilling } from '../../../../lib/orgs/alcance.ts';
import { prisma } from '../../../../lib/db.ts';
import { esCuitValido, formatearCuit } from '../../../../lib/billing/cuit.ts';

/**
 * POST /api/billing/org/datos-fiscales: guarda razón social, CUIT y
 * condición frente al IVA de la licencia de la organización RAÍZ, sin pagar.
 *
 * Antes sólo se guardaban al contratar (checkout): una institución con la
 * licencia ya activa veía los campos editables en /org/plan, pero lo que
 * escribía no iba a ningún lado, y la próxima factura salía con los datos
 * viejos. Mismo permiso que la matrícula: admin de la raíz con facturación.
 */
const schema = z.object({
  legalName: z.string().trim().min(1, 'Falta la razón social.').max(200),
  cuit: z.string().trim().min(1, 'Falta el CUIT.'),
  ivaCondition: z.enum(['RESPONSABLE_INSCRIPTO', 'EXENTO', 'MONOTRIBUTO', 'CONSUMIDOR_FINAL'], {
    message: 'Falta la condición frente al IVA.',
  }),
});

export const POST: APIRoute = async ({ request, locals }) => {
  const user = requireFreshUser(locals);
  if (user instanceof Response) return user;

  const fila = await prisma.user.findUnique({ where: { id: user.id }, select: { organizationId: true } });
  if (!fila?.organizationId) return fail('Tu cuenta no pertenece a ninguna organización.', 403);

  const org = await prisma.organization.findUnique({ where: { id: fila.organizationId }, select: { parentId: true } });
  const rootId = org?.parentId ?? fila.organizationId;

  const autorizado = await requireFreshOrgBilling(locals, rootId);
  if (autorizado instanceof Response) return autorizado;

  const parsed = schema.safeParse(await readBody(request));
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Datos inválidos', 422);
  if (!esCuitValido(parsed.data.cuit)) return fail('El CUIT no es válido.', 422);

  const license = await prisma.organizationLicense.findUnique({ where: { organizationId: rootId }, select: { id: true } });
  if (!license) return fail('No encontramos la licencia de tu institución.', 404);

  const cuit = formatearCuit(parsed.data.cuit);
  await prisma.organizationLicense.update({
    where: { id: license.id },
    data: { legalName: parsed.data.legalName, cuit, ivaCondition: parsed.data.ivaCondition },
  });

  return ok({ legalName: parsed.data.legalName, cuit, ivaCondition: parsed.data.ivaCondition });
};
