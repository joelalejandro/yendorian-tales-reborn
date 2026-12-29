import {
  CHRONICLE_SCHEMA_VERSION,
  type AttributeKey,
  type HeroState,
  type PartyChronicle,
  type PartyState,
} from './types';
import { createItemInstance } from './inventory-smithing';
import { createCustomHero, createPrebuiltParty, levelUpHero, xpForLevel } from './stats-and-skills';

export interface PartyImportResult {
  readonly party: PartyState;
  readonly importedFromChronicle: boolean;
  readonly chronicleTitle?: string;
  readonly summary: string;
}

/**
 * Imports a victorious Book I (or Book II) PartyChronicle into a balanced Chapter 2 / Tyrants
 * starting party: preserves names, genders, portraits, classes, applies capped heirloom stat
 * bonuses (+1..+2), starts at Level 2, and grants a +1 prestige heirloom weapon.
 */
export function importPartyFromChronicle(chronicle: PartyChronicle): PartyImportResult {
  if (chronicle.schemaVersion !== CHRONICLE_SCHEMA_VERSION || chronicle.heroes.length === 0) {
    throw new Error('Unsupported or empty PartyChronicle schema.');
  }

  const base = createPrebuiltParty();
  const heroes: HeroState[] = chronicle.heroes.slice(0, 4).map((snap, idx) => {
    let hero = createCustomHero({
      id: `imported-hero-${idx + 1}`,
      name: snap.name,
      gender: snap.gender,
      characterClass: snap.characterClass,
      portraitId: snap.portraitId,
    });

    // Apply balanced capped heirloom attribute bonuses (+1..+2 per stat, max 19)
    const nextAttrs = { ...hero.attributes };
    for (const [k, rawVal] of Object.entries(snap.heirloomBonus)) {
      const key = k as AttributeKey;
      if (typeof rawVal === 'number' && Number.isFinite(rawVal)) {
        const capped = Math.max(0, Math.min(2, Math.round(rawVal)));
        nextAttrs[key] = Math.min(19, nextAttrs[key] + capped);
      }
    }
    hero = { ...hero, attributes: nextAttrs };

    // Veteran carryover starts at Level 2 with +1 heirloom weapon
    hero = { ...hero, xp: xpForLevel(2) };
    hero = levelUpHero(hero);

    const heirloomWeapon = createItemInstance(
      hero.characterClass === 'mage' || hero.characterClass === 'sorcerer' || hero.characterClass === 'alchemist'
        ? 5
        : hero.characterClass === 'rogue'
          ? 4
          : hero.characterClass === 'cleric' || hero.characterClass === 'druid'
            ? 3
            : 1,
      { enhancement: 1 },
    );
    if (snap.signatureItemName) {
      heirloomWeapon.name = `${snap.signatureItemName} (+1 Heirloom)`;
    }
    hero.equipment.mainHand = heirloomWeapon;
    return hero;
  });

  // Pad to 4 heroes if chronicle had fewer
  while (heroes.length < 4) {
    const fallback = base.heroes[heroes.length]!;
    heroes.push({ ...fallback, id: `imported-hero-${heroes.length + 1}` });
  }

  const party: PartyState = {
    ...base,
    heroes,
    gold: 450,
    processedNuore: 16,
    hasMiningTools: true,
    hasBoat: true,
  };

  return {
    party,
    importedFromChronicle: true,
    chronicleTitle: chronicle.partyName,
    summary: `Imported "${chronicle.partyName}" (${chronicle.completedBook}) into Port Hope with Level 2 veterans and +1 heirloom gear.`,
  };
}

export function createFreshBook2Party(): PartyState {
  const base = createPrebuiltParty();
  return {
    ...base,
    gold: 350,
    processedNuore: 14,
    hasMiningTools: true,
    hasBoat: true,
  };
}
