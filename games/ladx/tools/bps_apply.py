#!/usr/bin/env python3
"""Minimal BPS applier with CRC verification (analysis helper, not a patcher).

usage: bps_apply.py <patch.bps> <source> <out>
"""
import hashlib
import struct
import sys
import zlib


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


def main():
    patch = open(sys.argv[1], "rb").read()
    src = open(sys.argv[2], "rb").read()
    assert patch[:4] == b"BPS1"
    body = patch[:-4]  # patch CRC covers everything but its own 4 bytes
    sc, tc, pc = struct.unpack("<III", patch[-12:])
    assert zlib.crc32(body) == pc, "patch crc mismatch"
    p = 4
    ssz, p = vlq(patch, p)
    tsz, p = vlq(patch, p)
    msz, p = vlq(patch, p)
    meta = patch[p:p + msz]
    p += msz
    print(f"source {ssz} target {tsz} metadata {meta!r}")
    assert ssz == len(src) and zlib.crc32(src) == sc, "source crc mismatch"
    out = bytearray()
    srel = trel = 0
    end = len(patch) - 12
    log = []  # (op, out_offset, length)
    while p < end:
        v, p = vlq(patch, p)
        op, ln = v & 3, (v >> 2) + 1
        o = len(out)
        if op == 0:  # SourceRead
            out += src[o:o + ln]
        elif op == 1:  # TargetRead
            out += patch[p:p + ln]
            p += ln
        else:
            d, p = vlq(patch, p)
            d = (-(d >> 1) if d & 1 else d >> 1)
            if op == 2:
                srel += d
                out += src[srel:srel + ln]
                srel += ln
            else:
                trel += d
                for _ in range(ln):
                    out.append(out[trel])
                    trel += 1
        log.append((op, o, ln))
    assert len(out) == tsz
    ok = zlib.crc32(out) == tc
    print("target crc ok" if ok else "TARGET CRC MISMATCH")
    open(sys.argv[3], "wb").write(out)
    print("sha1", hashlib.sha1(out).hexdigest().upper())
    return 0 if ok else 1


sys.exit(main())
