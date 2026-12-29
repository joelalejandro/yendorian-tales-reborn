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
import type { Book2DialogueEngine } from '../../engine/book2-dialogue';
import type { Book3DialogueEngine } from '../../engine/book3-dialogue';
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
  onSelectBook23Npc?: (id: number) => void;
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

function formatDosDialogueText(raw: string): string {
  return raw.replace(/%/g, '"').replace(/~/g, "'").replace(/\s+/g, ' ').trim();
}

export function DialogueModal(props: DialogueModalProps) {
  const {
    book = 'book1',
    npcId,
    book23NpcId = 1,
    book2Dialogue = null,
    book3Dialogue = null,
    onSelectBook23Npc,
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

  const activeNativeNpc = useBook2Native
    ? book2Dialogue.getActiveNpcs().find((n) => n.id === book23NpcId) ??
      book2Dialogue.getActiveNpcs()[0]
    : useBook3Native
      ? book3Dialogue.getActiveNpcs().find((n) => n.id === book23NpcId) ??
        book3Dialogue.getActiveNpcs()[0]
      : undefined;

  const nativeGreeting = (): string => {
    if (useBook2Native && activeNativeNpc) {
      const rules = book2Dialogue.getNpcRules(activeNativeNpc.id);
      const helloRule =
        rules.find((r) => r.keyword.trim().toUpperCase() === 'HELLO') ?? rules[0];
      if (helloRule) {
        return formatDosDialogueText(book2Dialogue.readRuleText(activeNativeNpc, helloRule));
      }
    }
    if (useBook3Native && activeNativeNpc) {
      const rules = book3Dialogue.getNpcRules(activeNativeNpc.id);
      const helloRule =
        rules.find((r) => r.keyword.trim().toUpperCase() === 'HELLO') ?? rules[0];
      if (helloRule) {
        return formatDosDialogueText(book3Dialogue.readRuleText(activeNativeNpc, helloRule));
      }
    }
    return '';
  };

  const profile: NpcDialogueProfile =
    BOOK1_NPC_DIALOGUES[npcId] ?? BOOK1_NPC_DIALOGUES['dewey']!;

  const [transcript, setTranscript] = useState<string[]>(() => [
    useNativeExtracted ? nativeGreeting() || profile.greeting : profile.greeting,
  ]);
  const [freeText, setFreeText] = useState('');
  const [activeService, setActiveService] = useState<string>('talk');

  // Refresh greeting whenever active NPC or book changes
  useEffect(() => {
    const initial = useNativeExtracted ? nativeGreeting() || profile.greeting : profile.greeting;
    setTranscript([initial]);
  }, [book, npcId, book23NpcId, useNativeExtracted]);

  const nativeKeywords: string[] = useBook2Native && activeNativeNpc
    ? book2Dialogue
        .getNpcKeywords(activeNativeNpc.id)
        .filter((kw) => kw !== 'HELLO' && kw !== 'HELLO-2')
    : useBook3Native && activeNativeNpc
      ? book3Dialogue
          .getNpcRules(activeNativeNpc.id)
          .map((r) => r.keyword.trim().toUpperCase())
          .filter((kw, idx, arr) => kw && kw !== 'HELLO' && arr.indexOf(kw) === idx)
      : [];

  const discovered = world.discoveredTopics[profile.townId] ?? [];
  const topicChips = useNativeExtracted
    ? nativeKeywords.length > 0
      ? nativeKeywords
      : ['BLACKWING', 'PORT HOPE', 'BYE']
    : Array.from(new Set([...profile.defaultTopics, ...discovered]));

  // Resolve authentic VGA portrait tile coordinates in cat7_portraits.png (128 cols x 32px)
  const portraitAtlasUrl =
    book === 'book3'
      ? './assets/book3/atlases/cat7_portraits.png'
      : './assets/book2/atlases/cat7_portraits.png';
  const portraitAtlasHeight = book === 'book3' ? 128 : 192; // 2x scaled (64px per 32px tile)
  const portraitId = activeNativeNpc?.portraitId ?? 185;
  const portraitCol = portraitId % 128;
  const portraitRow = Math.floor(portraitId / 128);

  const npcDisplayName = useBook2Native
    ? activeNativeNpc?.id === 1
      ? 'Governor of Port Hope'
      : `Port Hope Citizen #${activeNativeNpc?.id ?? 1}`
    : useBook3Native
      ? activeNativeNpc?.id === 1
        ? 'Envoy of Thaine'
        : `Thaine Citizen #${activeNativeNpc?.id ?? 1}`
      : profile.name;

  const submitKeyword = (rawKeyword: string) => {
    const clean = rawKeyword.trim();
    if (!clean) return;
    const upper = clean.toUpperCase();

    if (upper === 'BYE') {
      onClose();
      return;
    }

    if (useBook2Native && activeNativeNpc) {
      const res = book2Dialogue.askNpc({
        npcId: activeNativeNpc.id,
        keyword: upper,
        party,
        world,
      });
      setTranscript((prev) => [
        ...prev.slice(-4),
        `> ${upper}`,
        formatDosDialogueText(res.response),
      ]);
      onUpdateState({
        world: res.world,
        campaignComplete: res.campaignComplete,
        statusMessage: res.questCompletedId ? `Quest updated: ${res.questCompletedId}` : undefined,
      });
      return;
    }

    if (useBook3Native && activeNativeNpc) {
      const res = book3Dialogue.askNpc({
        npcId: activeNativeNpc.id,
        keyword: upper,
        world,
      });
      setTranscript((prev) => [
        ...prev.slice(-4),
        `> ${upper}`,
        formatDosDialogueText(res.response),
      ]);
      onUpdateState({
        world: res.world,
        campaignComplete: res.trilogyComplete,
        statusMessage: res.questCompletedId ? `Quest updated: ${res.questCompletedId}` : undefined,
      });
      return;
    }

    const res = askNpcKeyword({
      npcId: profile.npcId,
      keyword: clean,
      world,
      party,
    });
    setTranscript((prev) => [...prev.slice(-5), `> ${upper}`, res.response]);
    onUpdateState({
      world: res.world,
      party: res.party,
      campaignComplete: res.campaignComplete,
      statusMessage: res.questCompletedId
        ? `Quest updated: ${res.questCompletedId}`
        : undefined,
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
            onClick={() => submitKeyword(kw)}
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
      setTranscript((prev) => [...prev.slice(-5), `Healing costs ${cost}g (have ${party.gold}g).`]);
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
    setTranscript((prev) => [...prev.slice(-5), 'The healer restores the entire party to full health and mana!']);
    onUpdateState({ party: nextParty, statusMessage: 'Party healed and cured.' });
  };

  const handleSmithEnhance = () => {
    const hero = party.heroes[party.activeHeroIndex] ?? party.heroes[0]!;
    const weapon = hero.equipment.mainHand;
    if (!weapon) {
      setTranscript((prev) => [...prev.slice(-5), `${hero.name} has no main-hand weapon equipped.`]);
      return;
    }
    const res = enhanceItem(party, weapon, difficulty, hero.skills.merchantry);
    setTranscript((prev) => [...prev.slice(-5), res.message]);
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
      setTranscript((prev) => [...prev.slice(-5), `${hero.name} has no main-hand weapon to repair.`]);
      return;
    }
    const res = repairItem(party, weapon, difficulty, hero.skills.merchantry);
    setTranscript((prev) => [...prev.slice(-5), res.message]);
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
    setTranscript((prev) => [...prev.slice(-5), res.message]);
    if (res.trained) {
      onUpdateState({ party: res.party });
    }
  };

  const nativeNpcList = useBook2Native
    ? book2Dialogue.getActiveNpcs().slice(0, 20)
    : useBook3Native
      ? book3Dialogue.getActiveNpcs().slice(0, 20)
      : [];

  return (
    <div
      class="dialogue-panel yt-dos-dialogue"
      data-testid="dialogue-panel"
      data-npc-id={useNativeExtracted ? `npc-${activeNativeNpc?.id ?? 1}` : profile.npcId}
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
          aria-label={`Portrait of ${npcDisplayName}`}
        />
        <div class="dos-dialogue-top-right">
          <div class="dos-dialogue-meta">
            <h3 class="dialogue-npc-name">{npcDisplayName}</h3>
            {useNativeExtracted && onSelectBook23Npc && nativeNpcList.length > 1 && (
              <select
                class="yt-select"
                aria-label="Select NPC"
                data-testid="dialogue-npc-select"
                value={String(activeNativeNpc?.id ?? 1)}
                onChange={(e) =>
                  onSelectBook23Npc(Number.parseInt((e.currentTarget as HTMLSelectElement).value, 10))
                }
              >
                {nativeNpcList.map((n) => (
                  <option key={n.id} value={String(n.id)}>
                    {n.id === 1 && book === 'book2'
                      ? '#1 Governor of Port Hope'
                      : `NPC #${n.id} (${n.ruleCount} topics)`}
                  </option>
                ))}
              </select>
            )}
          </div>
          <div class="dos-keyword-list" aria-label="Known Topics">
            {topicChips.map((topic) => (
              <button
                key={topic}
                type="button"
                class="dos-keyword-btn"
                data-testid={`dialogue-topic-${topic.toLowerCase().replace(/\s+/g, '-')}`}
                onClick={() => submitKeyword(topic)}
              >
                {topic}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div class="dialogue-service-tabs" role="tablist" aria-label="NPC Services">
        <button
          type="button"
          role="tab"
          class={`btn btn-xs ${activeService === 'talk' ? 'btn-primary' : 'btn-ghost'}`}
          aria-selected={activeService === 'talk' ? 'true' : 'false'}
          data-testid="dialogue-tab-talk"
          onClick={() => setActiveService('talk')}
        >
          Converse
        </button>
        {profile.services.includes('mining_store') && (
          <button
            type="button"
            role="tab"
            class={`btn btn-xs ${activeService === 'mining_store' ? 'btn-primary' : 'btn-ghost'}`}
            aria-selected={activeService === 'mining_store' ? 'true' : 'false'}
            data-testid="dialogue-tab-mining-store"
            onClick={() => setActiveService('mining_store')}
          >
            Mining Store
          </button>
        )}
        {profile.services.includes('smith') && (
          <button
            type="button"
            role="tab"
            class={`btn btn-xs ${activeService === 'smith' ? 'btn-primary' : 'btn-ghost'}`}
            aria-selected={activeService === 'smith' ? 'true' : 'false'}
            data-testid="dialogue-tab-smith"
            onClick={() => setActiveService('smith')}
          >
            Blacksmith
          </button>
        )}
        {profile.services.includes('trainer') && (
          <button
            type="button"
            role="tab"
            class={`btn btn-xs ${activeService === 'trainer' ? 'btn-primary' : 'btn-ghost'}`}
            aria-selected={activeService === 'trainer' ? 'true' : 'false'}
            data-testid="dialogue-tab-trainer"
            onClick={() => setActiveService('trainer')}
          >
            Skill Trainer
          </button>
        )}
        {(profile.services.includes('healer') || profile.services.includes('inn')) && (
          <button
            type="button"
            class="btn btn-xs btn-secondary"
            data-testid="dialogue-service-heal"
            onClick={handleHealParty}
          >
            Heal &amp; Rest (25g)
          </button>
        )}
        {profile.services.includes('gambling') && (
          <button
            type="button"
            class="btn btn-xs btn-secondary"
            data-testid="dialogue-service-gamble"
            onClick={onOpenGambling}
          >
            Tavern Gambling
          </button>
        )}
      </div>

      {activeService === 'talk' && (
        <div class="dialogue-body">
          <div class="dialogue-transcript dos-dialogue-body" data-testid="dialogue-transcript" aria-live="polite">
            {transcript.map((line, i) => (
              <p key={i} class={line.startsWith('>') ? 'dialogue-user-line' : 'dialogue-npc-line'}>
                {renderResponseWithChips(line)}
              </p>
            ))}
          </div>

          <form
            class="dialogue-input-row"
            onSubmit={(e) => {
              e.preventDefault();
              submitKeyword(freeText);
              setFreeText('');
            }}
          >
            <label class="sr-only" htmlFor="dialogue-keyword-input">
              Ask a keyword or password
            </label>
            <input
              id="dialogue-keyword-input"
              type="text"
              placeholder="Type keyword, riddle, or password..."
              value={freeText}
              data-testid="dialogue-input"
              onInput={(e) => setFreeText((e.currentTarget as HTMLInputElement).value)}
            />
            <button type="submit" class="btn btn-primary btn-sm" data-testid="dialogue-ask-btn">
              Ask
            </button>
          </form>
        </div>
      )}

      {activeService === 'mining_store' && (
        <div class="dialogue-service-pane" data-testid="mining-store-pane">
          <h4>Mining Company Equipment (Gold: {party.gold}g)</h4>
          <div class="store-grid">
            {MINING_STORE_CATALOG.map((item) => (
              <button
                key={item.id}
                type="button"
                class="btn btn-xs btn-secondary"
                data-testid={`buy-gear-${item.id}`}
                onClick={() => {
                  const res = buyMiningGear(party, item.id);
                  setTranscript((prev) => [...prev.slice(-5), res.message]);
                  if (res.purchased) onUpdateState({ party: res.party, statusMessage: res.message });
                }}
              >
                {item.name} ({item.cost}g)
              </button>
            ))}
          </div>

          <h4>Refine Raw Nuore (Raw: {party.ore.nuore})</h4>
          <div class="store-grid">
            <button
              type="button"
              class="btn btn-xs btn-primary"
              data-testid="refine-nuore-btn"
              disabled={party.ore.nuore <= 0}
              onClick={() => {
                const res = refineRawNuore(party, party.ore.nuore, { viaAlchemist: false });
                setTranscript((prev) => [...prev.slice(-5), res.message]);
                if (res.refined > 0) onUpdateState({ party: res.party, statusMessage: res.message });
              }}
            >
              Refine All Raw Nuore (15g/unit)
            </button>
          </div>

          <h4>Sell Ore</h4>
          <div class="store-grid">
            {ORE_TYPES.filter((o) => o !== 'nuore').map((oreType) => (
              <button
                key={oreType}
                type="button"
                class="btn btn-xs btn-ghost"
                disabled={party.ore[oreType] <= 0}
                data-testid={`sell-ore-${oreType}`}
                onClick={() => {
                  const res = sellOre(party, oreType, party.ore[oreType]);
                  setTranscript((prev) => [...prev.slice(-5), res.message]);
                  if (res.sold > 0) onUpdateState({ party: res.party, statusMessage: res.message });
                }}
              >
                Sell {oreType} ({party.ore[oreType]})
              </button>
            ))}
          </div>
        </div>
      )}

      {activeService === 'smith' && (
        <div class="dialogue-service-pane" data-testid="smith-service-pane">
          <p>
            Active Hero: <strong>{party.heroes[party.activeHeroIndex]?.name}</strong> — Weapon:{' '}
            {party.heroes[party.activeHeroIndex]?.equipment.mainHand?.name ?? 'None'}
          </p>
          <div class="store-grid">
            <button type="button" class="btn btn-sm btn-secondary" data-testid="smith-repair-btn" onClick={handleSmithRepair}>
              Repair Weapon
            </button>
            <button type="button" class="btn btn-sm btn-primary" data-testid="smith-enhance-btn" onClick={handleSmithEnhance}>
              Enhance Weapon (+1)
            </button>
          </div>
        </div>
      )}

      {activeService === 'trainer' && (
        <div class="dialogue-service-pane" data-testid="trainer-service-pane">
          <p>
            Train skills for <strong>{party.heroes[party.activeHeroIndex]?.name}</strong>:
          </p>
          <div class="store-grid">
            {(['slashing', 'archery', 'lockpickingTraps', 'miningAppraisal', 'arcaneLore', 'divineLore', 'mapping'] as const).map(
              (skill) => (
                <button
                  key={skill}
                  type="button"
                  class="btn btn-xs btn-secondary"
                  data-testid={`train-skill-${skill}`}
                  onClick={() => handleTrainSkill(skill)}
                >
                  Train {skill} ({party.heroes[party.activeHeroIndex]?.skills[skill] ?? 0})
                </button>
              ),
            )}
          </div>
        </div>
      )}

      <div class="dialogue-footer">
        <button type="button" class="btn btn-ghost" data-testid="dialogue-close-btn" onClick={onClose}>
          Bye
        </button>
      </div>
    </div>
  );
}
