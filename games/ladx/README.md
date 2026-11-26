# Link's Awakening DX (Rev 2) - HC007 batteryless saves

## Status

- Stage: **hardware-pass** (normal build on a GBC: saves retained across power-off, very short freeze, stable at the start of the game).
  Not yet played through later game, death, erase/copy on hardware; compaction/erase path only tested in the NOR model.
- Normal build: `roms/ladx-hc007.gbc` (2 MiB).  Isolation: `roms/ladx-hc007-noflash.gbc`.  Erase-path test: `roms/ladx-hc007-cap4.gbc`.
- IPS: `games/ladx/ips/` (`manifest.json` has the SHA-1s; each applies to the 1 MiB original).
- Console: GBC only (CGB double speed).  Cart RAM: only SRAM bank 0 (`A100-AC06`, three slots of 0x3AD bytes, no checksum).

## Rebuild and test

```powershell
python games/ladx/tools/build_save.py
python games/ladx/tools/make_recipes.py
foreach ($r in 'recipe','recipe-noflash','recipe-cap4') { python patcher/rom_patch.py apply games/ladx/$r.json }
node games/ladx/tools/test_engine.mjs roms/ladx-hc007.gbc 32          # NOR model, power cuts
node games/ladx/tools/test_engine.mjs roms/ladx-hc007-cap4.gbc 4      # compaction + erase cuts
node games/ladx/tools/verify_hooks.mjs roms/ladx-hc007-noflash.gbc <out-prefix> [steps]   # Gearboy; slow (~4 min per route), run in the background
python patcher/rom_ips.py make --recipe games/ladx/recipe.json --patch games/ladx/ips/ladx-hc007.ips
```

## Hardware test plan (next)

1. Play on: save at a later point (Save & Quit), power-cycle, continue.
2. Die and pick SAVE & QUIT / SAVE & CONTINUE (`01:42F5`, `01:432F` callers are untested dynamically).
3. File select: copy a file, erase a file, power-cycle - the copy/erase must stick.
4. `ladx-hc007-cap4.gbc`: ~5 distinct saves force a compaction (sector erase); power-cycle after each and confirm all files survive.

## Design

Hooks (all same-length, nothing relocates): boot `00:0174` -> restore; three `CALL 5E1E` and three `JP 4558` tails -> commit stubs in bank 0
(`0x0091-0x00D2`).  Loader + engine live in appended bank 0x40; the engine runs from a WRAM0 block (`C600`) that is backed up to SRAM `B000` and
restored, with interrupts off, never touching the stack or FF70.  Log = two 64 KiB sectors (banks 0x44-0x47 / 0x48-0x4B), 0x400-byte records,
16-bit sequence numbers.  Details: `src/ladx_save.asm` header and `notes.md` section 7.

## Files

`case.json`, `notes.md` - identity/evidence.  `recipe*.json` - exact edits.  `src/ladx_save.asm` - patch source.  `tools/` - build, tests, probes.
`ips/` - patches.  `analysis/` - static analysis output.  `build/` - generated blobs (git-ignored).
