# Yendorian Tales Reborn

A modern client-side **WebGL2** remaster of SW Games' 1994–1997 MS-DOS fantasy RPG trilogy:

- **Yendorian Tales: Book I** *(1994)* — Reimagined from top-down 2D into first-person 3D *"Eye of the Beholder"* grid exploration with 256-color VGA textures, dynamic torchlight, interactive 3D minecarts & wall vein mining, visible 3D monsters, and in-viewport turn-based combat.
- **Yendorian Tales: Book I — Chapter 2** *(1996)* — Seamless 68-block first-person RPG across Port Hope, Blackwing Mines, and the Lost Isles.
- **Yendorian Tales: The Tyrants of Thaine** *(1997)* — First-person RPG expansion featuring environmental hazards, dungeon puzzles, and Stronghold building.

## Architecture & Documentation

- **[`PLAN.md`](./PLAN.md)** — Master 4-Phase Implementation Plan, repository layout, architecture diagrams, and quality gates.
- **[`docs/BINARY_FORMATS.md`](./docs/BINARY_FORMATS.md)** — Reverse-engineered DOS binary file layouts (`WORLD.DAT`, `TOWN.DAT`, `MINE.DAT`, `PICTURES.VGA`, `PROG*.EXE`, `.CMF` OPL2 FM music, `.VOC` digitized SFX/voices).
- **[`docs/GAME_DESIGN_AND_RULES.md`](./docs/GAME_DESIGN_AND_RULES.md)** — Unified 4-hero / 9-class / 13-skill RPG rules, Book I 1:1 2D-to-3D world & minecart adaptation, hybrid keyword dialogue, dual HUD modes, and cross-book `PartyChronicle` continuity.

## Tech Stack

- **3D Renderer**: [Three.js](https://threejs.org/) (WebGL2, streamed `32×32` 3D grid chunks, torch/spell point lighting, animated 2D VGA billboards, custom water/portal palette-shimmer shaders)
- **UI Overlay**: [Preact](https://preactjs.com/) + [`@preact/signals`](https://github.com/preactjs/signals) + modern CSS (Widescreen & Classic 4:3 HUD modes, interactive Automap, Quest & Clue Journal, Dev World Inspector)
- **Audio**: Native WebAudio YM3812 (OPL2) FM synthesizer for `.CMF` soundtracks + `.VOC` digitized SFX/voice decoder + procedural dungeon cave reverb
- **Persistence**: Pure static client-side web app using `IndexedDB` multi-slot saves, rolling autosaves, and `.json` save/party export & import (deployable to GitHub Pages)
- **Tooling & Tests**: TypeScript, Vite, Vitest, and Playwright

## Development Roadmap & Issue Tracking

Development is organized on GitHub Issues into **Epics → Tasks → Subtasks** mapped across four phases:

1. **Phase 1**: Offline DOS Binary Extraction Pipeline & Unified WebGL2 Engine Core
2. **Phase 2**: *Yendorian Tales: Book I Remastered* (Complete Playable Campaign + Books 2 & 3 3D World Inspector)
3. **Phase 3**: *Yendorian Tales: Book I — Chapter 2* (Full Campaign & Party Import)
4. **Phase 4**: *Yendorian Tales: The Tyrants of Thaine* (Full Campaign, Hazards & Stronghold Builder)

## Attribution

Original *Yendorian Tales* trilogy created by **SW Games / SmithWare** and published by **Spectrum Pacific Publishing** (1994–1997). Engine & remaster code in this repository is clean-room TypeScript/WebGL2 built for historical preservation and modern browser playability.
