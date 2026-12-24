import { prisma } from '../db.ts';
import { inicioDeSesionesValidas } from './session.ts';

/**
 * Borra la cuenta de un docente ("Borrar mi cuenta" en Mi cuenta).
 *
 * Lo que es SUYO se borra de verdad: recursos (con sus charlas, versiones,
 * adjuntos y "me gusta"), reglas, ideas del Taller, "me gusta" que dio, eventos de uso,
 * enlaces pendientes y su rol de administración en organizaciones.
 *
 * La fila `User` NO se borra: el consumo de IA, los movimientos de créditos,
 * las trazas y la suscripción cuelgan de ella con `onDelete: Cascade`, y la
 * administración necesita que esos números (y los pagos) sigan cerrando. Se
 * la deja anónima: sin email real, sin nombre, sin contraseña ni Google, sin
 * organización, y con las sesiones abiertas revocadas. Nadie puede volver a
 * entrar con ella, y el email queda libre para crear una cuenta nueva.
 */
export async function borrarCuenta(userId: string): Promise<void> {
  await prisma.$transaction([
    prisma.project.deleteMany({ where: { userId } }),
    prisma.customRule.deleteMany({ where: { userId } }),
    prisma.ideaSession.deleteMany({ where: { userId } }),
    prisma.projectLike.deleteMany({ where: { userId } }),
    prisma.usageEvent.deleteMany({ where: { userId } }),
    prisma.passwordResetToken.deleteMany({ where: { userId } }),
    prisma.emailVerificationToken.deleteMany({ where: { userId } }),
    prisma.organizationAdmin.deleteMany({ where: { userId } }),
    prisma.user.update({
      where: { id: userId },
      data: {
        email: `borrada-${userId}@cuenta-borrada.invalid`,
        name: 'Cuenta borrada',
        passwordHash: null,
        googleId: null,
        organizationId: null,
        aiAccessOverride: false,
        deletedAt: new Date(),
        sessionsValidFrom: inicioDeSesionesValidas(),
      },
    }),
  ]);
}

/** ¿Tiene un plan pago que se sigue cobrando? Entonces primero lo tiene que cancelar. */
export async function tienePlanQueSeCobra(userId: string): Promise<boolean> {
  const suscripcion = await prisma.individualSubscription.findUnique({
    where: { userId },
    select: { status: true, cancelAtPeriodEnd: true },
  });
  if (!suscripcion) return false;
  return (suscripcion.status === 'ACTIVE' || suscripcion.status === 'PAST_DUE') && !suscripcion.cancelAtPeriodEnd;
}
