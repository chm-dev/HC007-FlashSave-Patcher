; Link's Awakening DX (Rev 2) HC007 batteryless-save patch  --  per-slot A/B flash journal
;
; Persistent state: the three save slots in cart SRAM bank 0, A100-AC06
; (slot s at A100 + s*0x3AD = 5 marker bytes 01 03 05 07 09 + 936 payload bytes).
;
; Layout
;   bank 0   0x0091-0x00FF   stubs (hook targets, boot restore); they only switch ROM banks
;   bank 0x40 0x4000          loader   (runs from ROM bank 0x40, DI): backs up the WRAM block to
;                                       SRAM, copies the engine to WRAM, calls it, restores the block
;   bank 0x40 0x4100          engine image (linked at H_ADDR, executes from WRAM so it can switch
;                                       ROM banks and talk to the flash)
;   banks 0x44-0x47 / 0x48-0x4B   log sectors A / B (64 KiB each), 32 records of 0x400 bytes each
;                                       in the 0x6000-0x7FFF window of every bank
;
; Record (0x400 bytes, at 0x6000 + (r & 7) * 0x400 of bank 0x44 + (r >> 3), r = sector*32 + index):
;   +0 'L'  +1 slot  +2/+3 seq (16 bit)  +4/+5 sum16(payload)  +6 .. +0x3B2 slot image (0x3AD)
;   +0x3FE 0x5A  +0x3FF 0xA5   commit bytes, programmed last
;
; Operations (engine entry, A = op):  0 = restore (boot), 1 = commit (hooks)
;   scan     : newest valid record per slot, global max seq (= active sector), first free index
;   restore  : copy each slot's newest record into SRAM (before the game validates the slots)
;   commit   : append a record for every slot whose SRAM image differs from its newest record
;              (or that has none and is non-blank).  Sector full -> compaction: write every
;              slot into the other sector, then erase the full one.
; Interrupts stay off for the whole operation; stack and FF70 are never touched (the game's stack
; lives in the switchable D000-DFFF window).
;
; Build with games/ladx/tools/build_save.py (rewrites the switches below).

    .module ladx_save

    .globl stubA, stubB, boot_s, commit_s, entry, eng_entry, scan, do_commit, do_restore
    .globl w_prog, erase_sec, w_detect, eng_end

NOFLASH     = 0                 ; 1 = debug: run everything except flash writes
RECS        = 32                ; records per sector (build_save.py: 4 for the compaction test build)

; ---- constants ---------------------------------------------------------
ENG_BANK    = 0x40
LOG0        = 0x44              ; first bank of sector A; sector B = LOG0 + 4
H_ADDR      = 0xC600            ; WRAM0 block borrowed for the engine (backed up to SRAM)
ENG_LEN     = 0x0600            ; bytes of engine copied to WRAM (build checks the real size)
H_SIZE      = 0x0700            ; backed-up block: engine + variables
BACKUP      = 0xB000            ; SRAM bank 0, outside A100-AC06 (game never touches it)
ENG_SRC     = 0x4100
ERASE_OUTER = 0x0060            ; x 65535 x ~16 cycles: > 12 s at double speed

V_BASE      = H_ADDR + ENG_LEN
v_bank      = V_BASE + 0        ; 3  best record bank per slot (0 = none)
v_hi        = V_BASE + 3        ; 3  best record address high byte
v_seq       = V_BASE + 6        ; 6  best seq per slot
v_maxseq    = V_BASE + 12       ; 2
v_act       = V_BASE + 14
v_any       = V_BASE + 15
v_free      = V_BASE + 16       ; 2  first free record index per sector
v_need      = V_BASE + 18       ; 3
v_fail      = V_BASE + 21
v_cmp       = V_BASE + 22       ; compaction happened
v_old       = V_BASE + 23
v_cnt       = V_BASE + 24
v_cur       = V_BASE + 25
v_sec       = V_BASE + 26
v_s         = V_BASE + 27
v_cb        = V_BASE + 28
v_ch        = V_BASE + 29
v_rs        = V_BASE + 30
v_rq        = V_BASE + 31       ; 2
v_rsm       = V_BASE + 33       ; 2
v_sb        = V_BASE + 35       ; 2
v_sum       = V_BASE + 37       ; 2
v_wbank     = V_BASE + 39
v_whi       = V_BASE + 40
v_off       = V_BASE + 41       ; 2
v_n         = V_BASE + 43       ; 2
v_src       = V_BASE + 45       ; 2
V_END       = V_BASE + 47

; ======================================================================
; bank 0 stubs
; ======================================================================
    .area STUBS (ABS)
    .org 0x0091

; CALL target replacing `CD 1E 5E` (SaveGame) at 01:40FC / 42F5 / 432F
stubA:
    call 0x5E1E                 ; original SaveGame call
    jr commit_s

; JP target replacing `C3 58 45` at 01:4B29 / 4EA6 / 523D
stubB:
    call commit_s
    jp 0x4558

commit_s:
    di
    push af
    push bc
    push de
    push hl
    ld a, #ENG_BANK
    ld (0x2000), a
    ld a, #1                    ; op = commit
    call 0x4000
    ld a, #1                    ; every hook site is in ROM bank 1
    ld (0x2000), a
    pop hl
    pop de
    pop bc
    pop af
    ei
    ret

; JP target replacing `LD SP,0xDFFF` (3 bytes) at 00:0174.  Runs before the game validates the slots.
boot_s:
    di
    ld sp, #0xDFFF
    push af
    push bc
    push de
    push hl
    ld a, #ENG_BANK
    ld (0x2000), a
    xor a                       ; op = restore
    call 0x4000
    ld a, #1
    ld (0x2000), a
    pop hl
    pop de
    pop bc
    pop af
    jp 0x0177
stubs_end:

; ======================================================================
; bank 0x40: loader (runs from ROM)
; ======================================================================
    .area LOADER (ABS)
    .org 0x4000

; A = op.  ROM bank 0x40 is mapped, IME off.  Returns with bank 0x40 mapped, SRAM disabled.
entry:
    push af
    xor a
    ld (0x4000), a              ; RAM bank 0 (also mapped RAM-bank register on this cart)
    ld a, #0x0A
    ld (0x0000), a              ; enable SRAM
    ld hl, #H_ADDR
    ld de, #BACKUP
    ld bc, #H_SIZE
    call copy
    ld hl, #ENG_SRC
    ld de, #H_ADDR
    ld bc, #ENG_LEN
    call copy
    pop af
    call H_ADDR                 ; engine; returns with bank 0x40 mapped, SRAM enabled
    ld hl, #BACKUP
    ld de, #H_ADDR
    ld bc, #H_SIZE
    call copy
    xor a
    ld (0x0000), a              ; SRAM disabled, as the game leaves it between accesses
    ret

copy:
    ld a, (hl)
    inc hl
    ld (de), a
    inc de
    dec bc
    ld a, b
    or c
    jr nz, copy
    ret
loader_end:

; ======================================================================
; engine (linked at H_ADDR, stored at ENG_SRC)
; ======================================================================
    .area ENGINE (ABS)
    .org H_ADDR

eng_entry:
    or a
    jp z, do_restore
    jp do_commit

; A = record number r (0..63) -> D = ROM bank, H = address high byte, L = 0
rec_calc:
    ld d, a
    and #0x07
    add a, a
    add a, a
    add a, #0x60
    ld h, a
    ld l, #0
    ld a, d
    srl a
    srl a
    srl a
    add a, #LOG0
    ld d, a
    ret

; Same, and map the bank (a bank write may drop cart RAM on the HC007: re-enable it).
rec_sel:
    call rec_calc
    ld a, d
    ld (0x2000), a
    ld a, #0x0A
    ld (0x0000), a
    ret

; A = slot -> HL = SRAM address of the slot image (A100 + s*0x3AD)
slot_sb:
    ld hl, #0xA100
    or a
    ret z
    ld de, #0x03AD
ssb_l:
    add hl, de
    dec a
    jr nz, ssb_l
    ret

; HL = src, BC = count -> DE = sum16.  Clobbers A, BC, HL.
sum_blk:
    ld de, #0
sb_l:
    ld a, (hl)
    inc hl
    add a, e
    ld e, a
    jr nc, sb_n
    inc d
sb_n:
    dec bc
    ld a, b
    or c
    jr nz, sb_l
    ret

; Z = equal.  HL, DE = the two blocks, BC = count.
cmp_blk:
    ld a, (de)
    cp (hl)
    jr nz, cb_ne
    inc de
    inc hl
    dec bc
    ld a, b
    or c
    jr nz, cmp_blk
    xor a
    ret
cb_ne:
    ld a, #1
    or a
    ret

; Common exit: bank 0x40 mapped, SRAM enabled (the loader needs both).
done:
    ld a, #ENG_BANK
    ld (0x2000), a
    ld a, #0x0A
    ld (0x0000), a
    ret

; ---- scan ---------------------------------------------------------------
scan:
    xor a
    ld (v_maxseq), a
    ld (v_maxseq + 1), a
    ld (v_act), a
    ld (v_any), a
    ld hl, #v_bank
    ld (hl), a
    inc hl
    ld (hl), a
    inc hl
    ld (hl), a
    ld (v_sec), a
sc_sec:
    xor a
    ld (v_s), a
sc_rec:
    ld a, (v_sec)
    rrca
    rrca
    rrca
    ld b, a
    ld a, (v_s)
    add a, b
    call rec_sel                ; D = bank, H = hi
    ld a, d
    ld (v_cb), a
    ld a, h
    ld (v_ch), a
    ld a, (hl)
    cp #0xFF
    jp z, sc_free
    cp #0x4C
    jp nz, sc_next
    inc hl
    ld a, (hl)
    cp #3
    jp nc, sc_next
    ld (v_rs), a
    inc hl
    ld a, (hl)
    ld (v_rq), a
    inc hl
    ld a, (hl)
    ld (v_rq + 1), a
    inc hl
    ld a, (hl)
    ld (v_rsm), a
    inc hl
    ld a, (hl)
    ld (v_rsm + 1), a
    ld a, (v_ch)                ; commit bytes at +0x3FE / +0x3FF
    add a, #3
    ld h, a
    ld l, #0xFE
    ld a, (hl)
    cp #0x5A
    jp nz, sc_next
    inc hl
    ld a, (hl)
    cp #0xA5
    jp nz, sc_next
    ld a, (v_ch)
    ld h, a
    ld l, #6
    ld bc, #0x03AD
    call sum_blk
    ld a, (v_rsm)
    cp e
    jp nz, sc_next
    ld a, (v_rsm + 1)
    cp d
    jp nz, sc_next
    ; valid record: newer than the slot's best?
    ld a, (v_rs)
    ld c, a
    ld b, #0
    ld hl, #v_bank
    add hl, bc
    ld a, (hl)
    or a
    jp z, sc_take
    ld hl, #v_seq
    add hl, bc
    add hl, bc
    inc hl
    ld a, (hl)
    ld d, a                     ; cur hi
    dec hl
    ld a, (hl)
    ld e, a                     ; cur lo
    ld a, (v_rq + 1)
    cp d
    jp c, sc_next
    jp nz, sc_take
    ld a, (v_rq)
    cp e
    jp c, sc_next
    jp z, sc_next
sc_take:
    ld a, (v_rs)
    ld c, a
    ld b, #0
    ld hl, #v_bank
    add hl, bc
    ld a, (v_cb)
    ld (hl), a
    ld hl, #v_hi
    add hl, bc
    ld a, (v_ch)
    ld (hl), a
    ld hl, #v_seq
    add hl, bc
    add hl, bc
    ld a, (v_rq)
    ld (hl), a
    inc hl
    ld a, (v_rq + 1)
    ld (hl), a
    ; global newest -> active sector
    ld a, (v_any)
    or a
    jp z, sc_gset
    ld a, (v_maxseq + 1)
    ld d, a
    ld a, (v_rq + 1)
    cp d
    jp c, sc_next
    jp nz, sc_gset
    ld a, (v_maxseq)
    ld e, a
    ld a, (v_rq)
    cp e
    jp c, sc_next
    jp z, sc_next
sc_gset:
    ld a, #1
    ld (v_any), a
    ld a, (v_rq)
    ld (v_maxseq), a
    ld a, (v_rq + 1)
    ld (v_maxseq + 1), a
    ld a, (v_sec)
    ld (v_act), a
sc_next:
    ld a, (v_s)
    inc a
    ld (v_s), a
    cp #RECS
    jp nz, sc_rec
sc_free:                        ; v_s = first free index (RECS when the sector is full)
    ld a, (v_sec)
    ld c, a
    ld b, #0
    ld hl, #v_free
    add hl, bc
    ld a, (v_s)
    ld (hl), a
    ld a, (v_sec)
    inc a
    ld (v_sec), a
    cp #2
    jp nz, sc_sec
    ret

; ---- compare one slot with its newest record ------------------------------
; A = slot -> A = 1 if a record must be written, else 0
cmp_slot:
    ld (v_cur), a
    call slot_sb
    ld a, l
    ld (v_sb), a
    ld a, h
    ld (v_sb + 1), a
    ld b, #5
    ld c, #1
cs_m:
    ld a, (hl)
    cp c
    jr nz, cs_no
    inc hl
    inc c
    inc c
    dec b
    jr nz, cs_m
    ld a, (v_cur)
    ld e, a
    ld d, #0
    ld hl, #v_bank
    add hl, de
    ld a, (hl)
    or a
    jr nz, cs_has
    ld a, (v_sb)                ; no record yet: write only if the payload is non-blank
    ld l, a
    ld a, (v_sb + 1)
    ld h, a
    ld de, #5
    add hl, de
    ld bc, #0x03A8
cs_z:
    ld a, (hl)
    or a
    jr nz, cs_yes
    inc hl
    dec bc
    ld a, b
    or c
    jr nz, cs_z
cs_no:
    xor a
    ret
cs_yes:
    ld a, #1
    ret
cs_has:
    ld (0x2000), a              ; A = record bank
    ld a, #0x0A
    ld (0x0000), a
    ld hl, #v_hi
    add hl, de
    ld a, (hl)
    ld h, a
    ld l, #6
    ld a, (v_sb)
    ld e, a
    ld a, (v_sb + 1)
    ld d, a
    ld bc, #0x03AD
    call cmp_blk
    jr z, cs_no
    jr cs_yes

; ---- restore ------------------------------------------------------------
do_restore:
    call scan
    xor a
    ld (v_cur), a
rs_l:
    ld a, (v_cur)
    call slot_sb
    ld d, h
    ld e, l                     ; DE = SRAM destination
    ld a, (v_cur)
    ld c, a
    ld b, #0
    ld hl, #v_bank
    add hl, bc
    ld a, (hl)
    or a
    jr z, rs_n
    ld (0x2000), a
    ld a, #0x0A
    ld (0x0000), a
    ld hl, #v_hi
    add hl, bc
    ld a, (hl)
    ld h, a
    ld l, #6
    ld bc, #0x03AD
rs_c:
    ld a, (hl)
    inc hl
    ld (de), a
    inc de
    dec bc
    ld a, b
    or c
    jr nz, rs_c
rs_n:
    ld a, (v_cur)
    inc a
    ld (v_cur), a
    cp #3
    jr nz, rs_l
    jp done

; ---- commit -------------------------------------------------------------
do_commit:
    xor a
    ld (v_fail), a
    ld (v_cmp), a
    ld (v_cnt), a
    ld (v_cur), a
    call scan
dc_n:
    ld a, (v_cur)
    call cmp_slot
    ld c, a
    ld a, (v_cur)
    ld e, a
    ld d, #0
    ld hl, #v_need
    add hl, de
    ld (hl), c
    ld a, (v_cnt)
    add a, c
    ld (v_cnt), a
    ld a, (v_cur)
    inc a
    ld (v_cur), a
    cp #3
    jr nz, dc_n
    ld a, (v_cnt)
    or a
    jp z, done
    call w_detect
    or a
    jp z, done
    ld a, (v_act)
    ld c, a
    ld b, #0
    ld hl, #v_free
    add hl, bc
    ld a, (hl)
    ld b, a
    ld a, (v_cnt)
    add a, b
    cp #(RECS + 1)
    jr c, dc_room
    call compact
    ld a, (v_fail)
    or a
    jp nz, done
dc_room:
    xor a
    ld (v_cur), a
dc_w:
    ld a, (v_cur)
    ld e, a
    ld d, #0
    ld hl, #v_need
    add hl, de
    ld a, (hl)
    or a
    jr z, dc_wn
    ld a, (v_cur)
    call write_rec
    ld a, (v_fail)
    or a
    jr nz, dc_end
dc_wn:
    ld a, (v_cur)
    inc a
    ld (v_cur), a
    cp #3
    jr nz, dc_w
    ld a, (v_cmp)
    or a
    jr z, dc_end
    ld a, (v_old)
    call erase_sec              ; old sector is no longer needed; failure only wastes space
dc_end:
    jp done

; Every slot that has a record is rewritten into the other sector.
compact:
    xor a
    ld (v_cur), a
cp_l:
    ld a, (v_cur)
    ld e, a
    ld d, #0
    ld hl, #v_bank
    add hl, de
    ld a, (hl)
    or a
    jr z, cp_n
    ld hl, #v_need
    add hl, de
    ld (hl), #1
cp_n:
    ld a, (v_cur)
    inc a
    ld (v_cur), a
    cp #3
    jr nz, cp_l
    ld a, (v_act)
    ld (v_old), a
    xor a, #1
    ld (v_act), a
    ld (v_sec), a
    call blank_chk
    or a
    jr nz, cp_blank
    ld a, (v_act)
    call erase_sec
    ld a, (v_fail)
    or a
    ret nz
cp_blank:
    ld a, (v_act)
    ld c, a
    ld b, #0
    ld hl, #v_free
    add hl, bc
    ld (hl), #0
    ld a, #1
    ld (v_cmp), a
    ret

; A = sector -> A = 1 if every byte of its 0x6000-0x7FFF windows is 0xFF
blank_chk:
    add a, a
    add a, a
    add a, #LOG0
    ld d, a
    ld e, #4
bk_b:
    ld a, d
    ld (0x2000), a
    ld a, #0x0A
    ld (0x0000), a
    ld hl, #0x6000
    ld bc, #0x2000
bk_l:
    ld a, (hl)
    cp #0xFF
    jr nz, bk_no
    inc hl
    dec bc
    ld a, b
    or c
    jr nz, bk_l
    inc d
    dec e
    jr nz, bk_b
    ld a, #1
    ret
bk_no:
    xor a
    ret

; Append the SRAM image of slot A to the active sector.
write_rec:
    ld (v_cur), a
    call slot_sb
    ld a, l
    ld (v_sb), a
    ld a, h
    ld (v_sb + 1), a
    ld bc, #0x03AD
    call sum_blk
    ld a, e
    ld (v_sum), a
    ld a, d
    ld (v_sum + 1), a
    ld a, (v_act)
    ld c, a
    ld b, #0
    ld hl, #v_free
    add hl, bc
    ld a, (hl)
    ld b, a                     ; B = index in the sector
    inc a
    ld (hl), a                  ; consume the record even if programming fails
    ld a, (v_act)
    rrca
    rrca
    rrca
    add a, b
    call rec_calc               ; D = bank, H = hi
    ld a, d
    ld (v_wbank), a
    ld a, h
    ld (v_whi), a
    ld a, (v_maxseq)
    add a, #1
    ld (v_maxseq), a
    ld a, (v_maxseq + 1)
    adc a, #0
    ld (v_maxseq + 1), a
    ld bc, #0
    ld a, #0x4C
    call prog_off
    ld bc, #1
    ld a, (v_cur)
    call prog_off
    ld bc, #2
    ld a, (v_maxseq)
    call prog_off
    ld bc, #3
    ld a, (v_maxseq + 1)
    call prog_off
    ld bc, #4
    ld a, (v_sum)
    call prog_off
    ld bc, #5
    ld a, (v_sum + 1)
    call prog_off
    ld a, (v_fail)
    or a
    ret nz
    ld a, #6
    ld (v_off), a
    xor a
    ld (v_off + 1), a
    ld a, (v_sb)
    ld (v_src), a
    ld a, (v_sb + 1)
    ld (v_src + 1), a
    ld a, #0xAD
    ld (v_n), a
    ld a, #0x03
    ld (v_n + 1), a
wr_l:
    ld a, (v_src)
    ld l, a
    ld a, (v_src + 1)
    ld h, a
    ld a, (hl)
    inc hl
    ld d, a
    ld a, l
    ld (v_src), a
    ld a, h
    ld (v_src + 1), a
    ld a, d
    cp #0xFF
    jr z, wr_skip
    ld a, (v_off)
    ld c, a
    ld a, (v_off + 1)
    ld b, a
    ld a, d
    call prog_off
    ld a, (v_fail)
    or a
    ret nz
wr_skip:
    ld hl, #v_off
    inc (hl)
    jr nz, wr_a
    inc hl
    inc (hl)
wr_a:
    ld hl, #v_n
    ld a, (hl)
    sub #1
    ld (hl), a
    inc hl
    ld a, (hl)
    sbc a, #0
    ld (hl), a
    dec hl
    or (hl)
    jr nz, wr_l
    ld bc, #0x03FE
    ld a, #0x5A
    call prog_off
    ld bc, #0x03FF
    ld a, #0xA5
    jp prog_off

; Program A at record offset BC of the record in v_wbank / v_whi.
prog_off:
    push af
    ld a, (v_whi)
    add a, b
    ld h, a
    ld l, c
    ld a, (v_wbank)
    ld d, a
    pop af
    jp w_prog

; ---- flash primitives (hardware-proven sequences; unlock A9/56) ------------
; A = 1 if a plausible flash manufacturer ID is readable (always 0 in NOFLASH builds).
w_detect:
.if NOFLASH
    xor a
    ret
.endif
    ld a, #0xF0
    ld (0x4000), a
    nop
    ld a, #0xA9
    ld (0x0AAA), a
    nop
    ld a, #0x56
    ld (0x0555), a
    nop
    ld a, #0x90
    ld (0x0AAA), a
    nop
    ld a, (0x0000)
    ld b, a
    ld a, #0xF0
    ld (0x4000), a
    nop
    xor a
    ld (0x4000), a
    ld a, #0x0A
    ld (0x0000), a
    ld a, b
    cp #0x20
    jr z, wd_yes
    cp #0x01
    jr z, wd_yes
    cp #0x1F
    jr z, wd_yes
    cp #0xBF
    jr z, wd_yes
    cp #0xC2
    jr z, wd_yes
    xor a
    ret
wd_yes:
    ld a, #1
    ret

; Program A at HL (0x6000-0x7FFF) in ROM bank D.  Sets v_fail on a poll timeout.
w_prog:
    ld e, a
    ld a, d
    ld (0x2000), a
    ld a, #0xF0
    ld (0x4000), a
    nop
    ld a, #0xA9
    ld (0x0AAA), a
    nop
    ld a, #0x56
    ld (0x0555), a
    nop
    ld a, #0xA0
    ld (0x0AAA), a
    nop
    ld a, e
    ld (hl), a
    ld bc, #0xFFFF
wp_p:
    ld a, (hl)
    xor e
    and #0x80
    jr z, wp_d
    dec bc
    ld a, b
    or c
    jr nz, wp_p
    ld a, #1
    ld (v_fail), a
wp_d:
    ld a, #0xF0
    ld (0x4000), a
    nop
    xor a
    ld (0x4000), a
    ld a, #0x0A
    ld (0x0000), a
    ret

; Erase the 64 KiB sector A (0/1).  Sets v_fail on a timeout.
erase_sec:
    add a, a
    add a, a
    add a, #LOG0
    ld (0x2000), a
    ld a, #0xF0
    ld (0x4000), a
    nop
    ld a, #0xA9
    ld (0x0AAA), a
    nop
    ld a, #0x56
    ld (0x0555), a
    nop
    ld a, #0x80
    ld (0x0AAA), a
    nop
    ld a, #0xA9
    ld (0x0AAA), a
    nop
    ld a, #0x56
    ld (0x0555), a
    nop
    ld a, #0x30
    ld (0x6000), a
    nop
    ld hl, #ERASE_OUTER
er_o:
    ld bc, #0xFFFF
er_i:
    ld a, (0x6000)
    cp #0xFF
    jr z, er_ok
    dec bc
    ld a, b
    or c
    jr nz, er_i
    dec hl
    ld a, h
    or l
    jr nz, er_o
    ld a, #1
    ld (v_fail), a
er_ok:
    ld a, #0xF0
    ld (0x4000), a
    nop
    xor a
    ld (0x4000), a
    ld a, #0x0A
    ld (0x0000), a
    ret
eng_end:
