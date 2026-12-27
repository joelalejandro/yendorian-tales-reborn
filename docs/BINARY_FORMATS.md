# Yendorian Tales Trilogy — Original DOS Binary Format Specification

This document records the reverse-engineered file structures and byte offsets for all three MS-DOS games in the *Yendorian Tales* trilogy by SW Games / SmithWare (1994–1997), used by `tools/extract/` to deterministically generate `public/assets/`.

---

## 1. Source Archives

| Title | Year | Reference Archive | Key Files |
| :--- | :---: | :--- | :--- |
| **Yendorian Tales: Book I** | 1994 | `https://dosgames.com/files/DOSBOX_YENDOR.ZIP` | `WORLD.DAT`, `TOWN.DAT`, `MINE.DAT`, `FILE00.16`–`FILE06.16`, `FILE00.PAL`–`FILE06.PAL`, `PROG0.EXE`–`PROG18.EXE`, `SAVEGAME.A/{AREA,NPC,PARTY}.DAT` |
| **Yendorian Tales: Book I — Chapter 2** | 1996 | `https://dosgames.com/files/yendor2.zip` (installer) / Internet Archive `msdos_Yendorian_Tales_Book1_-_Chapter_2_1996` (unpacked) | `WORLD.DAT` (`1,761,397` B), `PICTURES.VGA` (`12,550,618` B), `SW.EXE` / `SWSHARE.EXE` (`199,418` B) |
| **Yendorian Tales: The Tyrants of Thaine** | 1997 | MyAbandonware / Internet Archive `msdos_Yendorian_Tales_-_The_Tyrants_of_Thaine_1997` | `WORLD.DAT` (`4,350,901` B), `PICTURES.VGA` (`17,221,076` B), `REGISTER.EXE` (`202,676` B), `LOGO.PCX` (`29,214` B) |

> **Note:** Source DOS archives are downloaded into `.cache/dos-orig/` during offline asset generation (`npm run extract`) and are `.gitignore`d; only the clean converted JSON, PNG atlases, `.cmf`, and `.wav` assets under `public/assets/` are committed to git.

---

## 2. Book I (1994) Binary Formats

### 2.1 Map Layers: `WORLD.DAT`, `TOWN.DAT`, `MINE.DAT`
- Each file is exactly **`262,144` bytes** = `256 × 256 × 4` bytes.
- Cell `(x, y)` (for `0 <= x < 256`, `0 <= y < 256`) resides at byte offset `(y * 256 + x) * 4` as a little-endian `uint32`:
  - **Bits `0..7`**: Spritesheet index (`0..6`, selecting `FILE00.16` through `FILE06.16`) and base flags.
  - **Bits `8..23`**: Tile index within the target `.16` spritesheet.
  - **Bits `24..26`**: Passability / terrain movement class (walkable, water, blocked wall/mountain).
  - **Bit `27` (`1 << 27`)**: Enemy-impassable boundary flag.
  - **Bits `28..29`**: Special interaction / trigger markers.
  - **Bit `30` (`1 << 30`)**: Door cell flag.
  - **Bit `31` (`1 << 31`)**: Portal / map-layer transition cell flag (`WORLD <-> TOWN`, `WORLD <-> MINE`, `TOWN <-> MINE`).

### 2.2 Graphics Sheets: `FILE00.16` – `FILE06.16` & `.PAL`
- 4-bitplane planar `32 × 32` 16-color EGA tiles (**`512` bytes per tile** = `4 planes × 32 rows × 4 bytes`).
- For plane `clr` (`0..3`) and row `y` (`0..31`), `uint32BE` at `(tile * 512) + ((clr * 32 + y) * 4)` holds 32 horizontal pixels (MSB = leftmost pixel `x = 0`), setting bit `(1 << clr)` of the 4-bit palette index (`0..15`).
- Palette colors `6` and `11` alternate/blink in water and magical tile animations.

### 2.3 Chests, Items, Vendors & State Tables (`PROG*.EXE`, `SAVEGAME.A/`)
- **Executables Role Map**:
  - `SW.EXE`: Resident session manager.
  - `PROG0.EXE`: Pregame / character creation.
  - `PROG1.EXE`: Tactical battlescape & monster stats.
  - `PROG4.EXE`: Overworld/town/mine exploration, portal links, and **96 Fixed Chests** at offset `0x15813` (`0x60` records × `0x19` bytes each):
    - `+0x00` (`u8` flag1), `+0x01` (`u8` x), `+0x02` (`u8` y), `+0x03` (`u8` flag2/trap), `+0x04` (`i16LE` gold), `+0x06..+0x17` (6 slots × 3 bytes: `u8` count + `u16LE` itemId), `+0x18` (`u8` flag3).
    - Map assignment: Chest index `0` is `TOWN`; indices `1..4, 9, 11..29` are `WORLD`; indices `5..8, 10, 30..95` are `MINE`.
  - `PROG5.EXE`: Character overview; `PROG6.EXE`: Inn "Book" screen (rest/save); `PROG8.EXE`: Spell casting; `PROG9.EXE` & `PROG10.EXE`: Town vendor inventories (searchable by `"BUY    "` dialogue header followed by `u8` item count and `u16LE[]` item IDs) & NPC conversation scripts; `PROG11.EXE`: Inventory & item catalog (15-byte item records + string table covering Gold, Processed Nuore, Nuore, 7 Ore types, Arrows/Bolts, Horse Deed, Magical Horse Shoe, Mine Cart, World Maps, Shields/Armors/Weapons `+0`..`+5`, Potions, Scrolls, and Quest Artifacts).
- **Initial World State (`SAVEGAME.A/`)**:
  - `AREA.DAT` (`7,168` B): Dynamic area/monster spawn state.
  - `NPC.DAT` (`14,272` B): Initial NPC coordinates, schedules/behaviors, portrait/tile IDs, and quest flags.
  - `PARTY.DAT` (`1,000` B): Character roster record format.

---

## 3. Chapter 2 (1996) & The Tyrants of Thaine (1997) Binary Formats

Both sequels share SW Games' Mode 13h (`320 × 200 × 256`) first-person engine, storing world/entity/audio data in `WORLD.DAT`, raw indexed pixel blobs in `PICTURES.VGA`, and index/descriptor tables in the DOS MZ executable's data segment (`SW.EXE` / `SWSHARE.EXE` / `SWREG.EXE` for Chapter 2; `REGISTER.EXE` / `Yendor3-full.exe` for Tyrants).

### 3.1 `WORLD.DAT` Section Map (Chapter 2 Offsets & Struct Sizes)

| Offset (Ch. 2) | Offset (Tyrants) | Structure & Dimensions | Description |
| :--- | :--- | :--- | :--- |
| `0x000000` | `0x000000` | `144 × 800 × 4` B (`u16LE cell`, `u16LE obj`) | Seamless world grid composed of `40 × 24` cell blocks (upper nibble bits of `obj`: `0x8000=N`, `0x1000=E`, `0x4000=S`, `0x2000=W` facing). |
| `0x070800` | *(table-driven)* | `120 × 6` B | Block descriptors: 2-char grid code, area name index, environment kind (outdoor/dungeon/town/dark mine). |
| `0x070AD0` | *(table-driven)* | `70 × 20` B | Null/space-padded ASCII/Latin-1 area names. |
| `0x071048` | *(table-driven)* | `120 × u16LE` | Per-block music track & encounter set binding. |
| `0x071138` | *(table-driven)* | `699 × 58` B | Item definitions (name, icon index, slot kind, damage/absorption, price, weight, class mask, spell/effect). |
| `0x07E5BA` | *(table-driven)* | `600 × 26` B + `280 × 4` B | Chest/container records (lock difficulty, key ID, trap type, contents) + dynamic cell-change records. |
| `0x08270A` | *(table-driven)* | `9 × 768` B | 256-color VGA palettes (`256 × 3` RGB bytes; palette index `255` = transparent). |
| `0x084BC7` | *(CTMF scan)* | `21+` variable-length blobs | Embedded Creative Music Files (`"CTMF"` magic header). |
| `0x167822` | *(table-driven)* | `150 × 40` B | NPC records (name, portrait ID, service type, shop/train parameters, greeting line). |
| `0x168F92` | *(table-driven)* | `601+ × 58` B | Conversation keyword rules (NPC ID, keyword string, required/set quest flags, response line range). |
| `0x17725C` | *(table-driven)* | `1500+ × 34` B | Conversation text lines (34-char lines concatenated into paragraphs). |
| `0x1A11C2` | *(table-driven)* | `960 × u16LE` + tuples | Column-indexed special cells (`y`, `flags`, `param`: encounters, NPCs, teleports, password doors, illusions, chests). |
| `0x1A792A` | `0x4170DF` | `62+ × 106` B | Monster definitions (see `EnemyRecord` struct below). |
| `0x1A92D6` | *(table-driven)* | `2500 × u16LE` | Monster encounter spawn table. |
| `0x1AA65E` | `0x41B5BF` | `125+ × 80` B | Spell definitions (name, class school, level, MP cost, Nuore cost, target mode, effect/damage, burst sprite & SFX). |
| `0x1ACD6E` | *(table-driven)* | `10 × 500` B | Pre-built roster characters & starting equipment. |

### 3.2 Monster 106-Byte Binary Record (`WORLD.DAT`)

```c
struct EnemyRecord {
    char     name1[13];              // Primary creature name (null-terminated)
    char     name2[13];              // Secondary creature name / subtitle
    uint16_t start_frame_offset;     // Base frame index into PICTURES.VGA monster category
    uint16_t palette_or_size;        // Palette variant / size class
    uint16_t health;                 // Hit points
    uint16_t unknown_1;
    uint16_t accuracy;               // Melee accuracy
    uint16_t dexterity;              // Initiative / evasion
    uint16_t absorption;             // Armor absorption
    uint16_t damage;                 // Melee base damage
    uint16_t attack_snd_index;       // .VOC sound effect index
    uint16_t unknown_2;
    uint16_t projectile_image;       // Projectile sprite index in PICTURES.VGA
    uint16_t projectile_snd_index;   // .VOC sound index (0 = no ranged attack)
    uint16_t ranged_acc;             // Ranged accuracy
    uint16_t ranged_dam;             // Ranged damage
    uint16_t unknown_3[3];
    uint16_t special_attack1;        // Poison / disease / drain / break flag
    uint16_t projectile_attack_type; // Ranged status effect
    uint16_t unknown_6[4];
    uint32_t unused_0;
    uint32_t gold;                   // Reward gold
    uint32_t nuore;                  // Reward Nuore
    uint32_t food_magic_ore;         // Reward supplies / ore
    uint32_t experience;             // Reward XP
    uint16_t unused_1;
    uint16_t unknown_10;
    uint8_t  animation_flags;        // Upper 4 bits: 0=static, 1=ping-pong, 2=loop
    uint8_t  special_attack2;
    uint8_t  mobility;               // 0x02 = immobile (Fungus, Dwarf Tower), else mobile
    uint8_t  translucency;           // 0x80 = 50% translucent ghost/titan, 0x00 = opaque
    uint16_t immunity_bitmask;
    uint8_t  unused_2;
    uint8_t  resistance_bitmask;
    uint16_t unused_3;
}; // 106 bytes total
```

### 3.3 `PICTURES.VGA` Graphics Stream
- Uncompressed stream of 8-bit palette-indexed pixels grouped into 10 fixed-dimension categories defined in the executable's data segment (`DS:0x782C` in Chapter 2):
  1. Fullscreen `320 × 200` paintings (Title, Intro, Ending, Cluebook, Game Over).
  2. Wall textures (perspective/flat source bitmaps for 21+ architectural & natural wall sets).
  3. Floor, ceiling, and outdoor sky flats (14+ sets, stored in unflipped + flipped pairs).
  4. Per-face scenery & interactive objects (doors, chests, portals, signs, thrones, altars).
  5. Monster figures: **10 consecutive frames per creature** (6 idle frames, 3 melee/cast attack frames, 1 hit/pain frame).
  6. Projectiles & spell burst animations.
  7. NPC conversation portraits & character creation hero portraits.
  8. HUD chrome, item icons, and `8 × 8` status/font glyphs.

### 3.4 Audio Streams (`.CMF` FM Music & `.VOC` Digitized Audio)
- **`.CMF` (Creative Music File)**:
  - Magic `"CTMF"`, version (`u16LE`), instrument block offset (`u16LE`), music block offset (`u16LE`), ticks-per-quarter (`u16LE`), ticks-per-second (`u16LE`), instrument count at `+36` (`u16LE`).
  - Each instrument is a 16-byte AdLib/SB OPL2 register patch (Modulator + Carrier `CHAR`, `KSL/TL`, `AR/DR`, `SL/RR`, `WS`, plus `FB/CONN`), followed by a standard MIDI-like variable-length delta-time event stream (`0x80`–`0xE0` channel voice messages, with OPL control changes).
  - Executable offset tables: `0x2EB73` in Chapter 2 (`SWREG.EXE`), `0x2CFC7` in Tyrants (`REGISTER.EXE`), or locatable directly via `"CTMF"` magic scanning inside `WORLD.DAT`.
- **`.VOC` (Creative Voice File)**:
  - Magic `"Creative Voice File\x1A"`, 26-byte header followed by typed audio data blocks (Type `1` 8-bit unsigned PCM with time-constant sample rate `sr = 1000000 / (256 - tc)`).
  - Executable offset tables (`u32LE offset`, `u16LE size`, `u8 zero`): `0x2EBF1` in Chapter 2 (`SWREG.EXE`), `0x2D057` in Tyrants (`REGISTER.EXE`), or locatable directly via `"Creative Voice File\x1A"` magic scanning inside `WORLD.DAT`.
