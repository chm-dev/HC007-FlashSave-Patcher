#!/usr/bin/env python3
"""Verify the LADX slot payload mapping: SRAM slot == selected WRAM ranges.

usage: check_format.py <sram-after.bin> <wram.bin> [slot]
wram.bin is WRAM 0xC000-0xDFFF.  Slot s lives at 0xA100 + s*0x3AD:
  +0x000  5 bytes marker 01 03 05 07 09
  +0x005  936 bytes payload = D800..DB7F (0x380) + DDDA..DDDE (5)
                              + DDE0..DDFF (0x20) + DC0F + DC0C + DC0D
"""
import sys

sram = open(sys.argv[1], 'rb').read()
wram = open(sys.argv[2], 'rb').read()
slot = int(sys.argv[3]) if len(sys.argv) > 3 else 0
base = 0x100 + slot * 0x3AD
w = lambda a, n=1: wram[a - 0xC000:a - 0xC000 + n]
expect = w(0xD800, 0x380) + w(0xDDDA, 5) + w(0xDDE0, 0x20) + w(0xDC0F) + w(0xDC0C) + w(0xDC0D)
print('marker', sram[base:base + 5].hex(' '))
got = sram[base + 5:base + 5 + 0x3A8]
print('payload len', len(expect))
bad = [i for i in range(len(expect)) if expect[i] != got[i]]
print('mismatches', len(bad), bad[:20])
print('next slot marker', sram[base + 0x3AD:base + 0x3AD + 5].hex(' '))
