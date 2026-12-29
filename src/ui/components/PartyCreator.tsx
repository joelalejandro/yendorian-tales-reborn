import { useState } from 'preact/hooks';
import {
  CLASS_DEFINITIONS,
  createCustomHero,
  createPrebuiltParty,
  rollAttributes,
} from '../../engine/stats-and-skills';
import {
  ATTRIBUTE_KEYS,
  CHARACTER_CLASSES,
  HERO_GENDERS,
  type CharacterClass,
  type HeroAttributes,
  type HeroGender,
  type PartyState,
} from '../../engine/types';

export interface PartyCreatorProps {
  onConfirm: (party: PartyState) => void;
  onCancel: () => void;
}

interface HeroDraft {
  name: string;
  gender: HeroGender;
  characterClass: CharacterClass;
  portraitId: string;
  attributes: HeroAttributes;
}

function makeDefaultDrafts(): HeroDraft[] {
  const prebuilt = createPrebuiltParty();
  return prebuilt.heroes.map((h) => ({
    name: h.name,
    gender: h.gender,
    characterClass: h.characterClass,
    portraitId: h.portraitId,
    attributes: { ...h.attributes },
  }));
}

export function PartyCreator({ onConfirm, onCancel }: PartyCreatorProps) {
  const [drafts, setDrafts] = useState<HeroDraft[]>(() => makeDefaultDrafts());
  const [selectedIdx, setSelectedIdx] = useState<number>(0);

  const current = drafts[selectedIdx] ?? drafts[0]!;
  const classDef = CLASS_DEFINITIONS[current.characterClass];

  const updateCurrent = (patch: Partial<HeroDraft>) => {
    setDrafts((prev) =>
      prev.map((d, idx) => (idx === selectedIdx ? { ...d, ...patch } : d)),
    );
  };

  const handleClassChange = (nextClass: CharacterClass) => {
    updateCurrent({
      characterClass: nextClass,
      attributes: { ...CLASS_DEFINITIONS[nextClass].baseAttributes },
    });
  };

  const handleRoll = () => {
    updateCurrent({ attributes: rollAttributes(current.characterClass) });
  };

  const handleConfirmCustom = () => {
    const base = createPrebuiltParty();
    const heroes = drafts.map((d, idx) =>
      createCustomHero({
        id: `hero-${idx + 1}`,
        name: d.name,
        gender: d.gender,
        characterClass: d.characterClass,
        portraitId: d.portraitId,
        attributes: d.attributes,
      }),
    );
    onConfirm({ ...base, heroes, activeHeroIndex: 0 });
  };

  return (
    <section
      class="party-creator"
      data-testid="party-creator"
      aria-labelledby="party-creator-title"
    >
      <header class="yt-dialog-header" style={{ paddingInline: 0 }}>
        <h2 id="party-creator-title">Assemble Your 4-Hero Party</h2>
        <div class="inspector-row">
          <button
            type="button"
            class="yt-btn"
            data-testid="party-creator-prebuilt-btn"
            onClick={() => onConfirm(createPrebuiltParty())}
          >
            Quick Start (Pre-Built Party)
          </button>
          <button
            type="button"
            class="yt-btn"
            data-testid="party-creator-cancel-btn"
            onClick={onCancel}
          >
            Back
          </button>
        </div>
      </header>

      <div class="inspector-row" role="tablist" aria-label="Party slots">
        {drafts.map((d, idx) => (
          <button
            key={idx}
            type="button"
            role="tab"
            class="yt-btn"
            data-testid={`creator-slot-${idx}`}
            aria-selected={idx === selectedIdx ? 'true' : 'false'}
            aria-pressed={idx === selectedIdx ? 'true' : 'false'}
            onClick={() => setSelectedIdx(idx)}
          >
            {idx + 1}. {d.name || 'Hero'} ({CLASS_DEFINITIONS[d.characterClass].label})
          </button>
        ))}
      </div>

      <div class="inspector-section" style={{ marginTop: '0.6rem' }}>
        <div class="inspector-grid-2">
          <label>
            Hero Name
            <input
              type="text"
              class="yt-input"
              style={{ width: '100%' }}
              data-testid="creator-hero-name"
              value={current.name}
              onInput={(e) => updateCurrent({ name: (e.currentTarget as HTMLInputElement).value })}
            />
          </label>
          <label>
            Class (9 Professions)
            <select
              class="yt-select"
              style={{ width: '100%' }}
              data-testid="creator-hero-class"
              value={current.characterClass}
              onChange={(e) =>
                handleClassChange((e.currentTarget as HTMLSelectElement).value as CharacterClass)
              }
            >
              {CHARACTER_CLASSES.map((c) => (
                <option key={c} value={c}>
                  {CLASS_DEFINITIONS[c].label} ({CLASS_DEFINITIONS[c].archetype})
                </option>
              ))}
            </select>
          </label>
          <label>
            Gender
            <select
              class="yt-select"
              style={{ width: '100%' }}
              data-testid="creator-hero-gender"
              value={current.gender}
              onChange={(e) =>
                updateCurrent({ gender: (e.currentTarget as HTMLSelectElement).value as HeroGender })
              }
            >
              {HERO_GENDERS.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </select>
          </label>
          <label>
            Portrait
            <select
              class="yt-select"
              style={{ width: '100%' }}
              data-testid="creator-hero-portrait"
              value={current.portraitId}
              onChange={(e) =>
                updateCurrent({ portraitId: (e.currentTarget as HTMLSelectElement).value })
              }
            >
              {[0, 1, 2, 3, 4, 5, 6, 7].map((n) => (
                <option key={n} value={`portrait-${n}`}>
                  VGA Portrait #{n + 1}
                </option>
              ))}
            </select>
          </label>
        </div>

        <p style={{ margin: '0.35rem 0', fontSize: '0.82rem', color: 'var(--yt-text-muted)' }}>
          {classDef.description}
        </p>

        <div class="inspector-row" style={{ justifyContent: 'space-between' }}>
          <strong>Attributes (6)</strong>
          <button
            type="button"
            class="yt-btn"
            data-testid="creator-roll-btn"
            onClick={handleRoll}
          >
            Roll 3d6 Stats
          </button>
        </div>

        <div class="inspector-grid-2" data-testid="creator-attributes">
          {ATTRIBUTE_KEYS.map((key) => (
            <div key={key} class="yt-setting-row">
              <span>{key.toUpperCase()}</span>
              <strong>{current.attributes[key]}</strong>
            </div>
          ))}
        </div>
      </div>

      <div class="inspector-row" style={{ justifyContent: 'flex-end', marginTop: '0.75rem' }}>
        <button
          type="button"
          class="yt-btn yt-btn-primary"
          data-testid="party-creator-start-btn"
          onClick={handleConfirmCustom}
        >
          Begin Adventure with Custom Party
        </button>
      </div>
    </section>
  );
}
