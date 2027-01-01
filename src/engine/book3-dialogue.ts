import {
  CHRONICLE_SCHEMA_VERSION,
  type DifficultyMode,
  type PartyChronicle,
  type PartyState,
  type WorldProgressState,
} from './types';
import { appendJournalEntry } from './book1-quests';
import {
  startDosConversation,
  stepDosConversation,
  type DosConvoSessionState,
} from './dos-convo-interpreter';

export interface Book3NpcRecord {
  readonly id: number;
  readonly firstRuleIndex: number;
  readonly ruleCount: number;
  readonly firstTextLineIndex: number;
  readonly textLineCount: number;
  readonly portraitId: number;
  readonly serviceFlags: number;
  readonly params: readonly number[];
}

export interface Book3NpcsJson {
  readonly book: 'book3';
  readonly count: number;
  readonly npcs: readonly Book3NpcRecord[];
}

export interface Book3ConvoRule {
  readonly id: number;
  readonly keyword: string;
  readonly lineCount: number;
  readonly textLineOffset: number;
  readonly params: readonly number[];
}

export interface Book3ConvosJson {
  readonly book: 'book3';
  readonly count: number;
  readonly ruleCount: number;
  readonly rules: readonly Book3ConvoRule[];
  readonly textLineCount: number;
  readonly textLines: readonly string[];
}

export interface Book3QuestStep {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly completionText: string;
  readonly triggerKeywords: readonly string[];
}

export const BOOK3_CAMPAIGN_QUESTS: readonly Book3QuestStep[] = Object.freeze([
  {
    id: 'book3_dwarven_homeland',
    title: 'Arrival in the Dwarven Homeland',
    summary: 'Gather intelligence in the Dwarven Homeland regarding the Tyrants of Thaine.',
    completionText: 'Learned that Bariag and Obversia are locked in war while Paltivar manipulates both thrones.',
    triggerKeywords: ['HELLO', 'DWARVEN', 'THAINE', 'TYRANTS'],
  },
  {
    id: 'book3_bariag_diplomacy',
    title: 'Alliance with Bariag',
    summary: 'Negotiate peace and secure the banner of the Kingdom of Bariag.',
    completionText: 'The Kingdom of Bariag pledged its forces against the Tyrants of Thaine.',
    triggerKeywords: ['BARIAG', 'TREATY', 'ALLIANCE'],
  },
  {
    id: 'book3_obversia_diplomacy',
    title: 'Alliance with Obversia',
    summary: 'Unite the Kingdom of Obversia with Bariag to end the civil war.',
    completionText: 'Obversia joined the coalition, opening the road toward Paltivar’s volcanic citadel.',
    triggerKeywords: ['OBVERSIA', 'PEACE'],
  },
  {
    id: 'book3_athaneum_artifacts',
    title: 'Relics of Athaneum & Nuore Mines',
    summary: 'Recover the ancient dwarven artifacts needed to breach the volcanic fortress.',
    completionText: 'Claimed the relics of Athaneum and pure Nuore crystals for the final assault.',
    triggerKeywords: ['ARTIFACT', 'ATHANEUM', 'RELIC', 'NUORE'],
  },
  {
    id: 'book3_stronghold_rally',
    title: 'Stronghold of the Resistance',
    summary: 'Purchase land and rally traders at your Stronghold in Thaine.',
    completionText: 'Your Stronghold stands fortified as a beacon of free trade and resistance in Thaine.',
    triggerKeywords: ['STRONGHOLD', 'LAND', 'DEED'],
  },
  {
    id: 'book3_paltivar_finale',
    title: 'Volcanic Showdown with Paltivar',
    summary: 'Confront Paltivar in the volcano and liberate the realm of Thaine forever.',
    completionText: 'Paltivar has fallen in the volcanic citadel! The Tyrants of Thaine are overthrown and the trilogy is complete!',
    triggerKeywords: ['PALTIVAR', 'VOLCANO', 'FINAL'],
  },
]);

export class Book3DialogueEngine {
  readonly npcsData: Book3NpcsJson;
  readonly convosData: Book3ConvosJson;
  private readonly npcById = new Map<number, Book3NpcRecord>();

  constructor(npcsData: Book3NpcsJson, convosData: Book3ConvosJson) {
    this.npcsData = npcsData;
    this.convosData = convosData;
    for (const npc of npcsData.npcs) {
      this.npcById.set(npc.id, npc);
    }
  }

  getActiveNpcs(): readonly Book3NpcRecord[] {
    return this.npcsData.npcs.filter((n) => n.ruleCount > 0);
  }

  getNpcById(npcId: number): Book3NpcRecord | undefined {
    return this.npcById.get(npcId);
  }

  startSession(
    npcId: number,
    world: WorldProgressState,
  ): { session: DosConvoSessionState; world: WorldProgressState } | null {
    const npc = this.npcById.get(npcId);
    if (!npc || npc.ruleCount <= 0) return null;
    return startDosConversation({
      book: 'book3',
      npc,
      allRules: this.convosData.rules,
      textLines: this.convosData.textLines,
      world,
    });
  }

  stepSession(
    session: DosConvoSessionState,
    ruleId: number,
    world: WorldProgressState,
  ): { session: DosConvoSessionState; world: WorldProgressState } {
    const npc = this.npcById.get(session.npcId);
    if (!npc) return { session, world };
    return stepDosConversation({
      session,
      ruleId,
      npc,
      allRules: this.convosData.rules,
      textLines: this.convosData.textLines,
      world,
    });
  }

  getTotalKeywordRuleCount(): number {
    return this.convosData.rules.filter((r) => r.keyword.trim().length > 0).length;
  }

  getNpcRules(npcId: number): readonly Book3ConvoRule[] {
    const npc = this.npcById.get(npcId);
    if (!npc || npc.ruleCount <= 0) return [];
    return this.convosData.rules.slice(npc.firstRuleIndex, npc.firstRuleIndex + npc.ruleCount);
  }

  readRuleText(npc: Book3NpcRecord, rule: Book3ConvoRule): string {
    const start = npc.firstTextLineIndex + rule.textLineOffset;
    const end = Math.min(this.convosData.textLines.length, start + Math.max(1, rule.lineCount));
    return this.convosData.textLines
      .slice(start, end)
      .map((l) => l.trim())
      .filter((l) => l.length > 0)
      .join(' ');
  }

  askNpc(opts: {
    npcId: number;
    keyword: string;
    world: WorldProgressState;
  }): {
    matched: boolean;
    response: string;
    world: WorldProgressState;
    questCompletedId?: string;
    trilogyComplete: boolean;
  } {
    const npc = this.npcById.get(opts.npcId);
    const cleanKw = opts.keyword.trim().toUpperCase();
    let nextWorld = opts.world;
    let questCompletedId: string | undefined;
    let matched = false;
    let response = '';

    if (npc) {
      const rule = this.getNpcRules(npc.id).find((r) => r.keyword.trim().toUpperCase() === cleanKw);
      if (rule) {
        matched = true;
        response = this.readRuleText(npc, rule) || `Citizen #${npc.id} speaks of ${cleanKw}.`;
      }
    }

    for (const q of BOOK3_CAMPAIGN_QUESTS) {
      if (q.triggerKeywords.includes(cleanKw)) {
        if (!matched) {
          matched = true;
          response = q.completionText;
        }
        if (!nextWorld.questFlags[q.id]) {
          questCompletedId = q.id;
          nextWorld = {
            ...nextWorld,
            questFlags: { ...nextWorld.questFlags, [q.id]: true },
          };
          nextWorld = appendJournalEntry(nextWorld, {
            id: `quest:${q.id}`,
            book: 'book3',
            title: q.title,
            text: q.completionText,
            category: 'quest',
            completed: true,
          });
        }
      }
    }

    if (!matched) {
      response = `No reply regarding "${opts.keyword.trim()}".`;
    }

    return {
      matched,
      response,
      world: nextWorld,
      questCompletedId,
      trilogyComplete: Boolean(nextWorld.questFlags['book3_paltivar_finale']),
    };
  }
}

export function generateBook3Chronicle(
  party: PartyState,
  world: WorldProgressState,
  difficulty: DifficultyMode,
  playTimeSeconds: number,
  partyName = 'Liberators of Thaine',
): PartyChronicle {
  const deeds = BOOK3_CAMPAIGN_QUESTS.filter((q) => Boolean(world.questFlags[q.id])).map(
    (q) => q.title,
  );
  return {
    schemaVersion: CHRONICLE_SCHEMA_VERSION,
    id: `chronicle-book3-${Date.now()}`,
    partyName,
    completedBook: 'book3',
    completedAt: new Date().toISOString(),
    difficulty,
    playTimeSeconds: Math.max(0, Math.round(playTimeSeconds)),
    heroes: party.heroes.map((h) => ({
      name: h.name,
      gender: h.gender,
      characterClass: h.characterClass,
      portraitId: h.portraitId,
      finalLevel: h.level,
      heirloomBonus: { str: 2, int: 2, wis: 2 },
      signatureItemName: h.equipment.mainHand?.name ?? 'Crown of Liberated Thaine',
    })),
    deeds: deeds.length > 0 ? deeds : ['Overthrew the Tyrants of Thaine and defeated Paltivar'],
  };
}
