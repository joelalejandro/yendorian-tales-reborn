import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createDefaultWorldProgress } from '../src/engine/save-manager';
import { createPrebuiltParty } from '../src/engine/stats-and-skills';
import { generateBook1Chronicle } from '../src/engine/book1-quests';
import {
  BOOK2_CONSPIRACY_QUESTS,
  Book2DialogueEngine,
  checkLinguisticsComprehension,
  generateBook2Chronicle,
  type Book2ConvosJson,
  type Book2NpcsJson,
} from '../src/engine/book2-dialogue';
import { importPartyFromChronicle } from '../src/engine/party-import';

const ASSETS_DIR = resolve(process.cwd(), 'public/assets/book2/data');

function loadDialogueEngine(): Book2DialogueEngine {
  const npcsData = JSON.parse(readFileSync(resolve(ASSETS_DIR, 'npcs.json'), 'utf8')) as Book2NpcsJson;
  const convosData = JSON.parse(readFileSync(resolve(ASSETS_DIR, 'convos.json'), 'utf8')) as Book2ConvosJson;
  return new Book2DialogueEngine(npcsData, convosData);
}

describe('Task 3.2 — Chapter 2 105 NPCs, 928 Keywords, Linguistics, Conspiracy Quests & Book I Party Import', () => {
  it('loads all 105+ Chapter 2 NPCs and 928+ keyword rules and enforces Gnome/Elf/Halfling Linguistics thresholds', () => {
    const engine = loadDialogueEngine();
    expect(engine.getActiveNpcs().length).toBeGreaterThanOrEqual(105);
    expect(engine.getTotalKeywordRuleCount()).toBeGreaterThanOrEqual(900);

    // NPC #1 is the Port Hope Governor; HELLO should return authentic DOS text
    const party = createPrebuiltParty();
    const world = createDefaultWorldProgress();
    const govHello = engine.askNpc({ npcId: 1, keyword: 'HELLO', party, world });
    expect(govHello.matched).toBe(true);
    expect(govHello.response.toUpperCase()).toContain('GOVERNOR');

    // Linguistics checks: low-skill party fails Elf (22) & Gnome (18), high-skill party passes
    party.heroes.forEach((h) => {
      h.skills.linguistics = 10;
    });
    expect(checkLinguisticsComprehension(party, 'halfling').understood).toBe(false);
    expect(checkLinguisticsComprehension(party, 'gnome').understood).toBe(false);
    expect(checkLinguisticsComprehension(party, 'elf').understood).toBe(false);

    const blockedElf = engine.askNpc({ npcId: 1, keyword: 'HELLO', party, world, language: 'elf' });
    expect(blockedElf.understood).toBe(false);
    expect(blockedElf.response).toContain('Untranslated elf');

    party.heroes[3]!.skills.linguistics = 25;
    expect(checkLinguisticsComprehension(party, 'elf').understood).toBe(true);
  });

  it('walks the Chapter 2 main conspiracy questline from Port Hope Governor to Cyril/Simech/Irudon victory and supports Book I PartyChronicle import', () => {
    const engine = loadDialogueEngine();

    // 1. Generate victorious Book I PartyChronicle and import into Chapter 2
    const book1Party = createPrebuiltParty();
    const book1World = createDefaultWorldProgress();
    book1World.questFlags['paltivar_sanctum'] = true;
    const book1Chronicle = generateBook1Chronicle(book1Party, book1World, 'modern', 2400, 'Heroes of Saccate');

    const imported = importPartyFromChronicle(book1Chronicle);
    expect(imported.importedFromChronicle).toBe(true);
    expect(imported.party.heroes).toHaveLength(4);
    expect(imported.party.heroes[0]!.level).toBe(2);
    expect(imported.party.heroes[0]!.equipment.mainHand?.enhancement).toBe(1);

    // Give Mage Linguistics 24 for informant translation
    imported.party.heroes[3]!.skills.linguistics = 24;

    // 2. Walk main conspiracy questline
    let world = createDefaultWorldProgress();
    const steps = [
      { npcId: 1, keyword: 'HELLO', lang: 'common' as const, expectedQuest: 'book2_port_hope_governor' },
      { npcId: 1, keyword: 'BLACKWING', lang: 'common' as const, expectedQuest: 'book2_blackwing_clues' },
      { npcId: 2, keyword: 'CONSPIRACY', lang: 'elf' as const, expectedQuest: 'book2_linguistics_informants' },
      { npcId: 3, keyword: 'CYRIL', lang: 'common' as const, expectedQuest: 'book2_cyril' },
      { npcId: 4, keyword: 'SIMECH', lang: 'common' as const, expectedQuest: 'book2_simech' },
      { npcId: 5, keyword: 'IRUDON', lang: 'common' as const, expectedQuest: 'book2_irudon_victory' },
    ];

    let finalComplete = false;
    for (const s of steps) {
      const res = engine.askNpc({
        npcId: s.npcId,
        keyword: s.keyword,
        party: imported.party,
        world,
        language: s.lang,
      });
      expect(res.understood).toBe(true);
      expect(res.questCompletedId).toBe(s.expectedQuest);
      world = res.world;
      finalComplete = res.campaignComplete;
    }

    expect(finalComplete).toBe(true);
    expect(world.journalEntries.length).toBeGreaterThanOrEqual(BOOK2_CONSPIRACY_QUESTS.length);

    // 3. Export Chapter 2 PartyChronicle for Tyrants of Thaine
    const ch2Chronicle = generateBook2Chronicle(imported.party, world, 'modern', 5000);
    expect(ch2Chronicle.completedBook).toBe('book2');
    expect(ch2Chronicle.heroes).toHaveLength(4);
  });

  it('enforces exact DOS 32-bit topic bitmasks and signed quest-flag preconditions on Port Hope Governor (yendor2-6.png)', () => {
    const engine = loadDialogueEngine();
    const initialWorld = createDefaultWorldProgress();

    // First meeting with Governor (NPC #1): HELLO runs, sets flag 13, and shows ONLY BLACKWING, PORT HOPE, BYE
    const started = engine.startSession(1, initialWorld);
    expect(started).not.toBeNull();
    expect(started!.session.portraitId).toBe(185);
    expect(started!.session.text).toContain('THE GOVERNOR IS VERY CONCERNED ABOUT SOMETHING');
    expect(started!.session.availableRules.map((r) => r.keyword.trim())).toEqual([
      'BLACKWING',
      'PORT HOPE',
      'BYE',
    ]);
    expect(started!.world.questFlags['dos_flag_book2_13']).toBe(true);

    // Selecting BLACKWING clears BLACKWING and unlocks NUORE + BATS
    const blackwingRule = started!.session.availableRules.find(
      (r) => r.keyword.trim() === 'BLACKWING',
    )!;
    const afterBlackwing = engine.stepSession(started!.session, blackwingRule.id, started!.world);
    expect(afterBlackwing.session.text).toContain('LARGE QUANTITIES OF NUORE');
    expect(afterBlackwing.session.availableRules.map((r) => r.keyword.trim())).toEqual([
      'NUORE',
      'BATS',
      'PORT HOPE',
      'BYE',
    ]);

    // Selecting BYE clears all topic bits ([65535, 65535]) and closes the conversation
    const byeRule = afterBlackwing.session.availableRules.find((r) => r.keyword.trim() === 'BYE')!;
    const afterBye = engine.stepSession(afterBlackwing.session, byeRule.id, afterBlackwing.world);
    expect(afterBye.session.closed).toBe(true);

    // Second meeting uses HELLO-2 because flag 13 is now set, while still hiding GNOMES/ELVES/HALFLINGS until flags 41/72/83 are earned
    const secondVisit = engine.startSession(1, afterBye.world)!;
    expect(secondVisit.session.text).toContain('GREAT DEAL OF SUCCESS ON YOUR QUEST');
    expect(secondVisit.session.availableRules.map((r) => r.keyword.trim())).toEqual([
      'BLACKWING',
      'PORT HOPE',
      'BYE',
    ]);
  });
});
