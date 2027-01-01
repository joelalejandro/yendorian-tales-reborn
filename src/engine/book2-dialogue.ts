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

export interface Book2NpcRecord {
  readonly id: number;
  readonly firstRuleIndex: number;
  readonly ruleCount: number;
  readonly firstTextLineIndex: number;
  readonly textLineCount: number;
  readonly portraitId: number;
  readonly serviceFlags: number;
  readonly params: readonly number[];
}

export interface Book2NpcsJson {
  readonly book: 'book2';
  readonly count: number;
  readonly npcs: readonly Book2NpcRecord[];
}

export interface Book2ConvoRule {
  readonly id: number;
  readonly keyword: string;
  readonly lineCount: number;
  readonly textLineOffset: number;
  readonly params: readonly number[];
}

export interface Book2ConvosJson {
  readonly book: 'book2';
  readonly count: number;
  readonly ruleCount: number;
  readonly rules: readonly Book2ConvoRule[];
  readonly textLineCount: number;
  readonly textLines: readonly string[];
}

export type Book2Language = 'common' | 'halfling' | 'gnome' | 'elf';

export const LINGUISTICS_THRESHOLDS: Readonly<Record<Book2Language, number>> = Object.freeze({
  common: 0,
  halfling: 15,
  gnome: 18,
  elf: 22,
});

export interface Book2QuestStep {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly completionText: string;
  readonly triggerKeywords: readonly string[];
}

export const BOOK2_CONSPIRACY_QUESTS: readonly Book2QuestStep[] = Object.freeze([
  {
    id: 'book2_port_hope_governor',
    title: 'Port Hope Governor’s Commission',
    summary: 'Speak with the Governor of Port Hope about the unrest across the Lost Isles.',
    completionText: 'The Governor of Port Hope tasked the party with investigating the raids and mining sabotage.',
    triggerKeywords: ['HELLO', 'GOVERNOR', 'JOB', 'PORT HOPE'],
  },
  {
    id: 'book2_blackwing_clues',
    title: 'Blackwing Mines Sabotage',
    summary: 'Uncover who is funding the Blackwing Mines raiders and smuggling Nuore.',
    completionText: 'Discovered evidence linking the Blackwing Mines sabotage to a hidden cabal.',
    triggerKeywords: ['MINES', 'BLACKWING', 'NUORE', 'RAIDERS'],
  },
  {
    id: 'book2_linguistics_informants',
    title: 'Gnome, Elf & Halfling Informants',
    summary: 'Use Linguistics to converse with Gnome, Elf, and Halfling informants about the conspirators.',
    completionText: 'Translated the informants’ testimony naming Cyril, Simech, and Irudon.',
    triggerKeywords: ['GNOME', 'ELF', 'HALFLING', 'INFORMANT', 'CONSPIRACY'],
  },
  {
    id: 'book2_cyril',
    title: 'Confront Cyril',
    summary: 'Track down Cyril and seize his coded correspondence.',
    completionText: 'Cyril’s plot was exposed, pointing directly toward Simech and the Quartz Chamber.',
    triggerKeywords: ['CYRIL'],
  },
  {
    id: 'book2_simech',
    title: 'Expose Simech',
    summary: 'Defeat Simech and obtain the final seal for the Quartz Chamber.',
    completionText: 'Simech has fallen! Only Irudon remains inside the Quartz Chamber.',
    triggerKeywords: ['SIMECH'],
  },
  {
    id: 'book2_irudon_victory',
    title: 'Irudon & The Quartz Chamber',
    summary: 'Breach the Quartz Chamber, defeat Irudon, and save the Lost Isles of Yendor.',
    completionText: 'Irudon is defeated in the Quartz Chamber! The conspiracy of Cyril, Simech, and Irudon is shattered.',
    triggerKeywords: ['IRUDON', 'QUARTZ'],
  },
]);

export function checkLinguisticsComprehension(
  party: PartyState,
  language: Book2Language,
): { understood: boolean; bestSkill: number; required: number } {
  const required = LINGUISTICS_THRESHOLDS[language];
  const bestSkill = party.heroes.reduce((best, h) => Math.max(best, h.skills.linguistics), 0);
  return {
    understood: bestSkill >= required,
    bestSkill,
    required,
  };
}

export class Book2DialogueEngine {
  readonly npcsData: Book2NpcsJson;
  readonly convosData: Book2ConvosJson;
  private readonly npcById = new Map<number, Book2NpcRecord>();

  constructor(npcsData: Book2NpcsJson, convosData: Book2ConvosJson) {
    this.npcsData = npcsData;
    this.convosData = convosData;
    for (const npc of npcsData.npcs) {
      this.npcById.set(npc.id, npc);
    }
  }

  getActiveNpcs(): readonly Book2NpcRecord[] {
    return this.npcsData.npcs.filter((n) => n.ruleCount > 0);
  }

  getNpcById(npcId: number): Book2NpcRecord | undefined {
    return this.npcById.get(npcId);
  }

  startSession(
    npcId: number,
    world: WorldProgressState,
  ): { session: DosConvoSessionState; world: WorldProgressState } | null {
    const npc = this.npcById.get(npcId);
    if (!npc || npc.ruleCount <= 0) return null;
    return startDosConversation({
      book: 'book2',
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

  getNpcRules(npcId: number): readonly Book2ConvoRule[] {
    const npc = this.npcById.get(npcId);
    if (!npc || npc.ruleCount <= 0) return [];
    return this.convosData.rules.slice(npc.firstRuleIndex, npc.firstRuleIndex + npc.ruleCount);
  }

  getNpcKeywords(npcId: number): string[] {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const rule of this.getNpcRules(npcId)) {
      const kw = rule.keyword.trim().toUpperCase();
      if (kw && !seen.has(kw)) {
        seen.add(kw);
        out.push(kw);
      }
    }
    return out;
  }

  readRuleText(npc: Book2NpcRecord, rule: Book2ConvoRule): string {
    const start = npc.firstTextLineIndex + rule.textLineOffset;
    const end = Math.min(this.convosData.textLines.length, start + Math.max(1, rule.lineCount));
    const lines = this.convosData.textLines
      .slice(start, end)
      .map((l) => l.trim())
      .filter((l) => l.length > 0);
    return lines.join(' ');
  }

  askNpc(opts: {
    npcId: number;
    keyword: string;
    party: PartyState;
    world: WorldProgressState;
    language?: Book2Language;
  }): {
    matched: boolean;
    understood: boolean;
    response: string;
    world: WorldProgressState;
    questCompletedId?: string;
    campaignComplete: boolean;
  } {
    const language = opts.language ?? 'common';
    const ling = checkLinguisticsComprehension(opts.party, language);
    if (!ling.understood) {
      return {
        matched: false,
        understood: false,
        response: `[Untranslated ${language} dialect — requires Linguistics ${ling.required}, party max is ${ling.bestSkill}]`,
        world: opts.world,
        campaignComplete: Boolean(opts.world.questFlags['book2_irudon_victory']),
      };
    }

    const npc = this.npcById.get(opts.npcId);
    const cleanKw = opts.keyword.trim().toUpperCase();
    let nextWorld = opts.world;
    let questCompletedId: string | undefined;

    let response = '';
    let matched = false;

    if (npc) {
      const rules = this.getNpcRules(npc.id);
      const exactRule = rules.find((r) => r.keyword.trim().toUpperCase() === cleanKw);
      if (exactRule) {
        matched = true;
        response = this.readRuleText(npc, exactRule) || `NPC #${npc.id} nods knowingly about ${cleanKw}.`;
      }
    }

    // Check Chapter 2 conspiracy quest progression triggers
    for (const q of BOOK2_CONSPIRACY_QUESTS) {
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
            book: 'book2',
            title: q.title,
            text: q.completionText,
            category: 'quest',
            completed: true,
          });
        }
      }
    }

    if (!matched) {
      response = `No response regarding "${opts.keyword.trim()}".`;
    } else {
      const prev = nextWorld.discoveredTopics['book2'] ?? [];
      if (!prev.includes(cleanKw)) {
        nextWorld = {
          ...nextWorld,
          discoveredTopics: {
            ...nextWorld.discoveredTopics,
            book2: [...prev, cleanKw],
          },
        };
      }
    }

    return {
      matched,
      understood: true,
      response,
      world: nextWorld,
      questCompletedId,
      campaignComplete: Boolean(nextWorld.questFlags['book2_irudon_victory']),
    };
  }
}

export function generateBook2Chronicle(
  party: PartyState,
  world: WorldProgressState,
  difficulty: DifficultyMode,
  playTimeSeconds: number,
  partyName = 'Defenders of Port Hope',
): PartyChronicle {
  const deeds = BOOK2_CONSPIRACY_QUESTS.filter((q) => Boolean(world.questFlags[q.id])).map(
    (q) => q.title,
  );
  return {
    schemaVersion: CHRONICLE_SCHEMA_VERSION,
    id: `chronicle-book2-${Date.now()}`,
    partyName,
    completedBook: 'book2',
    completedAt: new Date().toISOString(),
    difficulty,
    playTimeSeconds: Math.max(0, Math.round(playTimeSeconds)),
    heroes: party.heroes.map((h) => ({
      name: h.name,
      gender: h.gender,
      characterClass: h.characterClass,
      portraitId: h.portraitId,
      finalLevel: h.level,
      heirloomBonus: { str: 1, int: 1, wis: 1 },
      signatureItemName: h.equipment.mainHand?.name ?? 'Quartz Chamber Medallion',
    })),
    deeds: deeds.length > 0 ? deeds : ['Shattered the conspiracy of Cyril, Simech, and Irudon'],
  };
}
