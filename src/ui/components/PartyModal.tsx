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
  EQUIP_SLOTS,
  type CharacterClass,
  type EquipSlot,
  type PartyState,
  type SkillKey,
} from '../../engine/types';

export interface PartyModalProps {
  party: PartyState;
  onUpdateParty: (next: PartyState, message?: string) => void;
}

const SLOT_LABELS: Readonly<Record<EquipSlot, string>> = {
  mainHand: 'WEAPON',
  offHand: 'SHIELD',
  ranged: 'RANGED',
  ammo: 'QUIVER',
  body: 'ARMOR',
  helm: 'HELM',
  boots: 'BOOTS',
  cloak: 'CLOAK',
  ring: 'RING',
  amulet: 'AMULET',
};

const CLASS_PORTRAIT_COL: Readonly<Record<CharacterClass, number>> = {
  fighter: 34,
  ranger: 22,
  rogue: 27,
  paladin: 32,
  cleric: 21,
  druid: 29,
  mage: 26,
  sorcerer: 28,
  alchemist: 30,
};

const CLASS_PAPERDOLL_FRAME: Readonly<Record<CharacterClass, number>> = {
  fighter: 0,
  paladin: 2,
  ranger: 4,
  rogue: 6,
  cleric: 8,
  druid: 10,
  mage: 12,
  sorcerer: 14,
  alchemist: 16,
};

const DOS_SKILL_ROWS: readonly { readonly label: string; readonly key: SkillKey }[] = [
  { label: 'SURVIVAL', key: 'miningAppraisal' },
  { label: 'PROJECTILE', key: 'archery' },
  { label: 'SLASHING', key: 'slashing' },
  { label: 'BASHING', key: 'bashing' },
  { label: 'POLEARM', key: 'piercing' },
  { label: 'CASTING', key: 'arcaneLore' },
  { label: 'MAPPING', key: 'mapping' },
  { label: 'NAVIGATION', key: 'divineLore' },
  { label: 'BARTERING', key: 'merchantry' },
  { label: 'REPAIR', key: 'shieldParry' },
  { label: 'THIEVERY', key: 'lockpickingTraps' },
  { label: 'LINGUISTICS', key: 'linguistics' },
  { label: 'CHEMISTRY', key: 'dodging' },
];

function resolveItemIconFrame(
  item: { readonly name: string } | null,
  fallbackSlot?: EquipSlot,
): number {
  if (!item) {
    switch (fallbackSlot) {
      case 'mainHand':
        return 146;
      case 'offHand':
        return 103;
      case 'ranged':
        return 154;
      case 'ammo':
        return 152;
      case 'body':
        return 40;
      case 'helm':
        return 98;
      case 'boots':
        return 96;
      case 'cloak':
        return 34;
      case 'ring':
        return 257;
      case 'amulet':
        return 271;
      default:
        return 160;
    }
  }
  const n = item.name.toUpperCase();
  if (n.includes('DAGGER')) return 140;
  if (n.includes('AXE')) return 128;
  if (n.includes('STAFF') || n.includes('ROD') || n.includes('WAND')) return 113;
  if (n.includes('MACE') || n.includes('CLUB')) return 125;
  if (n.includes('HAMMER')) return 122;
  if (n.includes('SPEAR') || n.includes('HALBERD') || n.includes('PIKE')) return 137;
  if (n.includes('BOW')) return 156;
  if (n.includes('CROSSBOW')) return 158;
  if (n.includes('ARROW') || n.includes('BOLT') || n.includes('QUIVER')) return 154;
  if (n.includes('SHIELD') || n.includes('BUCKLER')) return 107;
  if (n.includes('PLATE')) return 81;
  if (n.includes('CHAIN') || n.includes('SCALE')) return 70;
  if (n.includes('ROBE') || n.includes('CLOAK') || n.includes('CLOTH')) return 34;
  if (n.includes('LEATHER') || n.includes('ARMOR')) return 40;
  if (n.includes('HELM') || n.includes('CAP') || n.includes('CROWN')) return 98;
  if (n.includes('BOOT')) return 96;
  if (n.includes('RING')) return 257;
  if (n.includes('AMULET') || n.includes('MEDALLION')) return 271;
  if (n.includes('POTION') || n.includes('ELIXIR') || n.includes('VIAL')) return 169;
  if (n.includes('SCROLL')) return 254;
  if (n.includes('BOOK') || n.includes('TOME')) return 255;
  if (n.includes('PICK')) return 216;
  if (n.includes('TORCH')) return 184;
  if (n.includes('KEY')) return 196;
  return 146;
}

function ItemSprite({ frame, dimmed = false }: { frame: number; dimmed?: boolean }) {
  const col = frame % 256;
  const row = Math.floor(frame / 256);
  return (
    <span
      class={`dos-item-sprite ${dimmed ? 'is-dimmed' : ''}`}
      style={{
        backgroundImage: "url('./assets/book2/atlases/cat8_icons.png')",
        backgroundPosition: `-${col * 24}px -${row * 24}px`,
      }}
      aria-hidden="true"
    />
  );
}

export function PartyModal({ party, onUpdateParty }: PartyModalProps) {
  const [heroIdx, setHeroIdx] = useState<number>(party.activeHeroIndex);
  const [feedback, setFeedback] = useState<string | null>(null);

  const hero = party.heroes[heroIdx] ?? party.heroes[0];
  if (!hero) return null;

  const derived = computeHeroDerivedStats(hero);
  const enc = computeHeroEncumbrance(hero, party);
  const classDef = CLASS_DEFINITIONS[hero.characterClass];
  const portraitCol = CLASS_PORTRAIT_COL[hero.characterClass] ?? (20 + heroIdx);
  const paperdollFrame =
    (CLASS_PAPERDOLL_FRAME[hero.characterClass] ?? 0) + (hero.gender === 'female' ? 1 : 0);

  const rating =
    hero.level * 12 +
    derived.attackBonus * 2 +
    derived.defense +
    Math.round((hero.maxHp + hero.maxMp) / 4);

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
    <div class="dos-charsheet" data-testid="party-paperdoll">
      {/* Top Hero Selector Strip */}
      <div class="dos-charsheet-tabs" role="tablist" aria-label="Select hero">
        {party.heroes.map((h, i) => (
          <button
            key={h.id}
            type="button"
            class={`dos-stone-tab ${i === heroIdx ? 'is-active' : ''}`}
            data-testid={`paperdoll-hero-${i}`}
            aria-pressed={i === heroIdx ? 'true' : 'false'}
            onClick={() => {
              setHeroIdx(i);
              setFeedback(null);
            }}
          >
            {i + 1}. {h.name.toUpperCase()}
          </button>
        ))}
      </div>

      {/* Main Carved-Stone Character Sheet Grid (modeled directly on screen_03.png) */}
      <div class="dos-charsheet-grid">
        {/* LEFT COLUMN: Gold/Resources Well + Equipped & Backpack Item List */}
        <div class="dos-charsheet-left">
          <div class="dos-recessed-box dos-party-purse">
            <span>GOLD: {party.gold}</span>
            <span>NUORE: {party.processedNuore}</span>
            <span>FOOD: {party.food}</span>
            <span>
              WT: {enc.currentWeight}/{enc.maxWeight}
            </span>
          </div>

          <div class="dos-recessed-box dos-item-well">
            <div class="dos-item-section-label">EQUIPPED GEAR</div>
            {EQUIP_SLOTS.map((slot) => {
              const item = hero.equipment[slot];
              const frame = resolveItemIconFrame(item, slot);
              return (
                <div
                  key={slot}
                  class="dos-equip-row"
                  data-testid={`equip-slot-${slot}`}
                >
                  <ItemSprite frame={frame} dimmed={!item} />
                  <div class="dos-equip-text">
                    <span class="dos-equip-slot">{SLOT_LABELS[slot]}</span>
                    <span class="dos-equip-name">
                      {item
                        ? `${item.name.toUpperCase()}${item.enhancement > 0 ? ` +${item.enhancement}` : ''}`
                        : '—'}
                    </span>
                  </div>
                  {item && (
                    <button
                      type="button"
                      class="dos-mini-action"
                      onClick={() => handleUnequip(slot)}
                    >
                      REM
                    </button>
                  )}
                </div>
              );
            })}

            <div class="dos-item-section-label" style={{ marginTop: '0.4rem' }}>
              BACKPACK ({hero.backpack.length})
            </div>
            {hero.backpack.length === 0 ? (
              <div class="dos-empty-pack">NO PACK ITEMS</div>
            ) : (
              hero.backpack.map((item, idx) => (
                <div key={`${item.itemId}-${idx}`} class="dos-equip-row">
                  <ItemSprite frame={resolveItemIconFrame(item)} />
                  <div class="dos-equip-text">
                    <span class="dos-equip-name">
                      {item.name.toUpperCase()}
                      {item.enhancement > 0 ? ` +${item.enhancement}` : ''} ×{item.quantity}
                    </span>
                  </div>
                  <button
                    type="button"
                    class="dos-mini-action"
                    onClick={() => handleEquip(idx)}
                  >
                    EQP
                  </button>
                </div>
              ))
            )}
          </div>
        </div>

        {/* RIGHT PANEL: Portrait + Identity Header + Paperdoll Figure + Crimson Stats + Green Skills */}
        <div class="dos-charsheet-right">
          <div class="dos-identity-row">
            <div
              class="dos-sheet-portrait"
              style={{
                backgroundImage: "url('./assets/book2/atlases/cat7_portraits.png')",
                backgroundSize: '8192px 192px',
                backgroundPosition: `-${portraitCol * 64}px 0px`,
              }}
              aria-hidden="true"
            />
            <div class="dos-identity-fields">
              <div class="dos-identity-top">
                <div class="dos-recessed-val dos-name-box">{hero.name.toUpperCase()}</div>
                <div class="dos-labeled-val">
                  <span class="dos-label-white">RATING</span>
                  <span class="dos-recessed-val">{rating}</span>
                </div>
              </div>
              <div class="dos-identity-bottom">
                <div class="dos-recessed-val dos-class-box">
                  {classDef.label.toUpperCase()}
                </div>
                <div class="dos-labeled-val dos-level-pair">
                  <span class="dos-label-white">LEVEL</span>
                  <span class="dos-recessed-val">{hero.level}</span>
                </div>
              </div>
            </div>
          </div>

          <div class="dos-stats-body">
            {/* Full-Body cat6_paperdolls.png Hero Figure (56x136 -> 112x272) */}
            <div class="dos-paperdoll-well">
              <div
                class="dos-paperdoll-sprite"
                style={{
                  backgroundImage: "url('./assets/book2/atlases/cat6_paperdolls.png')",
                  backgroundPosition: `-${paperdollFrame * 84}px 0px`,
                }}
                role="img"
                aria-label={`${hero.name} full figure`}
              />
            </div>

            {/* Middle Column: Crimson Attributes + ACC/DAM/ABS + HP/MP/EXP */}
            <div class="dos-attr-col">
              {(
                [
                  ['STR', hero.attributes.str],
                  ['DEX', hero.attributes.dex],
                  ['STA', hero.attributes.con],
                  ['INT', hero.attributes.int],
                  ['WIS', hero.attributes.wis],
                  ['CHA', hero.attributes.cha],
                ] as const
              ).map(([lbl, val]) => (
                <div key={lbl} class="dos-stat-line">
                  <span class="dos-stat-crimson">{lbl}</span>
                  <span class="dos-recessed-num">{val}</span>
                </div>
              ))}

              <div class="dos-stat-spacer" />

              <div class="dos-stat-line">
                <span class="dos-stat-crimson">ACC</span>
                <span class="dos-recessed-num">+{derived.attackBonus}</span>
              </div>
              <div class="dos-stat-line">
                <span class="dos-stat-crimson">DAM</span>
                <span class="dos-recessed-num">
                  {derived.weaponDamageMin}-{derived.weaponDamageMax}
                </span>
              </div>
              <div class="dos-stat-line">
                <span class="dos-stat-crimson">ABS</span>
                <span class="dos-recessed-num">{derived.defense}</span>
              </div>

              <div class="dos-stat-spacer" />

              <div class="dos-stat-line">
                <span class="dos-stat-crimson">HP</span>
                <span class="dos-recessed-num dos-wide-num">
                  {hero.hp}/{hero.maxHp}
                </span>
              </div>
              <div class="dos-stat-line">
                <span class="dos-stat-crimson">MP</span>
                <span class="dos-recessed-num dos-wide-num">
                  {hero.mp}/{hero.maxMp}
                </span>
              </div>
              <div class="dos-stat-line">
                <span class="dos-label-white">EXP</span>
                <span class="dos-recessed-num dos-wide-num">
                  {hero.xp}/{xpForLevel(hero.level + 1)}
                </span>
              </div>
            </div>

            {/* Right Column: 13 Classic Skills (Green/White embossed labels) */}
            <div class="dos-skill-col">
              {DOS_SKILL_ROWS.map((row) => (
                <div key={row.label} class="dos-stat-line">
                  <span class="dos-stat-green">{row.label}</span>
                  <span class="dos-recessed-num">{hero.skills[row.key]}</span>
                </div>
              ))}
            </div>
          </div>

          {feedback && (
            <div role="status" class="dos-sheet-feedback">
              {feedback}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
