# Nonogram Solver

[![Build the best nonogram solver, 2 December 2026](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![Rank](https://make.fun/badge/nonogram-solver-01-run-20261202/Oksidasi13/nonogram-solver-01/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![Reward](https://make.fun/badge/nonogram-solver-01-run-20261202/Oksidasi13/nonogram-solver-01/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)

A fast nonogram solver written for make.fun's
[Build the best nonogram solver, 2 December 2026](https://make.fun/bounty/nonogram-solver-01-run-20261202)
bounty ($150 prize pool, 50 paid places).

One program, `main.ts`, answers a whole set of 10 nonograms in a single run:
it reads every `puzzle.txt` under `/input/<id>/` and writes a solved grid to
`/output/<id>/solution.txt` for each one, in the stated format (`#` filled,
`.` empty, one line per row). The whole set runs well inside the 60-second
wall budget, and two executions write byte-identical outputs.

## How it solves

- **Exact line solving.** Each row and column is solved exactly with a
  forward/backward dynamic program over its block clues: every placement
  consistent with the cells already known is weighed, and only the cells
  every placement agrees on are fixed. Lines are re-solved only when a
  cell in them changes, until a fixed point is reached.
- **Probing.** When line solving stalls, each unknown cell is tried both
  ways; a value that contradicts is ruled out, and cells both trials
  agree on are fixed. Passes repeat while they keep moving cells. On a
  puzzle where probing does not cascade, a strided subset trial detects
  that first, so the full passes are skipped instead of burning seconds.
- **Backtracking search.** What is left is searched depth-first, branching
  on the first unknown cell of the most constrained line, filled first.
  The search is only a finisher: a puzzle still holding over a thousand
  unknown cells after probing gets a small token search and is answered
  partial, while a nearly finished puzzle gets the full one.
- **Deterministic budgets.** Every budget is counted in work (line solves,
  probe trials, search nodes), never read from the wall clock, so two
  executions write byte-identical outputs. A puzzle the search cannot
  finish inside its budget is answered with its best partial grid
  (unknown cells empty): a valid answer in the stated format, worth no
  points for that puzzle, but it keeps the set whole.

## Measured on the practice set

The kit's practice set scores **600,000 of 1,000,000** (6 of 10 puzzles
solved: the two 15–25, the two 20–30 and the two 40–50 ones), against the
house baseline line-guess 1.0.0's **200,000** on the same set. Two
freshly drawn sets with the kit's own generator scored 500,000 and
700,000, so the practice number is provisional: the scored set is drawn
after entries close and will differ. One run takes about 5 seconds
locally, well inside the 60-second wall budget.

## Run it locally

```sh
mkdir -p out
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

`main.ts` is plain TypeScript with erasable syntax only (no enums, no
parameter properties), so Node 22 runs it as-is with no install step.
It uses only Node's built-in modules and reads nothing outside
`/input`, `/output` and its own directory.

## License

MIT. See [LICENSE](LICENSE).
