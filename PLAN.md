# Yendorian Tales Reborn — Master Implementation Plan

> **Purpose for Orchestrators & Contributors:**
> This document is the authoritative technical & product specification for **Yendorian Tales Reborn**, a unified WebGL2 remaster of SW Games' 1994–1997 MS-DOS CRPG trilogy (*Yendorian Tales: Book I*, *Yendorian Tales: Book I — Chapter 2*, and *Yendorian Tales: The Tyrants of Thaine*). Use this plan alongside [`docs/BINARY_FORMATS.md`](./docs/BINARY_FORMATS.md), [`docs/GAME_DESIGN_AND_RULES.md`](./docs/GAME_DESIGN_AND_RULES.md), and the GitHub Issues hierarchy (Epics → Tasks → Subtasks) to execute development in deterministic, testable increments.

---

## 1. Vision & Core Architectural Decisions

**Yendorian Tales Reborn** unifies all three games under a single client-side WebGL2 dungeon/world crawler engine (**TypeScript + Vite + Three.js + Preact + `@preact/signals` + WebAudio**), reimagining *Book I* (originally 16-color EGA top-down 2D) in the first-person 3D grid-based *"Eye of the Beholder"* / *Might & Magic III–V* / *Daggerfall Unity* style of its two sequels.

### Settled Design Matrix

| Dimension | Decision |
| :--- | :--- |
| **Saga Scope & Phasing** | Unified 3-game engine & **"Tome of Yendor"** trilogy launcher across a **4-Phase Roadmap**. Initial active implementation targets **Phase 1 (Asset Pipeline + Unified Engine Core)** and **Phase 2 (Complete Playable Book I Remastered + 3D World Inspector for Books 2 & 3)**, followed by **Phase 3 (Chapter 2 Campaign)** and **Phase 4 (Tyrants of Thaine Campaign & Stronghold)**. |
| **Asset Pipeline** | Offline deterministic CLI (`tools/extract/`) extracts maps, 256-color VGA textures, 10-frame monster animations, portraits, icons, NPC/item/monster/spell tables, `.CMF` OPL2 FM music, and `.VOC` digitized SFX/voices from the original DOS archives and commits clean JSON/PNG/CMF/WAV bundles to `public/assets/` so the app plays out-of-the-box with zero external files. |
| **Book I 3D Art Sourcing** | Reuses and palette-matches the 256-color VGA wall/floor textures, portraits, and monster sprites from *Chapter 2* & *Tyrants of Thaine* (`PICTURES.VGA`), supplemented by deterministically generated VGA-style pixel art for Book I-unique assets (3D minecart rails, broken tracks, glowing ore/Nuore wall veins, unique bosses/artifacts). |
| **Book I 2D-to-3D World** | 1:1 conversion of Book I's `256×256` `WORLD.DAT`, `TOWN.DAT`, and `MINE.DAT` binary maps into streamed `32×32` 3D WebGL2 chunks: open-sky outdoor terrain, roofed 3D town buildings with visible 2D NPC billboards that open portrait dialogue on approach, and torch-lit mines with interactive 3D floor rails & wall ore veins. |
| **Navigation & Camera** | Cardinal grid-locked movement & 90° turns with smooth ~150ms cubic-out tweening + subtle head-bob by default, an instant-snap `"Classic 90s Step"` toggle, and hold-Right-Mouse-Button (or right stick) freelook glance. |
| **Unified RPG & Combat** | All 3 books share the **4-hero, 9-class, 13-skill** Chapter 2 / Tyrants RPG system, full paperdoll gear slots & smith repair/enhancement (`+1`..`+5`), **visible 3D monster sprites** on the map (replacing Book I's invisible step-encounters), and **in-viewport first-person turn-based combat** with `1x`/`2x`/`Instant` speed controls and `Classic` vs. `Rebalanced` difficulty modes. |
| **Book I Signature Mechanics** | Interactive 3D minecart rails on mine floors (boarding a `Mine Cart` grants `2.0x` rail speed and negates ore encumbrance), broken track segments repairable permanently with `Mining Tools`, clickable glowing ore/Nuore wall veins, horse (`1.6x` outdoor speed) & boat travel buffs, and a Tavern gambling modal. |
| **Dialogue, HUD & Cutscenes** | Hybrid keyword dialogue: clickable highlighted keyword chips in NPC text + per-town `"Known Topics"` notebook + typed text input required for secret keywords, riddles, and password doors. Modern widescreen 3D viewport with docked translucent Preact HUD (4 portraits, mini-automap with pins & Mapping-skill secret detection, auto-logged Quest/Clue Journal, spell hotbar) + toggleable Classic Framed 4:3 blobber bezel. Subtitled VGA cutscenes with `.VOC` voices & `.CMF` music. |
| **Audio Engine** | Native WebAudio YM3812 (OPL2) 2-operator FM synthesizer playing extracted `.CMF` tracks (scoring Book I with curated Yendor 2/3 themes) + decoded `.VOC` digitized SFX/voices + optional WebAudio convolution dungeon reverb. |
| **Controls, Saves & Tooling** | Desktop Keyboard+Mouse (`WASD`/`QE`/Arrows, `1–4` hotkeys, drag-and-drop paperdoll), responsive Touch D-pad/action cluster, and Gamepad API. Static client-side app (`IndexedDB` multi-slot + autosave + `.json` export/import + victorious `PartyChronicle` cross-book carryover, GitHub Pages deployable) + built-in **Dev World Inspector** drawer (`` ` `` key). |

---

## 2. System Architecture

```mermaid
flowchart TD
    subgraph OfflinePipeline["Offline Extraction Pipeline (tools/extract)"]
        B1["Book I DOS Files (WORLD/TOWN/MINE.DAT, NPC/AREA.DAT, FILE00-06.16, PROG*.EXE)"]
        B2["Chapter 2 DOS Files (WORLD.DAT, PICTURES.VGA, SW.EXE)"]
        B3["Tyrants DOS Files (WORLD.DAT, PICTURES.VGA, REGISTER.EXE, LOGO.PCX)"]
        SYN["Book I Custom VGA Pixel-Art Synthesizer (Rails, Carts, Veins, Bosses)"]
        ASSETS["Committed Static Bundle (public/assets/manifest.json, common, book1, book2, book3, audio)"]
        B1 --> ASSETS
        B2 --> ASSETS
        B3 --> ASSETS
        SYN --> ASSETS
    end

    subgraph Runtime["Web Client Runtime (src/)"]
        TOME["Tome of Yendor Launcher & Subtitled Cutscene Theater"]
        STORE["Engine State & Signals Store (Party, World, Combat, Quests, Dialogue)"]
        RENDER["Three.js WebGL2 Renderer (Chunked 3D Grid, Torch Lights, Billboards, Shaders)"]
        AUDIO["WebAudio Subsystem (OPL2 FM .CMF Worklet + .VOC SFX + Cave Reverb)"]
        HUD["Preact + Signals UI Overlay (Widescreen / 4:3 HUD, Automap, Journal, Modals)"]
        PERSIST["Save Manager (IndexedDB Multi-Slot, Autosave, JSON I/O, PartyChronicle)"]
        INSPECT["Dev World Inspector (Book 1/2/3 Teleporter, Asset/Audio/Flag Debugger)"]
    end

    ASSETS --> TOME
    ASSETS --> STORE
    ASSETS --> RENDER
    ASSETS --> AUDIO
    TOME --> STORE
    STORE <--> RENDER
    STORE <--> HUD
    STORE <--> AUDIO
    STORE <--> PERSIST
    INSPECT <--> STORE
    INSPECT <--> RENDER
```

### Target Repository Layout

```text
yendorian-tales-reborn/
├── .github/workflows/
│   └── deploy.yml                   # CI test + Vite build + GitHub Pages deployment
├── docs/
│   ├── BINARY_FORMATS.md            # Exact DOS binary offsets & struct specifications
│   └── GAME_DESIGN_AND_RULES.md     # Unified RPG formulas, Book I 3D mapping & UX rules
├── tools/
│   └── extract/
│       ├── fetch-sources.ts         # Downloads/caches DOS archives into .cache/dos-orig/ (gitignored)
│       ├── book1-extractor.ts       # Parses Book I maps, EGA sheets, chests, items, vendors, NPCs
│       ├── yendor23-extractor.ts    # Parses Chapter 2 & Tyrants WORLD.DAT, PICTURES.VGA, .CMF, .VOC
│       ├── book1-vga-synthesizer.ts # Generates palette-matched VGA rails, carts, veins & Book I props
│       └── extract-all.ts           # Deterministic build script producing public/assets/
├── public/
│   └── assets/
│       ├── manifest.json            # Checksums, atlas metadata, audio catalog, map descriptors
│       ├── common/                  # Shared 256-color VGA wall/floor/monster/portrait/icon atlases
│       ├── audio/                   # Extracted .cmf OPL2 tracks & decoded .wav digitized SFX/voices
│       ├── book1/                   # Book I 3D-mapped layers, chests, quests, NPCs, custom VGA props
│       ├── book2/                   # Chapter 2 800x144 grid, 68 block metadata, monsters, items, NPCs
│       └── book3/                   # Tyrants 800x144 grid, block metadata, monsters, items, NPCs
├── src/
│   ├── main.tsx                     # Application bootstrap
│   ├── engine/                      # Pure TypeScript RPG simulation (zero DOM/WebGL coupling)
│   │   ├── types.ts                 # Shared types across all 3 books
│   │   ├── stats-and-skills.ts      # 9 classes, 6 attributes, 13 skills, level-up & training math
│   │   ├── inventory-smithing.ts    # Paperdoll slots, encumbrance, durability, +1..+5 enhancement
│   │   ├── world-manager.ts         # Grid collision, doors, locks, portals, lighting, patrols
│   │   ├── combat.ts                # In-viewport turn-based combat, initiative, Classic/Rebalanced math
│   │   ├── spells.ts                # Arcane/Divine spells, MP + Nuore costs, buffs & AoE effects
│   │   ├── book1-systems.ts         # Minecarts, broken track repair, ore/Nuore mining, mounts, gambling
│   │   ├── dialogue-quests.ts       # Hybrid keyword parser, Linguistics checks, Quest/Clue auto-journal
│   │   └── save-manager.ts          # IndexedDB slots, autosaves, JSON I/O, PartyChronicle carryover
│   ├── renderer/                    # Three.js WebGL2 first-person 3D engine
│   │   ├── scene-manager.ts         # WebGL2 setup, resize, skyboxes, fog, torch/spell point lights
│   │   ├── chunk-builder.ts         # Streamed 32x32 3D wall/floor/ceiling/door/rail/chest geometry
│   │   ├── billboard-system.ts      # 10-frame animated monsters, 2D town NPCs, 3D spell missiles
│   │   ├── camera-rig.ts            # 150ms grid tween, Classic 0ms snap toggle, RMB freelook spring
│   │   └── shaders/
│   │       └── vga-material.ts      # Palette water/portal shimmer + torch falloff + optional CRT pass
│   ├── audio/                       # WebAudio sound subsystem
│   │   ├── opl2-synth.ts            # YM3812 2-op FM synthesizer worklet/processor
│   │   ├── cmf-player.ts            # Creative Music File (CTMF) sequencer & contextual crossfader
│   │   └── sfx-manager.ts           # Digitized .VOC->WAV playback & procedural dungeon cave reverb
│   └── ui/                          # Preact + Signals overlay & accessibility-compliant modals
│       ├── App.tsx                  # Screen router & global hotkeys
│       ├── state/store.ts           # Reactive @preact/signals bindings to engine state
│       ├── styles/theme.css         # Dark-parchment & pixel-fantasy CSS variables, Widescreen & 4:3 layouts
│       └── components/
│           ├── TomeLauncher.tsx     # 3-book hub, saves, party import, cutscene theater, settings
│           ├── CutscenePlayer.tsx   # VGA art palette fades + .VOC voices + .CMF music + subtitles
│           ├── PartyCreator.tsx     # Pre-built 4-hero party, custom dice roller, portrait/class picker
│           ├── GameHud.tsx          # Widescreen docked HUD & Classic 4:3 framed bezel modes
│           ├── AutomapPanel.tsx     # Mini & fullscreen automap, custom pins, Mapping-skill secrets
│           ├── DialogueModal.tsx    # Portrait, clickable keyword chips, Known Topics, shops, text input
│           ├── PartyModal.tsx       # Character sheets, 13 skills, paperdoll drag-and-drop, spellbook
│           ├── JournalModal.tsx     # Auto-logged quests, town clues, passwords & lore entries
│           ├── GamblingModal.tsx    # Tavern dice & card wagering minigame
│           ├── TouchGamepad.tsx     # Responsive touch D-pad/actions & Gamepad API controller
│           └── DevInspector.tsx     # Multi-book 3D map teleporter, texture/sprite/audio/flag inspector
└── tests/
    ├── assets.test.ts               # Validates extracted JSON/PNG/CMF/WAV completeness & checksums
    ├── engine.test.ts               # Party stats, skills, inventory, smithing, Book I mining & rails
    ├── combat.test.ts               # Turn-based initiative, attacks, spells, Nuore, chests, difficulty
    ├── dialogue-quests.test.ts      # Keyword extraction, quests reachability from Saccate to Zamora
    ├── opl2-audio.test.ts           # .CMF header/event parsing & non-silent OPL2 PCM synthesis
    ├── saves.test.ts                # IndexedDB round-trip, JSON export, Book 1 -> 2 PartyChronicle
    └── e2e/
        └── game-flow.spec.ts        # Playwright WebGL smoke test across Tome, Saccate, Mines & Inspector
```

---

## 3. Four-Phase Saga Roadmap

### Phase 1: Offline Binary Extraction Pipeline & Unified WebGL2 Engine Core
1. **Project & CI Foundation**: Initialize Vite + TypeScript + Preact + Three.js + Vitest + Playwright + GitHub Pages workflow; run `modern-web-guidance` checks for accessible `<dialog>` modals, layout, and input patterns.
2. **Deterministic DOS Asset Pipeline (`tools/extract/`)**:
   - Parse Book I (`WORLD.DAT`, `TOWN.DAT`, `MINE.DAT`, `FILE00.16`–`FILE06.16`, `PROG4.EXE`, `PROG9.EXE`, `NPC.DAT`, `AREA.DAT`, `PARTY.DAT`).
   - Parse Chapter 2 & Tyrants (`WORLD.DAT`, `PICTURES.VGA`, `SW.EXE`, `REGISTER.EXE`, `LOGO.PCX`), extracting 256-color VGA wall/floor textures, 10-frame monster animations, portraits, icons, cutscene paintings, 68+ block maps, 21+ `.CMF` OPL2 tracks, and ~80 `.VOC`->WAV SFX/voices.
   - Generate palette-matched 256-color VGA pixel-art supplements for Book I (3D floor rails, broken tracks, minecart, tiered ore & Nuore veins, Orb of Zamora & Book I unique props) and commit `public/assets/`.
3. **Three.js WebGL2 Grid Renderer**: Streamed `32×32` chunk mesh builder (`1.5:1` wide corridor proportions), dynamic torch/spell point lighting, distance fog, outdoor skyboxes, animated doors/chests, 10-frame monster billboards, water/portal shimmer shader, and 150ms smooth / 0ms classic snap camera rig with RMB freelook.
4. **WebAudio OPL2 & SFX Engine**: YM3812 2-op FM synthesizer playing `.CMF` files natively in WebAudio + `.VOC`->WAV SFX/voices with optional underground convolution reverb.
5. **UI Shell, Save System & Dev World Inspector**: Tome of Yendor launcher, `IndexedDB` multi-slot/autosave/JSON manager, keyboard/mouse/touch/gamepad input layer, and Dev World Inspector capable of loading and walking 3D maps from **Book I**, **Chapter 2**, and **The Tyrants of Thaine**.

### Phase 2: *Yendorian Tales: Book I Remastered* (Complete Playable Campaign)
1. **Unified 4-Hero Party Creation**: Pre-built starter party + custom 4-hero creation across all 9 classes, 6 attributes, 13 skills, and VGA portraits.
2. **1:1 3D World of Yendor**: Seamless transitions across `WORLD` (overworld islands, forests, roads, bridges), `TOWN` (Saccate, New Devon, Port Hope, Helsingor, Duomin, Moloch, Athaneum, Thieves' Town — with 3D buildings and visible 2D NPC billboards), and `MINE` (Northern Mountains, Coastal Caverns, Eastern Mountains, Paltivar's depths).
3. **Visible Monsters & First-Person Turn-Based Combat**: Visible patrolling/guarding 3D monster groups replacing random step-encounters; full turn-based combat (`1x`/`2x`/`Instant` speed, melee, archery, thrown potions, spells using MP + Nuore, `Classic` vs. `Rebalanced` balance, trapped/locked chest drops).
4. **Book I Signature Systems in 3D**: Interactive 3D minecart rails & boarding HUD, broken rail repair with `Mining Tools`, wall ore/Nuore vein harvesting, Mining Company Store ore economy, horse & boat travel buffs, and Tavern gambling.
5. **Quests, Hybrid Dialogue & Ending**: Complete Book I NPC keyword database with clickable chips + Known Topics + typed riddle/password input, auto-logged Quest & Clue Journal, subtitled prologue & epilogue cutscenes, and victorious `PartyChronicle` export for Chapter 2.

### Phase 3: *Yendorian Tales: Book I — Chapter 2* (Full Campaign)
1. Activate all 68 seamless blocks' 3,108 special-cell triggers (teleports, password doors, illusionary walls, locked/trapped chests, skill challenges, ending quartz chamber).
2. Wire all 105 NPCs and 928 conditional keywords (shops, healers, trainers, smiths, ore merchants, mounts, riddles) + Linguistics language checks (Gnome, Elf, Halfling).
3. Enable Book I `PartyChronicle` import into Port Hope (Governor's summons & Blackwing Mines opening) with voiced/subtitled `.VOC` intro & outro cutscenes.

### Phase 4: *Yendorian Tales: The Tyrants of Thaine* (Full Campaign & Stronghold)
1. Activate Tyrants' complete world blocks, expanded monster bestiary (including Emerald Dragons & volcanic fiends), and item/spell tables.
2. Implement environmental hazard zones (freezing snow landscapes & scorching volcanic zones requiring protective gear/magic) and dungeon memory/mathematics puzzles.
3. Build the **Stronghold & Real-Estate UI** (purchasing land parcels, funding trader establishments, collecting recurring merchant perks) and subtitled final showdown against Paltivar.

---

## 4. Verification & Quality Gates

Every task and PR must satisfy:
1. **Typecheck & Lint**: `npm run typecheck` passes with strict TypeScript (`noImplicitAny`, `strictNullChecks`).
2. **Unit & Data Integrity Tests**: `npm test` (`vitest run`) verifies binary extraction determinism, RPG/combat/mining/dialogue state machines, Book I end-to-end quest graph reachability, OPL2 `.CMF` synthesis output, and save serialization.
3. **Production Bundle & E2E Smoke**: `npm run build && npx playwright test` verifies zero runtime/WebGL errors across Chromium headless gameplay flows.
