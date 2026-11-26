#!/usr/bin/env node
/*
 * Snapshot WRAM (C000-DFFF, mapped banks) at several game phases with Gearboy
 * and report zero-runs that were never written in ANY snapshot (candidates
 * for scratch RAM; weak evidence only, see docs/START_HERE.md).
 *   node games/ladx/tools/wram_snapshots.mjs <rom> <ingame.state> <out.json>
 */
import fs from 'node:fs';
import { open } from './gb_mcp.mjs';

const [rom, state, out] = process.argv.slice(2);
const g = await open(rom);
const snaps = {};
const grab = async (name) => {
  const b = [];
  for (let o = 0; o < 0x2000; o += 0x400) b.push(...await g.mem(6, o, 0x400));
  snaps[name] = b;
};
await g.step(300); await grab('boot');
await g.step(1200); await grab('intro');
await g.press('start', 4, 200); await grab('title-start');
await g.press('start', 4, 200); await grab('file-select');
await g.press('a', 4, 100); await grab('name-entry');
await g.call('load_state_file', { file_path: state });
await g.step(30); await grab('ingame');
await g.call('controller_button', { player: 1, button: 'down', action: 'press' });
await g.step(40);
await g.call('controller_button', { player: 1, button: 'down', action: 'release' });
await g.step(10); await grab('ingame-walk');
await g.call('write_memory', { area: 6, offset: '0x1B95', bytes: '06 00' });
await g.step(120); await grab('gameover-menu');
g.close();

const touched = new Array(0x2000).fill(false);
const names = Object.keys(snaps);
for (let i = 0; i < 0x2000; i++) for (const n of names) if (snaps[n][i] !== 0) { touched[i] = true; break; }
const runs = [];
for (let i = 0; i < 0x2000;) {
  if (!touched[i]) { let j = i; while (j < 0x2000 && !touched[j]) j++; if (j - i >= 32) runs.push([0xC000 + i, 0xC000 + j - 1, j - i]); i = j; } else i++;
}
console.log('snapshots:', names.join(', '));
console.log('never-nonzero runs >= 32 bytes (addr range, len):');
for (const [a, b, n] of runs) console.log(`  ${a.toString(16)}-${b.toString(16)} (${n})`);
fs.writeFileSync(out, JSON.stringify({ names, runs }, null, 1));
