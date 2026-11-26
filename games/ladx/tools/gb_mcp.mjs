/*
 * Tiny Gearboy MCP client (headless) for the LADX case.
 *   import { open } from './gb_mcp.mjs';
 *   const g = await open(romPath);  await g.step(300); await g.press('start');
 *   const png = await g.shot('x.png');  g.close();
 * Gearboy is stricter than serverboy and renders CGB.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

export async function open(rom, extraArgs = []) {
  const exe = path.join(root, 'tools', 'gearboy', 'Gearboy.exe');
  const child = spawn(exe, ['--headless', '--mcp-stdio', '--portable', ...extraArgs, path.resolve(rom)],
    { stdio: ['pipe', 'pipe', 'pipe'] });
  let buf = '', nextId = 1;
  const waiters = new Map();
  child.stdout.on('data', (c) => {
    buf += c.toString('utf8');
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
      if (!line) continue;
      let m; try { m = JSON.parse(line); } catch { continue; }
      if (m.id !== undefined && waiters.has(m.id)) { waiters.get(m.id)(m); waiters.delete(m.id); }
    }
  });
  const rpc = (method, params) => new Promise((res, rej) => {
    const id = nextId++;
    const t = setTimeout(() => rej(new Error(`${method} timeout`)), 300000);
    waiters.set(id, (m) => { clearTimeout(t); res(m.result ?? m.error); });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params: params || {} }) + '\n');
  });
  const call = async (name, a) => {
    const r = await rpc('tools/call', { name, arguments: a || {} });
    const text = r?.content?.filter((c) => c.type === 'text').map((c) => c.text).join('\n');
    if (!text) return r;
    try { return JSON.parse(text); } catch { return text; }
  };
  await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'ladx', version: '1' } });
  await rpc('notifications/initialized', {});
  const g = {
    rpc, call,
    list: async () => (await rpc('tools/list', {})).tools,
    step: async (n) => { while (n > 0) { const k = Math.min(1000, n); await call('debug_step_frame', { frames: k, mode: 'sync' }); n -= k; } },
    press: async (button, frames = 4, wait = 20) => {
      await call('controller_button', { player: 1, button, action: 'press' });
      await g.step(frames);
      await call('controller_button', { player: 1, button, action: 'release' });
      await g.step(wait);
    },
    shot: async (file) => {
      const r = await rpc('tools/call', { name: 'get_screenshot', arguments: {} });
      for (const c of (r?.content || [])) if (c.type === 'image' && c.data) { fs.writeFileSync(file, Buffer.from(c.data, 'base64')); return file; }
      return null;
    },
    /* chord('a','b','start','select', 20): hold keys for N frames then release */
    chord: async (keys, frames) => {
      const cmds = [...keys.map((k) => ({ press: k })), { wait: frames }, ...keys.map((k) => ({ release: k })), { wait: 20 }];
      return call('controller_macro', { commands: cmds });
    },
    mem: async (area, offset, size) => {
      const r = await call('read_memory', { area, offset: '0x' + offset.toString(16), size });
      return r.data.trim().split(/\s+/).map((x) => parseInt(x, 16));
    },
    regs: async () => {
      const c = await call('get_cpu_status');
      const h = (k) => parseInt(c[k], 16);
      return { PC: h('PC'), A: h('A'), HL: h('HL'), SP: h('SP'), BC: h('BC'), DE: h('DE'), bank: c.bank, raw: c };
    },
    /* Run `frames` frames with breakpoints armed; call onHit(regs) at each
     * pause (before resuming).  Returns number of hits. */
    runTraced: async (frames, onHit) => {
      let hits = 0;
      for (let f = 0; f < frames; f++) {
        await call('debug_step_frame', { frames: 1, mode: 'sync' });
        for (let guard = 0; guard < 200000; guard++) {
          const st = await call('debug_get_status');
          if (!st.at_breakpoint) break;
          hits++;
          await onHit(await g.regs());
          await call('debug_continue');
          await call('debug_step_frame', { frames: 1, mode: 'sync' });
        }
      }
      return hits;
    },
    close: () => child.kill(),
  };
  return g;
}
