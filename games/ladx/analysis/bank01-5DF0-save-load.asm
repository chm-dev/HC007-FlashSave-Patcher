5DF0: 04          INC B
5DF1: 7D          LD A,L
5DF2: C6 03       ADD A,0x03
5DF4: 6F          LD L,A
5DF5: 18 EC       JR 0x5DE3  ; -> 0x5DE3
5DF7: C9          RET
5DF8: AF          XOR A
5DF9: 11 A7 DB    LD DE,0xDBA7
5DFC: 12          LD (DE),A
5DFD: 06 01       LD B,0x01
5DFF: 0E 00       LD C,0x00
5E01: 21 80 DB    LD HL,0xDB80
5E04: 2A          LD A,(HL+)
5E05: A7          AND A
5E06: 28 03       JR Z,0x5E0B  ; -> 0x5E0B
5E08: 1A          LD A,(DE)
5E09: B0          OR B
5E0A: 12          LD (DE),A
5E0B: 0C          INC C
5E0C: 79          LD A,C
5E0D: FE 05       CP 0x05
5E0F: 20 02       JR NZ,0x5E13  ; -> 0x5E13
5E11: 06 02       LD B,0x02
5E13: FE 0A       CP 0x0A
5E15: 20 02       JR NZ,0x5E19  ; -> 0x5E19
5E17: 06 04       LD B,0x04
5E19: FE 0F       CP 0x0F
5E1B: 20 E7       JR NZ,0x5E04  ; -> 0x5E04
5E1D: C9          RET
5E1E: CD CA 5E    CALL 0x5ECA  ; -> 0x5ECA
5E21: FA 5A DB    LD A,(0xDB5A)
5E24: A7          AND A
5E25: 20 0E       JR NZ,0x5E35  ; -> 0x5E35
5E27: FA 5B DB    LD A,(0xDB5B)
5E2A: 5F          LD E,A
5E2B: 16 00       LD D,0x00
5E2D: 21 A0 52    LD HL,0x52A0
5E30: 19          ADD HL,DE
5E31: 7E          LD A,(HL)
5E32: EA 5A DB    LD (0xDB5A),A
5E35: CD F9 27    CALL 0x27F9  ; -> 0x27F9
5E38: FA A6 DB    LD A,(0xDBA6)
5E3B: CB 27       SLA A
5E3D: 5F          LD E,A
5E3E: 16 00       LD D,0x00
5E40: 21 FB 49    LD HL,0x49FB
5E43: 19          ADD HL,DE
5E44: 2A          LD A,(HL+)
5E45: 66          LD H,(HL)
5E46: 6F          LD L,A
5E47: 01 00 D8    LD BC,0xD800
5E4A: 11 80 03    LD DE,0x0380
5E4D: CD C7 27    CALL 0x27C7  ; -> 0x27C7
5E50: 0A          LD A,(BC)
5E51: 03          INC BC
5E52: CD C7 27    CALL 0x27C7  ; -> 0x27C7
5E55: 22          LD (HL+),A
5E56: 1B          DEC DE
5E57: 7B          LD A,E
5E58: B2          OR D
5E59: 20 F2       JR NZ,0x5E4D  ; -> 0x5E4D
5E5B: 01 DA DD    LD BC,0xDDDA
5E5E: 11 05 00    LD DE,0x0005
5E61: CD C7 27    CALL 0x27C7  ; -> 0x27C7
5E64: 0A          LD A,(BC)
5E65: 03          INC BC
5E66: CD C7 27    CALL 0x27C7  ; -> 0x27C7
5E69: 22          LD (HL+),A
5E6A: 1B          DEC DE
5E6B: 7B          LD A,E
5E6C: B2          OR D
5E6D: 20 F2       JR NZ,0x5E61  ; -> 0x5E61
5E6F: 01 E0 DD    LD BC,0xDDE0
5E72: 11 20 00    LD DE,0x0020
5E75: CD C7 27    CALL 0x27C7  ; -> 0x27C7
5E78: 0A          LD A,(BC)
5E79: 03          INC BC
5E7A: CD C7 27    CALL 0x27C7  ; -> 0x27C7
5E7D: 22          LD (HL+),A
5E7E: 1B          DEC DE
5E7F: 7B          LD A,E
5E80: B2          OR D
5E81: 20 F2       JR NZ,0x5E75  ; -> 0x5E75
5E83: CD C7 27    CALL 0x27C7  ; -> 0x27C7
5E86: FA 0F DC    LD A,(0xDC0F)
5E89: CD C7 27    CALL 0x27C7  ; -> 0x27C7
5E8C: 22          LD (HL+),A
5E8D: CD C7 27    CALL 0x27C7  ; -> 0x27C7
5E90: FA 0C DC    LD A,(0xDC0C)
5E93: CD C7 27    CALL 0x27C7  ; -> 0x27C7
5E96: 22          LD (HL+),A
5E97: CD C7 27    CALL 0x27C7  ; -> 0x27C7
5E9A: FA 0D DC    LD A,(0xDC0D)
5E9D: CD C7 27    CALL 0x27C7  ; -> 0x27C7
5EA0: 22          LD (HL+),A
5EA1: C9          RET
5EA2: 06 D9       LD B,0xD9
5EA4: 2B          DEC HL
5EA5: D9          RETI
5EA6: 5A          LD E,D
