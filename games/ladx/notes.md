# LADX (Link's Awakening DX, Rev 2) - investigation notes

Status: **hardware-pass** (normal journal build, see section 7).  Sections 1-6 are the pre-build investigation.
All addresses are `bank:CPU` of the ORIGINAL ROM unless marked "patched".

## Inputs

| File (roms/roms-to-patch/LADX/) | Size | SHA-1 |
|---|---|---|
| original `...(Rev 2) (SGB Enhanced) (GB Compatible).gbc` | 1,048,576 | `1C091225688D966928CC74336DBEF2E07D12A47C` |
| their patched `...(patched).gbc` (the ROM that lost saves on the HC007) | 2,097,152 | `1231B271DE025D1585FF61A38AC45EC11B992EC4` |
| `LADX English - Rev2 (batteryless).bps` | 25,429 | `2D54FA4749F8B75AC6EF0C11419B513C56C6E00E` |

**Verified:** `tools/bps_apply.py` applied to the original reproduces the patched
ROM byte-for-byte (SHA-1 `1231B271...`, BPS CRCs ok).  Scratch copies live in the
session scratchpad, not in `roms/`.

Original header: MBC5+RAM+BATTERY (0x147=0x1B), ROM code 5 (1 MiB), RAM code 3
(32 KiB declared), CGB flag 0x80 (CGB-compatible, runs in CGB double speed),
no blank 64 KiB sector, no free 0xFF run in bank 0.

## 1. What the other BPS did

It is a **relocating rebuild, not a minimal hook patch**: 3,375 changed regions,
10,484 BPS ops.  Bank 0 is shifted by +8 after the boot hook (every absolute
CALL/JP/LD rr into bank 0 is re-pointed, so almost every bank changed); bank 1
had NOP padding runs consumed and code compacted (shifts -171/-174/-177...).
Tool: `tools/bps_ops.py` (op structure), `tools/rom_diff.py`, `tools/map_hooks.py`.

Header: 0x148 05->06 (2 MiB), 0x147/0x149/0x143 unchanged, header+global checksums fixed.

### Their layout

| Item | Where |
|---|---|
| Boot hook | patched 00:0177 `LD A,3E; LD (2100),A; CALL 4000`, after `LD SP,DFFF` (orig 00:0174) and before the game's own slot validation (00:01BF -> 01:46AD) |
| Code bank | bank 0x3E (all-zero in the original), `3E:4000` restore, `3E:40B4..41C7` save/erase/program (0x114 bytes) |
| Save stub | patched 01:411E (wrapper 01:410D = `CALL 411E; RET`; 01:4111 = same with NR50 (FF24) muted) |
| Save-hook sites | 3x after SaveGame (`CALL 5E1E` orig 01:40FC, 01:42F5, 01:432F -> patched calls 410D) and 3x before the final `JP 4558` of create-file (orig 01:4B29), erase-file (01:4EA6), copy-file (01:523D) -> patched calls 4111 |
| Flash log | banks 0x44..0x47 (chip 0x110000-0x11FFFF): SRAM bank i (8 KiB) -> flash bank 0x44+i at CPU 0x4000-0x5FFF |
| Restore | at boot, if any of the 3 slot markers (`01 03 05 07 09` at flash `0x4100/44AD/485A`) is valid, copy all 4 SRAM banks back (8 KiB each) |
| WRAM | stub copied to `D400`, flash code to `D000` (0x114 bytes), both in **WRAM bank 2** (FF70=2), stack `DFF0`; vars `C0E1,C0E2,C0E4,C0E5` |
| HRAM | FF8C (ROM bank shadow DBAF), FF8D (IE), FF8E/FF8F (saved SP) -- **FF8E/FF8F are live game variables** (65 refs) |
| Save method | **erase the whole 64 KiB sector, then program 32 KiB byte-by-byte on every save** |

Hook sites are semantically correct (they match the game's own save/create/erase/copy
tails, see section 3).  They do not need to be trusted blindly: each is re-derivable.

### Why it did not persist on the HC007 (most likely: unlock bytes)

- Its erase and program sequences use **`AA/55`** at `0x0AAA/0x0555`
  (`3E:40D3-40E7`, `3E:4166-4172`).  The HC007 needs **`A9/56`** (D0/D1 swapped):
  `docs/FLASH_SAVE_METHOD.md` measured `ID AA: FF FF FF FF` (does not work) and
  `ID A9: 20 00 7D 00`.  With `AA/55` neither erase nor program ever starts, so the
  in-RAM save works while powered and nothing reaches flash.  Marc Robledo's
  clone (`WRAAAA9_64KB`) uses `$A9/$56` for this cart type - the BPS is *not* built
  with that exact type (different unlock, different code layout), so it likely
  came from a rebuild of another bootleg type.  **High confidence, not
  hardware-proven.**
- Secondary risks in its design (not needed to explain the failure): 4 SRAM banks
  copied although bank 0 is the only verified bank (and the game only uses bank 0,
  see section 2); flash data written at CPU 0x4000-0x5FFF (unproven window on
  this cart, see START_HERE); saves in WRAM bank 2 and HRAM FF8E/F that the game
  uses; sector erase on every save (power loss during the 0.8-6 s erase+program
  loses the save); DQ7 polls with 16-bit timeouts only.

## 2. Cart RAM usage (static + dynamic)

**Only SRAM bank 0 is used**, address range `A100-AC06`.

- Every SRAM access goes through helper **`00:27C7`**: `PUSH HL; LD HL,4000; LD (HL),0; LD HL,0000; LD (HL),0A; POP HL; RET`
  = select RAM bank 0 + enable RAM, called before *each byte* access (54 call sites,
  all in bank 1; reproduce with `tools/sram_scan.py <rom>`).
- The helper contains the **only RAM-bank (0x4000-0x5FFF) write in the ROM that is
  code** (scanned `EA nn 40-5F`, `LD HL/DE/BC,4000`+store: all other hits are data).
  Dynamic: Gearboy write breakpoint on 0x4000-0x5FFF hit only `00:27CB` (value 0) across
  file creation.
- RAM-enable: helper only; per-frame `RAM disable` writes also occur (`ram-enable 0`
  from the title screen code), so RAM is normally *off* and enabled per access.
- Consequence: the game **re-selects bank 0 and re-enables RAM before every access**, so
  any leftover mapper state from our flash code (RAM bank 0xF0, RAM disabled) is harmless.
- Photo album / printer: no code selects banks 1-3.  Banks 1-3 are never used, so
  the cart's "only bank 0 verified" limit is not a constraint.
- Init/validate at boot: `01:46AD` calls `01:4797` for slots at `0x0000, 0x03AD, 0x075A`
  (offsets from `A100`).  `4797` checks the 5 marker bytes; if wrong it zeroes
  `0x3A8` payload bytes and rewrites the markers.  The `01:46C6` branch (demo slot
  from table `466A`) is skipped because ROM byte `0x0003` is 0.

## 3. Save format (verified)

```
slot s base = A100 + s*0x3AD          (s = 0,1,2)
  +0x000  5 bytes  marker 01 03 05 07 09           (the only validity check; NO checksum)
  +0x005  936 bytes payload = WRAM D800-DB7F (0x380)
                            + DDDA-DDDE      (5)
                            + DDE0-DDFF      (0x20)
                            + DC0F, DC0C, DC0D (1 each)
```
Total SRAM span `A100-AC06` = 3*941 = 2823 bytes.

- Proven with `tools/check_format.py`: after a natural SAVE & QUIT (Gearboy), slot 0's
  936 payload bytes equal the listed WRAM ranges with **0 mismatches**; the other slots'
  markers are intact.
- **SaveGame = `01:5E1E`** (RET at `01:5EA1`; `5EA2..` is data, so the callee cannot
  be extended).  Slot index = WRAM `DBA6`; table `01:49FB[slot]` gives the payload
  pointer.  Callers: `01:40FC`, `01:42F5`, `01:432F` (each `CD 1E 5E`).
  The caller region `01:4000` is the game-over/pause screen state table (gameplay type
  `DB95 = 6`, states in `DB96`; state 5 = "RETURN TO GAME / SAVE & QUIT" at `01:40AA`;
  `C13F` = cursor; `01:40F9` selects SaveGame).  Return address on the stack at the
  hit was `40FF` (stack `ff 40 43 03`, SP `DFFB`), i.e. the first call site.
- Other SRAM writers (each ends in `JP 4558` = refresh the file-select summary):
  create-file (name entry confirm) tail `01:4B29`, erase-file `01:4EA6` (zeroes 0x3A8),
  copy-file `01:523D` (copies 0x380/0x3AD blocks, stride 0x3AD), a fourth `JP 4558` at
  `01:4E43` writes no SRAM (cancel/other).
- File-select summary reader: `01:454E-4669` (name/hearts from `A454..`, `A801..`, `ABAE..`).
- Empty slot = markers valid + zero payload.  "Delete" = zero payload (erase-file); no
  separate tombstone is needed if the journal stores payloads.

## 4. WRAM / HRAM facts

- ROM-bank shadow: **`DBAF`** (the VBlank ISR restores `LD A,(DBAF); LD (2100),A`).
  All hook sites except boot are in bank 1, so a bank-0 stub can restore bank 1 itself.
- Stack at the SaveGame hit: SP `DFFB` (shallow, WRAM bank 1).  The game's stack is in
  `DFxx`; the ISR (`00:0569`) restores FF70 on exit.
- WRAM banks (CGB): the game selects **banks 2, 3, 5** via immediates (34/13/2 sites) plus
  computed writes in the ISR and a few other routines; banks 4, 6, 7 are never selected by
  an immediate.  Bank 2 is used by `00:0B1B` (palette/attr staging via `290B`) and bank 3 by
  the game-over entry (`01:401F`: DI; copies `DC10..` x0x80 into bank 3 `D000`) - so the BPS's
  "bank 2 scratch" collides with real game data; and on DMG `FF70` does not exist.
- Never-nonzero WRAM0/1 runs over title/file-select/gameplay/game-over snapshots
  (`analysis/wram-zero-runs.json`; weak evidence only): e.g. `C5D4-CE7F` (2220 B),
  `D79C-DAA2`, `C09F-C0FF`.  Not yet proven free over dungeons/levels.
- `FF8E/FF8F` and others in HRAM are used by the game; do not store SP there.

## 5. Free space for our own code (no relocation needed)

- Bank 0: `0x0003-0x003F` (61 zero bytes, unused RST 08-38), `0x0091-0x0100` (112 zero
  bytes), `0x3FED-0x3FFF` (19).  Plenty for 3-byte-hook stubs.
- Bank 0x3E is entirely zero (16 KiB) - a free code bank inside the original image
  (the BPS used it); 0x3F is mostly zeros but holds data.
- No blank 64 KiB sector => grow to **2 MiB** (0x148 = 0x06) and use appended padding
  (e.g. banks 0x40-0x43, chip 0x100000-0x10FFFF) as the log, so a reflash resets it.
  Keep CGB flag (0x143 = 0x80) and everything else in the header; fix both checksums.

## 5b. Proposed strategy (not built; awaiting approval)

**S1 hooks + P1 per-slot flash journal, compare-based, no relocation.**

- Image: original + `0xFF` padding to 2 MiB (0x148 = 0x06, CGB flag/0x147/0x149 untouched,
  both checksums fixed).  Code in an appended bank (e.g. 0x40); log in a different sector
  (e.g. banks 0x44-0x47, chip 0x110000); optionally a second sector 0x120000 for A/B
  compaction so an erase never holds the only copy of a save.
- Hook sites (all replaced in place, same length, so nothing shifts):
  - boot: `00:0174  31 FF DF` (LD SP,DFFF) -> `C3 lo hi` to a bank-0 stub that executes the
    LD SP and runs restore, then `JP 0177`.  Runs before the validate-all at `00:01BF`.
  - SaveGame: `CD 1E 5E` at `01:40FC / 42F5 / 432F` -> `CD stubA` (stub CALLs `5E1E`, then journals).
  - file ops: `C3 58 45` at `01:4B29 (create) / 4EA6 (erase) / 523D (copy)` -> `C3 stubB`
    (stub journals, then `JP 4558`).  `01:4E43` has no SRAM write, leave it.
  - Stubs fit in bank-0 zero runs `0x0091-0x00FF` and `0x3FED-0x3FFF`.
- Journal on any hook: for each slot 0-2 compare SRAM (marker+payload) with the slot's latest flash
  record and append only the slots that differ.  This covers create/erase(zeroed payload = delete)/
  copy (destination slot) without tracking slot variables and gives duplicate suppression.
- Boot restore: apply the latest record per slot (marker + 936-byte payload) into SRAM before
  the game's marker validator.  The validator already wipes garbage slots, so no DK-style full SRAM
  zeroing is needed.
- Record ~0x3B0 bytes (header + 936 payload + commit), kept in the `0x6000-0x7FFF` windows
  (8 per window, 32 per sector).  Constants first, magic/commit last (torn-write safe).
- Flash code runs from WRAM0 with interrupts off, **never touching FF70** and never moving SP:
  the game's stack is in the switchable `D000-DFFF` window, so a "WRAM bank 7" helper would unmap the
  stack (and does not exist on DMG).  Use a WRAM0 block and back it up to cart SRAM bank 0 outside
  `A100-AC06` (to be proven unused: see open questions).  The helper reads/compares/programs/erases
  and restores RAM bank/enable (the game re-selects bank 0 + enable before every access anyway).
- Interrupts: the VBlank ISR reloads the ROM bank from `DBAF` (`00:0560`), so all bank-switching
  journal code runs with IME off.  All traced hooks entered with IME on, so ending in `EI` is OK.
- Unlock bytes `A9/56`; timeouts sized for **CGB double speed** (KEY1 = 0x80 observed; every proven
  HC007 flash write so far ran at single speed - unproven at double speed).

**Alternative (simplest, BPS-like):** at each hook, erase one sector and program the 2823-byte
region.  Smaller code, but a power cut during every erase+program loses the save and the erase
runs on every save.  Not recommended.

## 5c. Hook verification (Gearboy, execute breakpoints, bank-filtered)

| Site | Event | Result |
|---|---|---|
| `01:40FC` (+`5E1E` entry) | SAVE & QUIT from game-over/pause menu | hit; IME on, SP `DFFD`, DBAF 1, FF70 0, slot `DBA6`=0 |
| `01:4B29` | create file in slot 2 (name entry) | hit; IME on, SP `DFFD`, DBAF 1, FF70 0, `DBA6`=1 |
| `01:42F5`, `01:432F`, `01:4EA6`, `01:523D` | other SaveGame callers, erase, copy | **not yet driven** (static only; the BPS independently hooks the same three file-op tails and three SaveGame callers) |

Limits of the dynamic evidence so far: `tools/sram_trace.mjs` / `wram_trace.mjs` (serverboy) only
cover boot, title, file select and creating a file; serverboy cannot get past the wake-up
dialog (white CGB render / frozen dialog), so Gearboy breakpoints stand in for them: the RAM-bank
write breakpoint was exercised over file creation only (~120 frames), SaveGame over one SAVE & QUIT,
create-file over one event.  "Bank 0 only" therefore rests mainly on the static scan until the
breakpoint is extended over a longer route (planned).  The WRAM survey is also from short sessions.
The A+B+START+SELECT chord did not open the menu in the scripted state; the menu was reached by
forcing gameplay type 6 (the game's own state, not a synthetic call into SaveGame).

(Breakpoints are bank-agnostic: `01:432F`-style addresses also fire in other banks every frame,
so every hit must be filtered on bank 01.)

## 6. Tools added for this case (`games/ladx/tools/`)

`bps_apply.py` (BPS applier + CRC check), `bps_ops.py` (op structure), `rom_diff.py`,
`map_hooks.py` (BPS hook sites -> original), `free_space.py`, `ram_refs.py`,
`check_format.py`, `gb_mcp.mjs` (Gearboy MCP client), `trace_save_event.mjs` (natural save
trace), `wram_snapshots.mjs`, `explore.mjs`.

## Route (Gearboy; serverboy cannot be used for gameplay here)

serverboy renders CGB white in CGB mode and stalls in DMG mode at the wake-up dialog
(the dialog never advances), so gameplay traces use Gearboy via MCP
(`tools/gearboy/Gearboy.exe --headless --mcp-stdio`).  Gearboy RPCs cost ~100 ms each,
so use execute breakpoints on a few PCs, not per-byte hits.

Route to an in-game state: `step 1500; START; START; A; A; START; A; A; step 600; A x14`
(each press 4 frames + wait).  Save with `save_state_file`.  Force the game-over/pause
screen: set WRAM `DB95=06, DB96=00` (WRAM area offset `0x1B95`), cursor `DOWN`, `A`.
The `A+B+START+SELECT` chord did not open the menu in our scripted state (not
investigated further).

## Open questions / next steps

1. Which console runs the cart (GBC/GBA = CGB mode, or DMG/SGB)?  No longer a design blocker
   (WRAM0 helper + SRAM backup works on all), but decides which modes to test on hardware.
2. Prove the SRAM backup range (`A000-A0FF`, `AC07-BFFF`) is never touched: read+write
   breakpoint over gameplay, save, create/erase/copy.  Prove the chosen WRAM0 block free
   over dungeons, map, inventory, photo screens (or back it up).
3. Drive erase-file (`01:4EA6`), copy-file (`01:523D`) and the `42F5`/`432F` SaveGame callers.
4. Double-speed flash: unproven on this cart; check M29W640 erase/program worst-case time
   (datasheet) and size the loop timeouts for double speed; plan a graded hardware build.
   Marc's driver never touches KEY1 (no precedent either way).
5. Single sector vs A/B sectors (see proposal).
6. Whether the 0x4000-0x5FFF flash window works (not required by our design).
7. Optional cheap hardware probe: their ROM with the six `AA/55` bytes in bank 0x3E
   (`40D3,40D8,40E2,40E7,4166,416B`) changed to `A9/56` and the global checksum fixed.  If it
   persists it confirms the diagnosis, double-speed flashing and the 0x4000-0x5FFF window in one
   round; if it fails the result is ambiguous.  Not built (needs your go-ahead).

## 6 Hardware probe ROM (built, untested)

- `roms/ladx-probe-a956.gbc` (git-ignored), SHA-1 `7AE05713B1EF9F80A094107636A9CA8705437632`.
- = their patched ROM with exactly 6 bytes changed: file offsets 0F80D4/D9/E3/E8/8167/816C
  (AA->A9, 55->56; bank 0x3E 40D3.. region, addresses 0AAA/0555 unchanged). Net byte sum unchanged,
  so the global checksum is still valid; header untouched (CGB flag 0x80 kept).
- Test: play on GBC, save in-game, power off, power on, load.
  Persists => AA/55 diagnosis + double-speed flash + 0x4000-0x5FFF window all OK.
  Fails  => ambiguous (their erase at 0x4000, 32 KiB reprogram, or timing); the journal build then goes graded.
- User answers: cart runs on GBC only; journal strategy approved ("do what is more promising"); A/B sector left to me.

### 6b Probe result (user, GBC)

- PASS: save created in-game persists across power-off. Game freezes briefly after the save is created (their sector erase + 32 KiB reprogram).
- Played only the very start; no later-game / death / erase / copy testing yet.
- Confirmed on hardware: A9/56 is the cause of the lost saves; double-speed flashing works; erase+program at 0x4000-0x5FFF works on this cart (so the "keep data at 0x6000-0x7FFF" rule is conservative, not required).
- The probe ROM is a usable stopgap. Remaining reasons for our own journal build: no FF8E/FF8F HRAM or WRAM-bank-2 borrowing, no multi-second freeze, power-cut safety, and only the used SRAM bank.

## 7 Journal build (hardware-pass)

Built per `games/ladx/src/ladx_save.asm` (design header there), blobs by `tools/build_save.py`, recipes by
`tools/make_recipes.py`, tests `tools/test_engine.mjs` (NOR model) and `tools/verify_hooks.mjs` (Gearboy).

- `roms/ladx-hc007.gbc` SHA-1 `471088f50edb8bf022c48d3c3492e3bdce127eac` (2 MiB): **user hardware test on a GBC - saves retained,
  very short freeze, stable at the start of the game.**  `-noflash` (`cc68f19b...`) and `-cap4` (`fb4707a6...`, 4 records/sector) built, not run on hardware.
- IPS in `ips/` (applied to the original they reproduce the three SHA-1s).
- Design as proposed in 5b, plus: A/B sectors with global 16-bit sequence numbers (a record = 6-byte header incl. sum16 + 0x3AD slot image + commit bytes);
  restore = newest valid record per slot, across both sectors; compaction rewrites every slot into the other sector then erases the old one.
- Static writer audit (SRAM sites that write): SaveGame 5E1E (hooked at its 3 callers), create-file 4B08..4B29, erase-file 4E9C..4EA6, copy-file 522F..523D,
  validator 4797 (boot only, blank slots need no record), demo-slot init 4A4A (unreachable here).  All end in a hooked tail.
- Soft reset (Save & Quit -> intro) does **not** pass 00:0174 (no `boot_s` hit in Gearboy), so the restore runs on cold boot only.
- Gearboy (noflash build): hook entries IME on; across a commit WRAM C000-CFFF identical, SRAM outside B000-B6FF identical.
- NOR model: normal build all pass; cap4 build: 24 commits across sector switches, power cut at every sampled program of a commit and of a compaction,
  cut inside the erase of the old sector - always old or new state per slot.  Erase timeout 0x60 x 65535 polls (> 12 s at double speed; datasheet max not confirmed).
- Known limits: a slot whose SRAM marker is invalid is never journaled (cannot occur after the game's boot validator); 16-bit sequence wraps after 65535 records;
  IME is restored with an unconditional EI (all driven hook sites had IME on).
