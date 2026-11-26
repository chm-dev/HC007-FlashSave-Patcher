#!/usr/bin/env python3
"""Write games/ladx/recipe*.json from the build output, checking every hook site first."""
from __future__ import annotations

import hashlib
import json
from pathlib import Path

CASE = Path(__file__).resolve().parent.parent
ROOT = CASE.parent.parent
SRC = ROOT / "roms/roms-to-patch/LADX/Legend of Zelda, The - Link's Awakening DX (USA, Europe) (Rev 2) (SGB Enhanced) (GB Compatible).gbc"
SHA1 = "1c091225688d966928cc74336dbef2e07d12a47c"

# (bank, cpu addr, expected original bytes, kind)
HOOKS = [
    (0, 0x0174, "31 FF DF", "boot_s", "LD SP,DFFF -> boot restore stub"),
    (1, 0x40FC, "CD 1E 5E", "stubA", "SaveGame call #1 (SAVE & QUIT) -> save + commit"),
    (1, 0x42F5, "CD 1E 5E", "stubA", "SaveGame call #2 -> save + commit"),
    (1, 0x432F, "CD 1E 5E", "stubA", "SaveGame call #3 -> save + commit"),
    (1, 0x4B29, "C3 58 45", "stubB", "create-file tail JP 4558 -> commit"),
    (1, 0x4EA6, "C3 58 45", "stubB", "erase-file tail JP 4558 -> commit"),
    (1, 0x523D, "C3 58 45", "stubB", "copy-file tail JP 4558 -> commit"),
]
OPC = {"boot_s": 0xC3, "stubA": 0xCD, "stubB": 0xC3}

VARIANTS = [("", "ladx-hc007", "recipe.json"),
            ("-noflash", "ladx-hc007-noflash", "recipe-noflash.json"),
            ("-cap4", "ladx-hc007-cap4", "recipe-cap4.json")]


def main() -> None:
    rom = SRC.read_bytes()
    if hashlib.sha1(rom).hexdigest() != SHA1:
        raise SystemExit("source ROM SHA-1 mismatch")
    for bank, addr, exp, _, _ in HOOKS:
        off = addr if bank <= 1 else bank * 0x4000 + addr - 0x4000
        got = rom[off:off + 3].hex(" ").upper()
        if got != exp:
            raise SystemExit(f"hook {bank}:{addr:04X} is {got}, expected {exp}")
    for variant, name, fname in VARIANTS:
        info = json.loads((CASE / "build" / f"hooks{variant}.json").read_text())
        sym = {k: int(v, 16) for k, v in info["symbols"].items()}
        edits = []
        for bank, addr, _, kind, label in HOOKS:
            tgt = sym[kind]
            edits.append({"name": label, "bank": bank, "addr": f"0x{addr:04X}",
                          "hex": f"{OPC[kind]:02X} {tgt & 0xFF:02X} {tgt >> 8:02X}"})
        recipe = {
            "_comment": "LADX HC007 batteryless-save patch. Blobs from games/ladx/tools/build_save.py. "
                        "Stubs in bank-0 free run 0x0091-0x00FF; loader+engine in appended bank 0x40; "
                        "log sectors A/B = banks 0x44-0x47 / 0x48-0x4B. Header: only 0x148 (2 MiB) changes; CGB flag/mapper/RAM size kept.",
            "name": name,
            "source": {"path": "../../roms/roms-to-patch/LADX/" + SRC.name, "sha1": SHA1},
            "output": f"../../roms/{name}.gbc",
            "base_rom_size": 1048576,
            "append_banks": 64,
            "rom_size_code": 6,
            "edits": edits,
            "blobs": [
                {"name": "bank-0 stubs", "path": f"build/stubs{variant}.bin", "bank": 0, "offset": "0x0091"},
                {"name": "bank 0x40 loader + engine", "path": f"build/bank40{variant}.bin", "bank": 64, "offset": "0x0000"},
            ],
            "fix_checksums": True,
        }
        (CASE / fname).write_text(json.dumps(recipe, indent=2) + "\n")
        print("wrote", fname)


if __name__ == "__main__":
    main()
