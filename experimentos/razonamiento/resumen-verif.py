#!/usr/bin/env python3
"""Compact view of verifier runs: one block per model and case.

    python3 experimentos/razonamiento/resumen-verif.py resultados/verif-m [--problemas]

Costs are recomputed from token counts with the list prices below, so a price
correction does not require re-running anything.
"""
import json
import pathlib
import sys

# USD per million tokens: input, cached input, output (checked 2026-09-25).
PRECIOS = {
    'mimo-v2.6-pro': (0.435, 0.0036, 0.87),
    'mimo-v2.6-flash': (0.14, 0.0028, 0.28),
    'deepseek-v4-pro': (0.66, 0.022, 1.98),
    'kimi-k3': (3.0, 0.30, 15.0),
    'glm-5.3': (1.4, 0.26, 4.4),
    'qwen3.8-max': (2.0, 0.20, 6.0),
    'gpt-6-luna': (0.10, 0.01, 0.50),
    'gpt-6-luna-oai': (0.10, 0.01, 0.50),
    'ds-flash': (0.15, 0.003, 0.60),
    'ds-flash-low': (0.15, 0.003, 0.60),
    'ds-flash-go': (0.15, 0.003, 0.60),
    'gpt-6-sol': (2.0, 0.20, 10.0),
}


def costo(alias, t):
    pe, pc, ps = PRECIOS[alias]
    return ((t['entrada'] - t['cache']) * pe + t['cache'] * pc + t['salida'] * ps) / 1e6


def main():
    base = pathlib.Path(__file__).parent / sys.argv[1]
    ver_problemas = '--problemas' in sys.argv
    for dir_modelo in sorted(p for p in base.iterdir() if p.is_dir()):
        filas = []
        for f in sorted(dir_modelo.glob('*.json')):
            r = json.loads(f.read_text())
            probs = (r.get('parseado') or {}).get('problemas')
            c = costo(dir_modelo.name, r['tokens'])
            filas.append((r['caso'], r['rep'], probs, r['segundos'], r['tokens']['salida'], r.get('tokensPorSegundo'), c))
        if not filas:
            continue
        print(f"\n## {dir_modelo.name}")
        for caso, rep, probs, seg, sal, tps, c in filas:
            n = 'UNPARSEABLE' if probs is None else f'{len(probs)} problems'
            print(f"  {caso} r{rep}: {n} · {seg:.0f} s · {sal} out · {tps} tok/s · USD {c:.4f}")
            if ver_problemas and probs:
                for p in probs:
                    print(f"     - [{p.get('gravedad')}/{p.get('tipo')}] {str(p.get('que'))[:220]}")


main()
