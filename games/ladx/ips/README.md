# Link's Awakening DX (Rev 2) HC007 patches

Apply to **Legend of Zelda, The - Link's Awakening DX (USA, Europe) (Rev 2) (SGB Enhanced) (GB Compatible).gbc**
(SHA-1 `1c091225688d966928cc74336dbef2e07d12a47c`, 1 MiB).  All patches are full 2 MiB images (the appended banks are written
explicitly), so any IPS tool reproduces the exact output.  Header: only 0x148 changes (2 MiB); mapper, RAM size and the CGB flag are kept.

| Patch | Use |
|---|---|
| `ladx-hc007.ips` | **normal build** - per-slot A/B flash journal.  Hardware-pass on a GBC. |
| `ladx-hc007-noflash.ips` | same hooks and engine, never programs/erases flash (isolation build) |
| `ladx-hc007-cap4.ips` | 4 records per sector: compaction + sector erase happen within a few saves (hardware test of the erase path) |

Verify: applying a patch must give the SHA-1 in `manifest.json`.  Status and design: `games/ladx/README.md`, `games/ladx/notes.md`.
