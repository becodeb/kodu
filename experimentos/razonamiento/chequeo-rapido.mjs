// Deterministic, LLM-free checks for recurring defect patterns in generated resources.
// Usage: node experimentos/razonamiento/chequeo-rapido.mjs <file.html> [more.html ...]
// Prints one JSON line per file.
import { chromium } from 'playwright';
import { pathToFileURL } from 'node:url';

const RESET = /reinici|empezar de nuevo|volver a empezar|jugar (de nuevo|otra vez)|play again|restart|start over/i;
const SUCCESS = /completaste|¡logrado|lo lograste|acertaste|¡correcto|you did it|well done/i;

async function snapshot(page) {
  return page.evaluate(() => ({
    text: document.body.innerText.replace(/\d+[.,]?\d*\s*s\b/g, '#s').trim(),
    values: [...document.querySelectorAll('input,select,textarea')].map((e) => (e.type === 'checkbox' ? e.checked : e.value)),
  }));
}

async function check(file) {
  const browser = await chromium.launch({ executablePath: '/usr/bin/chromium', args: ['--no-sandbox', '--disable-gpu'] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const out = { file, errores: 0, exitoAlInicio: false, reinicio: 'sin boton', difReinicio: 0 };
  try {
    await page.goto(pathToFileURL(file).href, { waitUntil: 'load', timeout: 30000 });
    await page.waitForTimeout(1500);
    const visibleSuccess = await page.evaluate((src) => {
      const re = new RegExp(src, 'i');
      return [...document.querySelectorAll('body *')].some((el) => {
        if (el.children.length) return false;
        const r = el.getBoundingClientRect();
        const s = getComputedStyle(el);
        return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.opacity !== '0' && re.test(el.textContent || '');
      });
    }, SUCCESS.source);
    out.exitoAlInicio = visibleSuccess;
    const before = await snapshot(page);

    // Interact: move ranges, click visible buttons that are not reset.
    for (const r of await page.$$('input[type=range]')) {
      await r.evaluate((el) => { el.value = el.max || 100; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }).catch(() => {});
    }
    const buttons = await page.$$('button:visible');
    let clicked = 0;
    for (const b of buttons) {
      if (clicked >= 8) break;
      const label = ((await b.innerText().catch(() => '')) || (await b.getAttribute('aria-label')) || '').trim();
      if (RESET.test(label)) continue;
      if (await b.isEnabled().catch(() => false)) { await b.click({ timeout: 1500 }).catch(() => {}); clicked++; await page.waitForTimeout(150); }
    }
    await page.waitForTimeout(1500);

    const reset = (await page.$$('button')).length
      ? await page.evaluateHandle((src) => {
          const re = new RegExp(src, 'i');
          return [...document.querySelectorAll('button')].find((b) => b.offsetParent !== null && re.test(b.innerText + ' ' + (b.getAttribute('aria-label') || ''))) || null;
        }, RESET.source)
      : null;
    const resetEl = reset && reset.asElement();
    if (resetEl) {
      await resetEl.click({ timeout: 2000 }).catch(() => {});
      await page.waitForTimeout(1500);
      const after = await snapshot(page);
      const a = new Set(before.text.split('\n')), b = new Set(after.text.split('\n'));
      const diff = [...a].filter((l) => !b.has(l)).length + [...b].filter((l) => !a.has(l)).length;
      const valDiff = before.values.filter((v, i) => v !== after.values[i]).length;
      out.difReinicio = diff + valDiff;
      out.reinicio = diff + valDiff === 0 ? 'vuelve al inicio' : 'quedan restos';
    }
  } catch (e) {
    out.fallo = String(e.message || e).slice(0, 120);
  }
  out.errores = errors.length;
  if (errors.length) out.primerError = errors[0].slice(0, 120);
  await browser.close();
  return out;
}

for (const f of process.argv.slice(2)) console.log(JSON.stringify(await check(f)));
