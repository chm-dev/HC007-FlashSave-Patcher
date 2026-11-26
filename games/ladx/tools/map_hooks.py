#!/usr/bin/env python3
"""Map the BPS's save-hook call sites in the patched ROM back to the original.

For each patched bank-1 call site (CALL 0x410D / CALL 0x4111 = the BPS save
stub wrappers), take the bytes just before the call and search the original
for them, then show the original instruction that stands there.

usage: map_hooks.py <orig> <patched>
"""
import sys

o = open(sys.argv[1], 'rb').read()
p = open(sys.argv[2], 'rb').read()
B1 = 0x4000  # file offset of bank 1


def loc(i):
    b, c = divmod(i, 0x4000)
    return f'{b:02X}:{(c if b == 0 else c + 0x4000):04X}'


sites = []
for i in range(0x4000, 0x8000):
    if p[i] == 0xCD and p[i + 1] in (0x0D, 0x11) and p[i + 2] == 0x41:
        sites.append(i)
for i in sites:
    print(f'patched {loc(i)}: {p[i:i+3].hex(" ")}  ctx-before {p[i-10:i].hex(" ")}  after {p[i+3:i+9].hex(" ")}')
    # search the original for the 10 bytes before (contains no relocated abs addrs hopefully)
    for n in (10, 8, 6, 5):
        pat = p[i - n:i]
        hits = [j for j in range(0x4000, 0x8000) if o[j:j + n] == pat]
        if len(hits) == 1:
            j = hits[0] + n
            print(f'   orig {loc(j)}: {o[j:j+3].hex(" ")} (matched {n} bytes before) after {o[j+3:j+9].hex(" ")}')
            break
        elif hits:
            print(f'   ({n}-byte ctx ambiguous: {[loc(h+n) for h in hits[:4]]})')
    else:
        print('   no unique match')
