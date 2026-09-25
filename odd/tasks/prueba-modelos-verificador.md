# Model trial: verifier, generators, and production plan

Branch: `exp/medicion-arnes` (worktree `~/projects/kodu-medicion`, dev server on port 3100). Not pushed.
Engram mirror: `odd/prueba-modelos-verificador/tasks` (project `kodu`).

## Objective

Decide which models Kodu should use in production for schools (default generator, optional verifier, fallback),
where to buy them, and how to price per-campus plans, using real measurements.

## Problem and why

With the harness from `feat/arnes-robustez`, DeepSeek V4.1 Flash `low` scores ~6.3/8 and more rules no longer help.
What it misses are content errors and fine interaction edge cases. A smarter model reading the HTML might catch them
cheaply. A school found USD 100/month "very cheap", so there is room for better models and a higher price.

## Scope and constraints

- Only files under `experimentos/razonamiento/` and this document. No `src/`, no migrations (the dev DB is shared).
- Another session works in `~/projects/kodu` on `feat/arnes-robustez`: never touch that checkout.
- Provider money matters, Claude tokens do not. Estimate before each paid batch and report spend.
  OpenCode Go is flat-rate and for testing only; the OpenAI key belongs to another product (cents only).
- One cheap real call before each batch (tool calling, streaming, reasoning parameter).
- Remove test keys from the local DB at the end (`--limpiar`).
- TDD: off (experiment, no test runner involved); checks are real runs plus blind evaluation.

## Tasks

- [x] T1 Verifier on 4 known-answer cases (v1 D3 achievements never revoked, v2 Moreno as vocal, v3 infinite score in
      the victory pause, v4 healthy control): Go models, DeepSeek Flash as baseline, gpt-6-sol as ceiling; 2 reps for the best.
      Route: inline (one script, `verificar.ts`).
- [x] T2 Generators: 2-3 most promising models through the real editor (`correr-ui.ts`, via `proxy-go.mjs`),
      N1/N2/D1/D3, blind evaluation against round 6 DeepSeek `low` (`resultados/v4b-s1`). Speed and cost per resource.
      Route: runs inline, blind evaluators delegated (one sonnet agent per prompt).
- [x] T3 Verifier effect: run the best verifier on round 6 resources and count how many evaluator-found defects it catches.
- [x] T4 `RESULTADOS-modelos.md` + production plan and price grid.

- [x] T5 Open roles (owner, 2026-09-25: "if luna or anything else is better, replace DeepSeek"): gpt-6-luna low/high via
      the Responses API (`proxy-responses.mjs`), GLM-5.3-Flash, MiniMax M3, Kimi K3 as generators; blind round 8.
      Route: runs inline, 16 + 1 delegated blind evaluators.

## Acceptance

- Each model has: known defect found (y/n per case), false alarms on the control, cost and seconds per verification.
- Generator comparison scored blind with the same rubric as rounds 1-6.
- Plan names default generator, verifier decision, fallback, provider per model with a US/EU option, monthly cost per
  campus size, and 2-3 price plans with margin vs Padlet and MagicSchool.

## Progress

- 2026-09-25: worktree, `verificar.ts`, `proxy-go.mjs`, `sonda-generador.ts`, `verificacion-esperada.json` written.
  Probes OK for mimo-v2.6-pro, deepseek-v4-pro, kimi-k3, glm-5.3, qwen3.8-max, deepseek-flash (direct). gpt-6-luna on Go
  answered 503 (upstream unavailable). First verifier pass with default effort and a 16K cap was discarded: GLM and Kimi
  spent the cap reasoning and DeepSeek V4 Pro ignored it (34K tokens, 4.5 min). Rerun with `reasoning_effort: medium`.

- Verifier (T1): gpt-6-luna is the only usable one (27 s median, ~USD 0.002, 0 false in 16 runs; v3 2/2, v4 2/2,
  missed Moreno 0/2). Kimi K3 comparable findings but erratic (35 s to 20 min) and USD 3/15 per M. DeepSeek V4.1 Flash
  never answers as a verifier (reasons to 32K). Evidence: `resultados/verif-m/adjudicacion.json`.
- Verifier effect (T3): one luna pass on round 6 caught 2 full + 2 partial of 9 evaluator defects, plus 7 real defects
  the evaluators missed, 0 false; high run-to-run variance. Evidence: `resultados/verif-ronda6/comparacion.json`.
- Generators (T2), blind (`resultados/ronda7-modelos-puntajes.json`): DeepSeek Flash low 6.5, MiMo V2.6 Pro 6.5
  (8-24 min per resource), DeepSeek V4 Pro 5.75 (4x cost). gpt-6-luna cannot generate through chat/completions
  (tools + reasoning unsupported).
- Plan (T4): `RESULTADOS-modelos.md`, `PLAN-produccion.md`.
- Spend: DeepSeek USD 0.10 (balance 2.92), OpenAI (echo key) ~USD 0.12, Go flat.
- Commits: adb120a (tooling), 31de97b (verifier/generator results), final docs commit follows.

Routes: T1 inline script + delegated adjudication (4 sonnet agents, 4+ files); T2 runs inline, 12 delegated blind
evaluators; T3 delegated comparison; T4 inline (single-file docs).

- T5 (round 8, `resultados/ronda8-modelos-puntajes.json`): DeepSeek Flash low 6.25 (reference), gpt-6-luna high 5.0,
  GLM-5.3-Flash 4.5, gpt-6-luna low 3.25 (one resource broken by a syntax error inside `__koduPruebas`), MiniMax M3
  2/4 unreadable outputs, Kimi K3 1 sample 6/8 at 3.5x the price before the Go 5-hour quota ran out. No role change:
  DeepSeek generates, luna verifies. OpenAI spend now ~USD 0.17 in total.

## Next step

Owner decisions: merge `feat/arnes-robustez`, pick the US host / gateway, then implement the verifier (PLAN §2, §6).
