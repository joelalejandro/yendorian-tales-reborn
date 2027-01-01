import { useEffect, useState } from 'preact/hooks';
import {
  ORE_TYPES,
  type BookId,
  type DifficultyMode,
  type PartyState,
  type SkillKey,
  type WorldProgressState,
} from '../../engine/types';
import {
  BOOK1_NPC_DIALOGUES,
  askNpcKeyword,
  type NpcDialogueProfile,
} from '../../engine/dialogue-quests';
import {
  BOOK2_CONSPIRACY_QUESTS,
  type Book2DialogueEngine,
} from '../../engine/book2-dialogue';
import {
  BOOK3_CAMPAIGN_QUESTS,
  type Book3DialogueEngine,
} from '../../engine/book3-dialogue';
import { appendJournalEntry } from '../../engine/book1-quests';
import type {
  DosConvoRuleLike,
  DosConvoSessionState,
} from '../../engine/dos-convo-interpreter';
import {
  MINING_STORE_CATALOG,
  buyMiningGear,
  refineRawNuore,
  sellOre,
} from '../../engine/mining-economy';
import { enhanceItem, repairItem } from '../../engine/inventory-smithing';
import { trainHeroSkill } from '../../engine/stats-and-skills';

export interface DialogueModalProps {
  book?: BookId;
  npcId: string;
  book23NpcId?: number;
  book2Dialogue?: Book2DialogueEngine | null;
  book3Dialogue?: Book3DialogueEngine | null;
  party: PartyState;
  world: WorldProgressState;
  difficulty: DifficultyMode;
  onUpdateState: (next: {
    party?: PartyState;
    world?: WorldProgressState;
    campaignComplete?: boolean;
    statusMessage?: string;
  }) => void;
  onOpenGambling: () => void;
  onClose: () => void;
}

type DosInlineService = 'none' | 'food' | 'healer' | 'store' | 'smith' | 'trainer';

function detectDosInlineService(keyword: string): DosInlineService | null {
  switch (keyword) {
    case 'PURCHASE FOOD':
      return 'food';
    case 'HEAL':
    case 'CURE':
    case 'RESURRECT':
    case 'RESTORATION':
      return 'healer';
    case 'BUY SUPPLIES':
    case 'BUY ARMOR':
    case 'BUY WEAPONS':
    case 'SELL ITEMS':
      return 'store';
    case 'ENHANCE':
      return 'smith';
    case 'TRAIN':
    case 'TRAIN NOW':
      return 'trainer';
    case 'DONE':
    case 'NO':
    case 'DON~T TRAIN':
    case "DON'T TRAIN":
      return 'none';
    default:
      return null;
  }
}

function recordJournalMilestoneForKeyword(
  book: BookId,
  keyword: string,
  world: WorldProgressState,
): { world: WorldProgressState; questCompletedId?: string; campaignComplete: boolean } {
  const upper = keyword.trim().toUpperCase();
  let nextWorld = world;
  let questCompletedId: string | undefined;

  if (book === 'book2') {
    for (const q of BOOK2_CONSPIRACY_QUESTS) {
      if (q.triggerKeywords.includes(upper) && !nextWorld.questFlags[q.id]) {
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
    return {
      world: nextWorld,
      questCompletedId,
      campaignComplete: Boolean(nextWorld.questFlags['book2_irudon_victory']),
    };
  }

  if (book === 'book3') {
    for (const q of BOOK3_CAMPAIGN_QUESTS) {
      if (q.triggerKeywords.includes(upper) && !nextWorld.questFlags[q.id]) {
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
    return {
      world: nextWorld,
      questCompletedId,
      campaignComplete: Boolean(nextWorld.questFlags['book3_paltivar_finale']),
    };
  }

  return { world: nextWorld, campaignComplete: false };
}

const BOOK1_PORTRAIT_IDS: Readonly<Record<string, number>> = {
  dewey: 185,
  mayor_saccate: 186,
  smith_saccate: 13,
  healer_saccate: 10,
  trainer_saccate: 17,
  innkeeper_saccate: 15,
  alchemist_kylee: 187,
  elder_zamora: 188,
};

export function DialogueModal(props: DialogueModalProps) {
  const {
    book = 'book1',
    npcId,
    book23NpcId = 1,
    book2Dialogue = null,
    book3Dialogue = null,
    party,
    world,
    difficulty,
    onUpdateState,
    onOpenGambling,
    onClose,
  } = props;

  const useBook2Native = book === 'book2' && book2Dialogue !== null;
  const useBook3Native = book === 'book3' && book3Dialogue !== null;
  const useNativeExtracted = useBook2Native || useBook3Native;

  const profile: NpcDialogueProfile =
    BOOK1_NPC_DIALOGUES[npcId] ?? BOOK1_NPC_DIALOGUES['dewey']!;

  const [dosSession, setDosSession] = useState<DosConvoSessionState | null>(null);
  const [dosService, setDosService] = useState<DosInlineService>('none');
  const [currentText, setCurrentText] = useState<string>(profile.greeting);
  const [freeText, setFreeText] = useState('');
  const [activeBook1Service, setActiveBook1Service] = useState<string>('talk');

  // Initialize authentic DOS bitmask + quest-flag conversation session when opening
  useEffect(() => {
    setDosService('none');
    setActiveBook1Service('talk');
    if (useBook2Native) {
      const started = book2Dialogue.startSession(book23NpcId, world);
      if (started) {
        const milestone = recordJournalMilestoneForKeyword('book2', 'HELLO', started.world);
        setDosSession(started.session);
        setCurrentText(started.session.text);
        if (milestone.world !== world) {
          onUpdateState({
            world: milestone.world,
            statusMessage: milestone.questCompletedId
              ? `Quest updated: ${milestone.questCompletedId}`
              : undefined,
          });
        }
        return;
      }
    }
    if (useBook3Native) {
      const started = book3Dialogue.startSession(book23NpcId, world);
      if (started) {
        const milestone = recordJournalMilestoneForKeyword('book3', 'HELLO', started.world);
        setDosSession(started.session);
        setCurrentText(started.session.text);
        if (milestone.world !== world) {
          onUpdateState({
            world: milestone.world,
            statusMessage: milestone.questCompletedId
              ? `Quest updated: ${milestone.questCompletedId}`
              : undefined,
          });
        }
        return;
      }
    }
    setDosSession(null);
    setCurrentText(profile.greeting);
  }, [book, npcId, book23NpcId, useBook2Native, useBook3Native]);

  const portraitAtlasUrl =
    book === 'book3'
      ? './assets/book3/atlases/cat7_portraits.png'
      : './assets/book2/atlases/cat7_portraits.png';
  const portraitAtlasHeight = book === 'book3' ? 128 : 192; // 2x scaled (64px per 32px tile)
  const portraitId = useNativeExtracted
    ? (dosSession?.portraitId ??
        (useBook2Native
          ? book2Dialogue.getNpcById(book23NpcId)?.portraitId
          : book3Dialogue?.getNpcById(book23NpcId)?.portraitId) ??
        185)
    : (BOOK1_PORTRAIT_IDS[profile.npcId] ?? 185);
  const portraitCol = portraitId % 128;
  const portraitRow = Math.floor(portraitId / 128);

  const handleSelectDosRule = (rule: DosConvoRuleLike) => {
    if (!dosSession) return;
    const kw = rule.keyword.trim().toUpperCase();

    const stepped = useBook2Native
      ? book2Dialogue.stepSession(dosSession, rule.id, world)
      : useBook3Native
        ? book3Dialogue.stepSession(dosSession, rule.id, world)
        : { session: dosSession, world };

    const milestone = recordJournalMilestoneForKeyword(book, kw, stepped.world);
    const svc = detectDosInlineService(kw);
    if (svc !== null) {
      setDosService(svc);
    }

    if (milestone.world !== world || milestone.campaignComplete) {
      onUpdateState({
        world: milestone.world,
        campaignComplete: milestone.campaignComplete,
        statusMessage: milestone.questCompletedId
          ? `Quest updated: ${milestone.questCompletedId}`
          : undefined,
      });
    }

    if (stepped.session.closed) {
      onClose();
      return;
    }

    setDosSession(stepped.session);
    if (stepped.session.text) {
      setCurrentText(stepped.session.text);
    }
  };

  const submitBook1Keyword = (rawKeyword: string) => {
    const clean = rawKeyword.trim();
    if (!clean) return;
    const upper = clean.toUpperCase();
    if (upper === 'BYE') {
      onClose();
      return;
    }
    const res = askNpcKeyword({
      npcId: profile.npcId,
      keyword: clean,
      world,
      party,
    });
    setCurrentText(res.response);
    onUpdateState({
      world: res.world,
      party: res.party,
      campaignComplete: res.campaignComplete,
      statusMessage: res.questCompletedId ? `Quest updated: ${res.questCompletedId}` : undefined,
    });
  };

  const renderResponseWithChips = (line: string) => {
    const parts = line.split(/(\[[A-Za-z0-9_ ]+\])/g);
    return parts.map((part, idx) => {
      if (part.startsWith('[') && part.endsWith(']')) {
        const kw = part.slice(1, -1).trim();
        return (
          <button
            key={`${kw}-${idx}`}
            type="button"
            class="dialogue-inline-chip"
            data-testid={`dialogue-inline-${kw.toLowerCase()}`}
            onClick={() => submitBook1Keyword(kw)}
          >
            {kw}
          </button>
        );
      }
      return <span key={idx}>{part}</span>;
    });
  };

  const handleHealParty = () => {
    const cost = 25;
    if (party.gold < cost) {
      setCurrentText(`"I am sorry, traveler — full restoration requires ${cost} gold pieces."`);
      return;
    }
    const nextParty: PartyState = {
      ...party,
      gold: party.gold - cost,
      heroes: party.heroes.map((h) => ({
        ...h,
        hp: h.maxHp,
        mp: h.maxMp,
        statuses: [],
      })),
    };
    setCurrentText('"May light mend your wounds! Your party stands restored to full health."');
    onUpdateState({ party: nextParty, statusMessage: 'Party healed and cured.' });
  };

  const handleBuyFood = () => {
    const cost = 10;
    if (party.gold < cost) {
      setCurrentText(`"Traveler's rations cost ${cost} gold pieces."`);
      return;
    }
    const nextParty: PartyState = {
      ...party,
      gold: party.gold - cost,
      food: party.food + 10,
    };
    setCurrentText(`"Here are 10 traveler's rations for the road. (${nextParty.food} rations carried)"`);
    onUpdateState({ party: nextParty, statusMessage: 'Purchased 10 rations.' });
  };

  const handleSmithEnhance = () => {
    const hero = party.heroes[party.activeHeroIndex] ?? party.heroes[0]!;
    const weapon = hero.equipment.mainHand;
    if (!weapon) {
      setCurrentText(`${hero.name} has no main-hand weapon equipped.`);
      return;
    }
    const res = enhanceItem(party, weapon, difficulty, hero.skills.merchantry);
    setCurrentText(res.message);
    if (res.enhanced) {
      const nextHeroes = res.party.heroes.map((h, i) =>
        i === party.activeHeroIndex
          ? { ...h, equipment: { ...h.equipment, mainHand: res.item } }
          : h,
      );
      onUpdateState({ party: { ...res.party, heroes: nextHeroes } });
    }
  };

  const handleSmithRepair = () => {
    const hero = party.heroes[party.activeHeroIndex] ?? party.heroes[0]!;
    const weapon = hero.equipment.mainHand;
    if (!weapon) {
      setCurrentText(`${hero.name} has no main-hand weapon to repair.`);
      return;
    }
    const res = repairItem(party, weapon, difficulty, hero.skills.merchantry);
    setCurrentText(res.message);
    if (res.repaired) {
      const nextHeroes = res.party.heroes.map((h, i) =>
        i === party.activeHeroIndex
          ? { ...h, equipment: { ...h.equipment, mainHand: res.item } }
          : h,
      );
      onUpdateState({ party: { ...res.party, heroes: nextHeroes } });
    }
  };

  const handleTrainSkill = (skill: SkillKey) => {
    const res = trainHeroSkill(party, party.activeHeroIndex, skill, difficulty);
    setCurrentText(res.message);
    if (res.trained) {
      onUpdateState({ party: res.party });
    }
  };

  const discoveredBook1 = world.discoveredTopics[profile.townId] ?? [];
  const book1Topics = Array.from(new Set([...profile.defaultTopics, ...discoveredBook1, 'BYE']));

  const activeServiceShelf: DosInlineService = useNativeExtracted
    ? dosService
    : activeBook1Service === 'mining_store'
      ? 'store'
      : activeBook1Service === 'smith'
        ? 'smith'
        : activeBook1Service === 'trainer'
          ? 'trainer'
          : 'none';

  return (
    <div
      class="dialogue-panel yt-dos-dialogue"
      data-testid="dialogue-panel"
      data-npc-id={useNativeExtracted ? `npc-${book23NpcId}` : profile.npcId}
      data-portrait-id={String(portraitId)}
    >
      <div class="dos-dialogue-top">
        <div
          class="dos-npc-portrait"
          style={{
            backgroundImage: `url('${portraitAtlasUrl}')`,
            backgroundSize: `8192px ${portraitAtlasHeight}px`,
            backgroundPosition: `-${portraitCol * 64}px -${portraitRow * 64}px`,
          }}
          role="img"
          aria-label="NPC Portrait"
        />
        <div class="dos-dialogue-top-right">
          <div class="dos-keyword-list" aria-label="Conversation Topics">
            {useNativeExtracted
              ? (dosSession?.availableRules ?? []).map((rule) => {
                  const kw = rule.keyword.trim().toUpperCase();
                  return (
                    <button
                      key={`${rule.id}-${kw}`}
                      type="button"
                      class="dos-keyword-btn"
                      data-testid={`dialogue-topic-${kw.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}
                      onClick={() => handleSelectDosRule(rule)}
                    >
                      {kw}
                    </button>
                  );
                })
              : book1Topics.map((topic) => {
                  const kw = topic.toUpperCase();
                  return (
                    <button
                      key={kw}
                      type="button"
                      class="dos-keyword-btn"
                      data-testid={`dialogue-topic-${kw.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}
                      onClick={() => submitBook1Keyword(topic)}
                    >
                      {kw}
                    </button>
                  );
                })}
          </div>

          {!useNativeExtracted && profile.services.length > 0 && (
            <div class="dos-keyword-list" aria-label="Town Services">
              {profile.services.includes('mining_store') && (
                <button
                  type="button"
                  class="dos-keyword-btn"
                  data-testid="dialogue-tab-mining-store"
                  onClick={() =>
                    setActiveBook1Service(activeBook1Service === 'mining_store' ? 'talk' : 'mining_store')
                  }
                >
                  [SUPPLIES &amp; ORE]
                </button>
              )}
              {profile.services.includes('smith') && (
                <button
                  type="button"
                  class="dos-keyword-btn"
                  data-testid="dialogue-tab-smith"
                  onClick={() =>
                    setActiveBook1Service(activeBook1Service === 'smith' ? 'talk' : 'smith')
                  }
                >
                  [SMITHY]
                </button>
              )}
              {profile.services.includes('trainer') && (
                <button
                  type="button"
                  class="dos-keyword-btn"
                  data-testid="dialogue-tab-trainer"
                  onClick={() =>
                    setActiveBook1Service(activeBook1Service === 'trainer' ? 'talk' : 'trainer')
                  }
                >
                  [TRAIN]
                </button>
              )}
              {(profile.services.includes('healer') || profile.services.includes('inn')) && (
                <button
                  type="button"
                  class="dos-keyword-btn"
                  data-testid="dialogue-service-heal"
                  onClick={handleHealParty}
                >
                  [HEAL 25G]
                </button>
              )}
              {profile.services.includes('gambling') && (
                <button
                  type="button"
                  class="dos-keyword-btn"
                  data-testid="dialogue-service-gamble"
                  onClick={onOpenGambling}
                >
                  [WAGER]
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      <div
        class="dialogue-transcript dos-dialogue-body"
        data-testid="dialogue-transcript"
        aria-live="polite"
      >
        <p class="dialogue-npc-line">
          {useNativeExtracted ? currentText : renderResponseWithChips(currentText)}
        </p>
      </div>

      {activeServiceShelf === 'food' && (
        <div class="dos-service-shelf">
          <button type="button" class="dos-shelf-btn" onClick={handleBuyFood}>
            BUY 10 RATIONS (10 GP)
          </button>
        </div>
      )}

      {activeServiceShelf === 'healer' && (
        <div class="dos-service-shelf">
          <button
            type="button"
            class="dos-shelf-btn"
            data-testid="dialogue-service-heal"
            onClick={handleHealParty}
          >
            RESTORE PARTY HP/MP &amp; CURE (25 GP)
          </button>
        </div>
      )}

      {activeServiceShelf === 'store' && (
        <div class="dos-service-shelf" data-testid="mining-store-pane">
          {MINING_STORE_CATALOG.map((item) => (
            <button
              key={item.id}
              type="button"
              class="dos-shelf-btn"
              data-testid={`buy-gear-${item.id}`}
              onClick={() => {
                const res = buyMiningGear(party, item.id);
                setCurrentText(res.message);
                if (res.purchased) onUpdateState({ party: res.party, statusMessage: res.message });
              }}
            >
              {item.name.toUpperCase()} ({item.cost}G)
            </button>
          ))}
          <button
            type="button"
            class="dos-shelf-btn"
            data-testid="refine-nuore-btn"
            disabled={party.ore.nuore <= 0}
            onClick={() => {
              const res = refineRawNuore(party, party.ore.nuore, { viaAlchemist: false });
              setCurrentText(res.message);
              if (res.refined > 0) onUpdateState({ party: res.party, statusMessage: res.message });
            }}
          >
            REFINE NUORE ({party.ore.nuore})
          </button>
          {ORE_TYPES.filter((o) => o !== 'nuore').map((oreType) => (
            <button
              key={oreType}
              type="button"
              class="dos-shelf-btn"
              disabled={party.ore[oreType] <= 0}
              data-testid={`sell-ore-${oreType}`}
              onClick={() => {
                const res = sellOre(party, oreType, party.ore[oreType]);
                setCurrentText(res.message);
                if (res.sold > 0) onUpdateState({ party: res.party, statusMessage: res.message });
              }}
            >
              SELL {oreType.toUpperCase()} ({party.ore[oreType]})
            </button>
          ))}
        </div>
      )}

      {activeServiceShelf === 'smith' && (
        <div class="dos-service-shelf" data-testid="smith-service-pane">
          <button
            type="button"
            class="dos-shelf-btn"
            data-testid="smith-repair-btn"
            onClick={handleSmithRepair}
          >
            REPAIR WEAPON
          </button>
          <button
            type="button"
            class="dos-shelf-btn"
            data-testid="smith-enhance-btn"
            onClick={handleSmithEnhance}
          >
            ENHANCE WEAPON (+1)
          </button>
        </div>
      )}

      {activeServiceShelf === 'trainer' && (
        <div class="dos-service-shelf" data-testid="trainer-service-pane">
          {(
            [
              'slashing',
              'archery',
              'lockpickingTraps',
              'miningAppraisal',
              'arcaneLore',
              'divineLore',
              'mapping',
            ] as const
          ).map((skill) => (
            <button
              key={skill}
              type="button"
              class="dos-shelf-btn"
              data-testid={`train-skill-${skill}`}
              onClick={() => handleTrainSkill(skill)}
            >
              TRAIN {skill.toUpperCase()} ({party.heroes[party.activeHeroIndex]?.skills[skill] ?? 0})
            </button>
          ))}
        </div>
      )}

      {!useNativeExtracted && (
        <form
          class="dialogue-input-row dos-password-row"
          onSubmit={(e) => {
            e.preventDefault();
            submitBook1Keyword(freeText);
            setFreeText('');
          }}
        >
          <label class="sr-only" htmlFor="dialogue-keyword-input">
            Ask a keyword or password
          </label>
          <input
            id="dialogue-keyword-input"
            type="text"
            placeholder="SPEAK KEYWORD..."
            value={freeText}
            data-testid="dialogue-input"
            onInput={(e) => setFreeText((e.currentTarget as HTMLInputElement).value)}
          />
          <button type="submit" class="dos-shelf-btn" data-testid="dialogue-ask-btn">
            ASK
          </button>
        </form>
      )}
    </div>
  );
}
