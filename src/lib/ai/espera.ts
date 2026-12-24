import { prisma } from '../db.ts';
import { getEnv } from '../env.ts';
import { enviarEmail } from '../email/resend.ts';
import { tomarAviso } from './turnos-en-curso.ts';

/**
 * Lo que se le dice al docente mientras Kodu crea un recurso: cuánto suele
 * tardar y, si lo pidió, un mail cuando termina.
 */

const MUESTRA = 30;
/** Con menos creaciones que estas la mediana no dice nada: va el valor medido en dic 2026. */
const MUESTRA_MINIMA = 5;
const MINUTOS_POR_DEFECTO = 4;

/** Mediana de las creaciones, en minutos enteros y para arriba: mejor sobrar que quedar corto. */
export function minutosDeEspera(duracionesMs: number[]): number {
  if (duracionesMs.length < MUESTRA_MINIMA) return MINUTOS_POR_DEFECTO;
  const ordenadas = [...duracionesMs].sort((a, b) => a - b);
  const mediana = ordenadas[Math.floor(ordenadas.length / 2)]!;
  return Math.max(1, Math.ceil(mediana / 60_000));
}

/** Cuánto tardaron las últimas creaciones que salieron bien, de cualquier docente. */
export async function estimarMinutosDeCreacion(): Promise<number> {
  const trazas = await prisma.aiTrace.findMany({
    where: { turnKind: 'GENERATION', durationMs: { not: null }, htmlCharsAfter: { not: null } },
    orderBy: { createdAt: 'desc' },
    take: MUESTRA,
    select: { durationMs: true },
  });
  return minutosDeEspera(trazas.map((traza) => traza.durationMs!));
}

function escaparHtml(texto: string): string {
  return texto.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Manda el mail si el docente lo había pedido para este hilo. Nunca tira. */
export async function avisarSiLoPidio(threadId: string, projectId: string, salioBien: boolean): Promise<void> {
  const aviso = tomarAviso(threadId);
  if (!aviso) return;

  try {
    // El título se lee ahora: el docente pudo cambiarlo mientras esperaba.
    const proyecto = await prisma.project.findUnique({ where: { id: projectId }, select: { title: true } });
    if (!proyecto) return;

    const primerNombre = aviso.nombre.trim().split(/\s+/)[0] || 'docente';
    const enlace = `${getEnv().PUBLIC_SITE_URL.replace(/\/+$/, '')}/app/project/${projectId}`;
    const cuerpo = salioBien
      ? `«${proyecto.title}» ya está listo. Probalo, y si te sirve compartilo con tu clase con un link o un código QR.`
      : `«${proyecto.title}» no se pudo terminar esta vez. Tu pedido quedó guardado: entrá y volvé a mandarlo.`;

    await enviarEmail({
      to: aviso.email,
      subject: salioBien ? 'Tu recurso ya está listo' : 'Tu recurso no se pudo terminar',
      text: [`Hola ${primerNombre},`, '', cuerpo, enlace, '', 'Te escribimos porque pediste que te avisáramos.'].join('\n'),
      html: `
        <p>Hola ${escaparHtml(primerNombre)},</p>
        <p>${escaparHtml(cuerpo)}</p>
        <p><a href="${enlace}">${salioBien ? 'Abrir mi recurso' : 'Volver a intentarlo'}</a></p>
        <p>Te escribimos porque pediste que te avisáramos.</p>
      `.trim(),
    });
  } catch (error) {
    console.error('[ai/espera] no se pudo avisar que terminó el recurso:', error);
  }
}
