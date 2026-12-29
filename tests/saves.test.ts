import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  SaveManager,
  SaveValidationError,
  createDefaultParty,
  createDefaultSettings,
  createDefaultWorldProgress,
} from '../src/engine/save-manager';
import {
  CHRONICLE_SCHEMA_VERSION,
  MAX_AUTOSAVE_SLOTS,
  SAVE_SCHEMA_VERSION,
  type GameSaveData,
  type PartyChronicle,
} from '../src/engine/types';

function makeSaveData(overrides: Partial<GameSaveData> = {}): GameSaveData {
  return {
    schemaVersion: SAVE_SCHEMA_VERSION,
    book: 'book1',
    mapId: 'book1:world',
    areaName: 'Overworld of Yendor',
    pose: { x: 57, y: 51, facing: 2 },
    torchLit: false,
    torchFuel: 100,
    playTimeSeconds: 120,
    savedAt: new Date().toISOString(),
    party: createDefaultParty(),
    world: createDefaultWorldProgress(),
    settings: createDefaultSettings(),
    ...overrides,
  };
}

function makeChronicle(overrides: Partial<PartyChronicle> = {}): PartyChronicle {
  return {
    schemaVersion: CHRONICLE_SCHEMA_VERSION,
    id: 'chron-1',
    partyName: 'Companions of Yendor',
    completedBook: 'book1',
    completedAt: new Date().toISOString(),
    difficulty: 'modern',
    playTimeSeconds: 3600,
    heroes: [
      {
        name: 'Aldric',
        gender: 'male',
        characterClass: 'fighter',
        portraitId: 'portrait-0',
        finalLevel: 12,
        heirloomBonus: { str: 2 },
      },
    ],
    deeds: ['Recovered the Orb of Zamora'],
    ...overrides,
  };
}

describe('SaveManager (#18)', () => {
  let manager: SaveManager;
  let dbCounter = 0;

  beforeEach(() => {
    dbCounter += 1;
    manager = new SaveManager(`yendor-test-db-${Date.now()}-${dbCounter}`);
  });

  afterEach(async () => {
    await manager.close();
  });

  it('creates, lists, loads, overwrites by name, and deletes manual saves', async () => {
    const slot1 = await manager.saveManual('Saccate Inn', makeSaveData({ pose: { x: 10, y: 20, facing: 1 } }));
    expect(slot1.meta.name).toBe('Saccate Inn');
    expect(slot1.meta.isAutosave).toBe(false);

    // Overwriting same name updates in-place with zero duplicates
    const slot1Updated = await manager.saveManual('saccate inn', makeSaveData({ pose: { x: 12, y: 22, facing: 3 } }));
    expect(slot1Updated.meta.slotId).toBe(slot1.meta.slotId);

    const list = await manager.listSaves();
    expect(list).toHaveLength(1);
    expect(list[0]?.pose).toEqual({ x: 12, y: 22, facing: 3 });

    const loaded = await manager.loadSave(slot1.meta.slotId);
    expect(loaded).not.toBeNull();
    expect(loaded?.data.pose).toEqual({ x: 12, y: 22, facing: 3 });

    expect(await manager.deleteSave(slot1.meta.slotId)).toBe(true);
    expect(await manager.deleteSave(slot1.meta.slotId)).toBe(false);
    expect(await manager.listSaves()).toHaveLength(0);
  });

  it('caps rolling autosaves at MAX_AUTOSAVE_SLOTS (3) and retains newest', async () => {
    for (let i = 0; i < 5; i += 1) {
      await new Promise((r) => setTimeout(r, 5));
      await manager.saveAutosave(i % 2 === 0 ? 'transition' : 'rest', makeSaveData({
        pose: { x: 10 + i, y: 10, facing: 0 },
      }));
    }

    const saves = await manager.listSaves();
    const autosaves = saves.filter((s) => s.isAutosave);
    expect(autosaves).toHaveLength(MAX_AUTOSAVE_SLOTS);
    expect(autosaves[0]?.pose.x).toBe(14);
    expect(autosaves[2]?.pose.x).toBe(12);
  });

  it('round-trips GameSaveData JSON and rejects all corrupt payloads with typed error codes', () => {
    const original = makeSaveData({ book: 'book2', mapId: 'book2:world', pose: { x: 40, y: 30, facing: 1 } });
    const json = manager.exportJson(original);
    const parsed = manager.importJson(json);
    expect(parsed.book).toBe('book2');
    expect(parsed.pose).toEqual({ x: 40, y: 30, facing: 1 });
    expect(parsed.party.heroes).toHaveLength(4);

    const expectCode = (raw: string, code: string) => {
      try {
        manager.importJson(raw);
        expect.fail(`Expected SaveValidationError(${code})`);
      } catch (err) {
        expect(err).toBeInstanceOf(SaveValidationError);
        expect((err as SaveValidationError).code).toBe(code);
      }
    };

    expectCode('{ bad json', 'INVALID_JSON');
    expectCode('["not-an-object"]', 'INVALID_SCHEMA');
    expectCode(JSON.stringify({ ...original, schemaVersion: 99 }), 'UNSUPPORTED_VERSION');
    expectCode(JSON.stringify({ schemaVersion: 1, book: 'book1' }), 'MISSING_FIELD');
    expectCode(JSON.stringify({ ...original, book: 'book99' }), 'CORRUPT_DATA');
    expectCode(JSON.stringify({ ...original, pose: { x: -1, y: 0, facing: 0 } }), 'CORRUPT_DATA');
    expectCode(JSON.stringify({ ...original, pose: { x: 1, y: 1, facing: 9 } }), 'CORRUPT_DATA');
    expectCode(
      JSON.stringify({ ...original, party: { ...original.party, heroes: [] } }),
      'CORRUPT_DATA',
    );
  });

  it('persists, lists, exports, imports, and validates PartyChronicle records', async () => {
    const chronicle = makeChronicle();
    await manager.saveChronicle(chronicle);

    const listed = await manager.listChronicles();
    expect(listed).toHaveLength(1);
    expect(listed[0]?.partyName).toBe('Companions of Yendor');

    const exported = manager.exportChronicleJson(chronicle);
    const imported = manager.importChronicleJson(exported);
    expect(imported.completedBook).toBe('book1');
    expect(imported.heroes).toHaveLength(1);

    expect(() =>
      manager.importChronicleJson(JSON.stringify({ ...chronicle, schemaVersion: 42 })),
    ).toThrow(SaveValidationError);

    expect(await manager.deleteChronicle(chronicle.id)).toBe(true);
    expect(await manager.listChronicles()).toHaveLength(0);
  });
});
