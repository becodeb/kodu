import { timingSafeEqual } from 'node:crypto';
import { getEnv } from '../env.ts';

function tokenCoincide(recibido: string, esperado: string): boolean {
  const a = Buffer.from(recibido);
  const b = Buffer.from(esperado);
  // timingSafeEqual exige el MISMO largo — comparar los largos primero sólo
  // filtra "cuánto mide el token recibido", nunca su contenido, y es
  // inevitable: no hay forma de comparar en tiempo constante dos buffers de
  // largo distinto.
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/**
 * `Authorization: Bearer <STATS_API_TOKEN>` para `/api/stats/*`. Sin token
 * configurado, o con uno de menos de 32 caracteres, nunca es válido. Quien
 * llama responde 404 en todos los casos (ver `api/stats/uso.json.ts`).
 */
export function tokenDeEstadisticasValido(request: Request): boolean {
  const esperado = getEnv().STATS_API_TOKEN;
  if (esperado.length < 32) return false;
  const header = request.headers.get('authorization') ?? '';
  const recibido = header.startsWith('Bearer ') ? header.slice('Bearer '.length).trim() : '';
  return recibido !== '' && tokenCoincide(recibido, esperado);
}
