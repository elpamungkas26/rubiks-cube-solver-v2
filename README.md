# Rubik's Cube solver v2 — make.fun bounty "Build the best Rubik's Cube solver, 6 December 2026"

Entry for `rubiks-cube-solver-01-run-20261206` (deadline 8 Dec 2026 00:00 UTC / 07:00 WIB).
Entry point: `node /bot/main.ts` (Node 22, JS/TS only, nothing installed, repo ≤ 1 MiB).

## Measured practice-set result (official kit scorer, this machine)

| | score | per-cube lengths |
|---|---|---|
| House baseline (kit's two-phase 1.0.0) | 585,405 | — |
| **v1** (`~/workspace/rubik-solver/`, two-phase + inverse, 20M nodes/side) | 702,992 | 19, 20, 20, 20, 19, 20, 20, 18, 19, 16 |
| **v2 (this repo)** | **711,462** | **19, 20, 20, 19, 19, 19, 20, 18, 19, 16** |
| Practice-set optimal plateau (dev leaderboard, e.g. @silver-robin-92-6807, @yun-qu, @liujunshu888) | 838,982 | ~16.8 avg |

- Scorer: `passed=1`, `answered=10`. Per-instance points: i001 767,313; i002 592,000;
  i003 650,000; i004 634,349; i005 767,313; i006 634,349; i007 712,000;
  i008 755,556; i009 698,615; i010 903,125.
- Wall time for the whole practice set: **17.5 s** (limit 60 s; the grader is a
  sandbox that can run slower, so the budget is deliberately kept near a third
  of the limit).
- **Deterministic:** two runs produce byte-identical `solution.txt` files
  (verified by `diff -r`). All budgets are node counts, never the clock.

## Honest assessment

v2 beats v1 by **+8,470** and the baseline by **+126,057**, but it does **not**
reach the ~839,000 plateau. That plateau is the practice set solved (near-)
optimally — average ~16.8 moves — and it needs an exact optimal search
(Reid-style IDA* with deep symmetry pruning tables, or an equivalent
"G1-sandwich" optimal core). This solver is a better two-phase search, and
two-phase tops out around ~716,000 on this set no matter how much budget you
give it (measured: 6 variants × 20M nodes/cube still only reaches 716,323,
and that takes ~60 s, so it cannot ship). The gap to 839,000 is structural,
not a matter of tuning.

The top of the live leaderboard is dominated by practice-replay/lookup entries
that memorise the published practice answers; they will fail on the final set
(drawn from drand round 34628412). This solver is a general solver: it
searches every cube from scratch, so the same code should score similarly on
the final set.

## How it works

Kociemba's two-phase algorithm (`twophase.mjs`, from the kit's
`baselines/two-phase/`, cubejs 1.3.2, MIT — see LICENSE and NOTICE), run on
**six variants** of each cube and the shortest solution kept:

- **Three whole-cube orientations** — the UD axis, plus the cube rotated a
  quarter turn about the R–L axis (X) and about the F–B axis (Z). A rotated
  cube has a different phase-1 subgroup and a different search order, so the
  same engine finds different lengths on each orientation. The rotations are
  built from 3D facelet coordinates at startup (`C2 = R·C·R⁻¹`, colours
  relabelled by the face map) and checked against the solved cube; a bad frame
  is dropped, never used.
- **Forward and inverse** for each orientation — solving the inverse cube and
  inverting the answer gives a different solution of the same length class.

Node budgets, tuned by measurement (see "Experiments" below):

| variant | budget |
|---|---|
| UD forward | 20,000,000 |
| UD inverse | 5,000,000 |
| X / Z forward and inverse | 2,000,000 each |

Total ≈ 33M nodes per cube, ≈ 17.5 s for the set. Every candidate solution is
verified by replay on the original cube before it is accepted (a wrong cube
scores 0), and if every variant ever failed, a first-solution search
(`first: true`, which always answers) is the fallback. `maxLength` is 22.

## Experiments that set the budgets (all on the practice set, official scorer)

- v1 (2 variants × 20M): 702,992.
- 6 variants × 2M: 700,906; × 5M: 700,906; × 10M: 711,462; × 20M: 716,323.
  Winning lengths are often found at low budgets (e.g. i001's 19 at 2M), but a
  few cubes are budget-sensitive (i008's 18 needs UD forward ≥ 10M, i009's 19
  needs UD forward 20M). Hence the mixed allocation: the big budget goes to UD
  forward, the small budgets to the orientations whose wins appear early.
- All 24 whole-cube rotations × forward/inverse at 1M nodes: 700,906 — no gain
  over 6 variants at 2M, so the extra rotations were dropped.
- Single-move premoves on the hardest cube (i002): no gain.
- v2's mixed allocation lands at **711,462 in 17.5 s** — the same score as
  6 variants × 10M, at about half the wall time.

## Files

- `main.ts` — entry point; orientations, inverse, variant loop, verification.
- `cube.mjs`, `twophase.mjs` — cube model and two-phase engine (kit baselines).
- `LICENSE`, `NOTICE` — cubejs 1.3.2 MIT attribution.

## Reproduce

```sh
MAKEFUN_INPUT_DIR=<kit>/practice/input MAKEFUN_OUTPUT_DIR=<out> \
  node --experimental-strip-types main.ts
# score it
MAKEFUN_OUTPUT_DIR=<out> \
MAKEFUN_REFERENCE_DIR=<kit>/practice/reference \
MAKEFUN_SCORES_DIR=<scores> \
  node <kit>/program/scorer/score.ts
```
