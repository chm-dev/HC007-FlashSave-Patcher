import sys, collections
d = open(sys.argv[1], 'rb').read()
def loc(i):
    b, c = divmod(i, 0x4000)
    return f'{b:02X}:{(c if b == 0 else c + 0x4000):04X}'
# callers of 0x27C7 (RAM bank0 + enable helper)
calls = [i for i in range(len(d) - 2) if d[i] in (0xCD, 0xC3) and d[i+1] == 0xC7 and d[i+2] == 0x27]
by = collections.Counter(i // 0x4000 for i in calls)
print('CALL/JP 27C7:', len(calls), dict(by))
for i in calls:
    print('  ', loc(i), d[max(0, i-3):i+6].hex(' '))
# LD HL,4000 followed by LD (HL),x   -> RAM bank select via HL
print('--- LD HL,4000 ; LD (HL),n  / LD (HL),A')
for i in range(len(d) - 5):
    if d[i] == 0x21 and d[i+1] == 0 and d[i+2] == 0x40 and d[i+3] in (0x36, 0x77):
        print('  ', loc(i), d[i:i+6].hex(' '))
print('--- LD HL,0000 ; LD (HL),n')
for i in range(len(d) - 5):
    if d[i] == 0x21 and d[i+1] == 0 and d[i+2] == 0 and d[i+3] in (0x36, 0x77):
        print('  ', loc(i), d[i:i+6].hex(' '))
