# Yendorian Tales Reborn — Unified Game Design & Rules Specification

This document specifies the gameplay systems, 2D-to-3D world conversion rules, combat formulas, audio mapping, and UX patterns agreed upon during the design phase.

---

## 1. Unified 4-Hero RPG System

All three games in **Yendorian Tales Reborn** run on a unified **4-Hero Party** ruleset modeled on *Chapter 2* and *The Tyrants of Thaine*, backported cleanly into *Book I*:

### 1.1 Classes (9 Professions across 3 Archetypes)
- **Martial (Non-Magic)**:
  1. **Fighter** — Highest HP growth, heavy plate/shield mastery, frontline melee damage bonus.
  2. **Ranger** — Archery & dual-terrain specialist, outdoor movement & Mapping/perception bonus, light divine utility at higher tiers.
  3. **Rogue** — Lockpicking, Trap Disarming, Dodging, Piercing critical strikes, and Merchantry/gambling edge.
- **Clerical (Divine Magic)**:
  4. **Paladin** — Heavy armor holy warrior with healing & undead-banishing prayers.
  5. **Cleric** — Full divine spellbook (Healing, Cure Poison/Disease, Safe Chest Open, Bless, Critical Damage), blunt/mace proficiency.
  6. **Druid** — Nature/elemental divine caster, resistance buffs, outdoor & creature lore.
- **Arcane (Wizard Magic)**:
  7. **Mage** — Pure arcane spellcaster (Fireball, Lightning, Earthquake, Tremor, Acid Rain, Marker/Teleport).
  8. **Sorcerer** — Offensive battle-caster with higher MP pool & Nuore efficiency.
  9. **Alchemist** — Arcane support specialist able to refine raw **Nuore** into **Processed Nuore**, brew/amplify potions (White heal, Purple mana, Silver poison, Gold acid), and appraise/identify artifacts.

### 1.2 Attributes (6) & Skills (13)
- **Attributes**: Strength (`STR`), Intelligence (`INT`), Wisdom (`WIS`), Dexterity (`DEX`), Constitution (`CON`), Charisma (`CHA`).
- **Skills**:
  1. `Slashing` (swords, axes, halberds)
  2. `Bashing` (clubs, maces, hammers, flails, staves)
  3. `Piercing` (daggers, spears)
  4. `Archery` (slings, darts, bows, crossbows)
  5. `Shield & Parry` (block chance & melee mitigation)
  6. `Dodging` (evasion scaling with `DEX` and armor weight)
  7. `Lockpicking & Traps` (chests, locked doors, dungeon mechanisms)
  8. `Mapping` (enhances Automap: Rank 1+ shows explored terrain; Rank 3+ reveals nearby chests; Rank 5+ reveals illusionary walls & secret doors)
  9. `Linguistics` (translates Gnome, Elven, Halfling, and Ancient Wizard inscriptions/NPCs)
  10. `Mining & Appraisal` (increases ore/Nuore yield per vein strike, reduces pickaxe wear, identifies item properties)
  11. `Arcane Lore` (arcane spell learning, spell power, Nuore conservation)
  12. `Divine Lore` (divine prayer power, undead turning, chest trap sensing)
  13. `Merchantry` (shop buy/sell price modifiers, smithing & tavern gambling odds)

### 1.3 Full Paperdoll Equipment & Smithing
- **10 Equipment Slots per Hero**: `Main Hand`, `Off Hand / Shield`, `Ranged Weapon`, `Ammo Quiver`, `Body Armor`, `Helm`, `Boots`, `Cloak`, `Ring`, `Amulet`, plus party/character backpack slots.
- **Durability & Smith Enhancement**: Weapons and armor can be repaired when damaged and enhanced from `+1` up to `+5` at town Smiths (upgraded enhancement weapons display subtle VGA palette shimmer).

---

## 2. Book I 2D-to-3D World Adaptation

### 2.1 1:1 Layer Translation (`256 × 256` Grids)
- **`WORLD.DAT` (Overworld of Yendor)**:
  - Open-sky 3D terrain with horizon skybox, 3D mountain cliff walls, dense forest billboard clusters/hedgerows, dirt/cobble roads, wooden bridges, water tiles with animated VGA color-cycling shimmer, and visible town/cave/mine entrances.
  - Owning a **Horse** (`Deed to a horse` / `Magical Horse Shoe`) increases outdoor stride speed by `1.6x`. Boats/ferries enable coastal & island water crossings.
- **`TOWN.DAT` (Saccate, New Devon, Port Hope, Helsingor, Duomin, Moloch, Athaneum, Thieves' Town)**:
  - 3D timber/stone buildings with pitched/flat ceilings indoors and open sky in streets/courtyards, recessed 3D doors, shop counters, tavern tables, beds, and town signs.
  - **Visible 2D NPC Billboards**: Unlike DOS Chapter 2 (where NPCs were invisible cell triggers), Book I's roaming and stationary town citizens render as 2D VGA character sprites in the 3D streets/rooms; approaching and pressing Interact (`Space`/`F`/Click) opens the full VGA portrait conversation modal.
- **`MINE.DAT` (Northern Mountains, Coastal Caverns, Eastern Mountains, Sanctums)**:
  - Low-ambient dark 3D rock/brick corridors illuminated dynamically by party **Torches** or **Light** spells (flickering warm WebGL point light + distance fog).
  - **Interactive 3D Minecart System**:
    - Rail cells render raised 3D timber ties and iron rails on the mine floor.
    - Stepping onto intact rails while carrying a `Mine Cart` boards the cart (`2.0x` movement speed along rails, zero ore encumbrance penalty, first-person cart rim + lantern overlay).
    - **Broken Track Segments** render visibly snapped rails and halt cart movement; interacting while holding `Mining Tools` plays a repair SFX, mends the geometry into intact track, and persists the repair in save data.
  - **Ore & Nuore Wall Veins**:
    - Special mine wall faces display glinting metallic veins (Lead, Iron, Copper, Nickel, Silver, Gold, Platinum) or glowing violet/cyan **Nuore** crystal seams.
    - Interacting swings `Mining Tools` to extract ore/Nuore (scaled by `Mining & Appraisal`), which can be sold at the Mining Company Store or refined for spellcasting.

---

## 3. First-Person Combat & Difficulty Modes

- **Visible World Encounters**: Instead of Book I's frequent invisible random step-encounters, monster groups spawn as **visible 10-frame 3D billboards** patrolling corridors and roads so players can spot threats, prepare buffs, fire ranged openers, or maneuver around patrols.
- **In-Viewport Turn-Based Loop**:
  - Engaging a monster group enters turn-based rounds directly inside the 3D viewport (no separate 2D screen transition).
  - Turn order is sorted by `DEX` + initiative modifiers; the active hero's portrait glows brightly on the HUD (fixing Book I's single-blink turn indicator issue).
  - **Pacing Controls**: Toggleable `1x`, `2x`, and `Instant` animation speed + `"Quick Attack Round"` button for trash mobs.
  - **Loot Chests**: Defeating an encounter spawns a 3D treasure chest in front of the party with lock/trap inspection, Rogue disarm / Cleric safe-open spell options, and item/gold/ore/Nuore loot.
- **Difficulty Modes**:
  - **Classic 1994/1996**: Authentic original monster stats, chest payouts, and smith enhancement prices.
  - **Remastered Rebalanced** *(Default)*: Moderates encounter density, scales mid/late-game smithing (`+3`..`+5`) and training costs smoothly to prevent Book I's mid-game gold inflation, and ensures late-game guardians remain tactically engaging.

---

## 4. Hybrid Keyword Dialogue, HUD & Audio

- **Hybrid Keyword UX**:
  - NPC responses automatically highlight recognized topics as **clickable keyword chips** and add them to the town's **Known Topics** list.
  - A persistent **free-text input field** remains active in every conversation and at riddle/password doors so secret unhighlighted keywords, passwords, and riddles preserve authentic discovery gameplay.
  - Quest hooks, passwords, and lore hints automatically log into the **Quest & Clue Journal** (`J`).
- **Dual HUD Modes**:
  - **Modern Widescreen** *(Default)*: Full-bleed WebGL2 canvas with docked translucent dark-parchment panels (4 hero portraits, live mini-automap with custom pins, compass, spell/item hotbar, combat log).
  - **Classic Framed 4:3**: Retro stone-and-parchment blobber frame surrounding a `4:3` 3D viewport.
- **Audio & Subtitled Cutscenes**:
  - Extracted `.CMF` OPL2 FM tracks play natively through a WebAudio YM3812 emulator across all 3 games (mapping curated town, overworld, mine, shop, battle, and boss themes onto Book I).
  - Extracted `.VOC` digitized SFX & voiceovers play with optional underground dungeon reverb.
  - Every intro, mid-game, and ending cutscene across all 3 books includes synchronized text subtitles.
- **Cross-Book Continuity (`PartyChronicle`)**:
  - Completing Book I exports a `PartyChronicle` save token (automatically stored in `IndexedDB` and downloadable as `.json`) that can be imported when starting *Chapter 2* (and subsequently *Tyrants of Thaine*), preserving the 4 heroes' names, genders, portraits, classes, and balanced veteran heirloom bonuses.
