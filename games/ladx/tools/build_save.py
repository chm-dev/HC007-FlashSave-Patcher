#!/usr/bin/env python3
"""Build the LADX HC007 save blobs.

Assembles games/ladx/src/ladx_save.asm per variant and writes

    games/ladx/build/stubs<v>.bin    bank 0, CPU 0x0091 ..        (hook / boot stubs)
    games/ladx/build/bank40<v>.bin   bank 0x40, CPU 0x4000 ..     (loader + engine image)
    games/ladx/build/hooks<v>.json   stub addresses used by the recipe generator

Variants: ""          normal
          "-noflash"  everything except flash writes (isolation build)
          "-cap4"     4 records per sector, so compaction/erase happens within a few saves
"""
from __future__ import annotations

import json
import re
import subprocess
from pathlib import Path

HERE = Path(__file__).resolve().parent
CASE = HERE.parent
ROOT = CASE.parent.parent
GBDK = ROOT / "tools" / "gbdk" / "bin"
SRC = CASE / "src" / "ladx_save.asm"
BUILD = CASE / "build"

STUB_START, STUB_LIMIT = 0x0091, 0x0100          # bank-0 free run (0x0100 is the entry NOP)
LOADER, ENG_SRC = 0x4000, 0x4100
H_ADDR = 0xC600


def run(cmd):
    print("+", " ".join(str(c) for c in cmd))
    r = subprocess.run(cmd, cwd=ROOT)
    if r.returncode != 0:
        raise SystemExit(f"command failed ({r.returncode})")


def parse_ihx(path: Path) -> dict[int, int]:
    mem: dict[int, int] = {}
    for line in path.read_text(encoding="ascii").splitlines():
        line = line.strip()
        if not line.startswith(":"):
            continue
        raw = bytes.fromhex(line[1:])
        if sum(raw) & 0xFF:
            raise SystemExit(f"bad IHX checksum: {line}")
        n, addr, typ = raw[0], (raw[1] << 8) | raw[2], raw[3]
        if typ == 0:
            for i, b in enumerate(raw[4:4 + n]):
                if addr + i in mem:
                    raise SystemExit(f"overlapping output at 0x{addr + i:04X}")
                mem[addr + i] = b
        elif typ == 1:
            break
    return mem


def symbols(noi: Path) -> dict[str, int]:
    out = {}
    for line in noi.read_text(encoding="ascii", errors="replace").splitlines():
        m = re.match(r"DEF\s+(\S+)\s+0x([0-9A-Fa-f]+)\s*$", line)
        if m:
            out[m.group(1)] = int(m.group(2), 16)
    return out


def const(text: str, name: str) -> int:
    m = re.search(rf"^{name}\s*=\s*(0x[0-9A-Fa-f]+|\d+)", text, flags=re.M)
    if not m:
        raise SystemExit(f"constant {name} not found")
    return int(m.group(1), 0)


def build(variant: str, noflash: int = 0, recs: int = 32) -> dict:
    BUILD.mkdir(parents=True, exist_ok=True)
    text = SRC.read_text(encoding="utf-8")
    for name, value in (("NOFLASH", noflash), ("RECS", recs)):
        text, n = re.subn(rf"^{name}(\s*)=\s*\d+", lambda m: f"{name}{m.group(1)}= {value}", text, count=1, flags=re.M)
        if n != 1:
            raise SystemExit(f"{name} switch not found")
    asm = BUILD / f"ladx_save{variant}.asm"
    asm.write_text(text, encoding="utf-8")
    rel, ihx, noi = (BUILD / f"ladx_save{variant}.{e}" for e in ("rel", "ihx", "noi"))
    run([str(GBDK / "sdasgb.exe"), "-o", str(rel), str(asm)])
    run([str(GBDK / "sdldgb.exe"), "-i", "-j", "-m", str(ihx), str(rel)])
    mem = parse_ihx(ihx)
    syms = symbols(noi)

    eng_len, h_size = const(text, "ENG_LEN"), const(text, "H_SIZE")
    stubs = {a: b for a, b in mem.items() if a < 0x0100}
    loader = {a: b for a, b in mem.items() if LOADER <= a < ENG_SRC}
    engine = {a: b for a, b in mem.items() if a >= H_ADDR}
    if min(stubs) != STUB_START or max(stubs) >= STUB_LIMIT:
        raise SystemExit(f"stubs span 0x{min(stubs):04X}-0x{max(stubs):04X}, free run is 0x{STUB_START:04X}-0x{STUB_LIMIT - 1:04X}")
    if max(loader) >= ENG_SRC:
        raise SystemExit("loader overlaps the engine image")
    esz = max(engine) - H_ADDR + 1
    if esz > eng_len:
        raise SystemExit(f"engine is 0x{esz:X} bytes, ENG_LEN is 0x{eng_len:X}")
    vend = syms.get("V_END")
    if H_ADDR + eng_len + 0x30 > H_ADDR + h_size:
        raise SystemExit("variables do not fit in H_SIZE")
    if ENG_SRC + eng_len > 0x8000:
        raise SystemExit("engine image leaves bank 0x40")

    (BUILD / f"stubs{variant}.bin").write_bytes(bytes(stubs[a] for a in range(min(stubs), max(stubs) + 1)))
    img = bytearray(b"\xFF" * (ENG_SRC - LOADER + eng_len))
    for a, b in loader.items():
        img[a - LOADER] = b
    for a, b in engine.items():
        img[ENG_SRC - LOADER + a - H_ADDR] = b
    (BUILD / f"bank40{variant}.bin").write_bytes(img)

    hooks = {k: syms[k] for k in ("stubA", "stubB", "boot_s", "commit_s", "entry", "eng_entry", "scan", "do_commit",
                                  "do_restore", "w_prog", "erase_sec", "w_detect", "eng_end")}
    info = {"variant": variant or "normal", "noflash": noflash, "recs": recs,
            "stubs_end": f"0x{max(stubs):04X}", "engine_bytes": esz, "eng_len": eng_len,
            "symbols": {k: f"0x{v:04X}" for k, v in hooks.items()}}
    (BUILD / f"hooks{variant}.json").write_text(json.dumps(info, indent=2))
    print(json.dumps(info, indent=2))
    return info


def main() -> int:
    infos = [build(""), build("-noflash", noflash=1), build("-cap4", recs=4)]
    (BUILD / "build-info.json").write_text(json.dumps(infos, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
