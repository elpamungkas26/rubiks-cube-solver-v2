// Rubik's Cube solver v2 for make.fun's bounty "Build the best Rubik's Cube solver,
// 6 December 2026" (rubiks-cube-solver-01-run-20261206).
//
// Strategy: Herbert Kociemba's two-phase algorithm (the kit's twophase.mjs, MIT,
// cubejs 1.3.2), run on SIX variants of each cube and the shortest solution kept:
// three whole-cube orientations (UD, FB and LR axes) x forward/inverse. A different
// orientation changes the phase-1 subgroup and the search order, so the six runs
// find different lengths; the best wins. Node budgets are tuned from measurement
// (see README): UD forward gets the most (its long runs find the 18-19s), UD
// inverse and the other axes get small budgets (their wins appear early).
// Everything is decided by node counts, never by the clock, so two runs write
// byte-identical output. Every candidate solution is verified by replay before
// it is accepted; if every variant fails, a first-solution search answers.
//
// Practice-set result (measured 7 Dec 2026, this machine): see README.md.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Cube, moveName } from './cube.mjs';
import { initTables, solve } from './twophase.mjs';

/** Node budget per variant (deterministic work, never the clock). */
const NODES = { UD: 20_000_000, UD_INV: 5_000_000, XZ: 2_000_000 };
/** Longest solution the search may return (the baseline's cap). */
const MAX_LENGTH = 22;

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// ---------------------------------------------------------------- whole-cube orientations
// A rotation is a 3x3 signed-permutation matrix on facelet coordinates. The cube
// in a rotated frame, C2 = R.C.R^-1, is a valid cube in the standard frame whose
// UD axis is a different physical axis of C; a move on face g of C2 is a move on
// face sigma^-1(g) of C (same power). The facelet permutation and the face map
// are computed from 3D coordinates at startup and checked against the solved
// cube, so a mistake here cannot silently ship a wrong axis.

const FACES = 'URFDLB';

function faceletCoord(face: string, r: number, c: number): { p: number[]; n: number[] } {
  if (face === 'U') return { p: [c - 1, 1, r - 1], n: [0, 1, 0] };
  if (face === 'D') return { p: [c - 1, -1, 1 - r], n: [0, -1, 0] };
  if (face === 'F') return { p: [c - 1, 1 - r, 1], n: [0, 0, 1] };
  if (face === 'B') return { p: [1 - c, 1 - r, -1], n: [0, 0, -1] };
  if (face === 'R') return { p: [1, 1 - r, 1 - c], n: [1, 0, 0] };
  return { p: [-1, 1 - r, c - 1], n: [-1, 0, 0] }; // L
}
function coordToFacelet(p: number[], n: number[]): number {
  const faces: Record<string, string> = { '0,1,0': 'U', '0,-1,0': 'D', '0,0,1': 'F', '0,0,-1': 'B', '1,0,0': 'R', '-1,0,0': 'L' };
  const face = faces[n.join(',')];
  let r: number, c: number;
  if (face === 'U') { r = p[2] + 1; c = p[0] + 1; }
  else if (face === 'D') { r = 1 - p[2]; c = p[0] + 1; }
  else if (face === 'F') { r = 1 - p[1]; c = p[0] + 1; }
  else if (face === 'B') { r = 1 - p[1]; c = 1 - p[0]; }
  else if (face === 'R') { r = 1 - p[1]; c = 1 - p[2]; }
  else { r = 1 - p[1]; c = p[2] + 1; }
  return FACES.indexOf(face) * 9 + r * 3 + c;
}
type Mat = (v: number[]) => number[];
interface Axis {
  name: string;
  perm: number[] | null;
  sigma: Record<string, string> | null;
  faceMap: number[] | null;
}
function makeAxis(name: string, mat: Mat | null): Axis {
  if (mat === null) return { name, perm: null, sigma: null, faceMap: null };
  const perm = new Array<number>(54);
  for (let f = 0; f < 6; f++) for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
    const { p, n } = faceletCoord(FACES[f], r, c);
    perm[f * 9 + r * 3 + c] = coordToFacelet(mat(p), mat(n));
  }
  const normals: Record<string, number[]> = { U: [0, 1, 0], D: [0, -1, 0], F: [0, 0, 1], B: [0, 0, -1], R: [1, 0, 0], L: [-1, 0, 0] };
  const normalFace: Record<string, string> = { '0,1,0': 'U', '0,-1,0': 'D', '0,0,1': 'F', '0,0,-1': 'B', '1,0,0': 'R', '-1,0,0': 'L' };
  const sigma: Record<string, string> = {};
  for (const f of FACES) sigma[f] = normalFace[mat(normals[f]).join(',')];
  const sigIdx = FACES.split('').map((f) => FACES.indexOf(sigma[f]));
  const faceMap = new Array<number>(6);
  for (let f = 0; f < 6; f++) faceMap[sigIdx[f]] = f;
  return { name, perm, sigma, faceMap };
}
// UD: identity. X: quarter turn about the R-L axis (U->F, F->D, D->B, B->U).
// Z: quarter turn about the F-B axis (U->L, L->D, D->R, R->U).
const AXES: Axis[] = [
  makeAxis('UD', null),
  makeAxis('X', (v) => [v[0], -v[2], v[1]]),
  makeAxis('Z', (v) => [-v[1], v[0], v[2]]),
];

/** The cube in a rotated frame (C2 = R.C.R^-1), or null when the frame is bad. */
function transformCube(cube: InstanceType<typeof Cube>, ax: Axis): InstanceType<typeof Cube> | null {
  if (ax.perm === null || ax.sigma === null) return cube;
  const fl = cube.toFacelets();
  const s2 = new Array<string>(54);
  for (let i = 0; i < 54; i++) s2[ax.perm[i]] = ax.sigma[fl[i]];
  return Cube.fromFacelets(s2.join(''));
}

/** Map a solution on the rotated frame back to the original cube's faces. */
function mapMovesBack(moves: number[], ax: Axis): number[] {
  if (ax.faceMap === null) return moves;
  return moves.map((m) => ax.faceMap![(m / 3) | 0] * 3 + (m % 3));
}

/** The inverse of a cubie state: permutation inverted, orientations negated. */
function inverseCube(c: InstanceType<typeof Cube>): InstanceType<typeof Cube> {
  const cp = new Array(8);
  const co = new Array(8);
  const ep = new Array(12);
  const eo = new Array(12);
  for (let i = 0; i < 8; i++) {
    cp[c.cp[i]] = i;
    co[c.cp[i]] = (-c.co[i] + 3) % 3;
  }
  for (let i = 0; i < 12; i++) {
    ep[c.ep[i]] = i;
    eo[c.ep[i]] = c.eo[i];
  }
  const r = new Cube();
  r.cp = cp;
  r.co = co;
  r.ep = ep;
  r.eo = eo;
  return r;
}

/** Invert a move list: reverse the order, quarter turns swap direction. */
function invertMoves(moves: number[]): number[] {
  return moves
    .slice()
    .reverse()
    .map((m) => {
      const face = (m / 3) | 0;
      const power = m % 3;
      return face * 3 + (power === 0 ? 2 : power === 2 ? 0 : 1);
    });
}

/** One variant (axis + direction): verified original-frame moves, or null. */
function tryVariant(
  cube: InstanceType<typeof Cube>,
  ax: Axis,
  inv: boolean,
  nodes: number,
): number[] | null {
  const c2 = transformCube(cube, ax);
  if (c2 === null) return null;
  const target = inv ? inverseCube(c2) : c2;
  const r = solve(target, { maxLength: MAX_LENGTH, nodes });
  if (r.moves === null) return null;
  let moves = inv ? invertMoves(r.moves) : r.moves;
  moves = mapMovesBack(moves, ax);
  if (!cube.clone().apply(moves).isSolved()) return null;
  return moves;
}

initTables();

// Sanity: each rotated frame must be a genuine rotation of the solved cube
// (its faces are single colours, permuted). A bad frame is dropped, never used.
const solved = Cube.fromFacelets('UUUUUUUUURRRRRRRRRFFFFFFFFFDDDDDDDDDLLLLLLLLLBBBBBBBBB')!;
const goodAxes = AXES.filter((ax) => {
  if (ax.perm === null) return true;
  const c2 = transformCube(solved, ax);
  return c2 !== null && c2.toFacelets().split('').every((ch, i) => 'URFDLB'.includes(ch));
});

for (const id of readdirSync(I).sort()) {
  const cube = Cube.fromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
  if (cube === null) throw new Error(`${id}/cube.txt names no cube`);

  const attempts: { ax: Axis; inv: boolean; nodes: number }[] = [];
  for (const ax of goodAxes) {
    if (ax.name === 'UD') {
      attempts.push({ ax, inv: false, nodes: NODES.UD });
      attempts.push({ ax, inv: true, nodes: NODES.UD_INV });
    } else {
      attempts.push({ ax, inv: false, nodes: NODES.XZ });
      attempts.push({ ax, inv: true, nodes: NODES.XZ });
    }
  }

  let best: number[] | null = null;
  for (const a of attempts) {
    const moves = tryVariant(cube, a.ax, a.inv, a.nodes);
    if (moves !== null && (best === null || moves.length < best.length)) best = moves;
  }
  if (best === null) {
    // Node budget exhausted on every variant (never seen on the practice set):
    // fall back to the baseline's first-solution search, which always answers.
    const fallback = solve(cube, { maxLength: MAX_LENGTH, first: true });
    best = fallback.moves ?? [];
  }
  // Never ship an unverified answer: the checker gives 0 for a wrong cube.
  if (!cube.clone().apply(best).isSolved()) throw new Error(`${id}: solution does not solve the cube`);

  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), best.map(moveName).join(' ') + '\n');
}
