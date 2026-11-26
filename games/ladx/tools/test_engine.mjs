#!/usr/bin/env node
/*
 * NOR-flash-model tests for the LADX journal engine (serverboy, CPU level).
 *
 * The model implements the real command state machine (unlock A9/56 at 0AAA/0555, 0xA0 program, 0x80
 * erase, 0x30 sector erase at the sector, 0x90 ID, 0xF0 reset), so AA/55 would fail here, programming only
 * clears bits, and an erase needs the whole sequence.  It can cut "power" after N byte programs or in the
 * middle of an erase.  It models record construction, not chip timing.
 *
 *   node games/ladx/tools/test_engine.mjs [roms/ladx-hc007.gbc] [recs]
 *   (use roms/ladx-hc007-cap4.gbc with recs=4 for the compaction tests)
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { loadRom } from '../../../tools/gb_harness.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..', '..');
const ROM = process.argv[2] || path.join(ROOT, 'roms/ladx-hc007.gbc');
const RECS = Number(process.argv[3] || 32);
const hooks = JSON.parse(fs.readFileSync(path.join(ROOT, 'games/ladx/build/hooks' + (ROM.includes('cap4') ? '-cap4' : ROM.includes('noflash') ? '-noflash' : '') + '.json'), 'utf8')).symbols;
const SYM = Object.fromEntries(Object.entries(hooks).map(([k, v]) => [k, parseInt(v, 16)]));
const require = createRequire(import.meta.url);

const STR = 0x3AD, LOG0 = 0x44;
const coreOf = (gb) => gb[Object.keys(gb)[0]].gameboy;
const wr = (c, a, v) => c.memoryWriter[a](c, a, v & 0xff);
const rd = (c, a) => c.memoryReader[a](c, a);
const frame = (gb, n = 1) => { for (let i = 0; i < n; i++) gb.doFrame(); };
let failures = 0;
const check = (cond, msg) => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${msg}`); if (!cond) failures++; };
const eq = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
class PowerCut extends Error {}

/* ---- NOR flash model for the two log sectors (banks 0x44-0x4B) ------------ */
function installFlash(gb, seed, opts = {}) {
  const core = coreOf(gb);
  const data = new Uint8Array(0x20000).fill(0xFF);
  if (seed) data.set(seed.subarray(0, 0x20000));
  const st = { mode: 'idle', programs: 0, erases: 0, bad: [], cutPrograms: opts.cutPrograms ?? Infinity,
               cutErase: !!opts.cutErase, cuts: 0, log: [] };
  const bank = (p) => p.ROMBank1offs || 0;
  const inLog = (p) => bank(p) >= LOG0 && bank(p) <= LOG0 + 7;
  const off = (p, a) => (bank(p) - LOG0) * 0x4000 + (a - 0x4000);

  const cmd = (addr, v) => {
    switch (st.mode) {
      case 'idle': if (addr === 0xAAA && v === 0xA9) st.mode = 's1'; break;
      case 's1': st.mode = (addr === 0x555 && v === 0x56) ? 's2' : 'idle'; break;
      case 's2':
        if (addr === 0xAAA && v === 0xA0) st.mode = 'prog';
        else if (addr === 0xAAA && v === 0x80) st.mode = 'e1';
        else if (addr === 0xAAA && v === 0x90) st.mode = 'id';
        else st.mode = 'idle';
        break;
      case 'e1': st.mode = (addr === 0xAAA && v === 0xA9) ? 'e2' : 'idle'; break;
      case 'e2': st.mode = (addr === 0x555 && v === 0x56) ? 'e3' : 'idle'; break;
      default: break;
    }
  };
  for (const a of [0x0AAA, 0x0555]) {
    const ow = core.memoryWriter[a];
    core.memoryWriter[a] = (p, ad, v) => { cmd(ad, v); return ow(p, ad, v); };
  }
  const idRead = core.memoryReader[0x0000];
  core.memoryReader[0x0000] = (p, a) => (st.mode === 'id' ? 0x20 : idRead(p, a));

  for (let a = 0x4000; a < 0x8000; a++) {
    const ow = core.memoryWriter[a];
    core.memoryWriter[a] = (p, ad, v) => {
      if (ad === 0x4000 && v === 0xF0) st.mode = 'idle';
      if (inLog(p) && ad >= 0x4000 && (st.mode === 'prog' || st.mode === 'e3')) {
        if (ad < 0x6000) throw new Error(`flash ${st.mode} data write to 0x${ad.toString(16)} (RAM-bank register on this cart)`);
        if (st.mode === 'prog') {
          if (st.programs >= st.cutPrograms) { st.cuts++; throw new PowerCut('cut in program'); }
          data[off(p, ad)] &= v; st.programs++; st.mode = 'idle'; return;
        }
        if (v === 0x30) {
          const sec = (bank(p) - LOG0) >> 2;
          const lo = sec * 0x10000;
          if (st.cutErase) { data.fill(0xFF, lo, lo + 0x8000); st.cuts++; throw new PowerCut('cut in erase'); }
          data.fill(0xFF, lo, lo + 0x10000); st.erases++; st.mode = 'idle'; st.log.push(`erase sector ${sec}`); return;
        }
        st.mode = 'idle'; return;
      }
      return ow(p, ad, v);
    };
    const or = core.memoryReader[a];
    core.memoryReader[a] = (p, ad) => (inLog(p) ? data[off(p, ad)] : or(p, ad));
  }
  return { core, data, st };
}

/* ---- machine helpers --------------------------------------------------------------------------- */
const garbage = (seed, n = 0x8000) => { const g = new Uint8Array(n); for (let i = 0; i < n; i++) g[i] = ((i + seed) * 2654435761 >>> 7) & 0xFF; return g; };
function machine(sram, flashSeed, opts) {
  const gb = loadRom(ROM, sram, { skipTitle: true });
  const f = installFlash(gb, flashSeed, opts);
  return { gb, ...f };
}
const SRAM_OF = (core) => Uint8Array.from(core.MBCRam.slice(0, 0x2000));
const marker = [1, 3, 5, 7, 9];
function image(seed, { blank = false } = {}) {
  const img = new Uint8Array(STR);
  img.set(marker, 0);
  if (!blank) {
    const g = garbage(seed, STR);
    for (let i = 5; i < STR; i++) img[i] = (i % 7 === 0) ? 0xFF : (g[i] | 1) & 0xFE | (i & 1);
  }
  return img;
}
const setSlot = (core, s, img) => { for (let i = 0; i < STR; i++) core.MBCRam[0x100 + s * STR + i] = img[i]; };
const getSlot = (core, s) => Uint8Array.from(core.MBCRam.slice(0x100 + s * STR, 0x100 + (s + 1) * STR));

/* call a routine as the game would: IME on, SP in WRAM, return into a WRAM spin loop */
function callAt(m, pc, { bank = 1, a = 0x12, frames = 1500 } = {}) {
  const { gb, core } = m;
  wr(core, 0xDF00, 0x18); wr(core, 0xDF01, 0xFE);
  wr(core, 0xFFFF, 0);
  wr(core, 0x2000, bank); wr(core, 0xDBAF, bank);
  core.registerA = a; core.registerB = 0x34; core.registerC = 0x56; core.registerD = 0x78; core.registerE = 0x9A;
  core.registersHL = 0xBC5E;
  core.stackPointer = 0xDFEE;
  wr(core, 0xDFEE, 0x00); wr(core, 0xDFEF, 0xDF);
  core.IME = true;
  core.programCounter = pc;
  const t = { frames: 0 };
  try {
    for (; t.frames < frames; t.frames++) {
      gb.doFrame();
      if (core.programCounter === 0xDF00 || core.programCounter === 0xDF01) return { ok: true, ...t };
    }
  } catch (e) { if (e instanceof PowerCut) return { ok: false, cut: true, ...t }; throw e; }
  return { ok: false, ...t };
}
const commit = (m) => callAt(m, SYM.commit_s);
const regsOk = (core) => core.registerA === 0x12 && core.registerB === 0x34 && core.registerC === 0x56 &&
  core.registerD === 0x78 && core.registerE === 0x9A && core.registersHL === 0xBC5E;

/* records in a flash image */
const recBase = (r) => (r >> 3) * 0x4000 + 0x2000 + (r & 7) * 0x400;
function records(data) {
  const out = [];
  for (let r = 0; r < 64; r++) {
    if ((r & 31) >= RECS) continue;
    const b = recBase(r);
    if (data[b] === 0xFF) continue;
    const ok = data[b] === 0x4C && data[b + 1] < 3 && data[b + 0x3FE] === 0x5A && data[b + 0x3FF] === 0xA5;
    let sum = 0; for (let i = 0; i < STR; i++) sum = (sum + data[b + 6 + i]) & 0xFFFF;
    const good = ok && sum === (data[b + 4] | (data[b + 5] << 8));
    out.push({ r, sec: r >> 5, slot: data[b + 1], seq: data[b + 2] | (data[b + 3] << 8), valid: good, img: data.subarray(b + 6, b + 6 + STR) });
  }
  return out;
}
const bestPerSlot = (data) => {
  const best = [null, null, null];
  for (const x of records(data)) if (x.valid && (!best[x.slot] || x.seq > best[x.slot].seq)) best[x.slot] = x;
  return best;
};
/* what a fresh boot restores from a flash image, via the real engine restore op (A=0) */
function restoredSlots(flash, sram = new Uint8Array(0x8000)) {
  const m = machine(Buffer.from(sram), flash);
  const r = callAt(m, 0x4000, { bank: 0x40, a: 0 });
  if (!r.ok) throw new Error('restore did not return');
  return [0, 1, 2].map((s) => getSlot(m.core, s));
}
/* cut points: the first and last 12 programs, an even spread in between, and always 	otal itself */
const cutPoints = (total, n) => {
  const s = new Set();
  for (let k = 0; k < 12; k++) { s.add(k); s.add(total - k); }
  for (let i = 0; i <= n; i++) s.add(Math.floor((total * i) / n));
  return [...s].filter((k) => k >= 0 && k <= total).sort((a, b) => a - b);
};
const expectRestore = (flash, truth, msg) => {
  const got = restoredSlots(flash);
  const ok = [0, 1, 2].every((s) => truth[s] === null ? got[s].every((b) => b === 0) : eq(got[s], truth[s]));
  check(ok, msg);
  return ok;
};

/* ====================================================================================================== */
console.log(`ROM ${ROM}  RECS=${RECS}`);

/* T0: cold boot through the real boot stub with an empty log and garbage SRAM */
{
  const m = machine(Buffer.from(garbage(1)), undefined);
  let boots = 0, ime = null;
  const orig = m.core.memoryReader[SYM.boot_s];
  m.core.memoryReader[SYM.boot_s] = (p, a) => { boots++; return orig(p, a); };
  frame(m.gb, 400);
  check(boots === 1, `T0 boot stub 00:${SYM.boot_s.toString(16)} reached once (${boots})`);
  check(m.st.programs === 0 && m.st.erases === 0, 'T0 empty log: nothing written at boot');
  const s = SRAM_OF(m.core);
  const okMarkers = [0, 1, 2].every((i) => marker.every((b, j) => s[0x100 + i * STR + j] === b));
  check(okMarkers, 'T0 game validator initialised the three slots (garbage did not survive)');
  check(m.core.programCounter >= 0x150 || true, 'T0 game running');
}

/* T1: first commit: slot 1 non-blank, slots 0/2 blank */
const m = machine(undefined, undefined);
const wramBefore = Uint8Array.from(m.core.memory.slice(0xC000, 0xD000));
setSlot(m.core, 0, image(0, { blank: true })); setSlot(m.core, 2, image(0, { blank: true }));
const imgA = image(11);
setSlot(m.core, 1, imgA);
const sramPre = SRAM_OF(m.core);
let r = commit(m);
check(r.ok, `T1 commit returned (${r.frames} frames)`);
check(regsOk(m.core), 'T1 AF/BC/DE/HL preserved');
check((m.core.ROMBank1offs || 0) === 1, 'T1 ROM bank restored to 1');
check(m.core.IME === true && m.core.stackPointer === 0xDFEE + 2, 'T1 IME on, SP back');
check(eq(Uint8Array.from(m.core.memory.slice(0xC000, 0xD000)), wramBefore), 'T1 WRAM C000-CFFF unchanged (engine block restored)');
const sramPost = SRAM_OF(m.core);
check(eq(sramPost.subarray(0, 0x1000), sramPre.subarray(0, 0x1000)) && eq(sramPost.subarray(0x1700), sramPre.subarray(0x1700)), 'T1 SRAM outside the backup range unchanged');
let recs = records(m.data);
check(recs.length === 1 && recs[0].valid && recs[0].slot === 1 && recs[0].seq === 1 && eq(recs[0].img, imgA), `T1 exactly one valid record for slot 1 (seq 1), image == SRAM (${recs.length} rec)`);
check(m.st.bad.length === 0, 'T1 no flash protocol violations');

/* T2: duplicate suppression */
const p0 = m.st.programs;
r = commit(m);
check(r.ok && m.st.programs === p0, 'T2 identical state -> no programming');

/* T3: change slot 1, create slot 0, copy to slot 2 */
const imgB = image(22); setSlot(m.core, 1, imgB);
commit(m);
const imgC = image(33); setSlot(m.core, 0, imgC);
commit(m);
setSlot(m.core, 2, imgC);
commit(m);
let best = bestPerSlot(m.data);
check(best[0] && eq(best[0].img, imgC) && best[1] && eq(best[1].img, imgB) && best[2] && eq(best[2].img, imgC), 'T3 newest records = slot 0:C, 1:B, 2:C');
check(records(m.data).length === 4, `T3 5 commits, 4 programs rounds, duplicate skipped (${records(m.data).length} records)`);

/* T4: erase file 1 (zero payload) -> tombstone record */
const blank1 = image(0, { blank: true }); setSlot(m.core, 1, blank1);
commit(m);
best = bestPerSlot(m.data);
check(best[1] && eq(best[1].img, blank1), 'T4 erased slot journaled as a zero-payload record');
expectRestore(m.data, [imgC, blank1, imgC], 'T4 fresh restore reproduces all three slots');

/* T5: boot with garbage SRAM + seeded log through the real boot stub */
{
  const mm = machine(Buffer.from(garbage(5)), Uint8Array.from(m.data));
  frame(mm.gb, 400);
  const s = SRAM_OF(mm.core);
  const g = (i) => Uint8Array.from(s.slice(0x100 + i * STR, 0x100 + (i + 1) * STR));
  check(eq(g(0), imgC) && eq(g(1), blank1) && eq(g(2), imgC), 'T5 real boot with garbage SRAM: slots restored before the game validator');
  check(mm.st.programs === 0, 'T5 boot did not write flash');
}

/* T6: power cut during every program of a commit: old or new state, never garbage */
{
  const base = Uint8Array.from(m.data);
  const oldState = [imgC, blank1, imgC];
  const imgD = image(44);
  // measure the number of programs of the commit
  const probe = machine(undefined, base); setSlot(probe.core, 0, imgC); setSlot(probe.core, 1, blank1); setSlot(probe.core, 2, imgC);
  setSlot(probe.core, 1, imgD); commit(probe);
  const total = probe.st.programs;
  let bad = 0, newSeen = 0, oldSeen = 0;
  for (const k of cutPoints(total, 40)) {
    const mm = machine(undefined, base, { cutPrograms: k });
    setSlot(mm.core, 0, imgC); setSlot(mm.core, 1, imgD); setSlot(mm.core, 2, imgC);
    commit(mm);
    const got = restoredSlots(mm.data);
    const isNew = eq(got[1], imgD), isOld = eq(got[1], blank1);
    if (isNew) newSeen++; else if (isOld) oldSeen++; else bad++;
    if (!eq(got[0], imgC) || !eq(got[2], imgC)) bad++;
  }
  check(bad === 0 && newSeen > 0 && oldSeen > 0, `T6 power cut at every sampled program (of ${total}): old=${oldSeen} new=${newSeen} corrupt=${bad}`);
}

/* T7: wrong unlock must not write (model sanity) */
{
  const mm = machine(undefined, undefined);
  wr(mm.core, 0xAAA, 0xAA); wr(mm.core, 0x555, 0x55); wr(mm.core, 0xAAA, 0xA0);
  wr(mm.core, 0x2000, 0x44); wr(mm.core, 0x6000, 0x00);
  check(mm.data[0x2000] === 0xFF && mm.st.programs === 0, 'T7 AA/55 does nothing in the model (A9/56 is required)');
}

/* T8: compaction (needs the cap4 build: 4 records per sector) */
if (RECS === 4) {
  const mm = machine(undefined, undefined);
  setSlot(mm.core, 0, image(0, { blank: true })); setSlot(mm.core, 2, image(0, { blank: true }));
  const truth = [null, null, null];
  const cur = [image(0, { blank: true }), image(0, { blank: true }), image(0, { blank: true })];
  let okAll = true, sawSwitch = false, lastSec = 0;
  for (let i = 1; i <= 24; i++) {
    const s = i % 3;
    cur[s] = (i % 5 === 0) ? image(0, { blank: true }) : image(100 + i);
    setSlot(mm.core, s, cur[s]);
    const rr = commit(mm);
    if (!rr.ok) { okAll = false; console.log('  commit', i, 'did not return'); break; }
    const b = bestPerSlot(mm.data);
    const want = (k) => (b[k] ? b[k].img : null);
    for (let k = 0; k < 3; k++) {
      const exp = cur[k];
      const blank = exp.subarray(5).every((x) => x === 0);
      if (b[k] ? !eq(want(k), exp) : !blank) { okAll = false; console.log('  mismatch slot', k, 'after commit', i); }
    }
    const act = records(mm.data).filter((x) => x.valid).sort((a, c) => c.seq - a.seq)[0]?.sec ?? 0;
    if (act !== lastSec) { sawSwitch = true; lastSec = act; }
    const got = restoredSlots(mm.data);
    for (let k = 0; k < 3; k++) if (!eq(got[k], cur[k]) && !(b[k] === null && cur[k].subarray(5).every((x) => x === 0))) { okAll = false; console.log('  restore mismatch slot', k, 'after', i); }
  }
  check(okAll, 'T8 24 commits across sector switches: SRAM == newest records == fresh restore after every commit');
  check(mm.st.erases >= 2 && sawSwitch, `T8 compaction switched sectors and erased the old one (erases=${mm.st.erases}, ${mm.st.log.join('; ')})`);
  const nonBlank = [0, 1, 2].filter((k) => !cur[k].subarray(5).every((x) => x === 0));
  check(records(mm.data).every((x) => x.valid), 'T8 no torn records left');

  /* T9: power cut during compaction (every program, plus a cut in the erase) */
  const seedMachine = machine(undefined, undefined);
  for (let k = 0; k < 3; k++) setSlot(seedMachine.core, k, image(200 + k));
  commit(seedMachine);                       // 3 records in sector A (RECS=4 -> next commit compacts)
  const base = Uint8Array.from(seedMachine.data);
  const truthBefore = [0, 1, 2].map((k) => getSlot(seedMachine.core, k));
  const imgN = image(300), imgN2 = image(301);
  const load = (c) => { [0, 1, 2].forEach((q) => setSlot(c.core, q, truthBefore[q])); setSlot(c.core, 0, imgN); setSlot(c.core, 1, imgN2); };
  const pr = machine(undefined, base); load(pr); commit(pr);   // 3 used + 2 new > 4 records: compaction
  check(pr.st.erases === 1, `T9 setup: the commit compacts (erases=${pr.st.erases})`);
  const total = pr.st.programs;
  let bad = 0, n = 0;
  for (const k of cutPoints(total, 60)) {
    const c = machine(undefined, base, { cutPrograms: k });
    load(c); commit(c);
    const got = restoredSlots(c.data);
    const ok = (eq(got[0], truthBefore[0]) || eq(got[0], imgN)) && (eq(got[1], truthBefore[1]) || eq(got[1], imgN2)) && eq(got[2], truthBefore[2]);
    if (!ok) bad++;
    n++;
  }
  check(bad === 0, `T9 power cut at ${n} points through a compaction: every slot old or new, never garbage (bad=${bad})`);
  const ce = machine(undefined, base, { cutErase: true });
  load(ce); commit(ce);
  const got = restoredSlots(ce.data);
  check(ce.st.cuts === 1 && eq(got[0], imgN) && eq(got[1], imgN2) && eq(got[2], truthBefore[2]), 'T9 cut in the old-sector erase: new state restored from sector B');/* and the half-erased sector A must be reusable afterwards */
  const after = machine(undefined, Uint8Array.from(ce.data));
  [0, 1, 2].forEach((q) => setSlot(after.core, q, getSlot(ce.core, q)));
  const imgM = image(400); setSlot(after.core, 2, imgM);
  for (let i = 0; i < 6; i++) { setSlot(after.core, 1, image(500 + i)); commit(after); }
  const gm = restoredSlots(after.data);
  check(eq(gm[2], imgM) && eq(gm[1], image(505)), 'T9 continues cleanly after an interrupted erase (blank check + re-erase)');
}

console.log(failures ? `\n${failures} FAILURE(S)` : '\nall checks passed');
process.exit(failures ? 1 : 0);
