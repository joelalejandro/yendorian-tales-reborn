import { describe, expect, it } from 'vitest';
import { createDefaultWorldProgress } from '../src/engine/save-manager';
import { createPrebuiltParty } from '../src/engine/stats-and-skills';
import {
  BOOK1_QUEST_STEPS,
  generateBook1Chronicle,
  getBook1QuestProgress,
} from '../src/engine/book1-quests';
import { askNpcKeyword, extractInlineKeywords } from '../src/engine/dialogue-quests';

describe('Task 2.5 — Book I Hybrid Keyword Dialogue & Campaign Quest Walkability', () => {
  it('walks the entire Book I campaign from Saccate to Paltivar defeat and exports a valid PartyChronicle', () => {
    let world = createDefaultWorldProgress();
    let party = createPrebuiltParty();

    // 1. Saccate briefing via Dewey & Governor
    let res = askNpcKeyword({ npcId: 'dewey', keyword: 'MONSTERS', world, party });
    world = res.world;
    party = res.party;
    expect(res.highlightedKeywords).toContain('PALTIVAR');
    expect(world.discoveredTopics['saccate']).toContain('PALTIVAR');

    res = askNpcKeyword({ npcId: 'governor_saccate', keyword: 'QUEST', world, party });
    world = res.world;
    party = res.party;
    expect(res.questCompletedId).toBe('saccate_briefing');

    // 2. Lynn's prophecy
    res = askNpcKeyword({ npcId: 'lynn', keyword: 'PROPHECY', world, party });
    world = res.world;
    party = res.party;
    expect(res.questCompletedId).toBe('lynn_prophecy');

    // 3. Bailey's Flail in Thieves' Town
    res = askNpcKeyword({ npcId: 'bailey', keyword: 'FLAIL', world, party });
    world = res.world;
    party = res.party;
    expect(res.questCompletedId).toBe('bailey_flail');

    // 4. New Devon Peace Treaty
    res = askNpcKeyword({ npcId: 'governor_new_devon', keyword: 'TREATY', world, party });
    world = res.world;
    party = res.party;
    expect(res.questCompletedId).toBe('new_devon_treaty');

    // 5. Port Hope Amulet of Anatolay
    res = askNpcKeyword({ npcId: 'governor_port_hope', keyword: 'AMULET', world, party });
    world = res.world;
    party = res.party;
    expect(res.questCompletedId).toBe('port_hope_amulet');

    // 6. Helsingor Olga's Painting
    res = askNpcKeyword({ npcId: 'olga', keyword: 'PAINTING', world, party });
    world = res.world;
    party = res.party;
    expect(res.questCompletedId).toBe('helsingor_painting');

    // 7. Duomin Dragon & Ring of Protection
    res = askNpcKeyword({ npcId: 'duomin_elder', keyword: 'DRAGON', world, party });
    world = res.world;
    party = res.party;
    expect(res.questCompletedId).toBe('duomin_dragon');

    // 8. Moloch Undead Graveyard
    res = askNpcKeyword({ npcId: 'moloch_priest', keyword: 'UNDEAD', world, party });
    world = res.world;
    party = res.party;
    expect(res.questCompletedId).toBe('moloch_undead');

    // 9. Council of Governors in Athaneum reveals ZAMORA password
    res = askNpcKeyword({ npcId: 'council_athaneum', keyword: 'COUNCIL', world, party });
    world = res.world;
    party = res.party;
    expect(res.questCompletedId).toBe('council_athaneum');
    expect(world.journalEntries.some((j) => j.category === 'password')).toBe(true);

    // 10. Free-text secret password 'zamora' (case-insensitive) completes Paltivar's Sanctum
    res = askNpcKeyword({ npcId: 'society_wizards', keyword: '  zamora ', world, party });
    world = res.world;
    party = res.party;
    expect(res.questCompletedId).toBe('paltivar_sanctum');
    expect(res.campaignComplete).toBe(true);

    const progress = getBook1QuestProgress(world);
    expect(progress.completedCount).toBe(BOOK1_QUEST_STEPS.length);
    expect(progress.isCampaignComplete).toBe(true);

    // Export PartyChronicle for Book II
    const chronicle = generateBook1Chronicle(party, world, 'modern', 3600);
    expect(chronicle.schemaVersion).toBe(1);
    expect(chronicle.completedBook).toBe('book1');
    expect(chronicle.heroes).toHaveLength(4);
    expect(chronicle.deeds.length).toBe(BOOK1_QUEST_STEPS.length);
  });

  it('extracts inline keyword chips and handles unknown free-text gracefully', () => {
    expect(extractInlineKeywords('Ask [LYNN] about the [ORB] and [PALTIVAR].')).toEqual([
      'LYNN',
      'ORB',
      'PALTIVAR',
    ]);
    const world = createDefaultWorldProgress();
    const party = createPrebuiltParty();
    const unknown = askNpcKeyword({ npcId: 'dewey', keyword: 'XYZ_UNKNOWN', world, party });
    expect(unknown.response).toContain('know nothing');
    expect(unknown.highlightedKeywords).toEqual([]);
  });
});
