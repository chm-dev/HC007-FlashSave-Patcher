#!/usr/bin/env python3
"""Dump BPS operations as structure: TargetRead = new bytes, SourceCopy = moved.

usage: bps_ops.py <patch.bps> [--min N]   (N: hide SourceRead/Copy runs < N)
"""
import sys
import struct


def vlq(d, p):
    n, shift = 0, 1
    while True:
        x = d[p]
        p += 1
        n += (x & 0x7F) * shift
        if x & 0x80:
            break
        shift <<= 7
        n += shift
    return n, p


patch = open(sys.argv[1], "rb").read()
p = 4
_, p = vlq(patch, p)
tsz, p = vlq(patch, p)
msz, p = vlq(patch, p)
p += msz
end = len(patch) - 12
o = 0
srel = 0
trel = 0
rows = []
while p < end:
    v, p = vlq(patch, p)
    op, ln = v & 3, (v >> 2) + 1
    if op == 0:
        rows.append(("SRC", o, ln, o, patch[0:0]))
    elif op == 1:
        rows.append(("NEW", o, ln, None, patch[p:p + ln]))
        p += ln
    else:
        d, p = vlq(patch, p)
        d = -(d >> 1) if d & 1 else d >> 1
        if op == 2:
            srel += d
            rows.append(("CPY", o, ln, srel, patch[0:0]))
            srel += ln
        else:
            trel += d
            rows.append(("TCP", o, ln, trel, patch[0:0]))
            trel += ln
    o += ln

print(f"{len(rows)} ops, target {tsz:#x}")
for kind, t, ln, s, data in rows:
    extra = ""
    if kind == "CPY" or kind == "SRC":
        extra = f"  from src {s:#07x} (shift {t - s:+d})"
    if kind == "TCP":
        extra = f"  from tgt {s:#07x}"
    if kind == "NEW":
        extra = "  " + data[:16].hex(" ") + (" ..." if ln > 16 else "")
    print(f"{kind} tgt {t:#07x} len {ln:6d}{extra}")
