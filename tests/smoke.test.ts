import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import {
  APP_SCREENS,
  ATLAS_CATEGORIES,
  ATTRIBUTE_KEYS,
  BOOK_IDS,
  CELL_KINDS,
  CELL_WORLD_HEIGHT,
  CELL_WORLD_WIDTH,
  CHARACTER_CLASSES,
  CHRONICLE_SCHEMA_VERSION,
  CHUNK_SIZE,
  CLASS_ARCHETYPES,
  COMBAT_SPEEDS,
  DEFAULT_SETTINGS,
  DIFFICULTY_MODES,
  EQUIP_SLOTS,
  FACINGS,
  FACING_LABELS,
  FACING_NAMES,
  FACING_VECTORS,
  HERO_GENDERS,
  HUD_MODES,
  INPUT_ACTION_TYPES,
  LIGHTING_PROFILES,
  MAX_AUTOSAVE_SLOTS,
  MAX_PARTY_SIZE,
  MONSTER_ANIMATION_STATES,
  MUSIC_MOODS,
  ORE_TYPES,
  RAIL_SHAPES,
  SAVE_AUTOSAVE_REASONS,
  SAVE_SCHEMA_VERSION,
  SKILL_KEYS,
  VIEWPORT_MODES,
  WORLD_LAYER_IDS,
} from '../src/engine/types';

import type {
  AssetManifest,
  Book1CellDecoded,
  EntityBillboardSpec,
  Facing,
  GameSaveData,
  HeroAttributes,
  HeroEquipment,
  HeroSkills,
  InputAction,
  OreInventory,
  PartyChronicle,
  UnifiedCell,
  UnifiedWorldMap,
  WorldBlockInfo,
} from '../src/engine/types';

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
}

describe('Canonical RPG & World Taxonomy Constants', () => {
  it('exports the exact 3 books and 3 Book I world layers', () => {
    expect(BOOK_IDS).toEqual(['book1', 'book2', 'book3']);
    expect(BOOK_IDS).toHaveLength(3);
    expect(Object.isFrozen(BOOK_IDS)).toBe(true);

    expect(WORLD_LAYER_IDS).toEqual(['world', 'town', 'mine']);
    expect(WORLD_LAYER_IDS).toHaveLength(3);
    expect(Object.isFrozen(WORLD_LAYER_IDS)).toBe(true);
  });

  it('exports 9 unique character classes evenly grouped across 3 archetypes', () => {
    expect(CHARACTER_CLASSES).toHaveLength(9);
    expect(new Set(CHARACTER_CLASSES).size).toBe(9);
    expect(CHARACTER_CLASSES).toEqual([
      'fighter',
      'ranger',
      'rogue',
      'paladin',
      'cleric',
      'druid',
      'mage',
      'sorcerer',
      'alchemist',
    ]);

    const counts = { martial: 0, clerical: 0, arcane: 0 };
    for (const cls of CHARACTER_CLASSES) {
      counts[CLASS_ARCHETYPES[cls]] += 1;
    }
    expect(counts).toEqual({ martial: 3, clerical: 3, arcane: 3 });
  });

  it('exports 6 attributes, 13 skills, and 10 equipment slots', () => {
    expect(ATTRIBUTE_KEYS).toEqual(['str', 'int', 'wis', 'dex', 'con', 'cha']);
    expect(ATTRIBUTE_KEYS).toHaveLength(6);
    expect(new Set(ATTRIBUTE_KEYS).size).toBe(6);

    expect(SKILL_KEYS).toHaveLength(13);
    expect(new Set(SKILL_KEYS).size).toBe(13);
    expect(SKILL_KEYS).toEqual([
      'slashing',
      'bashing',
      'piercing',
      'archery',
      'shieldParry',
      'dodging',
      'lockpickingTraps',
      'mapping',
      'linguistics',
      'miningAppraisal',
      'arcaneLore',
      'divineLore',
      'merchantry',
    ]);

    expect(EQUIP_SLOTS).toHaveLength(10);
    expect(new Set(EQUIP_SLOTS).size).toBe(10);
    expect(EQUIP_SLOTS).toEqual([
      'mainHand',
      'offHand',
      'ranged',
      'ammo',
      'body',
      'helm',
      'boots',
      'cloak',
      'ring',
      'amulet',
    ]);
  });

  it('exports 23 cell kinds, 8 ore types, 8 rail shapes, and mode catalogs', () => {
    expect(CELL_KINDS).toHaveLength(23);
    expect(new Set(CELL_KINDS).size).toBe(23);
    expect(CELL_KINDS).toContain('void');
    expect(CELL_KINDS).toContain('rail_track');
    expect(CELL_KINDS).toContain('rail_broken');
    expect(CELL_KINDS).toContain('ore_vein');
    expect(CELL_KINDS).toContain('nuore_vein');

    expect(ORE_TYPES).toEqual([
      'lead',
      'iron',
      'copper',
      'nickel',
      'silver',
      'gold',
      'platinum',
      'nuore',
    ]);
    expect(ORE_TYPES).toHaveLength(8);

    expect(RAIL_SHAPES).toHaveLength(8);
    expect(new Set(RAIL_SHAPES).size).toBe(8);

    expect(LIGHTING_PROFILES).toEqual(['outdoor', 'town', 'mine', 'dungeon']);
    expect(MUSIC_MOODS).toEqual([
      'title',
      'town',
      'overworld',
      'mine',
      'combat',
      'shop',
      'cutscene',
    ]);
    expect(VIEWPORT_MODES).toEqual(['widescreen', 'classic43']);
    expect(HUD_MODES).toEqual(['modern', 'classic']);
    expect(DIFFICULTY_MODES).toEqual(['classic', 'modern']);
    expect(COMBAT_SPEEDS).toEqual(['1x', '2x', 'instant']);
    expect(APP_SCREENS).toEqual(['tome', 'cutscene', 'world']);
    expect(HERO_GENDERS).toEqual(['male', 'female', 'neutral']);
    expect(SAVE_AUTOSAVE_REASONS).toEqual(['transition', 'rest']);
    expect(MONSTER_ANIMATION_STATES).toEqual(['idle', 'attack', 'pain']);
    expect(INPUT_ACTION_TYPES).toHaveLength(16);
    expect(new Set(INPUT_ACTION_TYPES).size).toBe(16);
    expect(ATLAS_CATEGORIES.length).toBeGreaterThanOrEqual(12);
  });
});

describe('Facing Vectors & World Geometry Invariants', () => {
  it('defines 4 cardinal facings with unit vectors matching Three.js -Z North convention', () => {
    expect(FACINGS).toEqual([0, 1, 2, 3]);
    expect(FACING_LABELS).toEqual({ 0: 'N', 1: 'E', 2: 'S', 3: 'W' });
    expect(FACING_NAMES).toEqual({ 0: 'North', 1: 'East', 2: 'South', 3: 'West' });

    for (const facing of FACINGS) {
      const vec = FACING_VECTORS[facing];
      expect(Object.isFrozen(vec)).toBe(true);
      expect(vec.dx * vec.dx + vec.dy * vec.dy).toBe(1);
      expect(vec.dy).toBe(vec.dz);

      // Forward direction (-sin(yaw), -cos(yaw)) matches (dx, dz)
      expect(-Math.sin(vec.yawRad)).toBeCloseTo(vec.dx, 12);
      expect(-Math.cos(vec.yawRad)).toBeCloseTo(vec.dz, 12);

      // Opposite facing cancels out cleanly
      const opposite = ((facing + 2) % 4) as Facing;
      const oppVec = FACING_VECTORS[opposite];
      expect(vec.dx + oppVec.dx).toBe(0);
      expect(vec.dy + oppVec.dy).toBe(0);
      expect(vec.dz + oppVec.dz).toBe(0);
    }
  });

  it('defines 32x32 chunk size and 1.5:1 classic corridor aspect ratio', () => {
    expect(CHUNK_SIZE).toBe(32);
    expect(CELL_WORLD_WIDTH).toBe(3.0);
    expect(CELL_WORLD_HEIGHT).toBe(2.0);
    expect(CELL_WORLD_WIDTH / CELL_WORLD_HEIGHT).toBe(1.5);
  });
});

describe('Settings & Persistence Schema Constants', () => {
  it('exports frozen DEFAULT_SETTINGS with valid defaults and bounded volumes', () => {
    expect(Object.isFrozen(DEFAULT_SETTINGS)).toBe(true);
    expect(DEFAULT_SETTINGS.viewportMode).toBe('widescreen');
    expect(DEFAULT_SETTINGS.hudMode).toBe('modern');
    expect(DEFAULT_SETTINGS.difficulty).toBe('modern');
    expect(DEFAULT_SETTINGS.classicStep).toBe(false);
    expect(DEFAULT_SETTINGS.headBob).toBe(true);
    expect(DEFAULT_SETTINGS.combatSpeed).toBe('1x');
    expect(DEFAULT_SETTINGS.crtScanlines).toBe(false);
    expect(DEFAULT_SETTINGS.dungeonReverb).toBe(true);
    expect(DEFAULT_SETTINGS.muted).toBe(false);
    expect(DEFAULT_SETTINGS.subtitles).toBe(true);

    expect(Number.isFinite(DEFAULT_SETTINGS.musicVolume)).toBe(true);
    expect(DEFAULT_SETTINGS.musicVolume).toBeGreaterThanOrEqual(0);
    expect(DEFAULT_SETTINGS.musicVolume).toBeLessThanOrEqual(1);

    expect(Number.isFinite(DEFAULT_SETTINGS.sfxVolume)).toBe(true);
    expect(DEFAULT_SETTINGS.sfxVolume).toBeGreaterThanOrEqual(0);
    expect(DEFAULT_SETTINGS.sfxVolume).toBeLessThanOrEqual(1);
  });

  it('exports positive integer schema version and party/autosave limits', () => {
    expect(Number.isInteger(SAVE_SCHEMA_VERSION)).toBe(true);
    expect(SAVE_SCHEMA_VERSION).toBeGreaterThanOrEqual(1);
    expect(Number.isInteger(CHRONICLE_SCHEMA_VERSION)).toBe(true);
    expect(CHRONICLE_SCHEMA_VERSION).toBeGreaterThanOrEqual(1);
    expect(MAX_PARTY_SIZE).toBe(4);
    expect(MAX_AUTOSAVE_SLOTS).toBe(3);
  });
});

describe('UnifiedWorldMap, UnifiedCell & Cross-Book Contract Usability', () => {
  it('supports UnifiedWorldMap queries with safe out-of-bounds fallback and nested cell features', () => {
    const voidCell: UnifiedCell = {
      kind: 'void',
      passable: false,
      water: false,
      ceiling: false,
      wallTexId: 0,
      floorTexId: 0,
      ceilingTexId: 0,
      rawFlags: 0,
    };

    const grid: UnifiedCell[] = [
      {
        kind: 'rail_track',
        passable: true,
        water: false,
        ceiling: true,
        wallTexId: 0,
        floorTexId: 12,
        ceilingTexId: 13,
        rail: { shape: 'straight_ns', broken: false },
        rawFlags: 0x00010002,
      },
      {
        kind: 'nuore_vein',
        passable: false,
        water: false,
        ceiling: true,
        wallTexId: 44,
        floorTexId: 12,
        ceilingTexId: 13,
        vein: { oreType: 'nuore', depleted: false },
        rawFlags: 0x00020083,
      },
      {
        kind: 'door',
        passable: false,
        water: false,
        ceiling: true,
        wallTexId: 20,
        floorTexId: 12,
        ceilingTexId: 13,
        door: { open: false, locked: true, facing: 0, texId: 5 },
        rawFlags: 0x40030002,
      },
      {
        kind: 'portal',
        passable: true,
        water: false,
        ceiling: true,
        wallTexId: 0,
        floorTexId: 12,
        ceilingTexId: 13,
        portal: { targetMapId: 'book1:world', targetX: 128, targetY: 96, targetFacing: 2 },
        shimmer: 'portal',
        rawFlags: 0x80040002,
      },
    ];

    const map: UnifiedWorldMap = {
      book: 'book1',
      mapId: 'book1:mine',
      width: 2,
      height: 2,
      defaultLighting: 'mine',
      getCell(x: number, y: number): UnifiedCell {
        if (x < 0 || y < 0 || x >= this.width || y >= this.height) {
          return voidCell;
        }
        return grid[y * this.width + x] ?? voidCell;
      },
      getBlockInfo(): WorldBlockInfo {
        return { code: 'M1', name: 'Northern Mountains Mine', lighting: 'mine' };
      },
    };

    expect(map.getCell(0, 0).rail?.shape).toBe('straight_ns');
    expect(map.getCell(1, 0).vein?.oreType).toBe('nuore');
    expect(map.getCell(0, 1).door?.locked).toBe(true);
    expect(map.getCell(1, 1).portal?.targetMapId).toBe('book1:world');
    expect(map.getCell(1, 1).shimmer).toBe('portal');
    expect(map.getCell(-1, 0).kind).toBe('void');
    expect(map.getCell(99, 99).passable).toBe(false);
    expect(map.getBlockInfo?.(0, 0)?.lighting).toBe('mine');
  });

  it('constructs valid Book1CellDecoded, EntityBillboardSpec, Save, Chronicle, Manifest, and InputAction payloads', () => {
    const decoded: Book1CellDecoded = {
      sheet: 3,
      playerFlags: 0x8,
      npcFlags: 0x0,
      tileId: 483,
      triggerFlags: 0,
      flags: 0x01e30083,
      passable: false,
      water: false,
      door: false,
      portal: false,
      enemyImpass: false,
      semanticKind: 'mountain',
    };
    expect(decoded.tileId).toBe(483);

    const billboard: EntityBillboardSpec = {
      id: 'monster-1',
      kind: 'monster',
      gridX: 10,
      gridY: 12,
      spriteAtlasId: 'book2:monsters',
      baseFrameIndex: 0,
      frameCount: 10,
      idleMode: 'pingPong',
      animationState: 'idle',
      translucent: true,
    };
    expect(billboard.frameCount).toBe(10);

    const attrs: HeroAttributes = { str: 14, int: 10, wis: 10, dex: 12, con: 13, cha: 9 };
    const skills: HeroSkills = {
      slashing: 2,
      bashing: 1,
      piercing: 0,
      archery: 1,
      shieldParry: 2,
      dodging: 1,
      lockpickingTraps: 0,
      mapping: 1,
      linguistics: 0,
      miningAppraisal: 1,
      arcaneLore: 0,
      divineLore: 0,
      merchantry: 0,
    };
    const equip: HeroEquipment = {
      mainHand: null,
      offHand: null,
      ranged: null,
      ammo: null,
      body: null,
      helm: null,
      boots: null,
      cloak: null,
      ring: null,
      amulet: null,
    };
    const ore: OreInventory = {
      lead: 0,
      iron: 2,
      copper: 0,
      nickel: 0,
      silver: 0,
      gold: 0,
      platinum: 0,
      nuore: 1,
    };

    const save: GameSaveData = {
      schemaVersion: SAVE_SCHEMA_VERSION,
      book: 'book1',
      mapId: 'book1:town',
      areaName: 'Saccate',
      pose: { x: 16, y: 16, facing: 0 },
      torchLit: false,
      torchFuel: 100,
      playTimeSeconds: 0,
      savedAt: '2026-12-27T00:00:00.000Z',
      party: {
        heroes: [
          {
            id: 'hero-1',
            name: 'Squire',
            gender: 'male',
            characterClass: 'fighter',
            portraitId: 'portrait_0',
            level: 1,
            xp: 0,
            hp: 30,
            maxHp: 30,
            mp: 0,
            maxMp: 0,
            attributes: attrs,
            skills,
            equipment: equip,
            backpack: [],
            knownSpellIds: [],
            statuses: [],
          },
        ],
        activeHeroIndex: 0,
        gold: 100,
        food: 20,
        torches: 3,
        ore,
        processedNuore: 0,
        hasHorse: false,
        hasBoat: false,
        hasMineCart: false,
        hasMiningTools: false,
        ridingMineCart: false,
        sharedBackpack: [],
      },
      world: {
        openedChestIds: [],
        unlockedDoorKeys: [],
        repairedRailKeys: [],
        depletedVeinKeys: [],
        questFlags: {},
        discoveredTopics: {},
        exploredChunks: {},
        journalEntries: [],
        mapPins: [],
      },
      settings: { ...DEFAULT_SETTINGS },
    };
    expect(save.schemaVersion).toBe(1);

    const chronicle: PartyChronicle = {
      schemaVersion: CHRONICLE_SCHEMA_VERSION,
      id: 'chron-1',
      partyName: 'Heroes of Yendor',
      completedBook: 'book1',
      completedAt: '2026-12-27T00:00:00.000Z',
      difficulty: 'modern',
      playTimeSeconds: 3600,
      heroes: [
        {
          name: 'Squire',
          gender: 'male',
          characterClass: 'fighter',
          portraitId: 'portrait_0',
          finalLevel: 12,
          heirloomBonus: { str: 2, con: 1 },
        },
      ],
      deeds: ['Recovered the Orb of Zamora'],
    };
    expect(chronicle.completedBook).toBe('book1');

    const manifest: AssetManifest = {
      version: 1,
      generatedAt: '2026-12-27T00:00:00.000Z',
      books: {
        book1: { title: 'Book I', maps: [], palettesPath: '', atlases: {}, dataPaths: {} },
        book2: { title: 'Chapter 2', maps: [], palettesPath: '', atlases: {}, dataPaths: {} },
        book3: { title: 'Tyrants of Thaine', maps: [], palettesPath: '', atlases: {}, dataPaths: {} },
      },
      audio: { cmf: [], sfx: [] },
      files: {},
    };
    expect(manifest.version).toBe(1);

    const actions: InputAction[] = [
      { type: 'moveForward', source: 'keyboard', repeat: false },
      { type: 'selectHero', source: 'keyboard', heroIndex: 2 },
      { type: 'freelookMove', source: 'mouse', deltaX: 12, deltaY: -4 },
      { type: 'cancel', source: 'gamepad' },
    ];
    expect(actions).toHaveLength(4);
  });
});

describe('Pure-TS Architectural Boundary & Environment Sanity', () => {
  it('keeps src/engine/types.ts completely free of DOM, WebGL, Three.js, Preact, or Node imports', () => {
    const typesPath = fileURLToPath(new URL('../src/engine/types.ts', import.meta.url));
    const raw = readFileSync(typesPath, 'utf8');
    const codeOnly = stripComments(raw);

    // Zero imports or dynamic requires
    expect(codeOnly).not.toMatch(/^\s*import\s+/m);
    expect(codeOnly).not.toMatch(/\brequire\s*\(/);
    expect(codeOnly).not.toMatch(/\bimport\s*\(/);

    // Zero browser/DOM/WebGL/Three/Node global references in executable/type code
    expect(codeOnly).not.toMatch(
      /\b(window|document|HTMLElement|HTMLCanvasElement|WebGL2RenderingContext|AudioContext|IDBDatabase|THREE|process|Buffer)\b/,
    );
  });

  it('provides typed arrays and structuredClone in the Vitest environment', () => {
    const pcm = new Float32Array(4);
    pcm[0] = 0.25;
    expect(pcm.byteLength).toBe(16);

    const bytes = new Uint8Array([0x43, 0x54, 0x4d, 0x46]);
    expect(String.fromCharCode(...bytes)).toBe('CTMF');

    const cloned = structuredClone(DEFAULT_SETTINGS);
    expect(cloned).toEqual(DEFAULT_SETTINGS);
    expect(cloned).not.toBe(DEFAULT_SETTINGS);
  });
});
