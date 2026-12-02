// Nonogram solver entry for make.fun's nonogram-solver-01-run-20261202.
// One program answers a whole set of 10 nonograms in one run: it reads every
// puzzle.txt under /input/<id>/ and writes a solved grid to
// /output/<id>/solution.txt for each one, '#' filled and '.' empty.
//
// How it solves, per puzzle:
//   1. Exact line solving. Each row and column is solved exactly with a
//      forward/backward dynamic program over its block clues: every placement
//      consistent with the cells already known is weighed, and only the cells
//      every placement agrees on are fixed. Lines are re-solved only when a
//      cell in them changes, until a fixed point is reached.
//   2. Probing. When line solving stalls, each unknown cell is tried both
//      ways with propagation; a value that contradicts is ruled out, and the
//      cells both trials agree on are fixed. Passes repeat while they keep
//      moving cells, and stop as soon as a pass moves almost nothing.
//   3. Backtracking search. What is left is searched depth-first, branching
//      on the first unknown cell of the most constrained line, filled first.
//
// All budgets are counted in work (line solves, probe trials, search nodes),
// never read from the wall clock, so two executions write byte-identical
// outputs. A puzzle the search cannot finish inside its budget is answered
// with its best partial grid (unknown cells empty): a valid answer in the
// stated format, worth no points for that puzzle, but it keeps the set whole.
//
// Plain TypeScript with erasable syntax only; Node 22 runs it as-is, no
// install step, only Node's built-in modules. It reads nothing outside
// /input, /output and its own directory.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

type Status = 'solved' | 'stuck' | 'contradiction';

interface Puzzle {
  width: number;
  height: number;
  rows: number[][];
  cols: number[][];
}

/** Parse puzzle.txt: "<width> <height>", then one clue line per row, then per column; "0" is an empty clue. */
function parsePuzzle(text: string): Puzzle {
  const lines = text.trim().split('\n');
  const [width, height] = lines[0]!.split(' ').map(Number);
  const clue = (l: string): number[] => (l.trim() === '0' ? [] : l.trim().split(/\s+/).map(Number));
  const rows = lines.slice(1, 1 + height!).map(clue);
  const cols = lines.slice(1 + height!, 1 + height! + width!).map(clue);
  return { width: width!, height: height!, rows, cols };
}

/**
 * Exact line solver: given one line's cells (0 unknown, 1 filled, 2 empty)
 * and its block clue, write into `out` the cells every consistent placement
 * agrees on (0 where placements disagree). Answers false when no placement
 * fits. Forward/backward dynamic programs over the blocks; workspace is
 * preallocated once and reused, so a solve allocates nothing.
 */
class LineSolver {
  private fwd: Uint8Array;
  private bwd: Uint8Array;
  private emptyBefore: Int32Array;
  private filledBefore: Int32Array;
  private canEmpty: Uint8Array;
  private fillMark: Int32Array;

  constructor(maxLen: number, maxBlocks: number) {
    this.fwd = new Uint8Array((maxBlocks + 1) * (maxLen + 1));
    this.bwd = new Uint8Array((maxBlocks + 1) * (maxLen + 2));
    this.emptyBefore = new Int32Array(maxLen + 1);
    this.filledBefore = new Int32Array(maxLen + 1);
    this.canEmpty = new Uint8Array(maxLen);
    this.fillMark = new Int32Array(maxLen + 1);
  }

  solve(line: Int8Array, clue: number[], out: Int8Array): boolean {
    const L = line.length;
    const k = clue.length;
    const { fwd, bwd, emptyBefore, filledBefore, canEmpty, fillMark } = this;
    // The tables are reused across calls, and the dynamic programs leave
    // their boundary cells (fwd[j][0], bwd[j][L]) unwritten: zero the whole
    // tables first, so an unwritten cell reads 0 exactly as a fresh array
    // would. Without this, stale values from an earlier line leak in and
    // the solver both misses contradictions and misses forced cells.
    fwd.fill(0);
    bwd.fill(0);
    for (let i = 0; i < L; i++) {
      emptyBefore[i + 1] = emptyBefore[i] + (line[i] === EMPTY ? 1 : 0);
      filledBefore[i + 1] = filledBefore[i] + (line[i] === FILLED ? 1 : 0);
    }
    const noEmpty = (a: number, b: number): boolean => emptyBefore[b] - emptyBefore[a] === 0;
    const noFilled = (a: number, b: number): boolean => filledBefore[b] - filledBefore[a] === 0;
    // fwd[j * (L+1) + i]: blocks 0..j-1 fit in cells [0, i).
    const W1 = L + 1;
    for (let i = 0; i <= L; i++) fwd[i] = noFilled(0, i) ? 1 : 0;
    for (let j = 1; j <= k; j++) {
      const len = clue[j - 1]!;
      const base = j * W1;
      const pbase = (j - 1) * W1;
      for (let i = 1; i <= L; i++) {
        let ok = fwd[base + i - 1] === 1 && line[i - 1] !== FILLED;
        const s = i - len;
        if (!ok && s >= 0 && noEmpty(s, i)) {
          if (j === 1) ok = fwd[s] === 1;
          else ok = s >= 1 && line[s - 1] !== FILLED && fwd[pbase + s - 1] === 1;
        }
        fwd[base + i] = ok ? 1 : 0;
      }
    }
    if (fwd[k * W1 + L] !== 1) return false;
    // bwd[j * (L+2) + i]: blocks j..k-1 fit in cells [i, L).
    const W2 = L + 2;
    for (let i = 0; i <= L; i++) bwd[k * W2 + i] = noFilled(i, L) ? 1 : 0;
    for (let j = k - 1; j >= 0; j--) {
      const len = clue[j]!;
      const base = j * W2;
      const nbase = (j + 1) * W2;
      for (let i = L - 1; i >= 0; i--) {
        let ok = line[i] !== FILLED && bwd[base + i + 1] === 1;
        const e = i + len;
        if (!ok && e <= L && noEmpty(i, e)) {
          if (j === k - 1) ok = bwd[k * W2 + e] === 1;
          else ok = e < L && line[e] !== FILLED && bwd[nbase + e + 1] === 1;
        }
        bwd[base + i] = ok ? 1 : 0;
      }
    }
    // A cell may be empty when some split of the blocks leaves it out.
    for (let c = 0; c < L; c++) {
      canEmpty[c] = 0;
      if (line[c] === FILLED) continue;
      for (let j = 0; j <= k; j++) {
        if (fwd[j * W1 + c] === 1 && bwd[j * W2 + c + 1] === 1) {
          canEmpty[c] = 1;
          break;
        }
      }
    }
    // A cell must be filled when every placement of some block covers it:
    // count, for each cell, how many valid block placements cover it.
    fillMark.fill(0, 0, L + 1);
    for (let j = 0; j < k; j++) {
      const len = clue[j]!;
      for (let s = 0; s + len <= L; s++) {
        if (!noEmpty(s, s + len)) continue;
        const left = j === 0 ? fwd[s] === 1 : s >= 1 && line[s - 1] !== FILLED && fwd[j * W1 + s - 1] === 1;
        if (!left) continue;
        const e = s + len;
        const right =
          j === k - 1 ? bwd[k * W2 + e] === 1 : e < L && line[e] !== FILLED && bwd[(j + 1) * W2 + e + 1] === 1;
        if (!right) continue;
        fillMark[s]++;
        fillMark[e]--;
      }
    }
    let run = 0;
    for (let c = 0; c < L; c++) {
      run += fillMark[c];
      const f = run > 0;
      const e = canEmpty[c] === 1;
      if (!f && !e) return false;
      out[c] = f && e ? UNKNOWN : f ? FILLED : EMPTY;
    }
    return true;
  }
}

/** Per-puzzle scratch space, shared by propagation, probing and search. */
interface Ctx {
  ls: LineSolver;
  work: number; // line solves spent on this puzzle
  rowBuf: Int8Array;
  rowOut: Int8Array;
  colBuf: Int8Array;
  colOut: Int8Array;
  dirtyR: Uint8Array;
  dirtyC: Uint8Array;
}

function makeCtx(puzzle: Puzzle): Ctx {
  const { width: W, height: H } = puzzle;
  let maxBlocks = 0;
  for (const c of [...puzzle.rows, ...puzzle.cols]) if (c.length > maxBlocks) maxBlocks = c.length;
  return {
    ls: new LineSolver(Math.max(W, H), maxBlocks),
    work: 0,
    rowBuf: new Int8Array(W),
    rowOut: new Int8Array(W),
    colBuf: new Int8Array(H),
    colOut: new Int8Array(H),
    dirtyR: new Uint8Array(H),
    dirtyC: new Uint8Array(W),
  };
}

/** Whether a grid with no unknown cell satisfies every clue. */
function verifyPuzzle(puzzle: Puzzle, grid: Int8Array): boolean {
  const { width: W, height: H, rows, cols } = puzzle;
  const lineClue = (cells: Int8Array): number[] => {
    const out: number[] = [];
    let run = 0;
    for (const c of cells) {
      if (c === FILLED) run++;
      else if (run > 0) {
        out.push(run);
        run = 0;
      }
    }
    if (run > 0) out.push(run);
    return out;
  };
  const same = (a: number[], b: number[]): boolean => a.length === b.length && a.every((v, i) => v === b[i]);
  const row = new Int8Array(W);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) row[x] = grid[y * W + x]!;
    if (!same(lineClue(row), rows[y]!)) return false;
  }
  const col = new Int8Array(H);
  for (let x = 0; x < W; x++) {
    for (let y = 0; y < H; y++) col[y] = grid[y * W + x]!;
    if (!same(lineClue(col), cols[x]!)) return false;
  }
  return true;
}

/**
 * Line solving to a fixed point on `grid` (changed in place). Only the lines
 * flagged in ctx's dirty arrays are solved; pass seedRow/seedCol >= 0 to
 * start from one changed cell, or -1/-1 for every line (the root call).
 * Counts line solves in ctx.work.
 */
function propagate(puzzle: Puzzle, grid: Int8Array, ctx: Ctx, seedRow: number, seedCol: number): Status {
  const { width: W, height: H, rows, cols } = puzzle;
  const { ls, rowBuf, rowOut, colBuf, colOut, dirtyR, dirtyC } = ctx;
  if (seedRow < 0) {
    dirtyR.fill(1);
    dirtyC.fill(1);
  } else {
    dirtyR.fill(0);
    dirtyC.fill(0);
    dirtyR[seedRow] = 1;
    dirtyC[seedCol] = 1;
  }
  for (let more = true; more; ) {
    more = false;
    for (let y = 0; y < H; y++) {
      if (!dirtyR[y]) continue;
      dirtyR[y] = 0;
      let unk = 0;
      for (let x = 0; x < W; x++) {
        rowBuf[x] = grid[y * W + x]!;
        if (rowBuf[x] === UNKNOWN) unk++;
      }
      if (unk === 0) continue;
      ctx.work++;
      if (!ls.solve(rowBuf, rows[y]!, rowOut)) return 'contradiction';
      for (let x = 0; x < W; x++) {
        if (rowOut[x] !== rowBuf[x]) {
          grid[y * W + x] = rowOut[x]!;
          dirtyC[x] = 1;
          more = true;
        }
      }
    }
    for (let x = 0; x < W; x++) {
      if (!dirtyC[x]) continue;
      dirtyC[x] = 0;
      let unk = 0;
      for (let y = 0; y < H; y++) {
        colBuf[y] = grid[y * W + x]!;
        if (colBuf[y] === UNKNOWN) unk++;
      }
      if (unk === 0) continue;
      ctx.work++;
      if (!ls.solve(colBuf, cols[x]!, colOut)) return 'contradiction';
      for (let y = 0; y < H; y++) {
        if (colOut[y] !== colBuf[y]) {
          grid[y * W + x] = colOut[y]!;
          dirtyR[y] = 1;
          more = true;
        }
      }
    }
  }
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) return 'stuck';
  // No unknown cell left: a full line was skipped above, so verify outright.
  return verifyPuzzle(puzzle, grid) ? 'solved' : 'contradiction';
}

/** The unknown cell to branch on: the first unknown cell of the line with the fewest unknown cells. */
function branchCell(puzzle: Puzzle, grid: Int8Array): number {
  const { width: W, height: H } = puzzle;
  const rowUnk = new Int32Array(H);
  const rowFirst = new Int32Array(H).fill(-1);
  const colUnk = new Int32Array(W);
  const colFirst = new Int32Array(W).fill(-1);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (grid[y * W + x] === UNKNOWN) {
        rowUnk[y]++;
        colUnk[x]++;
        if (rowFirst[y] < 0) rowFirst[y] = y * W + x;
        if (colFirst[x] < 0) colFirst[x] = y * W + x;
      }
    }
  }
  let best = -1;
  let bestCount = Infinity;
  for (let y = 0; y < H; y++) {
    if (rowUnk[y] > 0 && rowUnk[y] < bestCount) {
      bestCount = rowUnk[y];
      best = rowFirst[y]!;
    }
  }
  for (let x = 0; x < W; x++) {
    if (colUnk[x] > 0 && colUnk[x] < bestCount) {
      bestCount = colUnk[x];
      best = colFirst[x]!;
    }
  }
  return best;
}

function countUnknown(grid: Int8Array): number {
  let n = 0;
  for (const c of grid) if (c === UNKNOWN) n++;
  return n;
}

// Probing budgets (work-counted, never the clock).
const PROBE_TRIAL_CAP = 60000; // trial propagations per puzzle, at most
const PROBE_WORK_CAP = 300000; // line solves inside probing per puzzle, at most
const PROBE_MIN_SET = 5; // stop probing when a pass sets fewer cells than this
const DFS_NODE_CAP = 3000; // search nodes per puzzle, at most
const DFS_WORK_CAP = 60000; // line solves inside search per puzzle, at most

/**
 * Probing on `grid` (changed in place): line solving, then each unknown cell
 * tried filled and empty. A value that contradicts is ruled out (the other
 * value's whole propagated grid is taken); the cells both trials agree on
 * are set. Passes repeat while they keep moving cells.
 */
function probe(puzzle: Puzzle, grid: Int8Array, ctx: Ctx): Status {
  const { width: W } = puzzle;
  const workStart = ctx.work;
  let trials = 0;

  // Trial one unknown cell both ways. 'solved' / 'contradiction' end the
  // puzzle; anything else leaves the grid no worse than it was. A cell the
  // grid already determined is skipped: its value is forced, so the opposite
  // trial could only waste work.
  const probeOne = (cell: number): Status => {
    if (grid[cell] !== UNKNOWN) return 'stuck';
    const y = Math.floor(cell / W);
    const x = cell % W;
    const ga = grid.slice();
    ga[cell] = FILLED;
    trials++;
    const sa = propagate(puzzle, ga, ctx, y, x);
    if (sa === 'solved') {
      grid.set(ga);
      return 'solved';
    }
    const gb = grid.slice();
    gb[cell] = EMPTY;
    trials++;
    const sb = propagate(puzzle, gb, ctx, y, x);
    if (sb === 'solved') {
      grid.set(gb);
      return 'solved';
    }
    if (sa === 'contradiction' && sb === 'contradiction') return 'contradiction';
    if (sa === 'contradiction') {
      grid.set(gb);
    } else if (sb === 'contradiction') {
      grid.set(ga);
    } else {
      // Both trials consistent: set the cells they agree on, then propagate.
      let changed = false;
      for (let i = 0; i < grid.length; i++) {
        if (grid[i] === UNKNOWN && ga[i] !== UNKNOWN && ga[i] === gb[i]) {
          grid[i] = ga[i]!;
          changed = true;
        }
      }
      if (changed) {
        const r = propagate(puzzle, grid, ctx, -1, -1);
        if (r !== 'stuck') return r;
      }
    }
    return 'stuck';
  };

  // On a puzzle where line solving left almost everything unknown, first
  // trial a strided subset of the unknown cells spread over the whole
  // grid. Probing only pays when it cascades; a subset that sets almost
  // nothing means the full passes would burn seconds for nothing, so the
  // probe stops here. A cascading puzzle sets plenty of cells even in the
  // subset, and the full passes then run as usual.
  if (countUnknown(grid) > 3000) {
    const cells: number[] = [];
    for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) cells.push(i);
    const before = countUnknown(grid);
    for (let k = 0; k < cells.length; k += 4) {
      if (trials >= PROBE_TRIAL_CAP) return 'stuck';
      const r = probeOne(cells[k]!);
      if (r !== 'stuck') return r;
    }
    if (before - countUnknown(grid) < 10) return 'stuck';
  }

  for (let pass = 0; pass < 100; pass++) {
    if (ctx.work - workStart >= PROBE_WORK_CAP) return 'stuck';
    const before = countUnknown(grid);
    for (let cell = 0; cell < grid.length; cell++) {
      if (grid[cell] !== UNKNOWN) continue;
      if (trials >= PROBE_TRIAL_CAP) return 'stuck';
      const r = probeOne(cell);
      if (r !== 'stuck') return r;
    }
    const set = before - countUnknown(grid);
    if (set < PROBE_MIN_SET) return 'stuck';
    if (countUnknown(grid) === 0) return verifyPuzzle(puzzle, grid) ? 'solved' : 'contradiction';
  }
  return 'stuck';
}

/** Depth-first search over line solving, branching on the most constrained line's first unknown cell. */
function dfs(
  puzzle: Puzzle,
  grid: Int8Array,
  ctx: Ctx,
  nodes: { n: number },
  workStart: number,
  seedCell: number,
  nodeCap: number,
  workCap: number,
): Int8Array | null {
  if (nodes.n >= nodeCap || ctx.work - workStart >= workCap) return null;
  nodes.n++;
  const { width: W } = puzzle;
  // The grid arrives at a fixed point except for the one cell just set, so
  // propagation restarts from that cell's row and column only.
  const seedRow = seedCell < 0 ? -1 : Math.floor(seedCell / W);
  const seedCol = seedCell < 0 ? -1 : seedCell % W;
  const st = propagate(puzzle, grid, ctx, seedRow, seedCol);
  if (st === 'contradiction') return null;
  if (st === 'solved') return grid;
  const cell = branchCell(puzzle, grid);
  if (cell < 0) return null;
  for (const v of [FILLED, EMPTY]) {
    const g = grid.slice();
    g[cell] = v;
    const r = dfs(puzzle, g, ctx, nodes, workStart, cell, nodeCap, workCap);
    if (r) return r;
    if (nodes.n >= nodeCap || ctx.work - workStart >= workCap) return null;
  }
  return null;
}

/** Solve one puzzle: line solving, then probing, then bounded search. */
function solvePuzzle(puzzle: Puzzle): { grid: Int8Array; solved: boolean } {
  const { width: W, height: H } = puzzle;
  const ctx = makeCtx(puzzle);
  const grid = new Int8Array(W * H);
  const first = propagate(puzzle, grid, ctx, -1, -1);
  if (first === 'solved') return { grid, solved: true };
  if (first === 'contradiction') return { grid, solved: false };
  const probed = probe(puzzle, grid, ctx);
  if (probed === 'solved') return { grid, solved: true };
  if (probed === 'contradiction') return { grid, solved: false };
  // Search is only a finisher: a puzzle still holding over a thousand
  // unknown cells after probing has a search tree far beyond any budget,
  // so it gets a small token search and is answered partial; a nearly
  // finished puzzle gets the full one.
  const remaining = countUnknown(grid);
  const nodeCap = remaining > 1000 ? 300 : DFS_NODE_CAP;
  const workCap = remaining > 1000 ? 5000 : DFS_WORK_CAP;
  const nodes = { n: 0 };
  const workStart = ctx.work;
  const found = dfs(puzzle, grid, ctx, nodes, workStart, -1, nodeCap, workCap);
  if (found) return { grid: found, solved: true };
  return { grid, solved: false };
}

function gridText(puzzle: Puzzle, grid: Int8Array): string {
  const { width: W, height: H } = puzzle;
  const out: string[] = [];
  for (let y = 0; y < H; y++) {
    let row = '';
    for (let x = 0; x < W; x++) row += grid[y * W + x] === FILLED ? '#' : '.';
    out.push(row);
  }
  return out.join('\n') + '\n';
}

const INPUT = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

for (const id of readdirSync(INPUT).sort()) {
  const puzzle = parsePuzzle(readFileSync(join(INPUT, id, 'puzzle.txt'), 'utf8'));
  const { grid } = solvePuzzle(puzzle);
  mkdirSync(join(OUTPUT, id), { recursive: true });
  writeFileSync(join(OUTPUT, id, 'solution.txt'), gridText(puzzle, grid));
}
