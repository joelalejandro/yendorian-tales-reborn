import {
  CHRONICLE_SCHEMA_VERSION,
  type DifficultyMode,
  type JournalEntry,
  type PartyChronicle,
  type PartyState,
  type WorldProgressState,
} from './types';
import { createItemInstance } from './inventory-smithing';

export interface Book1QuestDefinition {
  readonly id: string;
  readonly title: string;
  readonly townId: string;
  readonly summary: string;
  readonly completionText: string;
  readonly rewardGold?: number;
  readonly rewardItemId?: number;
}

export const BOOK1_QUEST_STEPS: readonly Book1QuestDefinition[] = Object.freeze([
  {
    id: 'saccate_briefing',
    title: 'Proclamation of Saccate',
    townId: 'saccate',
    summary: 'Speak with Dewey and the Governor of Saccate about the monster incursions.',
    completionText:
      'The Governor of Saccate commissioned the party to investigate the unrest across Yendor and seek out the Seer Lynn.',
    rewardGold: 50,
  },
  {
    id: 'lynn_prophecy',
    title: "Lynn's Prophecy",
    townId: 'saccate',
    summary: 'Consult Lynn the Seer in Saccate regarding the stolen Orb of Zamora.',
    completionText:
      'Lynn foretold that the dark sorcerer Paltivar holds the Orb of Zamora beyond the northern mines, and urged the party to rally the towns.',
  },
  {
    id: 'bailey_flail',
    title: "Bailey's Flail & Thieves' Town",
    townId: 'thieves_town',
    summary: "Find Bailey in Thieves' Town and recover his storied flail.",
    completionText:
      "Recovered Bailey's Flail and secured safe passage through the Thieves' Town underground.",
    rewardGold: 120,
    rewardItemId: 70,
  },
  {
    id: 'new_devon_treaty',
    title: 'New Devon Peace Treaty',
    townId: 'new_devon',
    summary: 'Broker and deliver the New Devon Peace Treaty for the Governor.',
    completionText:
      'The Governor of New Devon signed the Peace Treaty, pledging knights to the Council of Governors.',
    rewardGold: 140,
    rewardItemId: 71,
  },
  {
    id: 'port_hope_amulet',
    title: 'Amulet of Anatolay',
    townId: 'port_hope',
    summary: 'Recover the Amulet of Anatolay for the Governor of Port Hope.',
    completionText:
      'Returned the Amulet of Anatolay to Port Hope, earning the harbor charter and magical ward.',
    rewardGold: 180,
    rewardItemId: 31,
  },
  {
    id: 'helsingor_painting',
    title: "Olga's Masterwork Painting",
    townId: 'helsingor',
    summary: "Recover Olga's stolen Masterwork Painting in Helsingor.",
    completionText:
      "Restored Olga's Masterwork Painting in Helsingor and learned the eastern cavern shortcut.",
    rewardGold: 150,
    rewardItemId: 72,
  },
  {
    id: 'duomin_dragon',
    title: 'Dragon of Duomin',
    townId: 'duomin',
    summary: 'Aid the Elder of Duomin against the cavern dragon menace.',
    completionText:
      'Drove back the cavern dragon threatening Duomin and received the Ring of Protection.',
    rewardGold: 220,
    rewardItemId: 30,
  },
  {
    id: 'moloch_undead',
    title: 'Graveyard of Moloch',
    townId: 'moloch',
    summary: 'Cleanse the cursed graveyard of Moloch for the High Priest.',
    completionText:
      'Purified the graveyard of Moloch, restoring peace to the abbey and earning divine blessing.',
    rewardGold: 200,
  },
  {
    id: 'council_athaneum',
    title: 'Council of Governors & Society of Wizards',
    townId: 'athaneum',
    summary: 'Present your deeds to the Council and Society of Wizards in Athaneum.',
    completionText:
      "The Council of Governors and Society of Wizards revealed the Sanctum password 'ZAMORA' to confront Paltivar.",
    rewardGold: 250,
  },
  {
    id: 'paltivar_sanctum',
    title: "Paltivar's Sanctum & the Orb of Zamora",
    townId: 'paltivar_sanctum',
    summary: "Breach Paltivar's Sanctum, defeat Paltivar, and reclaim the Orb of Zamora.",
    completionText:
      'Paltivar is vanquished and the Orb of Zamora shines once more over the realm of Yendor!',
    rewardGold: 1000,
    rewardItemId: 73,
  },
]);

export function appendJournalEntry(
  world: WorldProgressState,
  entry: Omit<JournalEntry, 'timestamp'>,
): WorldProgressState {
  const existingIdx = world.journalEntries.findIndex((j) => j.id === entry.id);
  const fullEntry: JournalEntry = {
    ...entry,
    timestamp: new Date().toISOString(),
  };
  if (existingIdx >= 0) {
    const next = [...world.journalEntries];
    next[existingIdx] = fullEntry;
    return { ...world, journalEntries: next };
  }
  return {
    ...world,
    journalEntries: [...world.journalEntries, fullEntry],
  };
}

export function completeBook1QuestStep(
  world: WorldProgressState,
  party: PartyState,
  stepId: string,
): {
  world: WorldProgressState;
  party: PartyState;
  newlyCompleted: boolean;
  campaignComplete: boolean;
} {
  const def = BOOK1_QUEST_STEPS.find((q) => q.id === stepId);
  if (!def) {
    return {
      world,
      party,
      newlyCompleted: false,
      campaignComplete: Boolean(world.questFlags['paltivar_sanctum']),
    };
  }
  const alreadyDone = Boolean(world.questFlags[stepId]);
  let nextWorld: WorldProgressState = {
    ...world,
    questFlags: { ...world.questFlags, [stepId]: true },
  };
  nextWorld = appendJournalEntry(nextWorld, {
    id: `quest:${def.id}`,
    book: 'book1',
    title: def.title,
    text: def.completionText,
    category: 'quest',
    completed: true,
  });

  let nextParty = party;
  if (!alreadyDone) {
    const extraItems = def.rewardItemId ? [createItemInstance(def.rewardItemId)] : [];
    nextParty = {
      ...party,
      gold: party.gold + (def.rewardGold ?? 0),
      sharedBackpack: [...party.sharedBackpack, ...extraItems],
    };
  }

  return {
    world: nextWorld,
    party: nextParty,
    newlyCompleted: !alreadyDone,
    campaignComplete: Boolean(nextWorld.questFlags['paltivar_sanctum']),
  };
}

export function getBook1QuestProgress(world: WorldProgressState): {
  completedCount: number;
  totalCount: number;
  nextStep: Book1QuestDefinition | null;
  isCampaignComplete: boolean;
} {
  let completedCount = 0;
  let nextStep: Book1QuestDefinition | null = null;
  for (const step of BOOK1_QUEST_STEPS) {
    if (world.questFlags[step.id]) {
      completedCount += 1;
    } else if (!nextStep) {
      nextStep = step;
    }
  }
  return {
    completedCount,
    totalCount: BOOK1_QUEST_STEPS.length,
    nextStep,
    isCampaignComplete: Boolean(world.questFlags['paltivar_sanctum']),
  };
}

export function generateBook1Chronicle(
  party: PartyState,
  world: WorldProgressState,
  difficulty: DifficultyMode,
  playTimeSeconds: number,
  partyName = 'Champions of Saccate',
): PartyChronicle {
  const deeds = BOOK1_QUEST_STEPS.filter((q) => Boolean(world.questFlags[q.id])).map(
    (q) => q.title,
  );
  const heroes = party.heroes.map((hero) => {
    const heirloomBonus =
      hero.characterClass === 'fighter' || hero.characterClass === 'paladin'
        ? { str: 1, con: 1 }
        : hero.characterClass === 'mage' ||
            hero.characterClass === 'sorcerer' ||
            hero.characterClass === 'alchemist'
          ? { int: 1, wis: 1 }
          : { dex: 1, cha: 1 };
    return {
      name: hero.name,
      gender: hero.gender,
      characterClass: hero.characterClass,
      portraitId: hero.portraitId,
      finalLevel: hero.level,
      heirloomBonus,
      signatureItemName: hero.equipment.mainHand?.name ?? 'Orb of Zamora Medallion',
    };
  });

  return {
    schemaVersion: CHRONICLE_SCHEMA_VERSION,
    id: `chronicle-book1-${Date.now()}`,
    partyName,
    completedBook: 'book1',
    completedAt: new Date().toISOString(),
    difficulty,
    playTimeSeconds: Math.max(0, Math.round(playTimeSeconds)),
    heroes,
    deeds: deeds.length > 0 ? deeds : ['Vanquished Paltivar and reclaimed the Orb of Zamora'],
  };
}
