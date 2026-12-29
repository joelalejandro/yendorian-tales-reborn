import { Buffer } from 'node:buffer';
import type { Locator, Page } from '@playwright/test';
import type {
  ChronicleHeroSnapshot,
  GameSaveData,
  HeroAttributes,
  HeroEquipment,
  HeroSkills,
  HeroState,
  OreInventory,
  PartyChronicle,
  PartyState,
  Settings,
  WorldProgressState,
} from '../../../src/engine/types';

export interface DownloadedJsonResult {
  readonly filename: string;
  readonly rawText: string;
  readonly parsed: unknown;
}

export interface CorruptSavePayloads {
  /** Triggers INVALID_JSON (malformed JSON syntax). */
  readonly malformedSyntax: string;
  /** Triggers INVALID_SCHEMA (valid JSON but non-object root). */
  readonly invalidSchema: string;
  /** Triggers UNSUPPORTED_VERSION (schemaVersion !== 1). */
  readonly unsupportedVersion: string;
  /** Triggers MISSING_FIELD (required top-level fields omitted). */
  readonly missingRequiredFields: string;
  /** Triggers CORRUPT_DATA (book outside book1|book2|book3). */
  readonly invalidBookId: string;
  /** Triggers CORRUPT_DATA (facing outside 0..3). */
  readonly outOfRangeFacing: string;
  /** Triggers CORRUPT_DATA (negative grid coordinates). */
  readonly negativeCoordinates: string;
  /** Triggers CORRUPT_DATA (party with zero heroes). */
  readonly emptyHeroesParty: string;
  /** Corrupt PartyChronicle JSON (unsupported version and empty heroes). */
  readonly corruptChronicle: string;
}

/**
 * Clears `localStorage`, `sessionStorage`, and deletes every IndexedDB database
 * for the current origin cleanly.
 */
export async function clearBrowserStorage(page: Page): Promise<void> {
  await page.evaluate(async () => {
    window.localStorage.clear();
    window.sessionStorage.clear();

    if (typeof indexedDB === 'undefined') {
      return;
    }

    const dbList =
      typeof indexedDB.databases === 'function' ? await indexedDB.databases() : [];

    await Promise.all(
      dbList.map(
        (info) =>
          new Promise<void>((resolve) => {
            if (!info.name) {
              resolve();
              return;
            }
            const req = indexedDB.deleteDatabase(info.name);
            req.onsuccess = () => resolve();
            req.onerror = () => resolve();
            req.onblocked = () => resolve();
          }),
      ),
    );
  });
}

/**
 * Inspects every IndexedDB database for the current origin and returns
 * `{ [dbName]: { [objectStoreName]: recordCount } }`.
 */
export async function inspectIndexedDBCounts(
  page: Page,
): Promise<Record<string, Record<string, number>>> {
  return page.evaluate(async (): Promise<Record<string, Record<string, number>>> => {
    const result: Record<string, Record<string, number>> = {};
    if (typeof indexedDB === 'undefined' || typeof indexedDB.databases !== 'function') {
      return result;
    }

    const dbInfos = await indexedDB.databases();
    for (const info of dbInfos) {
      const dbName = info.name;
      if (!dbName) {
        continue;
      }

      const storeCounts = await new Promise<Record<string, number>>((resolve) => {
        const openReq = indexedDB.open(dbName);
        openReq.onerror = () => resolve({});
        openReq.onsuccess = () => {
          const db = openReq.result;
          const storeNames = Array.from(db.objectStoreNames);
          if (storeNames.length === 0) {
            db.close();
            resolve({});
            return;
          }

          const counts: Record<string, number> = {};
          const tx = db.transaction(storeNames, 'readonly');
          for (const storeName of storeNames) {
            const countReq = tx.objectStore(storeName).count();
            countReq.onsuccess = () => {
              counts[storeName] = countReq.result;
            };
          }
          tx.oncomplete = () => {
            db.close();
            resolve(counts);
          };
          tx.onerror = () => {
            db.close();
            resolve(counts);
          };
          tx.onabort = () => {
            db.close();
            resolve(counts);
          };
        };
      });

      result[dbName] = storeCounts;
    }

    return result;
  });
}

function createDefaultAttributes(overrides?: Partial<HeroAttributes>): HeroAttributes {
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

function createDefaultSkills(overrides?: Partial<HeroSkills>): HeroSkills {
  return {
    slashing: 20,
    bashing: 10,
    piercing: 10,
    archery: 10,
    shieldParry: 15,
    dodging: 12,
    lockpickingTraps: 8,
    mapping: 15,
    linguistics: 10,
    miningAppraisal: 18,
    arcaneLore: 8,
    divineLore: 8,
    merchantry: 10,
    ...overrides,
  };
}

function createEmptyEquipment(overrides?: Partial<HeroEquipment>): HeroEquipment {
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

function createDefaultOreInventory(overrides?: Partial<OreInventory>): OreInventory {
  return {
    lead: 0,
    iron: 2,
    copper: 1,
    nickel: 0,
    silver: 0,
    gold: 0,
    platinum: 0,
    nuore: 0,
    ...overrides,
  };
}

/** Builds a strictly typed valid `HeroState` fixture for E2E persistence tests. */
export function createTestHero(overrides?: Partial<HeroState>): HeroState {
  return {
    id: 'hero-1',
    name: 'Aldric',
    gender: 'male',
    characterClass: 'fighter',
    portraitId: 'portrait-0',
    level: 3,
    xp: 450,
    hp: 42,
    maxHp: 42,
    mp: 10,
    maxMp: 10,
    attributes: createDefaultAttributes(overrides?.attributes),
    skills: createDefaultSkills(overrides?.skills),
    equipment: createEmptyEquipment(overrides?.equipment),
    backpack: [],
    knownSpellIds: [],
    statuses: [],
    ...overrides,
  };
}

/** Builds a strictly typed valid 4-hero `PartyState` fixture. */
export function createTestParty(overrides?: Partial<PartyState>): PartyState {
  const defaultHeroes: HeroState[] = [
    createTestHero({
      id: 'hero-1',
      name: 'Aldric',
      gender: 'male',
      characterClass: 'fighter',
      portraitId: 'portrait-0',
    }),
    createTestHero({
      id: 'hero-2',
      name: 'Lyra',
      gender: 'female',
      characterClass: 'cleric',
      portraitId: 'portrait-1',
      mp: 28,
      maxMp: 28,
      knownSpellIds: [1, 2],
    }),
    createTestHero({
      id: 'hero-3',
      name: 'Kael',
      gender: 'male',
      characterClass: 'rogue',
      portraitId: 'portrait-2',
    }),
    createTestHero({
      id: 'hero-4',
      name: 'Seraphina',
      gender: 'female',
      characterClass: 'mage',
      portraitId: 'portrait-3',
      mp: 36,
      maxMp: 36,
      knownSpellIds: [10, 11],
    }),
  ];

  return {
    heroes: overrides?.heroes ?? defaultHeroes,
    activeHeroIndex: overrides?.activeHeroIndex ?? 0,
    gold: overrides?.gold ?? 250,
    food: overrides?.food ?? 40,
    torches: overrides?.torches ?? 10,
    ore: createDefaultOreInventory(overrides?.ore),
    processedNuore: overrides?.processedNuore ?? 0,
    hasHorse: overrides?.hasHorse ?? false,
    hasBoat: overrides?.hasBoat ?? false,
    hasMineCart: overrides?.hasMineCart ?? false,
    hasMiningTools: overrides?.hasMiningTools ?? true,
    ridingMineCart: overrides?.ridingMineCart ?? false,
    sharedBackpack: overrides?.sharedBackpack ?? [],
  };
}

/** Builds a default `Settings` fixture matching canonical defaults (zero runtime `src/` imports). */
export function createDefaultSettingsFixture(overrides?: Partial<Settings>): Settings {
  return {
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
    ...overrides,
  };
}

function createDefaultWorldProgress(
  overrides?: Partial<WorldProgressState>,
): WorldProgressState {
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
    ...overrides,
  };
}

/** Builds a strictly typed valid `GameSaveData` (schemaVersion 1) fixture. */
export function createValidSaveFixture(overrides?: Partial<GameSaveData>): GameSaveData {
  return {
    schemaVersion: 1,
    book: overrides?.book ?? 'book1',
    mapId: overrides?.mapId ?? 'book1:world',
    areaName: overrides?.areaName ?? 'Overworld',
    pose: overrides?.pose ?? { x: 16, y: 16, facing: 0 },
    torchLit: overrides?.torchLit ?? false,
    torchFuel: overrides?.torchFuel ?? 100,
    playTimeSeconds: overrides?.playTimeSeconds ?? 180,
    savedAt: overrides?.savedAt ?? '2026-01-01T00:00:00.000Z',
    party: createTestParty(overrides?.party),
    world: createDefaultWorldProgress(overrides?.world),
    settings: createDefaultSettingsFixture(overrides?.settings),
  };
}

/** Builds a strictly typed valid `PartyChronicle` (schemaVersion 1) fixture. */
export function createValidChronicleFixture(
  overrides?: Partial<PartyChronicle>,
): PartyChronicle {
  const defaultHeroes: ChronicleHeroSnapshot[] = [
    {
      name: 'Aldric',
      gender: 'male',
      characterClass: 'fighter',
      portraitId: 'portrait-0',
      finalLevel: 12,
      heirloomBonus: { str: 2, con: 1 },
      signatureItemName: 'Blade of Zamora +2',
    },
    {
      name: 'Lyra',
      gender: 'female',
      characterClass: 'cleric',
      portraitId: 'portrait-1',
      finalLevel: 12,
      heirloomBonus: { wis: 2 },
      signatureItemName: 'Censer of Saccate',
    },
    {
      name: 'Kael',
      gender: 'male',
      characterClass: 'rogue',
      portraitId: 'portrait-2',
      finalLevel: 11,
      heirloomBonus: { dex: 2 },
      signatureItemName: 'Mantov Lockpick',
    },
    {
      name: 'Seraphina',
      gender: 'female',
      characterClass: 'mage',
      portraitId: 'portrait-3',
      finalLevel: 12,
      heirloomBonus: { int: 2 },
      signatureItemName: 'Nuore Staff +3',
    },
  ];

  return {
    schemaVersion: 1,
    id: overrides?.id ?? 'chronicle-book1-e2e',
    partyName: overrides?.partyName ?? 'Companions of Yendor',
    completedBook: overrides?.completedBook ?? 'book1',
    completedAt: overrides?.completedAt ?? '2026-01-01T00:00:00.000Z',
    difficulty: overrides?.difficulty ?? 'modern',
    playTimeSeconds: overrides?.playTimeSeconds ?? 7200,
    heroes: overrides?.heroes ?? defaultHeroes,
    deeds: overrides?.deeds ?? [
      'Recovered the Orb of Zamora',
      'Cleared the Mines of Yendor',
    ],
    ...(overrides?.checksum !== undefined ? { checksum: overrides.checksum } : {}),
  };
}

/**
 * Generates negative-test JSON payloads covering every `SaveValidationErrorCode`
 * (`INVALID_JSON`, `INVALID_SCHEMA`, `UNSUPPORTED_VERSION`, `MISSING_FIELD`, `CORRUPT_DATA`)
 * plus a corrupt `PartyChronicle` payload.
 */
export function createCorruptSavePayloads(): CorruptSavePayloads {
  const base = createValidSaveFixture();
  const baseChronicle = createValidChronicleFixture();

  return {
    malformedSyntax: '{ "schemaVersion": 1, "book": "book1", ',
    invalidSchema: JSON.stringify(['not', 'a', 'save', 'object']),
    unsupportedVersion: JSON.stringify({ ...base, schemaVersion: 999 }),
    missingRequiredFields: JSON.stringify({
      schemaVersion: 1,
      book: 'book1',
      savedAt: base.savedAt,
    }),
    invalidBookId: JSON.stringify({ ...base, book: 'book99' }),
    outOfRangeFacing: JSON.stringify({
      ...base,
      pose: { x: 16, y: 16, facing: 99 },
    }),
    negativeCoordinates: JSON.stringify({
      ...base,
      pose: { x: -5, y: -12, facing: 0 },
    }),
    emptyHeroesParty: JSON.stringify({
      ...base,
      party: { ...base.party, heroes: [] },
    }),
    corruptChronicle: JSON.stringify({
      ...baseChronicle,
      schemaVersion: 42,
      completedBook: 'book99',
      heroes: [],
    }),
  };
}

/**
 * Triggers a JSON download in the browser and reads the download stream directly
 * into memory without creating temporary files on disk.
 */
export async function captureJsonDownload(
  page: Page,
  triggerDownload: () => Promise<void>,
): Promise<DownloadedJsonResult> {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    triggerDownload(),
  ]);

  const stream = await download.createReadStream();
  if (!stream) {
    const failure = await download.failure();
    throw new Error(`Failed to read download stream: ${failure ?? 'no stream returned'}`);
  }

  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
  }

  const rawText = Buffer.concat(chunks).toString('utf8');
  const parsed: unknown = JSON.parse(rawText);

  return {
    filename: download.suggestedFilename(),
    rawText,
    parsed,
  };
}

/**
 * Uploads an in-memory JSON payload to a `<input type="file">` locator via Playwright's
 * `setInputFiles` without writing temporary files to disk.
 */
export async function uploadJsonFile(
  page: Page,
  fileInputLocator: Locator,
  payload: string | object,
  filename = 'save.json',
): Promise<void> {
  const raw = typeof payload === 'string' ? payload : JSON.stringify(payload, null, 2);
  await fileInputLocator.setInputFiles({
    name: filename,
    mimeType: 'application/json',
    buffer: Buffer.from(raw, 'utf8'),
  });
  await page.waitForTimeout(50);
}
