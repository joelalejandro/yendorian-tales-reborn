import type { BookId, WorldProgressState } from './types';

export interface DosConvoNpcLike {
  readonly id: number;
  readonly firstRuleIndex: number;
  readonly ruleCount: number;
  readonly firstTextLineIndex: number;
  readonly textLineCount: number;
  readonly portraitId: number;
  readonly serviceFlags: number;
  readonly params: readonly number[];
}

export interface DosConvoRuleLike {
  readonly id: number;
  readonly keyword: string;
  readonly lineCount: number;
  readonly textLineOffset: number;
  readonly params: readonly number[];
}

export interface DosConvoSessionState {
  readonly book: BookId;
  readonly npcId: number;
  readonly portraitId: number;
  readonly maskLow: number;
  readonly maskHigh: number;
  readonly text: string;
  readonly availableRules: readonly DosConvoRuleLike[];
  readonly closed: boolean;
}

function toSigned16(u16: number): number {
  const v = u16 & 0xffff;
  return v > 32767 ? v - 65536 : v;
}

export function dosFlagKey(book: BookId, flagIndex: number): string {
  return `dos_flag_${book}_${flagIndex}`;
}

export function formatDosConvoParagraph(lines: readonly string[]): string {
  return lines
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
    .join(' ')
    .replace(/%/g, '"')
    .replace(/~/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

export function ruleQuestConditionsMet(
  book: BookId,
  rule: DosConvoRuleLike,
  world: WorldProgressState,
): boolean {
  for (let i = 6; i <= 11; i += 1) {
    const raw = rule.params[i] ?? 0;
    const cond = toSigned16(raw);
    if (cond === 0) continue;
    const isSet = Boolean(world.questFlags[dosFlagKey(book, Math.abs(cond))]);
    if (cond > 0 && !isSet) return false;
    if (cond < 0 && isSet) return false;
  }
  return true;
}

export function applyRuleQuestMutations(
  book: BookId,
  rule: DosConvoRuleLike,
  world: WorldProgressState,
): WorldProgressState {
  let changed = false;
  const nextFlags = { ...world.questFlags };
  for (let i = 12; i <= 17; i += 1) {
    const raw = rule.params[i] ?? 0;
    const mut = toSigned16(raw);
    if (mut === 0) continue;
    const key = dosFlagKey(book, Math.abs(mut));
    const targetVal = mut > 0;
    if (Boolean(nextFlags[key]) !== targetVal) {
      nextFlags[key] = targetVal;
      changed = true;
    }
  }
  return changed ? { ...world, questFlags: nextFlags } : world;
}

export function computeVisibleDosRules(
  book: BookId,
  npcRules: readonly DosConvoRuleLike[],
  maskLow: number,
  maskHigh: number,
  world: WorldProgressState,
): DosConvoRuleLike[] {
  const visible: DosConvoRuleLike[] = [];
  const seenKeywords = new Set<string>();

  for (const rule of npcRules) {
    const reqLow = rule.params[0] ?? 0;
    const reqHigh = rule.params[1] ?? 0;
    // Entry greetings have reqMask === [0, 0] and are not clickable topic buttons
    if (reqLow === 0 && reqHigh === 0) continue;

    const bitActive = ((maskLow & reqLow) !== 0) || ((maskHigh & reqHigh) !== 0);
    if (!bitActive) continue;
    if (!ruleQuestConditionsMet(book, rule, world)) continue;

    const kw = rule.keyword.trim().toUpperCase();
    if (!kw || seenKeywords.has(kw)) continue;
    seenKeywords.add(kw);
    visible.push(rule);
  }
  return visible;
}

export function startDosConversation(opts: {
  book: BookId;
  npc: DosConvoNpcLike;
  allRules: readonly DosConvoRuleLike[];
  textLines: readonly string[];
  world: WorldProgressState;
}): { session: DosConvoSessionState; world: WorldProgressState } {
  const npcRules = opts.allRules.slice(
    opts.npc.firstRuleIndex,
    opts.npc.firstRuleIndex + opts.npc.ruleCount,
  );

  // Pick the last or most specific entry greeting (reqMask === [0, 0]) whose quest flags match
  // (e.g. HELLO requires -13, HELLO-2 requires +13)
  const greetingCandidates = npcRules.filter(
    (r) => (r.params[0] ?? 0) === 0 && (r.params[1] ?? 0) === 0,
  );
  let chosenGreeting =
    [...greetingCandidates]
      .reverse()
      .find((r) => ruleQuestConditionsMet(opts.book, r, opts.world)) ??
    greetingCandidates[0] ??
    npcRules[0];

  let nextWorld = opts.world;
  let maskLow = 0;
  let maskHigh = 0;
  let text = '';

  if (chosenGreeting) {
    nextWorld = applyRuleQuestMutations(opts.book, chosenGreeting, nextWorld);
    const clrLow = chosenGreeting.params[4] ?? 0;
    const clrHigh = chosenGreeting.params[5] ?? 0;
    const setLow = chosenGreeting.params[2] ?? 0;
    const setHigh = chosenGreeting.params[3] ?? 0;
    maskLow = ((maskLow & ~clrLow) | setLow) & 0xffff;
    maskHigh = ((maskHigh & ~clrHigh) | setHigh) & 0xffff;

    const start = opts.npc.firstTextLineIndex + chosenGreeting.textLineOffset;
    const end = Math.min(opts.textLines.length, start + Math.max(1, chosenGreeting.lineCount));
    text = formatDosConvoParagraph(opts.textLines.slice(start, end));
  }

  // DOS service NPCs (Healer params[6]=4, Trainer params[6]=5) dynamically OR service entry bits
  const serviceCode = opts.npc.params[6] ?? 0;
  if (serviceCode === 4 || serviceCode === 5) {
    for (const r of npcRules) {
      const kw = r.keyword.trim().toUpperCase();
      if (
        kw === 'HEAL' ||
        kw === 'CURE' ||
        kw === 'RESURRECT' ||
        kw === 'RESTORATION' ||
        kw === 'TRAIN'
      ) {
        maskLow = (maskLow | (r.params[0] ?? 0)) & 0xffff;
        maskHigh = (maskHigh | (r.params[1] ?? 0)) & 0xffff;
      }
    }
  }

  const availableRules = computeVisibleDosRules(
    opts.book,
    npcRules,
    maskLow,
    maskHigh,
    nextWorld,
  );

  return {
    session: {
      book: opts.book,
      npcId: opts.npc.id,
      portraitId: opts.npc.portraitId,
      maskLow,
      maskHigh,
      text,
      availableRules,
      closed: availableRules.length === 0 && maskLow === 0 && maskHigh === 0 && text.length === 0,
    },
    world: nextWorld,
  };
}

export function stepDosConversation(opts: {
  session: DosConvoSessionState;
  ruleId: number;
  npc: DosConvoNpcLike;
  allRules: readonly DosConvoRuleLike[];
  textLines: readonly string[];
  world: WorldProgressState;
}): { session: DosConvoSessionState; world: WorldProgressState } {
  const npcRules = opts.allRules.slice(
    opts.npc.firstRuleIndex,
    opts.npc.firstRuleIndex + opts.npc.ruleCount,
  );
  const rule =
    npcRules.find((r) => r.id === opts.ruleId) ??
    opts.session.availableRules.find((r) => r.id === opts.ruleId);

  if (!rule) {
    return { session: opts.session, world: opts.world };
  }

  const nextWorld = applyRuleQuestMutations(opts.session.book, rule, opts.world);
  const clrLow = rule.params[4] ?? 0;
  const clrHigh = rule.params[5] ?? 0;
  const setLow = rule.params[2] ?? 0;
  const setHigh = rule.params[3] ?? 0;

  const maskLow = ((opts.session.maskLow & ~clrLow) | setLow) & 0xffff;
  const maskHigh = ((opts.session.maskHigh & ~clrHigh) | setHigh) & 0xffff;

  const start = opts.npc.firstTextLineIndex + rule.textLineOffset;
  const end = Math.min(opts.textLines.length, start + Math.max(0, rule.lineCount));
  const replyText =
    rule.lineCount > 0 ? formatDosConvoParagraph(opts.textLines.slice(start, end)) : '';

  const availableRules = computeVisibleDosRules(
    opts.session.book,
    npcRules,
    maskLow,
    maskHigh,
    nextWorld,
  );

  // When a terminal choice like BYE / FINISHED / SEE YA AROUND clears all topic bits ([0, 0]), close!
  const closed = maskLow === 0 && maskHigh === 0 && availableRules.length === 0;

  return {
    session: {
      ...opts.session,
      maskLow,
      maskHigh,
      text: replyText || opts.session.text,
      availableRules,
      closed,
    },
    world: nextWorld,
  };
}
