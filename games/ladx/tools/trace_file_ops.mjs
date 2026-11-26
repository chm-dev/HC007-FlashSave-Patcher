#!/usr/bin/env node
/*
 * Gearboy: drive SAVE&QUIT -> file select -> create file 2 and record which
 * hook sites (execute breakpoints) fire, with IME/SP/DBAF/FF70 at each hit.
 *   node games/ladx/tools/trace_file_ops.mjs <rom> <ingame.state> <out-prefix> [extra-script]
 * extra-script: comma list of steps: down,up,a,b,start,wait<N>,shot<name>,state<name>
 */
import { open } from './gb_mcp.mjs';

const [rom, state, prefix, extra] = process.argv.slice(2);
const g = await open(rom);
const SITES = { '40FC': 'SaveGame call #1', '42F5': 'SaveGame call #2', '432F': 'SaveGame call #3',
  '4B29': 'create-file tail', '4EA6': 'erase-file tail', '523D': 'copy-file tail', '4E43': 'JP4558 (no SRAM write?)',
  '5E1E': 'SaveGame entry' };
for (const a of Object.keys(SITES)) await g.call('set_breakpoint', { address: '0x' + a, execute: true });

const hits = [];
async function drain(frames) {
  for (let f = 0; f < frames; f++) {
    await g.call('debug_step_frame', { frames: 1, mode: 'sync' });
    for (let k = 0; k < 10; k++) {
      const st = await g.call('debug_get_status');
      if (!st.at_breakpoint) break;
      const r = await g.regs();
      const key = r.PC.toString(16).toUpperCase();
      if (r.bank !== '01' && r.bank !== '1') { await g.call('debug_continue'); continue; } // other bank, same CPU address
      const h = {
        pc: key, bank: r.bank, what: SITES[key], SP: r.SP.toString(16),
        IME: r.raw.IME, DBAF: (await g.mem(6, 0x1BAF, 1))[0], slotDBA6: (await g.mem(6, 0x1BA6, 1))[0],
        FF70: (await g.mem(8, 0x70, 1))[0],
      };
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

if (process.env.LOAD_ONLY && state) {
  // resume from a file-select save-state; breakpoints stay armed
  await g.call('load_state_file', { file_path: state });
} else if (state && state !== '-') {
  await g.call('load_state_file', { file_path: state });
  await g.call('write_memory', { area: 6, offset: '0x1B95', bytes: '06 00' });
  await drain(120);
  await press('down', 20);
  await press('a', 100);
  await drain(1200);          // intro after the soft reset
  await press('start', 200);
  await press('start', 200);
}
await g.shot(`${prefix}-fs0.png`);
for (const step of (extra || '').split(',').filter(Boolean)) {
  if (step.startsWith('wait')) await drain(Number(step.slice(4)));
  else if (step.startsWith('shot')) await g.shot(`${prefix}-${step.slice(4)}.png`);
  else if (step.startsWith('state')) await g.call('save_state_file', { file_path: `${prefix}-${step.slice(5)}.state` });
  else await press(step, 40);
}
console.log('hits total', hits.length);
g.close();
