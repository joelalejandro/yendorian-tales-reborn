import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import {
  ATTRIBUTE_KEYS,
  BOOK_IDS,
  CHARACTER_CLASSES,
  CHRONICLE_SCHEMA_VERSION,
  COMBAT_SPEEDS,
  DEFAULT_SETTINGS,
  DIFFICULTY_MODES,
  EQUIP_SLOTS,
  FACINGS,
  HERO_GENDERS,
  HUD_MODES,
  MAX_AUTOSAVE_SLOTS,
  ORE_TYPES,
  SAVE_SCHEMA_VERSION,
  SKILL_KEYS,
  VIEWPORT_MODES,
  type BookId,
  type CharacterClass,
  type ChronicleHeroSnapshot,
  type CombatSpeed,
  type DifficultyMode,
  type Facing,
  type GameSaveData,
  type HeroAttributes,
  type HeroEquipment,
  type HeroGender,
  type HeroSkills,
  type HeroState,
  type HudMode,
  type OreInventory,
  type PartyChronicle,
  type PartyState,
  type SaveAutosaveReason,
  type SaveSlot,
  type SaveSlotMeta,
  type SaveValidationErrorCode,
  type Settings,
  type ViewportMode,
  type WorldProgressState,
} from './types';

export const SAVE_DB_NAME = 'yendorian-tales-reborn';
export const SAVE_DB_VERSION = 1;
export const SETTINGS_STORAGE_KEY = 'yendorian-tales-reborn:settings:v1';

interface YendorSaveDbSchema extends DBSchema {
  saves: {
    key: string;
    value: SaveSlot;
    indexes: {
      'by-savedAt': string;
      'by-isAutosave': number;
    };
  };
  chronicles: {
    key: string;
    value: PartyChronicle;
    indexes: {
      'by-completedAt': string;
    };
  };
}

export class SaveValidationError extends Error {
  readonly code: SaveValidationErrorCode;

  constructor(code: SaveValidationErrorCode, message: string) {
    super(message);
    this.name = 'SaveValidationError';
    this.code = code;
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isBookId(value: unknown): value is BookId {
  return typeof value === 'string' && (BOOK_IDS as readonly string[]).includes(value);
}

function isFacing(value: unknown): value is Facing {
  return typeof value === 'number' && (FACINGS as readonly number[]).includes(value);
}

function isCharacterClass(value: unknown): value is CharacterClass {
  return typeof value === 'string' && (CHARACTER_CLASSES as readonly string[]).includes(value);
}

function isHeroGender(value: unknown): value is HeroGender {
  return typeof value === 'string' && (HERO_GENDERS as readonly string[]).includes(value);
}

function isViewportMode(value: unknown): value is ViewportMode {
  return typeof value === 'string' && (VIEWPORT_MODES as readonly string[]).includes(value);
}

function isHudMode(value: unknown): value is HudMode {
  return typeof value === 'string' && (HUD_MODES as readonly string[]).includes(value);
}

function isDifficultyMode(value: unknown): value is DifficultyMode {
  return typeof value === 'string' && (DIFFICULTY_MODES as readonly string[]).includes(value);
}

function isCombatSpeed(value: unknown): value is CombatSpeed {
  return typeof value === 'string' && (COMBAT_SPEEDS as readonly string[]).includes(value);
}

function clamp01(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(0, Math.min(1, value));
}

export function createDefaultSettings(overrides?: Partial<Settings>): Settings {
  return {
    ...DEFAULT_SETTINGS,
    ...overrides,
  };
}

export function sanitizeSettings(raw: unknown): Settings {
  if (!isPlainObject(raw)) {
    return createDefaultSettings();
  }
  return {
    viewportMode: isViewportMode(raw['viewportMode'])
      ? raw['viewportMode']
      : DEFAULT_SETTINGS.viewportMode,
    hudMode: isHudMode(raw['hudMode']) ? raw['hudMode'] : DEFAULT_SETTINGS.hudMode,
    difficulty: isDifficultyMode(raw['difficulty'])
      ? raw['difficulty']
      : DEFAULT_SETTINGS.difficulty,
    classicStep:
      typeof raw['classicStep'] === 'boolean'
        ? raw['classicStep']
        : DEFAULT_SETTINGS.classicStep,
    headBob: typeof raw['headBob'] === 'boolean' ? raw['headBob'] : DEFAULT_SETTINGS.headBob,
    combatSpeed: isCombatSpeed(raw['combatSpeed'])
      ? raw['combatSpeed']
      : DEFAULT_SETTINGS.combatSpeed,
    crtScanlines:
      typeof raw['crtScanlines'] === 'boolean'
        ? raw['crtScanlines']
        : DEFAULT_SETTINGS.crtScanlines,
    dungeonReverb:
      typeof raw['dungeonReverb'] === 'boolean'
        ? raw['dungeonReverb']
        : DEFAULT_SETTINGS.dungeonReverb,
    musicVolume: clamp01(raw['musicVolume'], DEFAULT_SETTINGS.musicVolume),
    sfxVolume: clamp01(raw['sfxVolume'], DEFAULT_SETTINGS.sfxVolume),
    muted: typeof raw['muted'] === 'boolean' ? raw['muted'] : DEFAULT_SETTINGS.muted,
    subtitles:
      typeof raw['subtitles'] === 'boolean' ? raw['subtitles'] : DEFAULT_SETTINGS.subtitles,
  };
}

export function createDefaultAttributes(overrides?: Partial<HeroAttributes>): HeroAttributes {
  return {
    str: 14,
    int: 12,
    wis: 12,
    dex: 13,
    con: 14,
    cha: 11,
    ...overrides,
  };
}

export function createDefaultSkills(overrides?: Partial<HeroSkills>): HeroSkills {
  return {
    slashing: 18,
    bashing: 12,
    piercing: 12,
    archery: 10,
    shieldParry: 14,
    dodging: 12,
    lockpickingTraps: 10,
    mapping: 15,
    linguistics: 10,
    miningAppraisal: 16,
    arcaneLore: 10,
    divineLore: 10,
    merchantry: 12,
    ...overrides,
  };
}

export function createEmptyEquipment(overrides?: Partial<HeroEquipment>): HeroEquipment {
  return {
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
    ...overrides,
  };
}

export function createDefaultOreInventory(overrides?: Partial<OreInventory>): OreInventory {
  return {
    lead: 0,
    iron: 0,
    copper: 0,
    nickel: 0,
    silver: 0,
    gold: 0,
    platinum: 0,
    nuore: 0,
    ...overrides,
  };
}

export function createDefaultParty(): PartyState {
  const heroes: HeroState[] = [
    {
      id: 'hero-1',
      name: 'Aldric',
      gender: 'male',
      characterClass: 'fighter',
      portraitId: 'portrait-0',
      level: 1,
      xp: 0,
      hp: 36,
      maxHp: 36,
      mp: 0,
      maxMp: 0,
      attributes: createDefaultAttributes({ str: 16, con: 15 }),
      skills: createDefaultSkills({ slashing: 24, shieldParry: 20 }),
      equipment: createEmptyEquipment(),
      backpack: [],
      knownSpellIds: [],
      statuses: [],
    },
    {
      id: 'hero-2',
      name: 'Lyra',
      gender: 'female',
      characterClass: 'cleric',
      portraitId: 'portrait-1',
      level: 1,
      xp: 0,
      hp: 28,
      maxHp: 28,
      mp: 24,
      maxMp: 24,
      attributes: createDefaultAttributes({ wis: 16, cha: 14 }),
      skills: createDefaultSkills({ bashing: 18, divineLore: 22 }),
      equipment: createEmptyEquipment(),
      backpack: [],
      knownSpellIds: [1, 2],
      statuses: [],
    },
    {
      id: 'hero-3',
      name: 'Kael',
      gender: 'male',
      characterClass: 'rogue',
      portraitId: 'portrait-2',
      level: 1,
      xp: 0,
      hp: 26,
      maxHp: 26,
      mp: 8,
      maxMp: 8,
      attributes: createDefaultAttributes({ dex: 17, cha: 13 }),
      skills: createDefaultSkills({ piercing: 20, lockpickingTraps: 24, dodging: 20 }),
      equipment: createEmptyEquipment(),
      backpack: [],
      knownSpellIds: [],
      statuses: [],
    },
    {
      id: 'hero-4',
      name: 'Seraphina',
      gender: 'female',
      characterClass: 'mage',
      portraitId: 'portrait-3',
      level: 1,
      xp: 0,
      hp: 22,
      maxHp: 22,
      mp: 32,
      maxMp: 32,
      attributes: createDefaultAttributes({ int: 17, wis: 14 }),
      skills: createDefaultSkills({ arcaneLore: 24, linguistics: 18 }),
      equipment: createEmptyEquipment(),
      backpack: [],
      knownSpellIds: [10, 11],
      statuses: [],
    },
  ];

  return {
    heroes,
    activeHeroIndex: 0,
    gold: 250,
    food: 40,
    torches: 12,
    ore: createDefaultOreInventory(),
    processedNuore: 0,
    hasHorse: false,
    hasBoat: false,
    hasMineCart: false,
    hasMiningTools: true,
    ridingMineCart: false,
    sharedBackpack: [],
  };
}

export function createDefaultWorldProgress(): WorldProgressState {
  return {
    openedChestIds: [],
    unlockedDoorKeys: [],
    repairedRailKeys: [],
    depletedVeinKeys: [],
    questFlags: {},
    discoveredTopics: {},
    exploredChunks: {},
    journalEntries: [],
    mapPins: [],
  };
}

export function validateSaveData(raw: unknown): GameSaveData {
  if (!isPlainObject(raw)) {
    throw new SaveValidationError('INVALID_SCHEMA', 'Save payload must be a JSON object.');
  }

  if (!('schemaVersion' in raw)) {
    throw new SaveValidationError('MISSING_FIELD', 'Missing required field: schemaVersion.');
  }
  if (raw['schemaVersion'] !== SAVE_SCHEMA_VERSION) {
    throw new SaveValidationError(
      'UNSUPPORTED_VERSION',
      `Unsupported save schemaVersion: ${String(raw['schemaVersion'])} (expected ${SAVE_SCHEMA_VERSION}).`,
    );
  }

  const requiredFields = ['book', 'mapId', 'pose', 'party', 'world', 'settings', 'savedAt'] as const;
  for (const field of requiredFields) {
    if (!(field in raw) || raw[field] === undefined || raw[field] === null) {
      throw new SaveValidationError('MISSING_FIELD', `Missing required save field: ${field}.`);
    }
  }

  if (!isBookId(raw['book'])) {
    throw new SaveValidationError('CORRUPT_DATA', `Invalid book identifier: ${String(raw['book'])}.`);
  }

  if (typeof raw['mapId'] !== 'string' || raw['mapId'].trim().length === 0) {
    throw new SaveValidationError('CORRUPT_DATA', 'Save mapId must be a non-empty string.');
  }

  const poseRaw = raw['pose'];
  if (!isPlainObject(poseRaw)) {
    throw new SaveValidationError('INVALID_SCHEMA', 'Save pose must be an object.');
  }
  const px = poseRaw['x'];
  const py = poseRaw['y'];
  const pf = poseRaw['facing'];
  if (
    typeof px !== 'number' ||
    typeof py !== 'number' ||
    !Number.isFinite(px) ||
    !Number.isFinite(py) ||
    px < 0 ||
    py < 0
  ) {
    throw new SaveValidationError(
      'CORRUPT_DATA',
      `Invalid pose coordinates (${String(px)}, ${String(py)}): must be finite non-negative numbers.`,
    );
  }
  if (!isFacing(pf)) {
    throw new SaveValidationError(
      'CORRUPT_DATA',
      `Invalid pose facing (${String(pf)}): must be 0, 1, 2, or 3.`,
    );
  }

  const partyRaw = raw['party'];
  if (!isPlainObject(partyRaw)) {
    throw new SaveValidationError('INVALID_SCHEMA', 'Save party must be an object.');
  }
  const heroesRaw = partyRaw['heroes'];
  if (!Array.isArray(heroesRaw) || heroesRaw.length === 0 || heroesRaw.length > 4) {
    throw new SaveValidationError(
      'CORRUPT_DATA',
      'Save party.heroes must contain between 1 and 4 heroes.',
    );
  }

  const validatedHeroes: HeroState[] = heroesRaw.map((h, idx) => {
    if (!isPlainObject(h)) {
      throw new SaveValidationError('CORRUPT_DATA', `Hero at index ${idx} is not an object.`);
    }
    if (typeof h['name'] !== 'string' || h['name'].trim().length === 0) {
      throw new SaveValidationError('CORRUPT_DATA', `Hero at index ${idx} is missing a valid name.`);
    }
    if (!isCharacterClass(h['characterClass'])) {
      throw new SaveValidationError(
        'CORRUPT_DATA',
        `Hero "${h['name']}" has invalid characterClass: ${String(h['characterClass'])}.`,
      );
    }
    const gender: HeroGender = isHeroGender(h['gender']) ? h['gender'] : 'neutral';
    const attrs = createDefaultAttributes();
    if (isPlainObject(h['attributes'])) {
      for (const k of ATTRIBUTE_KEYS) {
        const v = h['attributes'][k];
        if (typeof v === 'number' && Number.isFinite(v) && v >= 1) {
          attrs[k] = v;
        }
      }
    }
    const skills = createDefaultSkills();
    if (isPlainObject(h['skills'])) {
      for (const k of SKILL_KEYS) {
        const v = h['skills'][k];
        if (typeof v === 'number' && Number.isFinite(v) && v >= 0) {
          skills[k] = v;
        }
      }
    }
    const equipment = createEmptyEquipment();
    if (isPlainObject(h['equipment'])) {
      for (const slot of EQUIP_SLOTS) {
        const item = h['equipment'][slot];
        if (item === null || isPlainObject(item)) {
          equipment[slot] = item as HeroEquipment[typeof slot];
        }
      }
    }
    return {
      id: typeof h['id'] === 'string' && h['id'] ? h['id'] : `hero-${idx + 1}`,
      name: h['name'].trim(),
      gender,
      characterClass: h['characterClass'],
      portraitId:
        typeof h['portraitId'] === 'string' && h['portraitId']
          ? h['portraitId']
          : `portrait-${idx}`,
      level: typeof h['level'] === 'number' && h['level'] >= 1 ? Math.floor(h['level']) : 1,
      xp: typeof h['xp'] === 'number' && h['xp'] >= 0 ? Math.floor(h['xp']) : 0,
      hp: typeof h['hp'] === 'number' && Number.isFinite(h['hp']) ? h['hp'] : 25,
      maxHp: typeof h['maxHp'] === 'number' && h['maxHp'] >= 1 ? h['maxHp'] : 25,
      mp: typeof h['mp'] === 'number' && Number.isFinite(h['mp']) ? h['mp'] : 0,
      maxMp: typeof h['maxMp'] === 'number' && h['maxMp'] >= 0 ? h['maxMp'] : 0,
      attributes: attrs,
      skills,
      equipment,
      backpack: Array.isArray(h['backpack']) ? (h['backpack'] as HeroState['backpack']) : [],
      knownSpellIds: Array.isArray(h['knownSpellIds'])
        ? h['knownSpellIds'].filter((n): n is number => typeof n === 'number')
        : [],
      statuses: Array.isArray(h['statuses']) ? (h['statuses'] as HeroState['statuses']) : [],
    };
  });

  const ore = createDefaultOreInventory();
  if (isPlainObject(partyRaw['ore'])) {
    for (const k of ORE_TYPES) {
      const v = partyRaw['ore'][k];
      if (typeof v === 'number' && Number.isFinite(v) && v >= 0) {
        ore[k] = Math.floor(v);
      }
    }
  }

  const activeHeroIdxRaw =
    typeof partyRaw['activeHeroIndex'] === 'number' ? Math.floor(partyRaw['activeHeroIndex']) : 0;
  const activeHeroIndex = Math.max(0, Math.min(validatedHeroes.length - 1, activeHeroIdxRaw));

  const party: PartyState = {
    heroes: validatedHeroes,
    activeHeroIndex,
    gold: typeof partyRaw['gold'] === 'number' && Number.isFinite(partyRaw['gold']) ? partyRaw['gold'] : 0,
    food: typeof partyRaw['food'] === 'number' && Number.isFinite(partyRaw['food']) ? partyRaw['food'] : 0,
    torches:
      typeof partyRaw['torches'] === 'number' && Number.isFinite(partyRaw['torches'])
        ? partyRaw['torches']
        : 0,
    ore,
    processedNuore:
      typeof partyRaw['processedNuore'] === 'number' && Number.isFinite(partyRaw['processedNuore'])
        ? partyRaw['processedNuore']
        : 0,
    hasHorse: Boolean(partyRaw['hasHorse']),
    hasBoat: Boolean(partyRaw['hasBoat']),
    hasMineCart: Boolean(partyRaw['hasMineCart']),
    hasMiningTools: Boolean(partyRaw['hasMiningTools']),
    ridingMineCart: Boolean(partyRaw['ridingMineCart']),
    sharedBackpack: Array.isArray(partyRaw['sharedBackpack'])
      ? (partyRaw['sharedBackpack'] as PartyState['sharedBackpack'])
      : [],
  };

  const worldRaw = raw['world'];
  if (!isPlainObject(worldRaw)) {
    throw new SaveValidationError('INVALID_SCHEMA', 'Save world state must be an object.');
  }

  const world: WorldProgressState = {
    openedChestIds: Array.isArray(worldRaw['openedChestIds'])
      ? worldRaw['openedChestIds'].filter((n): n is number => typeof n === 'number')
      : [],
    unlockedDoorKeys: Array.isArray(worldRaw['unlockedDoorKeys'])
      ? worldRaw['unlockedDoorKeys'].filter((s): s is string => typeof s === 'string')
      : [],
    repairedRailKeys: Array.isArray(worldRaw['repairedRailKeys'])
      ? worldRaw['repairedRailKeys'].filter((s): s is string => typeof s === 'string')
      : [],
    depletedVeinKeys: Array.isArray(worldRaw['depletedVeinKeys'])
      ? worldRaw['depletedVeinKeys'].filter((s): s is string => typeof s === 'string')
      : [],
    questFlags: isPlainObject(worldRaw['questFlags'])
      ? (worldRaw['questFlags'] as WorldProgressState['questFlags'])
      : {},
    discoveredTopics: isPlainObject(worldRaw['discoveredTopics'])
      ? (worldRaw['discoveredTopics'] as WorldProgressState['discoveredTopics'])
      : {},
    exploredChunks: isPlainObject(worldRaw['exploredChunks'])
      ? (worldRaw['exploredChunks'] as WorldProgressState['exploredChunks'])
      : {},
    journalEntries: Array.isArray(worldRaw['journalEntries'])
      ? (worldRaw['journalEntries'] as WorldProgressState['journalEntries'])
      : [],
    mapPins: Array.isArray(worldRaw['mapPins'])
      ? (worldRaw['mapPins'] as WorldProgressState['mapPins'])
      : [],
  };

  const settings = sanitizeSettings(raw['settings']);
  const savedAt =
    typeof raw['savedAt'] === 'string' && raw['savedAt'].trim().length > 0
      ? raw['savedAt']
      : new Date().toISOString();

  return {
    schemaVersion: SAVE_SCHEMA_VERSION,
    book: raw['book'],
    mapId: raw['mapId'],
    areaName: typeof raw['areaName'] === 'string' ? raw['areaName'] : raw['mapId'],
    pose: {
      x: Math.floor(px),
      y: Math.floor(py),
      facing: pf,
    },
    torchLit: Boolean(raw['torchLit']),
    torchFuel:
      typeof raw['torchFuel'] === 'number' && Number.isFinite(raw['torchFuel'])
        ? raw['torchFuel']
        : 100,
    playTimeSeconds:
      typeof raw['playTimeSeconds'] === 'number' && Number.isFinite(raw['playTimeSeconds'])
        ? Math.max(0, raw['playTimeSeconds'])
        : 0,
    savedAt,
    party,
    world,
    settings,
  };
}

export function validateChronicleData(raw: unknown): PartyChronicle {
  if (!isPlainObject(raw)) {
    throw new SaveValidationError('INVALID_SCHEMA', 'PartyChronicle payload must be a JSON object.');
  }
  if (!('schemaVersion' in raw)) {
    throw new SaveValidationError('MISSING_FIELD', 'Missing required field: schemaVersion.');
  }
  if (raw['schemaVersion'] !== CHRONICLE_SCHEMA_VERSION) {
    throw new SaveValidationError(
      'UNSUPPORTED_VERSION',
      `Unsupported chronicle schemaVersion: ${String(raw['schemaVersion'])}.`,
    );
  }
  const required = ['id', 'partyName', 'completedBook', 'completedAt', 'heroes'] as const;
  for (const field of required) {
    if (!(field in raw) || raw[field] === undefined || raw[field] === null) {
      throw new SaveValidationError('MISSING_FIELD', `Missing required chronicle field: ${field}.`);
    }
  }
  if (typeof raw['id'] !== 'string' || raw['id'].trim().length === 0) {
    throw new SaveValidationError('CORRUPT_DATA', 'Chronicle id must be a non-empty string.');
  }
  if (typeof raw['partyName'] !== 'string' || raw['partyName'].trim().length === 0) {
    throw new SaveValidationError('CORRUPT_DATA', 'Chronicle partyName must be a non-empty string.');
  }
  if (!isBookId(raw['completedBook'])) {
    throw new SaveValidationError(
      'CORRUPT_DATA',
      `Invalid chronicle completedBook: ${String(raw['completedBook'])}.`,
    );
  }
  const heroesRaw = raw['heroes'];
  if (!Array.isArray(heroesRaw) || heroesRaw.length === 0 || heroesRaw.length > 4) {
    throw new SaveValidationError(
      'CORRUPT_DATA',
      'Chronicle heroes must contain between 1 and 4 snapshots.',
    );
  }
  const heroes: ChronicleHeroSnapshot[] = heroesRaw.map((h, idx) => {
    if (!isPlainObject(h) || typeof h['name'] !== 'string' || !h['name'].trim()) {
      throw new SaveValidationError('CORRUPT_DATA', `Invalid chronicle hero at index ${idx}.`);
    }
    if (!isCharacterClass(h['characterClass'])) {
      throw new SaveValidationError(
        'CORRUPT_DATA',
        `Chronicle hero "${h['name']}" has invalid class: ${String(h['characterClass'])}.`,
      );
    }
    return {
      name: h['name'].trim(),
      gender: isHeroGender(h['gender']) ? h['gender'] : 'neutral',
      characterClass: h['characterClass'],
      portraitId:
        typeof h['portraitId'] === 'string' && h['portraitId']
          ? h['portraitId']
          : `portrait-${idx}`,
      finalLevel:
        typeof h['finalLevel'] === 'number' && h['finalLevel'] >= 1
          ? Math.floor(h['finalLevel'])
          : 1,
      heirloomBonus: isPlainObject(h['heirloomBonus'])
        ? (h['heirloomBonus'] as Partial<HeroAttributes>)
        : {},
      ...(typeof h['signatureItemName'] === 'string'
        ? { signatureItemName: h['signatureItemName'] }
        : {}),
    };
  });

  return {
    schemaVersion: CHRONICLE_SCHEMA_VERSION,
    id: raw['id'].trim(),
    partyName: raw['partyName'].trim(),
    completedBook: raw['completedBook'],
    completedAt:
      typeof raw['completedAt'] === 'string' && raw['completedAt'].trim()
        ? raw['completedAt']
        : new Date().toISOString(),
    difficulty: isDifficultyMode(raw['difficulty']) ? raw['difficulty'] : 'modern',
    playTimeSeconds:
      typeof raw['playTimeSeconds'] === 'number' && Number.isFinite(raw['playTimeSeconds'])
        ? Math.max(0, raw['playTimeSeconds'])
        : 0,
    heroes,
    deeds: Array.isArray(raw['deeds'])
      ? raw['deeds'].filter((d): d is string => typeof d === 'string')
      : [],
    ...(typeof raw['checksum'] === 'string' ? { checksum: raw['checksum'] } : {}),
  };
}

function summarizeParty(party: PartyState): string {
  const avgLevel =
    party.heroes.length > 0
      ? Math.round(party.heroes.reduce((sum, h) => sum + h.level, 0) / party.heroes.length)
      : 1;
  const names = party.heroes.map((h) => h.name).join(', ');
  return `${names} (Avg Lv.${avgLevel})`;
}

function generateSlotId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${Date.now()}-${rand}`;
}

export class SaveManager {
  private readonly dbName: string;
  private dbPromise: Promise<IDBPDatabase<YendorSaveDbSchema>> | null = null;

  constructor(dbName = SAVE_DB_NAME) {
    this.dbName = dbName;
  }

  private getDb(): Promise<IDBPDatabase<YendorSaveDbSchema>> {
    if (!this.dbPromise) {
      this.dbPromise = openDB<YendorSaveDbSchema>(this.dbName, SAVE_DB_VERSION, {
        upgrade(db) {
          if (!db.objectStoreNames.contains('saves')) {
            const saveStore = db.createObjectStore('saves', { keyPath: 'meta.slotId' });
            saveStore.createIndex('by-savedAt', 'meta.savedAt');
            saveStore.createIndex('by-isAutosave', 'meta.isAutosave');
          }
          if (!db.objectStoreNames.contains('chronicles')) {
            const chronStore = db.createObjectStore('chronicles', { keyPath: 'id' });
            chronStore.createIndex('by-completedAt', 'completedAt');
          }
        },
        blocking: () => {
          void this.close();
        },
        terminated: () => {
          this.dbPromise = null;
        },
      });
    }
    return this.dbPromise;
  }

  async close(): Promise<void> {
    if (this.dbPromise) {
      const db = await this.dbPromise;
      db.close();
      this.dbPromise = null;
    }
  }

  /**
   * Saves a named manual slot. If a manual slot with the same name (case-insensitive trimmed)
   * already exists, updates it in-place to preserve slot name uniqueness.
   */
  async saveManual(name: string, rawData: GameSaveData): Promise<SaveSlot> {
    const cleanName = name.trim() || `Save ${new Date().toLocaleTimeString()}`;
    const validated = validateSaveData({
      ...rawData,
      savedAt: new Date().toISOString(),
    });

    const db = await this.getDb();
    const existingAll = await db.getAll('saves');
    const existingMatch = existingAll.find(
      (s) => !s.meta.isAutosave && s.meta.name.trim().toLowerCase() === cleanName.toLowerCase(),
    );

    const slotId = existingMatch ? existingMatch.meta.slotId : generateSlotId('manual');
    const meta: SaveSlotMeta = {
      slotId,
      name: cleanName,
      book: validated.book,
      mapId: validated.mapId,
      areaName: validated.areaName,
      pose: { ...validated.pose },
      partySummary: summarizeParty(validated.party),
      playTimeSeconds: validated.playTimeSeconds,
      savedAt: validated.savedAt,
      schemaVersion: validated.schemaVersion,
      isAutosave: false,
    };

    const slot: SaveSlot = { meta, data: validated };
    await db.put('saves', slot);
    return slot;
  }

  /**
   * Writes a rolling autosave (`transition` | `rest`) and trims older autosaves
   * so at most `MAX_AUTOSAVE_SLOTS` (3) autosaves exist.
   */
  async saveAutosave(reason: SaveAutosaveReason, rawData: GameSaveData): Promise<SaveSlot> {
    const validated = validateSaveData({
      ...rawData,
      savedAt: new Date().toISOString(),
    });

    const db = await this.getDb();
    const slotId = generateSlotId(`auto-${reason}`);
    const meta: SaveSlotMeta = {
      slotId,
      name: `Autosave (${reason === 'transition' ? 'Area Transition' : 'Party Rest'})`,
      book: validated.book,
      mapId: validated.mapId,
      areaName: validated.areaName,
      pose: { ...validated.pose },
      partySummary: summarizeParty(validated.party),
      playTimeSeconds: validated.playTimeSeconds,
      savedAt: validated.savedAt,
      schemaVersion: validated.schemaVersion,
      isAutosave: true,
      autosaveReason: reason,
    };

    const slot: SaveSlot = { meta, data: validated };
    await db.put('saves', slot);

    const allSaves = await db.getAll('saves');
    const autosaves = allSaves
      .filter((s) => s.meta.isAutosave)
      .sort((a, b) => b.meta.savedAt.localeCompare(a.meta.savedAt));

    if (autosaves.length > MAX_AUTOSAVE_SLOTS) {
      const toDelete = autosaves.slice(MAX_AUTOSAVE_SLOTS);
      const tx = db.transaction('saves', 'readwrite');
      for (const old of toDelete) {
        await tx.store.delete(old.meta.slotId);
      }
      await tx.done;
    }

    return slot;
  }

  async listSaves(): Promise<SaveSlotMeta[]> {
    const db = await this.getDb();
    const all = await db.getAll('saves');
    return all
      .map((s) => s.meta)
      .sort((a, b) => b.savedAt.localeCompare(a.savedAt));
  }

  async loadSave(slotId: string): Promise<SaveSlot | null> {
    const db = await this.getDb();
    const slot = await db.get('saves', slotId);
    if (!slot) {
      return null;
    }
    return {
      meta: slot.meta,
      data: validateSaveData(slot.data),
    };
  }

  async getLatestSave(): Promise<SaveSlot | null> {
    const all = await this.listSaves();
    const latest = all[0];
    if (!latest) {
      return null;
    }
    return this.loadSave(latest.slotId);
  }

  async deleteSave(slotId: string): Promise<boolean> {
    const db = await this.getDb();
    const existing = await db.get('saves', slotId);
    if (!existing) {
      return false;
    }
    await db.delete('saves', slotId);
    return true;
  }

  exportJson(data: GameSaveData): string {
    const validated = validateSaveData(data);
    return JSON.stringify(validated, null, 2);
  }

  importJson(rawJson: string): GameSaveData {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawJson);
    } catch (err) {
      throw new SaveValidationError(
        'INVALID_JSON',
        `Malformed JSON save file: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    return validateSaveData(parsed);
  }

  async saveChronicle(raw: PartyChronicle): Promise<PartyChronicle> {
    const validated = validateChronicleData(raw);
    const db = await this.getDb();
    await db.put('chronicles', validated);
    return validated;
  }

  async listChronicles(): Promise<PartyChronicle[]> {
    const db = await this.getDb();
    const all = await db.getAll('chronicles');
    return all.sort((a, b) => b.completedAt.localeCompare(a.completedAt));
  }

  async deleteChronicle(id: string): Promise<boolean> {
    const db = await this.getDb();
    const existing = await db.get('chronicles', id);
    if (!existing) {
      return false;
    }
    await db.delete('chronicles', id);
    return true;
  }

  exportChronicleJson(chronicle: PartyChronicle): string {
    const validated = validateChronicleData(chronicle);
    return JSON.stringify(validated, null, 2);
  }

  importChronicleJson(rawJson: string): PartyChronicle {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawJson);
    } catch (err) {
      throw new SaveValidationError(
        'INVALID_JSON',
        `Malformed JSON chronicle file: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    return validateChronicleData(parsed);
  }

  loadSettings(): Settings {
    if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
      return createDefaultSettings();
    }
    try {
      const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
      if (!raw) {
        return createDefaultSettings();
      }
      return sanitizeSettings(JSON.parse(raw));
    } catch {
      return createDefaultSettings();
    }
  }

  saveSettings(settings: Settings): Settings {
    const clean = sanitizeSettings(settings);
    if (typeof window !== 'undefined' && typeof window.localStorage !== 'undefined') {
      try {
        window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(clean));
      } catch {
        // Ignore storage quota / private-mode write errors
      }
    }
    return clean;
  }

  resetSettings(): Settings {
    const defaults = createDefaultSettings();
    return this.saveSettings(defaults);
  }
}
