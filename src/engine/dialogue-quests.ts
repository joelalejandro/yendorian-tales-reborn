import type { PartyState, WorldProgressState } from './types';
import { appendJournalEntry, completeBook1QuestStep } from './book1-quests';

export type NpcServiceKind = 'mining_store' | 'gambling' | 'healer' | 'trainer' | 'smith' | 'inn';

export interface NpcTopicReply {
  readonly response: string;
  readonly unlocksTopics?: readonly string[];
  readonly completesQuestId?: string;
  readonly journalNote?: {
    readonly id: string;
    readonly title: string;
    readonly text: string;
    readonly category: 'clue' | 'password' | 'lore';
  };
}

export interface NpcDialogueProfile {
  readonly npcId: string;
  readonly name: string;
  readonly title: string;
  readonly townId: string;
  readonly portraitId: string;
  readonly greeting: string;
  readonly services: readonly NpcServiceKind[];
  readonly defaultTopics: readonly string[];
  readonly topics: Readonly<Record<string, NpcTopicReply>>;
}

export const BOOK1_NPC_DIALOGUES: Readonly<Record<string, NpcDialogueProfile>> = Object.freeze({
  dewey: {
    npcId: 'dewey',
    name: 'Dewey',
    title: 'Town Crier of Saccate',
    townId: 'saccate',
    portraitId: 'portrait-dewey',
    greeting: 'Welcome to Saccate, travelers! Ask about [NAME], [JOB], [MONSTERS], or [GOVERNOR].',
    services: ['inn'],
    defaultTopics: ['HELLO', 'NAME', 'JOB', 'MONSTERS', 'GOVERNOR'],
    topics: {
      HELLO: { response: 'Good day! Saccate stands firm, though [MONSTERS] prowl the northern roads.' },
      NAME: { response: 'I am Dewey, crier and keeper of rumors in Saccate.' },
      JOB: { response: 'I welcome adventurers and direct them to the [GOVERNOR] and [MINING] Company.' },
      MONSTERS: {
        response: 'Goblins and darker creatures pour out of the mines since [PALTIVAR] stole the [ORB].',
        unlocksTopics: ['PALTIVAR', 'ORB'],
      },
      GOVERNOR: {
        response: 'The Governor of Saccate awaits your aid in the town hall. Seek [LYNN] the Seer as well.',
        unlocksTopics: ['LYNN'],
        completesQuestId: 'saccate_briefing',
      },
      MINING: {
        response: 'Buy Mining Tools and a Mine Cart at the Mining Company to harvest ore and [NUORE].',
        unlocksTopics: ['NUORE'],
      },
      NUORE: {
        response: 'Raw Nuore from cavern veins must be refined into Processed Nuore to fuel every spell.',
        journalNote: {
          id: 'clue:nuore',
          title: 'Nuore & Spellcasting',
          text: 'Mine raw Nuore in caverns and refine it into Processed Nuore at the Mining Company or via an Alchemist.',
          category: 'clue',
        },
      },
      PALTIVAR: { response: 'Paltivar lurks in his northern Sanctum. Only the Council in Athaneum knows its password.' },
      ORB: { response: 'The Orb of Zamora once kept peace across all eight towns of Yendor.' },
      LYNN: { response: 'Lynn lives just south of the square. Ask her about [PROPHECY].' },
    },
  },
  governor_saccate: {
    npcId: 'governor_saccate',
    name: 'Governor of Saccate',
    title: 'Magistrate of Saccate',
    townId: 'saccate',
    portraitId: 'portrait-governor',
    greeting: 'Brave heroes! Saccate needs champions. Ask about [JOB], [QUEST], or [COUNCIL].',
    services: ['trainer'],
    defaultTopics: ['HELLO', 'NAME', 'JOB', 'QUEST', 'COUNCIL'],
    topics: {
      HELLO: { response: 'May fortune guard your blades. Have you come regarding our [QUEST]?' },
      NAME: { response: 'I serve as Governor of Saccate.' },
      JOB: { response: 'I coordinate defense and commission heroes to unite the realm.' },
      QUEST: {
        response: 'Take this stipend, consult [LYNN] the Seer, and rally the towns before visiting the [COUNCIL] at Athaneum.',
        unlocksTopics: ['LYNN', 'COUNCIL'],
        completesQuestId: 'saccate_briefing',
      },
      COUNCIL: {
        response: 'The Council of Governors convenes in Athaneum. Earn the trust of New Devon, Port Hope, Helsingor, Duomin, and Moloch.',
      },
      LYNN: { response: 'Lynn holds visions of the Orb of Zamora.' },
    },
  },
  lynn: {
    npcId: 'lynn',
    name: 'Lynn the Seer',
    title: 'Oracle of Saccate',
    townId: 'saccate',
    portraitId: 'portrait-lynn',
    greeting: 'The stars foretold four travelers. Ask me of [PROPHECY], [ORB], or [PALTIVAR].',
    services: ['healer'],
    defaultTopics: ['HELLO', 'NAME', 'JOB', 'PROPHECY', 'ORB'],
    topics: {
      HELLO: { response: 'Peace to your spirits. I can tend your wounds or share my [PROPHECY].' },
      NAME: { response: 'They call me Lynn, Seer of Saccate.' },
      JOB: { response: 'I read the threads of fate and heal weary adventurers.' },
      PROPHECY: {
        response: 'Four heroes shall gather allies from every town, speak the sacred word at Athaneum, and reclaim the [ORB] from [PALTIVAR].',
        unlocksTopics: ['ORB', 'PALTIVAR'],
        completesQuestId: 'lynn_prophecy',
      },
      ORB: { response: 'The Orb of Zamora sleeps in Paltivar’s Sanctum beyond the northern mines.' },
      PALTIVAR: { response: 'Do not face Paltivar unprepared — refine plenty of Nuore and forge enhanced steel.' },
    },
  },
  mining_store: {
    npcId: 'mining_store',
    name: 'Mining Company Clerk',
    title: 'Yendor Mining Company',
    townId: 'saccate',
    portraitId: 'portrait-clerk',
    greeting: 'Welcome to the Mining Company! Ask about [TOOLS], [CART], [NUORE], or use our store counter.',
    services: ['mining_store', 'smith'],
    defaultTopics: ['HELLO', 'NAME', 'JOB', 'TOOLS', 'CART', 'NUORE'],
    topics: {
      HELLO: { response: 'Ready to strike silver and Nuore? Browse the Mining Store or Blacksmith!' },
      NAME: { response: 'Head Quartermaster of the Saccate Mining Company.' },
      JOB: { response: 'We supply [TOOLS], [CART]s, horses, boats, and buy raw ore at fair rates.' },
      TOOLS: { response: 'Mining Tools extract wall veins and repair broken minecart tracks.' },
      CART: { response: 'A Mine Cart doubles your speed on rails and carries all ore weight-free!' },
      NUORE: { response: 'Bring raw Nuore here for refining, or let an Alchemist refine it for free.' },
    },
  },
  tavern_keeper: {
    npcId: 'tavern_keeper',
    name: 'Saccate Tavern Keeper',
    title: 'The Pick & Flagon',
    townId: 'saccate',
    portraitId: 'portrait-tavern',
    greeting: 'Pull up a stool! Ask about [RUMORS], [GAMBLE], or [THIEVES].',
    services: ['gambling', 'inn'],
    defaultTopics: ['HELLO', 'NAME', 'JOB', 'RUMORS', 'GAMBLE', 'THIEVES'],
    topics: {
      HELLO: { response: 'Ale is cold and the dice table is warm! Fancy a [GAMBLE]?' },
      NAME: { response: 'Bram, proprietor of the Pick & Flagon.' },
      JOB: { response: 'I pour drinks, rent warm beds, and host High-Low and Dice tables.' },
      GAMBLE: { response: 'Open the Gambling Table below to wager gold on High-Low or Tavern Dice.' },
      RUMORS: { response: 'They say [BAILEY] lost his flail in [THIEVES] Town, and smugglers know secret passages.' },
      THIEVES: { response: "Thieves' Town lies hidden to the southeast. Ask [BAILEY] about his [FLAIL]." },
      BAILEY: { response: 'Bailey is a tough brawler who rewards anyone who returns his flail.' },
      FLAIL: { response: 'A heavy iron flail — priceless to Bailey.' },
    },
  },
  bailey: {
    npcId: 'bailey',
    name: 'Bailey',
    title: "Champion of Thieves' Town",
    townId: 'thieves_town',
    portraitId: 'portrait-bailey',
    greeting: "Watch your purse in Thieves' Town. Ask about [FLAIL] or [ROUTES].",
    services: ['trainer', 'gambling'],
    defaultTopics: ['HELLO', 'NAME', 'JOB', 'FLAIL'],
    topics: {
      HELLO: { response: 'You have nerve walking in here. Heard anything about my [FLAIL]?' },
      NAME: { response: 'Bailey — finest rogue-fighter east of Saccate.' },
      JOB: { response: 'I keep order among the guilds and train nimble fighters.' },
      FLAIL: {
        response: 'You tracked down my flail! Take it with my gratitude — and use the smugglers’ pass to reach New Devon.',
        completesQuestId: 'bailey_flail',
      },
      ROUTES: { response: 'Stick to the repaired mine rails when hauling silver out of the east.' },
    },
  },
  governor_new_devon: {
    npcId: 'governor_new_devon',
    name: 'Governor of New Devon',
    title: 'Lord of New Devon',
    townId: 'new_devon',
    portraitId: 'portrait-governor',
    greeting: 'Greetings from New Devon. Speak of [TREATY] or [COUNCIL].',
    services: ['smith'],
    defaultTopics: ['HELLO', 'NAME', 'JOB', 'TREATY'],
    topics: {
      HELLO: { response: 'New Devon values diplomacy and strong steel.' },
      NAME: { response: 'Governor Aldric of New Devon.' },
      JOB: { response: 'I oversee the northern border and sign regional treaties.' },
      TREATY: {
        response: 'With this Peace Treaty sealed, New Devon stands united with Saccate and the Council!',
        completesQuestId: 'new_devon_treaty',
      },
      COUNCIL: { response: 'Present our signed treaty when you reach Athaneum.' },
    },
  },
  governor_port_hope: {
    npcId: 'governor_port_hope',
    name: 'Governor of Port Hope',
    title: 'Harbormaster of Port Hope',
    townId: 'port_hope',
    portraitId: 'portrait-governor',
    greeting: 'Salt winds welcome you to Port Hope! Ask about [AMULET] or [BOAT].',
    services: ['mining_store'],
    defaultTopics: ['HELLO', 'NAME', 'JOB', 'AMULET', 'BOAT'],
    topics: {
      HELLO: { response: 'Ships dare not sail far while raiders hold the [AMULET].' },
      NAME: { response: 'Harbormaster Corin of Port Hope.' },
      JOB: { response: 'I manage sea charters and guard the coast.' },
      AMULET: {
        response: 'The Amulet of Anatolay! You have saved our harbor — keep its blessing for your journey!',
        completesQuestId: 'port_hope_amulet',
      },
      BOAT: { response: 'Acquire a Ferry Boat Charter to cross deep waters safely.' },
    },
  },
  olga: {
    npcId: 'olga',
    name: 'Olga',
    title: 'Artisan of Helsingor',
    townId: 'helsingor',
    portraitId: 'portrait-olga',
    greeting: 'Oh, thank goodness — travelers! Ask me about my [PAINTING].',
    services: ['healer'],
    defaultTopics: ['HELLO', 'NAME', 'JOB', 'PAINTING'],
    topics: {
      HELLO: { response: 'Helsingor is quiet, save for the thieves who took my [PAINTING].' },
      NAME: { response: 'I am Olga, painter of Helsingor.' },
      JOB: { response: 'I paint murals of Old Yendor and brew restorative salves.' },
      PAINTING: {
        response: 'My Masterwork Painting is safe! Take this reward and Helsingor’s pledge to Athaneum.',
        completesQuestId: 'helsingor_painting',
      },
    },
  },
  duomin_elder: {
    npcId: 'duomin_elder',
    name: 'Elder of Duomin',
    title: 'Keeper of Duomin',
    townId: 'duomin',
    portraitId: 'portrait-elder',
    greeting: 'Duomin trembles beneath the shadow of a [DRAGON].',
    services: ['smith', 'healer'],
    defaultTopics: ['HELLO', 'NAME', 'JOB', 'DRAGON'],
    topics: {
      HELLO: { response: 'Will you aid us against the [DRAGON]?' },
      NAME: { response: 'I am the Elder of Duomin.' },
      JOB: { response: 'I safeguard the ancient Ring of Protection.' },
      DRAGON: {
        response: 'You drove back the cavern dragon! Wear the Ring of Protection with Duomin’s honor.',
        completesQuestId: 'duomin_dragon',
      },
    },
  },
  moloch_priest: {
    npcId: 'moloch_priest',
    name: 'High Priest of Moloch',
    title: 'Abbey of Moloch',
    townId: 'moloch',
    portraitId: 'portrait-priest',
    greeting: 'Blessings upon you. Ask of [UNDEAD] or seek healing.',
    services: ['healer', 'trainer'],
    defaultTopics: ['HELLO', 'NAME', 'JOB', 'UNDEAD'],
    topics: {
      HELLO: { response: 'The abbey’s sanctuary is open to the righteous.' },
      NAME: { response: 'High Priest Malachi of Moloch.' },
      JOB: { response: 'I consecrate the grounds and teach Divine Lore.' },
      UNDEAD: {
        response: 'The graveyard of Moloch is cleansed at last! May the light guide you to Athaneum.',
        completesQuestId: 'moloch_undead',
      },
    },
  },
  council_athaneum: {
    npcId: 'council_athaneum',
    name: 'Council of Governors',
    title: 'Grand Hall of Athaneum',
    townId: 'athaneum',
    portraitId: 'portrait-council',
    greeting: 'The Council of Athaneum is in session. Speak of [COUNCIL], [PASSWORD], or [PALTIVAR].',
    services: ['trainer'],
    defaultTopics: ['HELLO', 'NAME', 'JOB', 'COUNCIL', 'PASSWORD'],
    topics: {
      HELLO: { response: 'All eight towns look to Athaneum in this dark hour.' },
      NAME: { response: 'We are the Council of Governors of Yendor.' },
      JOB: { response: 'We unite the realm and guard the secret [PASSWORD] to Paltivar’s Sanctum.' },
      COUNCIL: {
        response: 'Your deeds across Yendor have rallied the realm! Remember the Sanctum password: [ZAMORA].',
        unlocksTopics: ['ZAMORA', 'PALTIVAR'],
        completesQuestId: 'council_athaneum',
        journalNote: {
          id: 'password:zamora',
          title: "Paltivar's Sanctum Password",
          text: "Speak 'ZAMORA' at the Sanctum seal or to the Archmage to confront Paltivar.",
          category: 'password',
        },
      },
      PASSWORD: {
        response: "The ancient seal responds to the word 'ZAMORA'. Speak [ZAMORA] when you are ready.",
        unlocksTopics: ['ZAMORA'],
      },
      ZAMORA: {
        response: "The Sanctum seal parts before the word 'ZAMORA'! Confront Paltivar and reclaim the Orb!",
        completesQuestId: 'paltivar_sanctum',
      },
      PALTIVAR: { response: 'Strike swiftly once inside the Sanctum — the Orb of Zamora awaits.' },
    },
  },
  society_wizards: {
    npcId: 'society_wizards',
    name: 'Archmage of the Society',
    title: 'Society of Wizards, Athaneum',
    townId: 'athaneum',
    portraitId: 'portrait-wizard',
    greeting: 'Enter the Society of Wizards. Ask of [NUORE], [SPELLS], or speak the password [ZAMORA].',
    services: ['trainer', 'healer'],
    defaultTopics: ['HELLO', 'NAME', 'JOB', 'NUORE', 'SPELLS'],
    topics: {
      HELLO: { response: 'Arcane discipline separates wisdom from ruin.' },
      NAME: { response: 'Archmage Thalen of the Society of Wizards.' },
      JOB: { response: 'We train mages in Arcane Lore and study Processed [NUORE].' },
      NUORE: { response: 'Pure Processed Nuore channels Earthquake, Fireball, and Teleport.' },
      SPELLS: { response: 'Memorize scrolls from chests to expand your spellbook.' },
      ZAMORA: {
        response: "You know the Sanctum word 'ZAMORA'! With the Society’s ward, Paltivar’s barrier shatters and the Orb of Zamora is yours!",
        completesQuestId: 'paltivar_sanctum',
      },
    },
  },
});

export function extractInlineKeywords(text: string): string[] {
  const matches = text.match(/\[([A-Za-z0-9_ ]+)\]/g);
  if (!matches) return [];
  const seen = new Set<string>();
  const keywords: string[] = [];
  for (const m of matches) {
    const clean = m.slice(1, -1).trim().toUpperCase();
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      keywords.push(clean);
    }
  }
  return keywords;
}

export function askNpcKeyword(opts: {
  npcId: string;
  keyword: string;
  world: WorldProgressState;
  party: PartyState;
}): {
  response: string;
  highlightedKeywords: string[];
  world: WorldProgressState;
  party: PartyState;
  questCompletedId?: string;
  campaignComplete: boolean;
} {
  const profile = BOOK1_NPC_DIALOGUES[opts.npcId];
  const normalized = opts.keyword.trim().toUpperCase();
  if (!profile) {
    return {
      response: 'There is no response.',
      highlightedKeywords: [],
      world: opts.world,
      party: opts.party,
      campaignComplete: Boolean(opts.world.questFlags['paltivar_sanctum']),
    };
  }

  const reply = profile.topics[normalized];
  if (!reply) {
    return {
      response: `${profile.name} shakes their head. "I know nothing of '${opts.keyword.trim()}'."`,
      highlightedKeywords: [],
      world: opts.world,
      party: opts.party,
      campaignComplete: Boolean(opts.world.questFlags['paltivar_sanctum']),
    };
  }

  let nextWorld = opts.world;
  let nextParty = opts.party;
  let questCompletedId: string | undefined;
  let campaignComplete = Boolean(opts.world.questFlags['paltivar_sanctum']);

  // Record discovered topics for this town
  const inline = extractInlineKeywords(reply.response);
  const toDiscover = [normalized, ...inline, ...(reply.unlocksTopics ?? [])];
  const existingTownTopics = nextWorld.discoveredTopics[profile.townId] ?? [];
  const merged = Array.from(new Set([...existingTownTopics, ...toDiscover]));
  nextWorld = {
    ...nextWorld,
    discoveredTopics: {
      ...nextWorld.discoveredTopics,
      [profile.townId]: merged,
    },
  };

  if (reply.journalNote) {
    nextWorld = appendJournalEntry(nextWorld, {
      id: reply.journalNote.id,
      book: 'book1',
      title: reply.journalNote.title,
      text: reply.journalNote.text,
      category: reply.journalNote.category,
    });
  }

  if (reply.completesQuestId) {
    const qRes = completeBook1QuestStep(nextWorld, nextParty, reply.completesQuestId);
    nextWorld = qRes.world;
    nextParty = qRes.party;
    if (qRes.newlyCompleted) {
      questCompletedId = reply.completesQuestId;
    }
    campaignComplete = qRes.campaignComplete;
  }

  return {
    response: reply.response,
    highlightedKeywords: inline,
    world: nextWorld,
    party: nextParty,
    questCompletedId,
    campaignComplete,
  };
}
