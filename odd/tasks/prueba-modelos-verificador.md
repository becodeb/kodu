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

- [ ] T1 Verifier on 4 known-answer cases (v1 D3 achievements never revoked, v2 Moreno as vocal, v3 infinite score in
      the victory pause, v4 healthy control): Go models, DeepSeek Flash as baseline, gpt-6-sol as ceiling; 2 reps for the best.
      Route: inline (one script, `verificar.ts`).
- [ ] T2 Generators: 2-3 most promising models through the real editor (`correr-ui.ts`, via `proxy-go.mjs`),
      N1/N2/D1/D3, blind evaluation against round 6 DeepSeek `low` (`resultados/v4b-s1`). Speed and cost per resource.
      Route: runs inline, blind evaluators delegated (one sonnet agent per prompt).
- [ ] T3 Verifier effect: run the best verifier on round 6 resources and count how many evaluator-found defects it catches.
- [ ] T4 `RESULTADOS-modelos.md` + production plan and price grid.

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

## Next step

Score the verifier batch (`resultados/verif-m`).
