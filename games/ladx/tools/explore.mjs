#!/usr/bin/env node
/*
 * Exploration helper: run a script and print game-state bytes periodically.
 *   node games/ladx/tools/explore.mjs <rom> "<script>" [--shot out.png] [--every N]
 * Script steps as in tools/sram_trace.mjs (wait:N, tap:KEY:N, hold:K1,K2:N).
 * Prints: frame, DB95 (gameplay type), DB96 (subtype), FF40 (LCDC), PC-ish.
 */
import fs from 'node:fs';
import { loadRom, readMem, holdKey, tapKey, savePng } from '../../../tools/gb_harness.mjs';

const args = process.argv.slice(2);
const rom = args[0];
const script = args[1];
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const every = Number(opt('--every', 100));
const shot = opt('--shot', null);
const sramIn = opt('--sram', null);
const dump = opt('--dump-sram', null);

const gb = loadRom(rom, sramIn ? fs.readFileSync(sramIn) : undefined, { skipTitle: true });
let frame = 0;
const st = () => {
  const m = readMem(gb, 0xDB95, 2);
  const l = readMem(gb, 0xFF40, 1)[0];
  const h = readMem(gb, 0xFF98, 2);
  const j = readMem(gb, 0xFFCB, 2);
  return `f=${frame} type=${m[0].toString(16)} sub=${m[1].toString(16)} lcdc=${l.toString(16)} linkXY=${h[0]},${h[1]} joy=${j[0].toString(16)},${j[1].toString(16)}`;
};
const step = (n) => { for (let i = 0; i < n; i++) { gb.doFrame(); frame++; if (frame % every === 0) console.log(st()); } };
for (const s of script.split(';').filter(Boolean)) {
  const [op, a, b] = s.split(':');
  if (op === 'wait') step(Number(a));
  else if (op === 'tap') { holdKey(gb, [a], 2); frame += 3; step(Number(b)); }
  else if (op === 'hold') {
    for (let i = 0; i < Number(b); i++) { holdKey(gb, a.split(','), 1); frame += 2; }
  }
}
console.log('final', st());
if (shot) {
  const px = gb.getScreen ? gb.getScreen() : null;
  if (px) savePng(px, shot);
}
if (dump) {
  const c = gb[Object.keys(gb)[0]];
  console.log('(dump-sram not implemented in explore)');
}
