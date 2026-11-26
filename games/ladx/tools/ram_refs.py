#!/usr/bin/env python3
"""Static scan: who references given WRAM/HRAM addresses (linear sweep, noisy).
usage: ram_refs.py <rom> <addr> [<addr>...]   (0xC0E1 or 0xFF8C style)
Looks for LD (nn),A / LD A,(nn) (EA/FA), LDH (n),A / LDH A,(n) (E0/F0) and
16-bit immediates (01/11/21 nn nn) pointing at the address.
"""
import sys

d = open(sys.argv[1], 'rb').read()
addrs = [int(a, 0) for a in sys.argv[2:]]


def loc(i):
    b, c = divmod(i, 0x4000)
    return f'{b:02X}:{(c if b == 0 else c + 0x4000):04X}'


for a in addrs:
    hits = []
    for i in range(len(d) - 2):
        if a >= 0xFF00:
            if d[i] in (0xE0, 0xF0) and d[i + 1] == a - 0xFF00:
                hits.append((i, 'LDH ' + ('(n),A' if d[i] == 0xE0 else 'A,(n)')))
        else:
            lo, hi = a & 0xFF, a >> 8
            if d[i] in (0xEA, 0xFA) and d[i + 1] == lo and d[i + 2] == hi:
                hits.append((i, 'LD ' + ('(nn),A' if d[i] == 0xEA else 'A,(nn)')))
            if d[i] in (0x01, 0x11, 0x21) and d[i + 1] == lo and d[i + 2] == hi:
                hits.append((i, f'LD rr,{a:#06x}'))
    print(f'{a:#06x}: {len(hits)} refs')
    for i, k in hits[:12]:
        print('    ', loc(i), k, d[i:i + 3].hex(' '))
