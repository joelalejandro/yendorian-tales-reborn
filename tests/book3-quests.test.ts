import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ExtractedEnemyRecord } from '../src/engine/types';
import { createDefaultWorldProgress } from '../src/engine/save-manager';
import { createPrebuiltParty } from '../src/engine/stats-and-skills';
import { createItemInstance } from '../src/engine/inventory-smithing';
import { generateBook2Chronicle } from '../src/engine/book2-dialogue';
import { importPartyFromChronicle } from '../src/engine/party-import';
import {
  BOOK3_EXPANDED_SPELLS,
  Book3WorldController,
  type Book3WorldJson,
  type Book3WorldTablesJson,
} from '../src/engine/book3-world';
import {
  BOOK3_CAMPAIGN_QUESTS,
  Book3DialogueEngine,
  generateBook3Chronicle,
  type Book3ConvosJson,
  type Book3NpcsJson,
} from '../src/engine/book3-dialogue';
import {
  applyEnvironmentalHazardTick,
  evaluateMemorySequencePuzzle,
  evaluateWeightMathPuzzle,
  resolveHazardForArea,
} from '../src/engine/book3-hazards-puzzles';

const BOOK3_DIR = resolve(process.cwd(), 'public/assets/book3');

describe('Task 4.1 — Tyrants of Thaine World, Quests, Hazards & Dungeon Puzzles', () => {
  it('loads Tyrants 800x168 world, 72 enemies, 140 NPCs, 1,073 keywords, and completes the full Paltivar questline from a Chapter 2 PartyChronicle', () => {
    const worldData = JSON.parse(
      readFileSync(resolve(BOOK3_DIR, 'maps/world.json'), 'utf8'),
    ) as Book3WorldJson;
    const tables = JSON.parse(
      readFileSync(resolve(BOOK3_DIR, 'data/world-tables.json'), 'utf8'),
    ) as Book3WorldTablesJson;
    const enemiesFile = JSON.parse(
      readFileSync(resolve(BOOK3_DIR, 'data/enemies.json'), 'utf8'),
    ) as { enemies: ExtractedEnemyRecord[] };
    const npcsData = JSON.parse(
      readFileSync(resolve(BOOK3_DIR, 'data/npcs.json'), 'utf8'),
    ) as Book3NpcsJson;
    const convosData = JSON.parse(
      readFileSync(resolve(BOOK3_DIR, 'data/convos.json'), 'utf8'),
    ) as Book3ConvosJson;

    const worldCtrl = new Book3WorldController(worldData, tables);
    expect(worldCtrl.getActiveBlocks().length).toBeGreaterThanOrEqual(50);
    expect(worldCtrl.getSpecialCellCount()).toBeGreaterThanOrEqual(2500);
    expect(enemiesFile.enemies.length).toBeGreaterThanOrEqual(70);
    expect(BOOK3_EXPANDED_SPELLS[17]?.name).toBe('Acid Rain');

    for (const tp of tables.teleports) {
      const dest = worldCtrl.resolveTeleport(tp.id);
      expect(dest).not.toBeNull();
      expect(dest!.x).toBeGreaterThanOrEqual(0);
      expect(dest!.x).toBeLessThan(worldData.width);
      expect(dest!.y).toBeGreaterThanOrEqual(0);
      expect(dest!.y).toBeLessThan(worldData.height);
    }

    // Chapter 2 -> Tyrants PartyChronicle carryover
    const ch2Party = createPrebuiltParty();
    const ch2World = createDefaultWorldProgress();
    ch2World.questFlags['book2_irudon_victory'] = true;
    const ch2Chronicle = generateBook2Chronicle(ch2Party, ch2World, 'modern', 4200);
    const imported = importPartyFromChronicle(ch2Chronicle);
    expect(imported.party.heroes[0]!.level).toBe(2);

    // Dialogue & full campaign quest graph
    const dialogue = new Book3DialogueEngine(npcsData, convosData);
    expect(dialogue.getActiveNpcs().length).toBeGreaterThanOrEqual(135);
    expect(dialogue.getTotalKeywordRuleCount()).toBeGreaterThanOrEqual(1000);

    let world = createDefaultWorldProgress();
    const keywords = ['DWARVEN', 'BARIAG', 'OBVERSIA', 'ATHANEUM', 'STRONGHOLD', 'PALTIVAR'];
    let trilogyComplete = false;
    for (const kw of keywords) {
      const res = dialogue.askNpc({ npcId: 1, keyword: kw, world });
      expect(res.matched).toBe(true);
      world = res.world;
      trilogyComplete = res.trilogyComplete;
    }

    expect(trilogyComplete).toBe(true);
    expect(world.journalEntries.length).toBeGreaterThanOrEqual(BOOK3_CAMPAIGN_QUESTS.length);

    const finalChronicle = generateBook3Chronicle(imported.party, world, 'modern', 7200);
    expect(finalChronicle.completedBook).toBe('book3');
    expect(finalChronicle.deeds.length).toBe(BOOK3_CAMPAIGN_QUESTS.length);
  });

  it('enforces blizzard & volcanic environmental hazards with ward mitigation and solves dungeon math & memory puzzles', () => {
    const party = createPrebuiltParty();
    const world = createDefaultWorldProgress();

    expect(resolveHazardForArea('DWARVEN HOMELAND')).toBe('blizzard');
    expect(resolveHazardForArea('VOLCANO OF PALTIVAR')).toBe('volcanic');
    expect(resolveHazardForArea('ATHANEUM')).toBe('none');

    // Unprotected party takes blizzard exposure damage
    const hpBefore = party.heroes[0]!.hp;
    const coldHit = applyEnvironmentalHazardTick(party, world, 'blizzard', 'modern');
    expect(coldHit.damaged).toBe(true);
    expect(coldHit.party.heroes[0]!.hp).toBeLessThan(hpBefore);

    // Equipping Ranger Cloak (27) mitigates blizzard
    party.heroes[0]!.equipment.cloak = createItemInstance(27);
    const coldWarded = applyEnvironmentalHazardTick(party, world, 'blizzard', 'modern');
    expect(coldWarded.damaged).toBe(false);
    expect(coldWarded.mitigated).toBe(true);
    expect(coldWarded.hudBadge).toContain('WARDED');

    // Volcanic heat mitigated by Amulet of Anatolay (31)
    const heatHit = applyEnvironmentalHazardTick(party, world, 'volcanic', 'classic');
    expect(heatHit.damaged).toBe(true);
    expect(heatHit.damagePerHero).toBe(8);
    party.heroes[0]!.equipment.amulet = createItemInstance(31);
    const heatWarded = applyEnvironmentalHazardTick(party, world, 'volcanic', 'classic');
    expect(heatWarded.mitigated).toBe(true);

    // Weight-math dungeon puzzle
    expect(evaluateWeightMathPuzzle([3, 5, 2], 12).solved).toBe(false);
    expect(evaluateWeightMathPuzzle([3, 5, 4], 12).solved).toBe(true);

    // Memory-sequence dungeon puzzle
    const seq = ['NORTH', 'EAST', 'SOUTH', 'WEST'];
    expect(evaluateMemorySequencePuzzle(seq, ['NORTH', 'WEST']).solved).toBe(false);
    expect(evaluateMemorySequencePuzzle(seq, ['NORTH', 'EAST', 'SOUTH', 'WEST']).solved).toBe(true);
  });
});
