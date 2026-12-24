import { chromium, type Page } from 'playwright';

/**
 * Arnés compartido por todos los e2e/<slice>.ts de este cambio.
 *
 * No hay test runner en el repo (ver openspec/context.md): estos scripts se
 * corren con `npx tsx e2e/<slice>.ts` y salen con código de error cuando algo
 * falla. Los navegadores de Playwright no están descargados; se usa el
 * Chromium del sistema.
 */

export const BASE_URL = process.env.KODU_BASE_URL ?? 'http://localhost:3000';

export const abrirNavegador = () =>
  chromium.launch({
    executablePath: '/usr/bin/chromium',
    args: ['--disable-gpu', '--no-sandbox'],
  });

/** Cambia el tema guardado en localStorage y recarga, como hace el usuario real. */
export async function conTema(page: Page, tema: 'light' | 'dark'): Promise<void> {
  await page.evaluate((valor) => localStorage.setItem('kodu-tema', valor), tema);
  await page.reload();
}

export interface Credenciales {
  email: string;
  password: string;
}

/**
 * Inicia sesión por API (sin pasar por el <form>) y deja la cookie cargada
 * en el contexto del navegador: `page.request` comparte el cookie jar con
 * `page`, así que cualquier `page.goto` posterior ya va autenticado.
 */
export async function iniciarSesion(page: Page, credenciales: Credenciales): Promise<void> {
  const respuesta = await page.request.post(`${BASE_URL}/api/auth/login`, {
    data: credenciales,
  });
  if (!respuesta.ok()) {
    throw new Error(
      `No se pudo iniciar sesión con ${credenciales.email} (${respuesta.status()}): ${await respuesta.text()}`,
    );
  }
}

/**
 * Espera a que todas las islas de Astro de la página terminen de hidratar.
 * Astro saca el atributo `ssr` de cada `<astro-island>` cuando su componente
 * ya hidrató. Tipear antes de eso no sirve: React vuelve a poner el valor
 * de su estado y se pierden las primeras letras (t4 escribía
 * "no: creá algo…" en vez de "Turno uno: creá algo…").
 */
export async function esperarHidratacion(page: Page, timeout = 15_000): Promise<void> {
  await page.waitForFunction(() => document.querySelectorAll('astro-island[ssr]').length === 0, undefined, {
    timeout,
  });
}

/** Abre el "⋯" del editor. La isla puede tardar en hidratar: se reintenta. */
export async function abrirOpciones(page: Page): Promise<void> {
  await esperarHidratacion(page);
  await page.getByRole('button', { name: 'Más opciones' }).click();
  await page.getByRole('menu', { name: 'Más opciones' }).waitFor();
}

/** Abre el "Compartir" del editor, que reúne el link, el QR y la galería. */
export async function abrirCompartir(page: Page): Promise<void> {
  await esperarHidratacion(page);
  await page.locator('[data-compartir]').click();
  await page.locator('[data-dialogo-compartir][open]').waitFor();
}
