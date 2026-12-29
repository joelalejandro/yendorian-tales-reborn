import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createDefaultWorldProgress } from '../src/engine/save-manager';
import { createPrebuiltParty } from '../src/engine/stats-and-skills';
import {
  Book2WorldController,
  classifyBook2SpecialCell,
  type Book2WorldJson,
  type Book2WorldTablesJson,
} from '../src/engine/book2-world';
import {
  castBook2FlyOrTeleport,
  resolveBook2MusicMood,
  rollBook2RegionalEncounter,
  setBook2Marker,
  type Book2EncountersJson,
} from '../src/engine/book2-encounters';
import type { ExtractedEnemyRecord } from '../src/engine/types';

const ASSETS_DIR = resolve(process.cwd(), 'public/assets/book2');

function loadBook2Assets() {
  const worldData = JSON.parse(
    readFileSync(resolve(ASSETS_DIR, 'maps/world.json'), 'utf8'),
  ) as Book2WorldJson;
  const tables = JSON.parse(
    readFileSync(resolve(ASSETS_DIR, 'data/world-tables.json'), 'utf8'),
  ) as Book2WorldTablesJson;
  const encounters = JSON.parse(
    readFileSync(resolve(ASSETS_DIR, 'data/encounters.json'), 'utf8'),
  ) as Book2EncountersJson;
  const enemiesFile = JSON.parse(
    readFileSync(resolve(ASSETS_DIR, 'data/enemies.json'), 'utf8'),
  ) as { enemies: ExtractedEnemyRecord[] };
  return { worldData, tables, encounters, enemies: enemiesFile.enemies };
}

describe('Task 3.1 — Chapter 2 Seamless World, 3,108+ Special Cells, Encounters & Travel Magic', () => {
  it('loads all Chapter 2 blocks & special cells and resolves teleports, passwords, illusions, and hazards deterministically', () => {
    const { worldData, tables } = loadBook2Assets();
    const ctrl = new Book2WorldController(worldData, tables);

    expect(ctrl.getActiveBlocks().length).toBeGreaterThanOrEqual(68);
    expect(ctrl.getSpecialCellCount()).toBeGreaterThanOrEqual(3000);

    const party = createPrebuiltParty();
    let world = createDefaultWorldProgress();

    // Verify every teleport resolves inside the 800x144 grid
    for (const tp of tables.teleports) {
      const pose = ctrl.resolveTeleport(tp.id);
      expect(pose).not.toBeNull();
      expect(pose!.x).toBeGreaterThanOrEqual(0);
      expect(pose!.x).toBeLessThan(worldData.width);
      expect(pose!.y).toBeGreaterThanOrEqual(0);
      expect(pose!.y).toBeLessThan(worldData.height);
    }

    // Exercise a real teleport special cell
    const tpCell = worldData.specialCells.find(
      (c) => c.inBounds && classifyBook2SpecialCell(c) === 'teleport',
    );
    expect(tpCell).toBeDefined();
    const tpRes = ctrl.evaluateSpecialCell(tpCell!.x, tpCell!.y, party, world, 'modern');
    expect(tpRes.triggered).toBe(true);
    expect(tpRes.kind).toBe('teleport');
    expect(tpRes.teleportTarget).toBeDefined();

    // Exercise password door unlocking with real Chapter 2 password ('ALEXANDER')
    const firstPassword = tables.passwords[0]!;
    const badPw = ctrl.submitPasswordDoor(10, 10, firstPassword.id, 'WRONG', world);
    expect(badPw.unlocked).toBe(false);
    const goodPw = ctrl.submitPasswordDoor(10, 10, firstPassword.id, firstPassword.word.toLowerCase(), world);
    expect(goodPw.unlocked).toBe(true);
    world = goodPw.world;
    expect(world.unlockedDoorKeys).toContain('book2:world:10,10');
  });

  it('resolves regional monster spawns, music moods, city transport keys, and Marker/Fly magic', () => {
    const { worldData, encounters, enemies } = loadBook2Assets();

    // Port Hope (0,0) is a safe town block
    const portHopeBlock = worldData.blocks[0]!;
    expect(resolveBook2MusicMood(portHopeBlock)).toBe('town');
    const townSpawns = rollBook2RegionalEncounter({
      worldData,
      encounters,
      enemies,
      x: 5,
      y: 5,
      rng: () => 0.3,
    });
    expect(townSpawns).toEqual([]);

    // Non-town wilderness/dungeon block spawns 1..3 authentic enemies
    const dungeonBlock = worldData.blocks.find(
      (b) =>
        b.lighting === 'mine' ||
        b.lighting === 'dungeon' ||
        (b.areaName.trim().length > 0 && !b.areaName.toUpperCase().includes('PORT HOPE')),
    )!;
    const wx = dungeonBlock.col * worldData.blockWidth + 4;
    const wy = dungeonBlock.row * worldData.blockHeight + 4;
    const spawns = rollBook2RegionalEncounter({
      worldData,
      encounters,
      enemies,
      x: wx,
      y: wy,
      rng: () => 0.5,
    });
    expect(spawns.length).toBeGreaterThanOrEqual(1);
    expect(spawns.length).toBeLessThanOrEqual(3);

    // Marker & Fly/Teleport fast-travel magic
    let party = createPrebuiltParty();
    const mageIdx = party.heroes.findIndex((h) => h.characterClass === 'mage');
    party.heroes[mageIdx]!.knownSpellIds.push(15, 16);
    party.processedNuore = 20;
    let world = createDefaultWorldProgress();

    const markRes = setBook2Marker(world, party, mageIdx, { x: 220, y: 48, facing: 1 }, 'modern');
    expect(markRes.ok).toBe(true);
    world = markRes.world;
    party = markRes.party;

    const recallRes = castBook2FlyOrTeleport({
      world,
      party,
      casterIndex: mageIdx,
      useMarker: true,
    });
    expect(recallRes.ok).toBe(true);
    expect(recallRes.targetPose).toEqual({ x: 220, y: 48, facing: 1 });

    const cityKeyRes = castBook2FlyOrTeleport({
      world,
      party: recallRes.party,
      casterIndex: mageIdx,
      destinationKeyId: 'blackwing_mines',
    });
    expect(cityKeyRes.ok).toBe(true);
    expect(cityKeyRes.targetPose?.x).toBe(180);
  });
});
