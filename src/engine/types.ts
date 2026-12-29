/**
 * Canonical cross-book types and immutable runtime constants for Yendorian Tales Reborn.
 *
 * Architectural boundary: Pure ECMAScript/TypeScript ONLY.
 * Zero DOM, WebGL, Three.js, Preact, IndexedDB, WebAudio, or Node built-in imports.
 */

// ---------------------------------------------------------------------------
// 1. Books, World Layers & Cardinal Geometry
// ---------------------------------------------------------------------------

export const BOOK_IDS = Object.freeze(['book1', 'book2', 'book3'] as const);
export type BookId = (typeof BOOK_IDS)[number];

export const WORLD_LAYER_IDS = Object.freeze(['world', 'town', 'mine'] as const);
export type WorldLayerId = (typeof WORLD_LAYER_IDS)[number];

/** Cardinal facing indices: 0 = N (-Z), 1 = E (+X), 2 = S (+Z), 3 = W (-X). */
export const FACINGS = Object.freeze([0, 1, 2, 3] as const);
export type Facing = (typeof FACINGS)[number];

export type FacingLabel = 'N' | 'E' | 'S' | 'W';
export type FacingName = 'North' | 'East' | 'South' | 'West';

export interface FacingVector {
  /** Grid X delta (+1 = East, -1 = West). */
  readonly dx: number;
  /** Grid Y delta (+1 = South, -1 = North). */
  readonly dy: number;
  /** World 3D Z delta (+1 = South/+Z, -1 = North/-Z). Matches dy. */
  readonly dz: number;
  /** Right-handed Y-up yaw angle in radians (0 looks down -Z / North). */
  readonly yawRad: number;
}

export const FACING_VECTORS: Readonly<Record<Facing, FacingVector>> = Object.freeze({
  0: Object.freeze({ dx: 0, dy: -1, dz: -1, yawRad: 0 }),
  1: Object.freeze({ dx: 1, dy: 0, dz: 0, yawRad: -Math.PI / 2 }),
  2: Object.freeze({ dx: 0, dy: 1, dz: 1, yawRad: Math.PI }),
  3: Object.freeze({ dx: -1, dy: 0, dz: 0, yawRad: Math.PI / 2 }),
});

export const FACING_LABELS: Readonly<Record<Facing, FacingLabel>> = Object.freeze({
  0: 'N',
  1: 'E',
  2: 'S',
  3: 'W',
});

export const FACING_NAMES: Readonly<Record<Facing, FacingName>> = Object.freeze({
  0: 'North',
  1: 'East',
  2: 'South',
  3: 'West',
});

export interface GridPoint {
  x: number;
  y: number;
}

export interface GridPose {
  x: number;
  y: number;
  facing: Facing;
}

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

/** Shared chunking and classic 1.5:1 wide corridor world dimensions. */
export const CHUNK_SIZE = 32 as const;
export const CELL_WORLD_WIDTH = 3.0 as const;
export const CELL_WORLD_HEIGHT = 2.0 as const;

// ---------------------------------------------------------------------------
// 2. Environment, Audio, Display & Gameplay Modes
// ---------------------------------------------------------------------------

export const LIGHTING_PROFILES = Object.freeze(['outdoor', 'town', 'mine', 'dungeon'] as const);
export type LightingProfile = (typeof LIGHTING_PROFILES)[number];

export const MUSIC_MOODS = Object.freeze([
  'title',
  'town',
  'overworld',
  'mine',
  'combat',
  'shop',
  'cutscene',
] as const);
export type MusicMood = (typeof MUSIC_MOODS)[number];

export const VIEWPORT_MODES = Object.freeze(['widescreen', 'classic43'] as const);
export type ViewportMode = (typeof VIEWPORT_MODES)[number];

export const HUD_MODES = Object.freeze(['modern', 'classic'] as const);
export type HudMode = (typeof HUD_MODES)[number];

/** 'classic' = authentic 1994/1996 DOS balance; 'modern' = Remastered Rebalanced default. */
export const DIFFICULTY_MODES = Object.freeze(['classic', 'modern'] as const);
export type DifficultyMode = (typeof DIFFICULTY_MODES)[number];

export const COMBAT_SPEEDS = Object.freeze(['1x', '2x', 'instant'] as const);
export type CombatSpeed = (typeof COMBAT_SPEEDS)[number];

export const APP_SCREENS = Object.freeze(['tome', 'cutscene', 'world'] as const);
export type AppScreen = (typeof APP_SCREENS)[number];

// ---------------------------------------------------------------------------
// 3. Unified 4-Hero RPG Taxonomy (9 Classes, 6 Attributes, 13 Skills, 10 Slots)
// ---------------------------------------------------------------------------

export const MAX_PARTY_SIZE = 4 as const;

export const CHARACTER_CLASSES = Object.freeze([
  'fighter',
  'ranger',
  'rogue',
  'paladin',
  'cleric',
  'druid',
  'mage',
  'sorcerer',
  'alchemist',
] as const);
export type CharacterClass = (typeof CHARACTER_CLASSES)[number];

export type ClassArchetype = 'martial' | 'clerical' | 'arcane';

export const CLASS_ARCHETYPES: Readonly<Record<CharacterClass, ClassArchetype>> = Object.freeze({
  fighter: 'martial',
  ranger: 'martial',
  rogue: 'martial',
  paladin: 'clerical',
  cleric: 'clerical',
  druid: 'clerical',
  mage: 'arcane',
  sorcerer: 'arcane',
  alchemist: 'arcane',
});

export const ATTRIBUTE_KEYS = Object.freeze(['str', 'int', 'wis', 'dex', 'con', 'cha'] as const);
export type AttributeKey = (typeof ATTRIBUTE_KEYS)[number];

export const SKILL_KEYS = Object.freeze([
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
] as const);
export type SkillKey = (typeof SKILL_KEYS)[number];

export const EQUIP_SLOTS = Object.freeze([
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
] as const);
export type EquipSlot = (typeof EQUIP_SLOTS)[number];

export const HERO_GENDERS = Object.freeze(['male', 'female', 'neutral'] as const);
export type HeroGender = (typeof HERO_GENDERS)[number];

export type StatusEffect =
  | 'poisoned'
  | 'diseased'
  | 'paralyzed'
  | 'asleep'
  | 'blessed'
  | 'hasted'
  | 'shielded'
  | 'unconscious'
  | 'dead';

// ---------------------------------------------------------------------------
// 4. Unified World Grid, Mining & Cell Taxonomy
// ---------------------------------------------------------------------------

export const ORE_TYPES = Object.freeze([
  'lead',
  'iron',
  'copper',
  'nickel',
  'silver',
  'gold',
  'platinum',
  'nuore',
] as const);
export type OreType = (typeof ORE_TYPES)[number];

export const RAIL_SHAPES = Object.freeze([
  'straight_ns',
  'straight_ew',
  'curve_ne',
  'curve_nw',
  'curve_se',
  'curve_sw',
  'junction',
  'end',
] as const);
export type RailShape = (typeof RAIL_SHAPES)[number];

export const CELL_KINDS = Object.freeze([
  'void',
  'grass',
  'forest',
  'mountain',
  'water',
  'road',
  'bridge',
  'town_wall',
  'town_floor',
  'counter',
  'bed',
  'sign',
  'mine_wall',
  'mine_floor',
  'rail_track',
  'rail_broken',
  'ore_vein',
  'nuore_vein',
  'door',
  'stairs',
  'portal',
  'chest',
  'wall',
] as const);
export type CellKind = (typeof CELL_KINDS)[number];

export type ShimmerKind = 'water' | 'portal';

export interface DoorCellState {
  open: boolean;
  locked: boolean;
  facing: Facing;
  texId: number;
  keyItemId?: number;
  passwordId?: number;
}

export interface RailCellState {
  shape: RailShape;
  broken: boolean;
}

export interface VeinCellState {
  oreType: OreType;
  depleted: boolean;
}

export interface ChestCellState {
  id: number;
  opened: boolean;
}

export interface PortalTarget {
  targetMapId: string;
  targetX: number;
  targetY: number;
  targetFacing?: Facing;
}

export interface UnifiedCell {
  kind: CellKind;
  passable: boolean;
  water: boolean;
  ceiling: boolean;
  wallTexId: number;
  floorTexId: number;
  ceilingTexId: number;
  door?: DoorCellState;
  rail?: RailCellState;
  vein?: VeinCellState;
  chest?: ChestCellState;
  portal?: PortalTarget;
  shimmer?: ShimmerKind;
  /** Preserved raw binary flags for DevInspector cell readout. */
  rawFlags: number;
}

export interface WorldBlockInfo {
  code: string;
  name: string;
  lighting: LightingProfile;
  musicTrackId?: string;
}

export interface UnifiedWorldMap {
  book: BookId;
  mapId: string;
  width: number;
  height: number;
  defaultLighting: LightingProfile;
  getCell(x: number, y: number): UnifiedCell;
  getBlockInfo?(x: number, y: number): WorldBlockInfo | null;
}

// ---------------------------------------------------------------------------
// 5. Asset Pipeline Manifest & Extracted Binary Contracts (M2 <-> M3/M4/M5)
// ---------------------------------------------------------------------------

export const ATLAS_CATEGORIES = Object.freeze([
  'wall',
  'floor',
  'ceiling',
  'sky',
  'prop',
  'monster',
  'projectile',
  'portrait',
  'icon',
  'cutscene',
  'rail',
  'vein',
  'glyph',
  'paperdoll',
] as const);
export type AtlasCategory = (typeof ATLAS_CATEGORIES)[number];

export interface AtlasFrame {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  category: AtlasCategory;
  transparentIndex?: number;
}

export interface AtlasRef {
  imagePath: string;
  framesPath: string;
}

export interface AssetFileEntry {
  path: string;
  sha256: string;
  bytes: number;
  width?: number;
  height?: number;
  count?: number;
}

export interface BookMapEntry {
  id: string;
  label: string;
  width: number;
  height: number;
  path: string;
  lighting: LightingProfile;
  layer?: WorldLayerId;
}

export interface BookManifest {
  title: string;
  maps: BookMapEntry[];
  palettesPath: string;
  atlases: Record<string, AtlasRef>;
  dataPaths: Record<string, string>;
}

export interface CmfManifestEntry {
  id: string;
  book: 'book2' | 'book3';
  index: number;
  path: string;
  bytes: number;
  sha256: string;
  mood?: MusicMood;
}

export interface SfxManifestEntry {
  id: string;
  book: 'book2' | 'book3';
  index: number;
  path: string;
  sampleRate: number;
  durationMs: number;
  sha256: string;
}

export interface AssetManifest {
  version: 1;
  generatedAt: string;
  books: Record<BookId, BookManifest>;
  audio: {
    cmf: CmfManifestEntry[];
    sfx: SfxManifestEntry[];
  };
  files: Record<string, AssetFileEntry>;
}

/**
 * Decoded Book I 256x256 map cell from WORLD.DAT / TOWN.DAT / MINE.DAT (uint32LE).
 * Verified bit layout:
 * - bits 0..3:   sheet (FILE00..06.16; observed {2, 3, 5})
 * - bits 4..7:   playerFlags
 * - bits 8..15:  npcFlags
 * - bits 16..26: tileId ((raw >>> 16) & 0x7FF)
 * - bit 27:      enemyImpass ((raw & (1 << 27)) !== 0)
 * - bits 28..29: triggerFlags ((raw >>> 28) & 0x3)
 * - bit 30:      door ((raw & (1 << 30)) !== 0)
 * - bit 31:      portal ((raw >>> 31) !== 0)
 */
export interface Book1CellDecoded {
  sheet: number;
  playerFlags: number;
  npcFlags: number;
  tileId: number;
  triggerFlags: number;
  flags: number;
  passable: boolean;
  water: boolean;
  door: boolean;
  portal: boolean;
  enemyImpass: boolean;
  semanticKind: CellKind;
}

// ---------------------------------------------------------------------------
// 6. RPG Party, Hero, Settings, Save Persistence & PartyChronicle
// ---------------------------------------------------------------------------

export type HeroAttributes = Record<AttributeKey, number>;
export type HeroSkills = Record<SkillKey, number>;
export type OreInventory = Record<OreType, number>;

export interface ItemInstance {
  itemId: number;
  name: string;
  quantity: number;
  enhancement: 0 | 1 | 2 | 3 | 4 | 5;
  durability: number;
  maxDurability: number;
  identified: boolean;
}

export type HeroEquipment = Record<EquipSlot, ItemInstance | null>;

export interface HeroState {
  id: string;
  name: string;
  gender: HeroGender;
  characterClass: CharacterClass;
  portraitId: string;
  level: number;
  xp: number;
  hp: number;
  maxHp: number;
  mp: number;
  maxMp: number;
  attributes: HeroAttributes;
  skills: HeroSkills;
  equipment: HeroEquipment;
  backpack: ItemInstance[];
  knownSpellIds: number[];
  statuses: StatusEffect[];
}

export interface PartyState {
  heroes: HeroState[];
  activeHeroIndex: number;
  gold: number;
  food: number;
  torches: number;
  ore: OreInventory;
  processedNuore: number;
  hasHorse: boolean;
  hasBoat: boolean;
  hasMineCart: boolean;
  hasMiningTools: boolean;
  ridingMineCart: boolean;
  sharedBackpack: ItemInstance[];
}

export interface Settings {
  viewportMode: ViewportMode;
  hudMode: HudMode;
  difficulty: DifficultyMode;
  classicStep: boolean;
  headBob: boolean;
  combatSpeed: CombatSpeed;
  crtScanlines: boolean;
  dungeonReverb: boolean;
  musicVolume: number;
  sfxVolume: number;
  muted: boolean;
  subtitles: boolean;
}

export const DEFAULT_SETTINGS: Readonly<Settings> = Object.freeze({
  viewportMode: 'widescreen',
  hudMode: 'modern',
  difficulty: 'modern',
  classicStep: false,
  headBob: true,
  combatSpeed: '1x',
  crtScanlines: false,
  dungeonReverb: true,
  musicVolume: 0.7,
  sfxVolume: 0.85,
  muted: false,
  subtitles: true,
});

export const SAVE_SCHEMA_VERSION = 1 as const;
export const CHRONICLE_SCHEMA_VERSION = 1 as const;
export const MAX_AUTOSAVE_SLOTS = 3 as const;

export const SAVE_AUTOSAVE_REASONS = Object.freeze(['transition', 'rest'] as const);
export type SaveAutosaveReason = (typeof SAVE_AUTOSAVE_REASONS)[number];

export type SaveValidationErrorCode =
  | 'INVALID_JSON'
  | 'INVALID_SCHEMA'
  | 'UNSUPPORTED_VERSION'
  | 'CORRUPT_DATA'
  | 'MISSING_FIELD';

export interface JournalEntry {
  id: string;
  book: BookId;
  title: string;
  text: string;
  category: 'quest' | 'clue' | 'password' | 'lore';
  timestamp: string;
  completed?: boolean;
}

export interface AutomapPin {
  id: string;
  mapId: string;
  x: number;
  y: number;
  label: string;
  icon?: string;
}

export interface WorldProgressState {
  openedChestIds: number[];
  unlockedDoorKeys: string[];
  repairedRailKeys: string[];
  depletedVeinKeys: string[];
  questFlags: Record<string, boolean | number | string>;
  discoveredTopics: Record<string, string[]>;
  exploredChunks: Record<string, string>;
  journalEntries: JournalEntry[];
  mapPins: AutomapPin[];
}

export interface SaveSlotMeta {
  slotId: string;
  name: string;
  book: BookId;
  mapId: string;
  areaName: string;
  pose: GridPose;
  partySummary: string;
  playTimeSeconds: number;
  savedAt: string;
  schemaVersion: number;
  isAutosave: boolean;
  autosaveReason?: SaveAutosaveReason;
}

export interface GameSaveData {
  schemaVersion: typeof SAVE_SCHEMA_VERSION;
  book: BookId;
  mapId: string;
  areaName: string;
  pose: GridPose;
  torchLit: boolean;
  torchFuel: number;
  playTimeSeconds: number;
  savedAt: string;
  party: PartyState;
  world: WorldProgressState;
  settings: Settings;
}

export interface SaveSlot {
  meta: SaveSlotMeta;
  data: GameSaveData;
}

export interface ChronicleHeroSnapshot {
  name: string;
  gender: HeroGender;
  characterClass: CharacterClass;
  portraitId: string;
  finalLevel: number;
  heirloomBonus: Partial<HeroAttributes>;
  signatureItemName?: string;
}

export interface PartyChronicle {
  schemaVersion: typeof CHRONICLE_SCHEMA_VERSION;
  id: string;
  partyName: string;
  completedBook: BookId;
  completedAt: string;
  difficulty: DifficultyMode;
  playTimeSeconds: number;
  heroes: ChronicleHeroSnapshot[];
  deeds: string[];
  checksum?: string;
}

// ---------------------------------------------------------------------------
// 7. Unified Input Action Contract (M5 InputController & TouchGamepad)
// ---------------------------------------------------------------------------

export const INPUT_ACTION_TYPES = Object.freeze([
  'moveForward',
  'moveBack',
  'strafeLeft',
  'strafeRight',
  'turnLeft',
  'turnRight',
  'interact',
  'selectHero',
  'toggleMap',
  'toggleJournal',
  'toggleInventory',
  'toggleInspector',
  'cancel',
  'freelookStart',
  'freelookMove',
  'freelookEnd',
] as const);
export type InputActionType = (typeof INPUT_ACTION_TYPES)[number];

export type InputSource = 'keyboard' | 'mouse' | 'touch' | 'gamepad';

export type InputAction =
  | { type: 'moveForward'; source: InputSource; repeat?: boolean }
  | { type: 'moveBack'; source: InputSource; repeat?: boolean }
  | { type: 'strafeLeft'; source: InputSource; repeat?: boolean }
  | { type: 'strafeRight'; source: InputSource; repeat?: boolean }
  | { type: 'turnLeft'; source: InputSource; repeat?: boolean }
  | { type: 'turnRight'; source: InputSource; repeat?: boolean }
  | { type: 'interact'; source: InputSource }
  | { type: 'selectHero'; source: InputSource; heroIndex: 0 | 1 | 2 | 3 }
  | { type: 'toggleMap'; source: InputSource }
  | { type: 'toggleJournal'; source: InputSource }
  | { type: 'toggleInventory'; source: InputSource }
  | { type: 'toggleInspector'; source: InputSource }
  | { type: 'cancel'; source: InputSource }
  | { type: 'freelookStart'; source: InputSource }
  | { type: 'freelookMove'; source: InputSource; deltaX: number; deltaY: number }
  | { type: 'freelookEnd'; source: InputSource };

// ---------------------------------------------------------------------------
// 8. Forward-Compatible Renderer, Audio & Cutscene Contracts (M2/M3/M4/M5)
// ---------------------------------------------------------------------------

export const MONSTER_ANIMATION_STATES = Object.freeze(['idle', 'attack', 'pain'] as const);
export type MonsterAnimationState = (typeof MONSTER_ANIMATION_STATES)[number];

export type MonsterIdleMode = 'static' | 'pingPong' | 'loop';
export type EntityKind = 'monster' | 'npc' | 'prop' | 'projectile';

export interface EntityBillboardSpec {
  id: string;
  kind: EntityKind;
  gridX: number;
  gridY: number;
  spriteAtlasId: string;
  baseFrameIndex: number;
  /** 10 for standard Yendor monsters (6 idle, 3 attack, 1 pain); 1+ for NPCs/props. */
  frameCount: number;
  idleMode?: MonsterIdleMode;
  animationState: MonsterAnimationState;
  /** True when EnemyRecord.translucency === 0x80 (50% opacity ghost/titan). */
  translucent: boolean;
  scale?: number;
  label?: string;
  /** Optional 24-bit RGB hex color for dynamic projectile/spell point lights. */
  lightColor?: number;
}

/** Normalized Chapter 2 / Tyrants 106-byte EnemyRecord with decoded packed BCD rewards. */
export interface ExtractedEnemyRecord {
  index: number;
  name: string;
  subtitle: string;
  spriteCategory: 2 | 3;
  startFrameOffset: number;
  paletteOrSize: number;
  health: number;
  accuracy: number;
  dexterity: number;
  absorption: number;
  damage: number;
  attackSndIndex: number;
  projectileImage: number;
  projectileSndIndex: number;
  rangedAcc: number;
  rangedDam: number;
  specialAttack1: number;
  projectileAttackType: number;
  gold: number;
  ore: number;
  nuore: number;
  experience: number;
  idleMode: MonsterIdleMode;
  immobile: boolean;
  translucent: boolean;
  immunityBitmask: number;
  resistanceBitmask: number;
}

export interface CmfHeader {
  versionMajor: number;
  versionMinor: number;
  instrumentOffset: number;
  musicOffset: number;
  ticksPerQuarter: number;
  ticksPerSecond: number;
  instrumentCount: number;
  basicTempo?: number;
}

export interface SfxPlayOptions {
  distance?: number;
  pan?: number;
  gain?: number;
}

export interface CutsceneSubtitle {
  startMs: number;
  endMs: number;
  speaker?: string;
  text: string;
}

export interface CutsceneSlide {
  imagePath: string;
  durationMs: number;
  fadeInMs?: number;
  fadeOutMs?: number;
  sfxId?: string;
  subtitles: CutsceneSubtitle[];
}

export interface CutsceneScript {
  id: string;
  book: BookId;
  title: string;
  musicId?: string;
  slides: CutsceneSlide[];
}
