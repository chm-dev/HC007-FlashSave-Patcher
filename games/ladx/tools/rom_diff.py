#!/usr/bin/env python3
"""List changed regions between an original and a grown/patched ROM.

usage: rom_diff.py <orig> <patched> [--gap N]
"""
import sys

a = open(sys.argv[1], "rb").read()
b = open(sys.argv[2], "rb").read()
gap = 8
if "--gap" in sys.argv:
    gap = int(sys.argv[sys.argv.index("--gap") + 1])


def loc(off):
    bank = off // 0x4000
    cpu = off & 0x3FFF
    return bank, (cpu if bank == 0 else 0x4000 + cpu)


# regions inside the original size
regs = []
i, n = 0, len(a)
last = None
while i < n:
    if a[i] != b[i]:
        if last is not None and i - last[1] <= gap:
            last[1] = i + 1
        else:
            last = [i, i + 1]
            regs.append(last)
    i += 1
print(f"orig {len(a):#x} patched {len(b):#x}")
print(f"{len(regs)} changed regions inside original range (gap {gap})")
for s, e in regs:
    bk, cpu = loc(s)
    print(f"  file {s:#07x}-{e:#07x} len {e - s:4d}  bank {bk:02X}:{cpu:04X}")
    print("     old", a[s:e][:24].hex(" "))
    print("     new", b[s:e][:24].hex(" "))

# appended area
ext = b[len(a):]
print(f"\nappended {len(ext):#x} bytes from file {len(a):#x}")
for bank in range(len(a) // 0x4000, len(b) // 0x4000):
    blk = b[bank * 0x4000:(bank + 1) * 0x4000]
    nz = [k for k, v in enumerate(blk) if v != 0xFF]
    if nz:
        print(f"  bank {bank:02X}: {len(nz)} non-FF bytes, first {nz[0]:#06x} last {nz[-1]:#06x}")
    else:
        print(f"  bank {bank:02X}: all FF")
