import {
  CLASS_ARCHETYPES,
  type DifficultyMode,
  type HeroState,
  type PartyState,
} from './types';
import { ITEM_CATALOG } from './inventory-smithing';
import { computeHeroDerivedStats } from './stats-and-skills';

export type SpellSchool = 'arcane' | 'divine';
export type SpellTarget = 'self' | 'ally' | 'party' | 'enemy' | 'all_enemies' | 'utility';

export interface SpellDefinition {
  readonly id: number;
  readonly name: string;
  readonly school: SpellSchool;
  readonly target: SpellTarget;
  readonly mpCost: number;
  readonly nuoreCost: number;
  readonly basePower: number;
  readonly description: string;
  readonly lightColor?: number;
}

export const SPELL_BOOK: Readonly<Record<number, SpellDefinition>> = Object.freeze({
  1: {
    id: 1,
    name: 'Light',
    school: 'divine',
    target: 'utility',
    mpCost: 3,
    nuoreCost: 0,
    basePower: 100,
    description: 'Conjures a warm magical lantern illuminating mines and dungeons.',
    lightColor: 0xffe4a0,
  },
  2: {
    id: 2,
    name: 'Heal',
    school: 'divine',
    target: 'ally',
    mpCost: 5,
    nuoreCost: 1,
    basePower: 18,
    description: 'Restores health to an injured party member.',
    lightColor: 0x6bffa8,
  },
  3: {
    id: 3,
    name: 'Cure Poison',
    school: 'divine',
    target: 'ally',
    mpCost: 4,
    nuoreCost: 1,
    basePower: 0,
    description: 'Purges poison and disease from a party member.',
    lightColor: 0x72f2d8,
  },
  4: {
    id: 4,
    name: 'Safe Chest Open',
    school: 'divine',
    target: 'utility',
    mpCost: 6,
    nuoreCost: 1,
    basePower: 100,
    description: 'Safely disarms traps and unlocks a treasure chest from afar.',
    lightColor: 0xaad4ff,
  },
  5: {
    id: 5,
    name: 'Bless',
    school: 'divine',
    target: 'party',
    mpCost: 7,
    nuoreCost: 1,
    basePower: 0,
    description: 'Bestows divine favor on the party, raising accuracy and defense.',
    lightColor: 0xfff0a8,
  },
  6: {
    id: 6,
    name: 'Critical Damage',
    school: 'divine',
    target: 'enemy',
    mpCost: 9,
    nuoreCost: 2,
    basePower: 26,
    description: 'Channels a devastating bolt of sacred wrath at one enemy.',
    lightColor: 0xffd275,
  },
  10: {
    id: 10,
    name: 'Arcane Bolt',
    school: 'arcane',
    target: 'enemy',
    mpCost: 4,
    nuoreCost: 1,
    basePower: 14,
    description: 'Hurls a concentrated lance of Nuore-fueled arcane force.',
    lightColor: 0x7ab8ff,
  },
  11: {
    id: 11,
    name: 'Fireball',
    school: 'arcane',
    target: 'all_enemies',
    mpCost: 8,
    nuoreCost: 2,
    basePower: 18,
    description: 'Detonates a roaring sphere of flame across all active foes.',
    lightColor: 0xff6b2b,
  },
  12: {
    id: 12,
    name: 'Lightning',
    school: 'arcane',
    target: 'enemy',
    mpCost: 9,
    nuoreCost: 2,
    basePower: 25,
    description: 'Calls down an arc of searing lightning upon a single target.',
    lightColor: 0x8be2ff,
  },
  13: {
    id: 13,
    name: 'Tremor',
    school: 'arcane',
    target: 'all_enemies',
    mpCost: 10,
    nuoreCost: 2,
    basePower: 20,
    description: 'Splits the dungeon floor beneath all enemies.',
    lightColor: 0xd9a05b,
  },
  14: {
    id: 14,
    name: 'Earthquake',
    school: 'arcane',
    target: 'all_enemies',
    mpCost: 16,
    nuoreCost: 4,
    basePower: 34,
    description: 'Unleashes a cataclysmic seismic shockwave across the battlefield.',
    lightColor: 0xc27c3e,
  },
  15: {
    id: 15,
    name: 'Marker',
    school: 'arcane',
    target: 'utility',
    mpCost: 8,
    nuoreCost: 2,
    basePower: 0,
    description: 'Anchors an arcane recall beacon at the party’s current coordinates.',
    lightColor: 0xb784ff,
  },
  16: {
    id: 16,
    name: 'Teleport',
    school: 'arcane',
    target: 'utility',
    mpCost: 12,
    nuoreCost: 3,
    basePower: 0,
    description: 'Transports the party instantaneously back to the anchored Marker.',
    lightColor: 0xd4a6ff,
  },
});

export function getSpellNuoreCost(
  hero: HeroState,
  spell: SpellDefinition,
  difficulty: DifficultyMode = 'modern',
): number {
  if (spell.nuoreCost <= 0) return 0;
  // Sorcerer Nuore efficiency bonus in modern mode (minimum 1 when spell costs Nuore)
  if (difficulty === 'modern' && hero.characterClass === 'sorcerer' && spell.nuoreCost > 1) {
    return spell.nuoreCost - 1;
  }
  return spell.nuoreCost;
}

export function canCastSpell(
  hero: HeroState,
  party: PartyState,
  spellId: number,
  difficulty: DifficultyMode = 'modern',
): { ok: boolean; reason?: string; spell?: SpellDefinition; nuoreCost: number } {
  const spell = SPELL_BOOK[spellId];
  if (!spell) {
    return { ok: false, reason: `Unknown spell #${spellId}.`, nuoreCost: 0 };
  }
  if (hero.hp <= 0 || hero.statuses.includes('dead') || hero.statuses.includes('unconscious')) {
    return { ok: false, reason: `${hero.name} is incapacitated.`, spell, nuoreCost: 0 };
  }
  if (!hero.knownSpellIds.includes(spellId)) {
    return { ok: false, reason: `${hero.name} has not memorized ${spell.name}.`, spell, nuoreCost: 0 };
  }
  if (hero.mp < spell.mpCost) {
    return {
      ok: false,
      reason: `Not enough MP for ${spell.name} (need ${spell.mpCost}, have ${hero.mp}).`,
      spell,
      nuoreCost: 0,
    };
  }
  const nuoreCost = getSpellNuoreCost(hero, spell, difficulty);
  if (party.processedNuore < nuoreCost) {
    return {
      ok: false,
      reason: `Insufficient Processed Nuore for ${spell.name} (need ${nuoreCost}, have ${party.processedNuore}).`,
      spell,
      nuoreCost,
    };
  }
  return { ok: true, spell, nuoreCost };
}

export function consumeSpellResources(
  hero: HeroState,
  party: PartyState,
  spellId: number,
  difficulty: DifficultyMode = 'modern',
): { hero: HeroState; party: PartyState; spell: SpellDefinition; nuoreSpent: number } | null {
  const check = canCastSpell(hero, party, spellId, difficulty);
  if (!check.ok || !check.spell) return null;

  const updatedHero: HeroState = {
    ...hero,
    mp: Math.max(0, hero.mp - check.spell.mpCost),
  };
  const updatedParty: PartyState = {
    ...party,
    processedNuore: Math.max(0, party.processedNuore - check.nuoreCost),
    heroes: party.heroes.map((h) => (h.id === hero.id ? updatedHero : h)),
  };
  return {
    hero: updatedHero,
    party: updatedParty,
    spell: check.spell,
    nuoreSpent: check.nuoreCost,
  };
}

export function computeSpellMagnitude(
  caster: HeroState,
  spell: SpellDefinition,
  difficulty: DifficultyMode = 'modern',
  rng: () => number = Math.random,
): number {
  const derived = computeHeroDerivedStats(caster);
  const spread = Math.floor(rng() * 6);
  const raw = spell.basePower + Math.floor(derived.spellPower * 0.7) + spread;
  const mult = difficulty === 'classic' ? 0.92 : 1.05;
  return Math.max(1, Math.round(raw * mult));
}

export function learnSpellFromScroll(
  hero: HeroState,
  backpackIndex: number,
): { hero: HeroState; learned: boolean; message: string } {
  const item = hero.backpack[backpackIndex];
  if (!item) {
    return { hero, learned: false, message: 'No scroll found in that slot.' };
  }
  const tpl = ITEM_CATALOG[item.itemId];
  if (!tpl || tpl.category !== 'scroll' || !tpl.spellId) {
    return { hero, learned: false, message: `${item.name} is not a spell scroll.` };
  }
  const spell = SPELL_BOOK[tpl.spellId];
  if (!spell) {
    return { hero, learned: false, message: 'Scroll contains an unreadable incantation.' };
  }
  if (hero.knownSpellIds.includes(spell.id)) {
    return { hero, learned: false, message: `${hero.name} already knows ${spell.name}.` };
  }
  const archetype = CLASS_ARCHETYPES[hero.characterClass];
  if (spell.school === 'arcane' && archetype !== 'arcane') {
    return { hero, learned: false, message: `${hero.name} cannot memorize arcane spells.` };
  }
  if (spell.school === 'divine' && archetype !== 'clerical' && hero.characterClass !== 'ranger') {
    return { hero, learned: false, message: `${hero.name} cannot memorize divine spells.` };
  }

  const nextBackpack = hero.backpack
    .map((entry, idx) => (idx === backpackIndex ? { ...entry, quantity: entry.quantity - 1 } : entry))
    .filter((entry) => entry.quantity > 0);

  return {
    hero: {
      ...hero,
      knownSpellIds: [...hero.knownSpellIds, spell.id],
      backpack: nextBackpack,
    },
    learned: true,
    message: `${hero.name} memorized ${spell.name} from ${item.name}!`,
  };
}
