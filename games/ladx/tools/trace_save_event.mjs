#!/usr/bin/env node
/*
 * Gearboy trace of a natural LADX save (game-over menu -> SAVE & QUIT).
 *   node games/ladx/tools/trace_save_event.mjs <rom> <ingame.state> <out-prefix>
 * Needs an in-game save-state (see notes.md "Route").  Forces gameplay type 6
 * (the game's own death/pause "RETURN TO GAME / SAVE & QUIT" screen), moves
 * the cursor to SAVE & QUIT, presses A, and records:
 *   - SaveGame entry (01:5E1E): SP, return address, WRAM slot index DBA6
 *   - SRAM (bank 0) before and after, WRAM D800-DFFF before the save
 * Output: <prefix>-sram-before.bin / -sram-after.bin / -wram.bin / -report.json
 */
import fs from 'node:fs';
import { open } from './gb_mcp.mjs';

const [rom, state, prefix] = process.argv.slice(2);
const g = await open(rom);
await g.call('load_state_file', { file_path: state });
await g.call('write_memory', { area: 6, offset: '0x1B95', bytes: '06 00' });
await g.step(120);

const sramBefore = await g.mem(3, 0, 0x2000);
fs.writeFileSync(`${prefix}-sram-before.bin`, Buffer.from(sramBefore));

await g.call('set_breakpoint', { address: '0x5E1E', execute: true });
await g.call('set_breakpoint', { address: '0x5EA1', execute: true }); // RET of SaveGame
await g.press('down', 4, 20);
const wram = [];
for (let o = 0; o < 0x2000; o += 0x400) wram.push(...await g.mem(6, o, 0x400));
fs.writeFileSync(`${prefix}-wram.bin`, Buffer.from(wram));
await g.call('controller_button', { player: 1, button: 'a', action: 'press' });
const report = { hits: [] };
for (let f = 0; f < 200; f++) {
  await g.call('debug_step_frame', { frames: 1, mode: 'sync' });
  for (let k = 0; k < 10; k++) {
    const st = await g.call('debug_get_status');
    if (!st.at_breakpoint) break;
    const r = await g.regs();
    const stack = await g.mem(6, (r.SP - 0xC000) & 0x1FFF, 4);
    const ctx = {
      frame: f, PC: r.PC.toString(16), bank: r.bank, SP: r.SP.toString(16),
      stack: stack.map((x) => x.toString(16).padStart(2, '0')).join(' '),
      slotDBA6: (await g.mem(6, 0x1BA6, 1))[0], DBAF: (await g.mem(6, 0x1BAF, 1))[0],
    };
    report.hits.push(ctx);
    console.log(JSON.stringify(ctx));
    if (r.PC === 0x5E1E) await g.call('controller_button', { player: 1, button: 'a', action: 'release' });
    await g.call('debug_continue');
  }
  if (report.hits.length >= 2 && f > 5) break;
}
await g.step(30);
const sramAfter = await g.mem(3, 0, 0x2000);
fs.writeFileSync(`${prefix}-sram-after.bin`, Buffer.from(sramAfter));
let diffs = 0, lo = 1e9, hi = -1;
for (let i = 0; i < 0x2000; i++) if (sramBefore[i] !== sramAfter[i]) { diffs++; lo = Math.min(lo, i); hi = Math.max(hi, i); }
report.sramDiff = { bytes: diffs, lo: lo + 0xA000, hi: hi + 0xA000 };
console.log('sram diff', JSON.stringify(report.sramDiff));
fs.writeFileSync(`${prefix}-report.json`, JSON.stringify(report, null, 2));
await g.shot(`${prefix}-after.png`);
g.close();
