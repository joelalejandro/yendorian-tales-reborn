import { useState } from 'preact/hooks';
import {
  computeHeroEncumbrance,
  equipBackpackItem,
  unequipSlot,
} from '../../engine/inventory-smithing';
import {
  CLASS_DEFINITIONS,
  computeHeroDerivedStats,
  xpForLevel,
} from '../../engine/stats-and-skills';
import {
  ATTRIBUTE_KEYS,
  EQUIP_SLOTS,
  SKILL_KEYS,
  type EquipSlot,
  type PartyState,
} from '../../engine/types';

export interface PartyModalProps {
  party: PartyState;
  onUpdateParty: (next: PartyState, message?: string) => void;
}

const SLOT_LABELS: Readonly<Record<EquipSlot, string>> = {
  mainHand: 'Main Hand',
  offHand: 'Off Hand / Shield',
  ranged: 'Ranged',
  ammo: 'Ammo Quiver',
  body: 'Body Armor',
  helm: 'Helm',
  boots: 'Boots',
  cloak: 'Cloak',
  ring: 'Ring',
  amulet: 'Amulet',
};

export function PartyModal({ party, onUpdateParty }: PartyModalProps) {
  const [heroIdx, setHeroIdx] = useState<number>(party.activeHeroIndex);
  const [feedback, setFeedback] = useState<string | null>(null);

  const hero = party.heroes[heroIdx] ?? party.heroes[0];
  if (!hero) return null;

  const derived = computeHeroDerivedStats(hero);
  const enc = computeHeroEncumbrance(hero, party);
  const classDef = CLASS_DEFINITIONS[hero.characterClass];

  const handleEquip = (bpIdx: number) => {
    const res = equipBackpackItem(hero, bpIdx);
    setFeedback(res.message);
    if (res.equipped) {
      const nextHeroes = party.heroes.map((h, i) => (i === heroIdx ? res.hero : h));
      onUpdateParty({ ...party, heroes: nextHeroes }, res.message);
    }
  };

  const handleUnequip = (slot: EquipSlot) => {
    const res = unequipSlot(hero, slot);
    setFeedback(res.message);
    if (res.unequipped) {
      const nextHeroes = party.heroes.map((h, i) => (i === heroIdx ? res.hero : h));
      onUpdateParty({ ...party, heroes: nextHeroes }, res.message);
    }
  };

  return (
    <div data-testid="party-paperdoll" style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
      <div class="inspector-row" role="tablist" aria-label="Select hero">
        {party.heroes.map((h, i) => (
          <button
            key={h.id}
            type="button"
            class="yt-btn"
            data-testid={`paperdoll-hero-${i}`}
            aria-pressed={i === heroIdx ? 'true' : 'false'}
            onClick={() => {
              setHeroIdx(i);
              setFeedback(null);
            }}
          >
            {h.name} (Lv.{h.level})
          </button>
        ))}
      </div>

      <div class="inspector-section">
        <div class="inspector-row" style={{ justifyContent: 'space-between' }}>
          <strong>
            {hero.name} — {classDef.label} (Lv.{hero.level})
          </strong>
          <span class="yt-slot-sub">
            XP {hero.xp} / {xpForLevel(hero.level + 1)} • HP {hero.hp}/{hero.maxHp} • MP {hero.mp}/
            {hero.maxMp}
          </span>
        </div>
        <div class="yt-slot-sub">
          ATK +{derived.attackBonus} ({derived.weaponDamageMin}–{derived.weaponDamageMax}) • DEF{' '}
          {derived.defense} • INIT {derived.initiative} • Weight {enc.currentWeight}/{enc.maxWeight}
          {enc.overencumbered ? ' (Overencumbered!)' : ''}
          {party.ridingMineCart ? ' • Minecart: 0 Ore Weight' : ''}
        </div>
        <div class="inspector-row" style={{ fontSize: '0.78rem', gap: '0.6rem' }}>
          {ATTRIBUTE_KEYS.map((k) => (
            <span key={k}>
              {k.toUpperCase()}: <strong>{hero.attributes[k]}</strong>
            </span>
          ))}
        </div>
      </div>

      {feedback && (
        <div role="status" class="yt-slot-sub" style={{ color: 'var(--yt-accent)' }}>
          {feedback}
        </div>
      )}

      <div class="inspector-section">
        <h3>10-Slot Equipment Paperdoll</h3>
        <div class="inspector-grid-2">
          {EQUIP_SLOTS.map((slot) => {
            const item = hero.equipment[slot];
            return (
              <div key={slot} class="yt-slot-item" data-testid={`equip-slot-${slot}`}>
                <div class="yt-slot-meta">
                  <span class="yt-slot-sub">{SLOT_LABELS[slot]}</span>
                  <span class="yt-slot-name">
                    {item
                      ? `${item.name}${item.enhancement > 0 ? ` +${item.enhancement}` : ''} (${item.durability}/${item.maxDurability})`
                      : '— Empty —'}
                  </span>
                </div>
                {item && (
                  <button
                    type="button"
                    class="yt-btn"
                    onClick={() => handleUnequip(slot)}
                  >
                    Unequip
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>

      <div class="inspector-section">
        <h3>Backpack ({hero.backpack.length} items)</h3>
        {hero.backpack.length === 0 ? (
          <p class="yt-slot-sub" style={{ margin: 0 }}>
            Backpack is empty.
          </p>
        ) : (
          <ul class="yt-slot-list">
            {hero.backpack.map((item, idx) => (
              <li key={`${item.itemId}-${idx}`} class="yt-slot-item">
                <span class="yt-slot-name">
                  {item.name}
                  {item.enhancement > 0 ? ` +${item.enhancement}` : ''} ×{item.quantity}
                </span>
                <button
                  type="button"
                  class="yt-btn"
                  onClick={() => handleEquip(idx)}
                >
                  Equip
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <details class="inspector-section">
        <summary style={{ cursor: 'pointer', color: 'var(--yt-accent)', fontWeight: 700 }}>
          13 RPG Skills
        </summary>
        <div class="inspector-grid-2" style={{ marginTop: '0.4rem' }}>
          {SKILL_KEYS.map((sk) => (
            <div key={sk} class="yt-setting-row">
              <span>{sk}</span>
              <strong>{hero.skills[sk]}</strong>
            </div>
          ))}
        </div>
      </details>
    </div>
  );
}
