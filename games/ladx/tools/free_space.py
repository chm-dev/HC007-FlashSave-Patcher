#!/usr/bin/env python3
"""Find runs of a filler byte (00/FF) in a ROM bank, to look for hook space.
usage: free_space.py <rom> <bank> [min_len]
"""
import sys

d = open(sys.argv[1], 'rb').read()
bank = int(sys.argv[2], 0)
mn = int(sys.argv[3], 0) if len(sys.argv) > 3 else 6
base = bank * 0x4000
blk = d[base:base + 0x4000]
off = 0 if bank == 0 else 0x4000
for fill in (0x00, 0xFF):
    i = 0
    while i < len(blk):
        if blk[i] == fill:
            j = i
            while j < len(blk) and blk[j] == fill:
                j += 1
            if j - i >= mn:
                print(f'fill {fill:02X}: {off + i:04X}-{off + j - 1:04X} len {j - i}')
            i = j
        else:
            i += 1
