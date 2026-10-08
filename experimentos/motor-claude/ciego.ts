import { mkdir, readdir, readFile, writeFile, copyFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';

/**
 * Empaqueta una evaluación a ciegas (odd/tasks/motor-claude.md, T2/T3): junta
 * los resultados de una o más etiquetas de `correr.ts` y los copia a
 * `ciego/<ronda>/<id-al-azar>/` SIN el nombre de la etiqueta/motor en
 * ninguna parte visible — el mapeo id-al-azar → (etiqueta, caso, repetición)
 * queda en `clave.json`, guardado APARTE del resto (ver README.md: hay que
 * moverlo fuera de este repo antes de evaluar, mismo criterio que
 * `experimentos/razonamiento/LEEME.md` § "Evaluación a ciegas").
 *
 * Cada paquete trae, por turno: el HTML final de ese turno y sus dos
 * capturas (notebook 1280×800, proyector 1920×1080) — todo lo que hace falta
 * para evaluar sin arrancar el editor real ni ver qué motor lo generó.
 *
 * Uso:
 *   npx tsx experimentos/motor-claude/ciego.ts --ronda <nombre> --etiquetas <et1,et2,...> [--casos <all|duros|id1,id2,...>]
 */

const DIR_EXPERIMENTO = path.dirname(fileURLToPath(import.meta.url));
const RESULTADOS_DIR = path.join(DIR_EXPERIMENTO, 'resultados');
const CIEGO_DIR = path.join(DIR_EXPERIMENTO, 'ciego');

interface Caso {
  id: string;
  materia: string;
  logica: boolean;
  duro: boolean;
}

interface Opciones {
  ronda: string;
  etiquetas: string[];
  casos: 'all' | 'duros' | string[];
}

function parseArgs(argv: string[]): Opciones {
  let ronda: string | null = null;
  let etiquetas: string[] = [];
  let casos: 'all' | 'duros' | string[] = 'all';

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--ronda') ronda = argv[++i] ?? null;
    else if (arg === '--etiquetas') etiquetas = (argv[++i] ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    else if (arg === '--casos') {
      const valor = argv[++i] ?? 'all';
      casos = valor === 'all' || valor === 'duros' ? valor : valor.split(',').map((s) => s.trim()).filter(Boolean);
    } else throw new Error(`Argumento desconocido: "${arg}"`);
  }

  if (!ronda) throw new Error('Falta --ronda <nombre>');
  if (!/^[a-zA-Z0-9._-]+$/.test(ronda)) throw new Error('--ronda sólo puede usar letras, números, ".", "_" y "-"');
  if (etiquetas.length === 0) throw new Error('Falta --etiquetas <et1,et2,...>');

  return { ronda, etiquetas, casos };
}

function idAlAzar(): string {
  return randomBytes(6).toString('hex');
}

interface CarpetaCorrida {
  etiqueta: string;
  casoId: string;
  repeticion: number;
  carpeta: string; // ruta absoluta
}

async function listarCarpetasDeEtiqueta(etiqueta: string, filtroCasos: 'all' | 'duros' | string[], casos: Caso[]): Promise<CarpetaCorrida[]> {
  const carpetaEtiqueta = path.join(RESULTADOS_DIR, etiqueta);
  if (!existsSync(carpetaEtiqueta)) {
    throw new Error(`No existe ${carpetaEtiqueta} — ¿corriste correr.ts con la etiqueta "${etiqueta}"?`);
  }

  const entradas = await readdir(carpetaEtiqueta, { withFileTypes: true });
  const resultado: CarpetaCorrida[] = [];

  for (const entrada of entradas) {
    if (!entrada.isDirectory()) continue;
    const match = /^(.+)-r(\d+)$/.exec(entrada.name);
    if (!match) continue;
    const [, casoId, repeticionStr] = match;
    if (!existsSync(path.join(carpetaEtiqueta, entrada.name, 'corrida.json'))) continue;

    if (filtroCasos === 'duros') {
      const caso = casos.find((c) => c.id === casoId);
      if (!caso?.duro) continue;
    } else if (filtroCasos !== 'all' && !filtroCasos.includes(casoId!)) {
      continue;
    }

    resultado.push({
      etiqueta,
      casoId: casoId!,
      repeticion: Number(repeticionStr),
      carpeta: path.join(carpetaEtiqueta, entrada.name),
    });
  }

  return resultado;
}

async function copiarSiExiste(origen: string, destino: string): Promise<boolean> {
  if (!existsSync(origen)) return false;
  await copyFile(origen, destino);
  return true;
}

async function main(): Promise<void> {
  const opts = parseArgs(process.argv.slice(2));
  const casos = JSON.parse(await readFile(path.join(DIR_EXPERIMENTO, 'prompts.json'), 'utf8')) as Caso[];

  const todasLasCarpetas: CarpetaCorrida[] = [];
  for (const etiqueta of opts.etiquetas) {
    todasLasCarpetas.push(...(await listarCarpetasDeEtiqueta(etiqueta, opts.casos, casos)));
  }

  if (todasLasCarpetas.length === 0) {
    console.log('No hay ninguna corrida que empaquetar con esos filtros.');
    return;
  }

  const carpetaRonda = path.join(CIEGO_DIR, opts.ronda);
  await mkdir(carpetaRonda, { recursive: true });

  const clave: Record<string, { etiqueta: string; casoId: string; repeticion: number }> = {};

  for (const origen of todasLasCarpetas) {
    const id = idAlAzar();
    const destino = path.join(carpetaRonda, id);
    await mkdir(destino, { recursive: true });

    // Un turno por vez: turno-<k>.html + turno-<k>-1280.png + turno-<k>-1920.png
    // (ver correr.ts) — se copia lo que haya, sin asumir que las tres hojas
    // existen siempre (una corrida parcial puede no tener las capturas).
    for (let turno = 1; turno <= 3; turno++) {
      await copiarSiExiste(path.join(origen.carpeta, `turno-${turno}.html`), path.join(destino, `turno-${turno}.html`));
      await copiarSiExiste(
        path.join(origen.carpeta, `turno-${turno}-1280.png`),
        path.join(destino, `turno-${turno}-1280.png`),
      );
      await copiarSiExiste(
        path.join(origen.carpeta, `turno-${turno}-1920.png`),
        path.join(destino, `turno-${turno}-1920.png`),
      );
    }

    clave[id] = { etiqueta: origen.etiqueta, casoId: origen.casoId, repeticion: origen.repeticion };
    console.log(`✔ ${origen.etiqueta}/${origen.casoId}-r${origen.repeticion} → ciego/${opts.ronda}/${id}`);
  }

  // La clave se guarda DENTRO de la ronda por comodidad de este script, pero
  // el README pide moverla fuera del repo (p. ej. ~/.cache/kodu-ciego/) antes
  // de mandarle la carpeta a quien evalúa — nunca se referencia desde ningún
  // archivo copiado arriba.
  await writeFile(path.join(carpetaRonda, 'clave.json'), JSON.stringify(clave, null, 2), 'utf8');

  console.log(`\n✔ ${todasLasCarpetas.length} corrida(s) empaquetada(s) en ciego/${opts.ronda}/`);
  console.log(`  clave.json queda ahí mismo — MOVELA fuera del repo antes de mandar la carpeta a evaluar.`);
}

await main();
