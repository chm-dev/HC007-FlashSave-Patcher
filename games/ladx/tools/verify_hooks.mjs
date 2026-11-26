#!/usr/bin/env node
/*
 * Gearboy: drive the real game through new-game -> SAVE&QUIT -> soft reset -> file select -> create /
 * erase / copy with the patched ROM and log what the bank-0 stubs see (IME, SP, caller, WRAM bank, ...).
 * For every commit also compare WRAM C000-CFFF and SRAM (outside the engine's backup range) at stub
 * entry vs exit.  Gearboy drops ROM writes, so use the -noflash build (scan/compare/backup/restore all run).
 *
 *   node games/ladx/tools/verify_hooks.mjs <patched.gbc> <out-prefix> [steps]
 * steps (comma list): down,up,left,right,a,b,start,select, wait<N>, shot<name>
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { open } from './gb_mcp.mjs';

const [rom, prefix, extra] = process.argv.slice(2);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const hooks = JSON.parse(fs.readFileSync(path.join(root, 'games/ladx/build/hooks' + (rom.includes('cap4') ? '-cap4' : rom.includes('noflash') ? '-noflash' : '') + '.json'), 'utf8')).symbols;
const stubs = fs.readFileSync(path.join(root, 'games/ladx/build/stubs' + (rom.includes('noflash') ? '-noflash' : '') + '.bin'));
const A = (k) => parseInt(hooks[k], 16);
const EI_AT = 0x91 + stubs.indexOf(0xFB, A('commit_s') - 0x91);       // the EI at the end of commit_s
const BOOT_END = 0x91 + stubs.indexOf(0xC3, A('boot_s') - 0x91 + 20);  // not used, informational

const g = await open(rom);
const watch = { [A('stubA')]: 'stubA (SaveGame+commit)', [A('stubB')]: 'stubB (file-op tail)', [A('boot_s')]: 'boot_s',
                [A('commit_s')]: 'commit_s entry', [EI_AT]: 'commit_s exit (EI)' };
for (const a of Object.keys(watch)) await g.call('set_breakpoint', { address: '0x' + Number(a).toString(16), execute: true });
const hex = (v, n = 4) => v.toString(16).toUpperCase().padStart(n, '0');
const hits = [];
let snapIn = null;
const snap = async () => ({
  wram: await g.mem(6, 0x0000, 0x1000),                      // C000-CFFF (bank-independent half)
  sram: await g.mem(3, 0x0000, 0x2000),
});
const diff = (a, b, skip = []) => { const d = []; for (let i = 0; i < a.length; i++) if (a[i] !== b[i] && !skip.some(([lo, hi]) => i >= lo && i < hi)) d.push(i); return d; };

async function drain(frames) {
  const BLOCK = Number(process.env.BLOCK || 6);
  for (let f = 0; f < frames; f += BLOCK) {
    await g.call('debug_step_frame', { frames: Math.min(BLOCK, frames - f), mode: 'sync' });
    for (let k = 0; k < 10; k++) {
      const st = await g.call('debug_get_status');
      if (!st.at_breakpoint) break;
      const r = await g.regs();
      const what = watch[r.PC];
      if (!what || (r.PC >= 0x4000)) { await g.call('debug_continue'); continue; }
      const sp = r.SP;
      const ret = await g.mem(6, 0, 0).catch(() => null);
      const h = { f, pc: hex(r.PC), what, SP: hex(sp), IME: r.raw.IME, FF70: (await g.mem(8, 0x70, 1))[0], DBAF: (await g.mem(6, 0x1BAF, 1))[0],
                  slot: (await g.mem(6, 0x1BA6, 1))[0] };
      if (r.PC === A('commit_s')) snapIn = await snap();
      if (r.PC === EI_AT && snapIn) {
        const o = await snap();
        h.wramDiff = diff(snapIn.wram, o.wram).length;
        h.sramDiffOutsideBackup = diff(snapIn.sram, o.sram, [[0x1000, 0x1700]]).length;
        h.sramBackupChanged = diff(snapIn.sram, o.sram).filter((i) => i >= 0x1000 && i < 0x1700).length;
        snapIn = null;
      }
      hits.push(h);
      console.log('HIT', JSON.stringify(h));
      await g.call('debug_continue');
    }
  }
}
const press = async (b, wait = 30) => {
  await g.call('controller_button', { player: 1, button: b, action: 'press' });
  await drain(4);
  await g.call('controller_button', { player: 1, button: b, action: 'release' });
  await drain(wait);
};

/* route: boot, new game (creates file 1), play the intro, force the pause/save menu, SAVE & QUIT, soft reset, file select */
await drain(1500);
for (const b of ['start', 'start', 'a', 'a', 'start', 'a', 'a']) await press(b, 30);
await drain(600);
for (let i = 0; i < 14; i++) await press('a', 30);
await g.shot(`${prefix}-ingame.png`);
const ing = await g.mem(6, 0x1B95, 2);
console.log('gameplay type/sub', ing);
await g.call('write_memory', { area: 6, offset: '0x1B95', bytes: '06 00' });
await drain(120);
await press('down', 20);
await press('a', 100);                  // SAVE & QUIT -> SaveGame (40FC) -> soft reset
await drain(1200);
await press('start', 200);
await press('start', 200);
await g.shot(`${prefix}-fs0.png`);

for (const step of (extra || '').split(',').filter(Boolean)) {
  if (step === 'menu') {      // force the pause/save menu, SAVE & QUIT, back to the file select
    await g.call('write_memory', { area: 6, offset: '0x1B95', bytes: '06 00' });
    await drain(120); await press('down', 20); await press('a', 100); await drain(1200);
    await press('start', 200); await press('start', 200);
  }
  else if (step.startsWith('wait')) await drain(Number(step.slice(4)));
  else if (step.startsWith('shot')) await g.shot(`${prefix}-${step.slice(4)}.png`);
  else await press(step, 40);
}
console.log('hits total', hits.length, JSON.stringify(hits.map((h) => h.what + '@' + h.pc)));
g.close();
