# Reasoning-level experiment with DeepSeek V4.1 Flash

## Objective

Decide which model and reasoning level Kodu should offer schools, based on real
generations through Kodu's own harness, and leave a reusable method so the same
experiment can be repeated with other engines (next: MiMo V2.6 Flash / Pro).

## Problem

Reasoning multiplies output tokens (measured 2026-09-21: 37,931 vs 7,544 for the same
resource) and wait time, but its effect on resource QUALITY in Kodu was never
measured. Pricing, the default engine, and whether teachers should pick a reasoning
level all depend on that answer.

## Why

The owners are about to price Kodu per campus (first client: Northfield Puertos). The
AI cost per campus and the default configuration follow from this experiment.

## Scope

- Six teacher prompts: three "normal" (ambiguous, medium length, the way a teacher
  writes) and three "detailed" (a good, specific teacher prompt).
- DeepSeek V4.1 Flash (`deepseek-flash`) at reasoning levels `none`, `low`, `high`,
  `max`, driven through the real `POST /api/chat/stream` as a regular DOCENTE (non-prime,
  no auto-review), one generation per prompt × level, first turn only.
- Automated checks (JS errors, screenshots, basic interaction) plus a manual rubric.
- A results gallery the owner can open on the LAN, and a Spanish report.

## Constraints

- Budget: at most USD 0.50 of API spend, measured by balance difference; hard stop at
  USD 0.45. Paid calls only in DeepSeek off-peak hours (outside 01-04 and 06-10 UTC on
  weekdays).
- The API key never enters the repo: it lives in `~/.credentials/deepseek-kodu-prueba.env`
  and is loaded from the environment. After the run the local provider's key is cleared.
- No product code changes. Local dev database only.

## Tasks

- [x] T1 — Runner, prompts, and evaluation tooling under `experimentos/razonamiento/`,
  dry-run end to end against `e2e/mock-proveedor.ts`. Route: delegated (writer trigger:
  runner + evaluator + gallery are 2+ non-trivial files).
- [x] T2 — Paid runs, staged: `none`+`low` for all prompts, then `high`, then `max` on
  the logic-heavy prompts while budget allows. Route: inline (spend control).
- [x] T3 — Evaluation: automated battery + manual rubric (works, meets the request,
  correct logic, UI quality). Route: inline, screenshots read by the orchestrator.
- [x] T4 — Report (`experimentos/razonamiento/RESULTADOS.md`) with the conclusion,
  gallery served on the LAN, instructions to repeat with MiMo. Route: inline.

## Acceptance criteria

- Every generation has: prompt, level, tokens (prompt/cached/completion), cost, wait
  time, HTML file, screenshot, check results.
- Total spend reported from the balance difference and ≤ USD 0.50.
- A clear recommendation: default level, whether a router or a teacher choice is
  worth it, and what to test with MiMo.

## Checks

- TDD: off (source: repo has no test runner; `npm run check` is the only gate).
- `npm run check` after T1.
- Dry run with the mock provider before any paid call.

## Progress

- 2026-09-24 02:30 UTC — Feature document created; branch `exp/razonamiento-deepseek`.
  Harness mapped (`e2e/t6-velocidad.ts` and `e2e/t10-docente-comun.ts` as templates).
  API key verified (models endpoint, balance USD 4.62). Peak hours until 04:00 UTC.
- 2026-09-24 02:35 UTC — T1 done. Built `correr.ts` (runner), `evaluar.ts` (browser
  battery), `galeria.ts` (static gallery), `LEEME.md` under `experimentos/razonamiento/`.
  Key design fix found during the dry run: `AiModel` has `@@unique([providerId,
  providerModel])`, and the four reasoning levels share the same real `providerModel`
  — so each level needs its OWN `AiProvider` row (same baseUrl/key, different label
  `Prueba razonamiento · <etiqueta> · <nivel>`), not one shared provider. `--limpiar`
  iterates all provider rows with that prefix.
  Dry run against `e2e/mock-proveedor.ts` (`--etiqueta mock-prueba --niveles none,high
  --prompts N1-tiro-oblicuo`): both generations completed as a non-prime DOCENTE, SSE
  events seen (`text`, `code_start`, `code_delta`×N, `code`, `done`), `TokenUsage`
  recorded (800 prompt / 4200 completion tokens, USD 0.0092 each, 1 call each,
  17.6-18.0s). Verified with a separate one-off script (not committed) that
  `reasoning_effort` reaches the provider body exactly as configured per level
  (`none`/`low`/`high`/`max`) for `REASONING_PARAM=reasoning_effort`, and that
  `REASONING_PARAM=thinking` maps `none`→`{type:"disabled"}` / any other level→
  `{type:"enabled"}` — both via `src/lib/ai/provider.ts`, untouched. `evaluar.ts` ran
  clean (0 JS errors, 0 failed requests — sandbox has outbound internet, Tailwind/lucide
  CDN loaded) with real screenshots and interaction (8/64 buttons, 4 canvas/svg taps).
  `galeria.ts` output visually confirmed via a Chromium screenshot (table + prompt
  section + two level cards rendered correctly). Cleaned up: `--limpiar` disabled both
  provider rows and their models (key cleared), mock stopped by PID,
  `resultados/mock-prueba/` deleted. `npm run check` clean before and after.
  Caveat: `TokenUsage`/`provider.ts` don't expose a separate reasoning-token count —
  DeepSeek's completion tokens likely fold reasoning output in, so "reasoning multiplies
  completion tokens" is measured as total completion tokens, not isolated reasoning
  tokens. Caveat: a plain first turn is exactly 1 model call (confirmed: `llamadas: 1`
  in TokenUsage) — no auto-review/versions triggered for a non-prime DOCENTE with no
  `speed`, so T2 paid runs should cost exactly what's budgeted per generation, with no
  hidden extra calls.
- 2026-09-24 04:00-04:40 UTC — T2 done (off-peak). 22 paid generations: none/low/high on all
  6 prompts, max on the 4 logic prompts. Exactly 1 model call each. Spend USD 0.35 by balance
  difference (4.62 -> 4.27), matching the token-based estimate (0.353). Local provider keys
  cleared with `--limpiar` (apiKeyCipher=null, providers and models disabled).
- 2026-09-24 05:00 UTC — T3 done. Automated battery (`evaluar.ts`) on all 22. Blind manual
  evaluation: resources renamed A-D per prompt at random, one browser-driving evaluator per
  resource, key kept outside the repo until scoring ended (now in
  `resultados/ds-flash/clave-ciego.json`). Scores in `evaluacion-manual.json`.
  Averages /8: none 5.3 (1 flawless), low 6.8 (1), high 7.3 (4), max 7.0 (2 of 4).
- 2026-09-24 05:10 UTC — T4 done. `experimentos/razonamiento/RESULTADOS.md` written; gallery
  served at http://192.168.1.37:8765/. Recommendation: `high` for new resources and big
  changes, `none` for small edits, decided by the system; drop `max`. Six recurring
  harness-level defects documented (Lucide <i> replaced by <svg>, `hidden` vs Tailwind
  `flex`, latched achievements, stale timers, overlays blocking pointer events, partial
  reset). `npm run check` clean.

## Next step

Add the six rules to the base prompt, then repeat low vs high with 2-3 samples per prompt,
and run the same experiment with MiMo V2.6 Flash / Pro (see `LEEME.md`).
