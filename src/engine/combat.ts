import {
  type CombatSpeed,
  type DifficultyMode,
  type ExtractedEnemyRecord,
  type HeroState,
  type ItemInstance,
  type OreType,
  type PartyState,
} from './types';
import {
  ITEM_CATALOG,
  applyDurabilityWear,
  createItemInstance,
  isItemBroken,
} from './inventory-smithing';
import { canCastSpell, computeSpellMagnitude, consumeSpellResources, SPELL_BOOK } from './spells';
import { computeHeroDerivedStats, levelUpHero, canLevelUp } from './stats-and-skills';

export interface CombatEnemy {
  readonly id: string;
  readonly templateIndex: number;
  readonly name: string;
  readonly subtitle: string;
  hp: number;
  readonly maxHp: number;
  readonly accuracy: number;
  readonly dexterity: number;
  readonly absorption: number;
  readonly damage: number;
  readonly rangedDam: number;
  readonly gold: number;
  readonly ore: number;
  readonly nuore: number;
  readonly experience: number;
  readonly spriteCategory: 2 | 3;
  readonly startFrameOffset: number;
  readonly translucent: boolean;
  poisonedTurns: number;
  acidArmorPenalty: number;
  animationState: 'idle' | 'attack' | 'pain';
}

export interface CombatLootChest {
  readonly locked: boolean;
  readonly trapped: boolean;
  readonly trapDamage: number;
  readonly gold: number;
  readonly oreType: OreType;
  readonly oreAmount: number;
  readonly rawNuore: number;
  readonly items: ItemInstance[];
  opened: boolean;
  disarmed: boolean;
}

export interface TurnOrderEntry {
  readonly side: 'hero' | 'enemy';
  readonly index: number;
  readonly initiative: number;
}

export type HeroCombatAction =
  | { type: 'melee'; targetEnemyIndex: number }
  | { type: 'ranged'; targetEnemyIndex: number }
  | { type: 'spell'; spellId: number; targetIndex: number }
  | { type: 'potion'; itemId: number; targetIndex: number }
  | { type: 'defend' }
  | { type: 'flee' };

export type CombatStatus = 'active' | 'victory' | 'defeat' | 'fled';

export interface CombatEncounterState {
  readonly id: string;
  readonly difficulty: DifficultyMode;
  readonly sourceGroupId?: string;
  round: number;
  status: CombatStatus;
  enemies: CombatEnemy[];
  turnOrder: TurnOrderEntry[];
  turnCursor: number;
  defendingHeroIds: string[];
  lastHeroActions: Record<string, HeroCombatAction>;
  log: string[];
  xpEarned: number;
  lootChest: CombatLootChest | null;
}

export function getCombatStepDelayMs(speed: CombatSpeed): number {
  switch (speed) {
    case 'instant':
      return 0;
    case '2x':
      return 180;
    case '1x':
    default:
      return 380;
  }
}

export function createCombatEnemy(
  record: ExtractedEnemyRecord,
  instanceIndex: number,
  difficulty: DifficultyMode,
): CombatEnemy {
  // Classic DOS mode has slightly harsher HP/damage; Modern rebalanced smooths early spikes
  const hpMult = difficulty === 'classic' ? 1.15 : 0.92;
  const dmgMult = difficulty === 'classic' ? 1.15 : 0.95;
  const maxHp = Math.max(8, Math.round(record.health * hpMult));
  return {
    id: `enemy-${record.index}-${instanceIndex}`,
    templateIndex: record.index,
    name: record.name || `Monster #${record.index}`,
    subtitle: record.subtitle || '',
    hp: maxHp,
    maxHp,
    accuracy: Math.max(10, record.accuracy),
    dexterity: Math.max(5, record.dexterity),
    absorption: Math.max(0, record.absorption),
    damage: Math.max(3, Math.round(record.damage * dmgMult)),
    rangedDam: Math.max(0, Math.round(record.rangedDam * dmgMult)),
    gold: Math.max(5, record.gold),
    ore: Math.max(0, record.ore),
    nuore: Math.max(0, record.nuore),
    experience: Math.max(15, record.experience),
    spriteCategory: record.spriteCategory,
    startFrameOffset: record.startFrameOffset,
    translucent: record.translucent,
    poisonedTurns: 0,
    acidArmorPenalty: 0,
    animationState: 'idle',
  };
}

export function buildTurnOrder(
  party: PartyState,
  enemies: readonly CombatEnemy[],
): TurnOrderEntry[] {
  const entries: TurnOrderEntry[] = [];
  party.heroes.forEach((hero, index) => {
    if (hero.hp > 0 && !hero.statuses.includes('dead') && !hero.statuses.includes('unconscious')) {
      const derived = computeHeroDerivedStats(hero);
      entries.push({ side: 'hero', index, initiative: derived.initiative });
    }
  });
  enemies.forEach((enemy, index) => {
    if (enemy.hp > 0) {
      entries.push({ side: 'enemy', index, initiative: enemy.dexterity });
    }
  });
  entries.sort((a, b) => b.initiative - a.initiative || (a.side === 'hero' ? -1 : 1));
  return entries;
}

export function startCombatEncounter(opts: {
  party: PartyState;
  enemyRecords: readonly ExtractedEnemyRecord[];
  difficulty: DifficultyMode;
  sourceGroupId?: string;
}): CombatEncounterState {
  const count = Math.max(1, Math.min(4, opts.enemyRecords.length));
  const enemies = opts.enemyRecords
    .slice(0, count)
    .map((rec, idx) => createCombatEnemy(rec, idx, opts.difficulty));

  const turnOrder = buildTurnOrder(opts.party, enemies);
  return {
    id: `combat-${Date.now()}`,
    difficulty: opts.difficulty,
    sourceGroupId: opts.sourceGroupId,
    round: 1,
    status: 'active',
    enemies,
    turnOrder,
    turnCursor: 0,
    defendingHeroIds: [],
    lastHeroActions: {},
    log: [`Encounter! ${enemies.map((e) => e.name).join(', ')} block the path.`],
    xpEarned: 0,
    lootChest: null,
  };
}

export function getActiveTurn(state: CombatEncounterState): TurnOrderEntry | null {
  if (state.status !== 'active') return null;
  return state.turnOrder[state.turnCursor] ?? null;
}

function isHeroAlive(hero: HeroState): boolean {
  return hero.hp > 0 && !hero.statuses.includes('dead') && !hero.statuses.includes('unconscious');
}

function checkPartyWipe(party: PartyState): boolean {
  return party.heroes.every((h) => !isHeroAlive(h));
}

function buildLootChest(
  enemies: readonly CombatEnemy[],
  difficulty: DifficultyMode,
  rng: () => number,
): CombatLootChest {
  const totalGold = enemies.reduce((sum, e) => sum + e.gold, 0);
  const totalOre = enemies.reduce((sum, e) => sum + e.ore, 0);
  const totalNuore = enemies.reduce((sum, e) => sum + e.nuore, 0);
  const orePool: readonly OreType[] = ['lead', 'iron', 'copper', 'nickel', 'silver', 'gold'];
  const oreType = orePool[Math.floor(rng() * orePool.length)] ?? 'iron';

  const items: ItemInstance[] = [];
  if (rng() < 0.6) {
    items.push(createItemInstance(40)); // White Healing Potion
  }
  if (rng() < 0.35) {
    items.push(createItemInstance(41)); // Purple Mana Potion
  }

  return {
    locked: rng() < 0.55,
    trapped: rng() < 0.5,
    trapDamage: difficulty === 'classic' ? 14 : 9,
    gold: Math.max(12, totalGold),
    oreType,
    oreAmount: Math.max(1, totalOre),
    rawNuore: Math.max(1, totalNuore),
    items,
    opened: false,
    disarmed: false,
  };
}

function awardVictory(
  state: CombatEncounterState,
  party: PartyState,
  rng: () => number,
): { state: CombatEncounterState; party: PartyState } {
  const totalXp = state.enemies.reduce((sum, e) => sum + e.experience, 0);
  const aliveCount = Math.max(1, party.heroes.filter(isHeroAlive).length);
  const xpEach = Math.max(10, Math.round(totalXp / aliveCount));
  const nextLog = [...state.log, `Victory! Party gains ${totalXp} XP (${xpEach} each).`];

  const nextHeroes = party.heroes.map((hero) => {
    if (!isHeroAlive(hero)) return hero;
    let updated: HeroState = { ...hero, xp: hero.xp + xpEach };
    if (canLevelUp(updated)) {
      updated = levelUpHero(updated);
      nextLog.push(`${updated.name} reached Level ${updated.level}!`);
    }
    return updated;
  });

  const lootChest = buildLootChest(state.enemies, state.difficulty, rng);
  return {
    state: {
      ...state,
      status: 'victory',
      xpEarned: totalXp,
      lootChest,
      log: nextLog,
    },
    party: {
      ...party,
      heroes: nextHeroes,
    },
  };
}

function advanceTurn(
  state: CombatEncounterState,
  party: PartyState,
  rng: () => number,
): { state: CombatEncounterState; party: PartyState } {
  if (state.status !== 'active') return { state, party };
  if (state.enemies.every((e) => e.hp <= 0)) {
    return awardVictory(state, party, rng);
  }
  if (checkPartyWipe(party)) {
    return {
      state: {
        ...state,
        status: 'defeat',
        log: [...state.log, 'All heroes have fallen! The party was defeated.'],
      },
      party,
    };
  }

  let nextCursor = state.turnCursor + 1;
  let nextRound = state.round;
  let nextTurnOrder = state.turnOrder;
  let nextDefending = state.defendingHeroIds;
  const nextLog = [...state.log];
  const nextEnemies = state.enemies.map((e) => ({ ...e, animationState: 'idle' as const }));

  while (true) {
    if (nextCursor >= nextTurnOrder.length) {
      // End of round: apply poison ticks on enemies
      for (const enemy of nextEnemies) {
        if (enemy.hp > 0 && enemy.poisonedTurns > 0) {
          const poisonDmg = 6;
          enemy.hp = Math.max(0, enemy.hp - poisonDmg);
          enemy.poisonedTurns -= 1;
          nextLog.push(`${enemy.name} suffers ${poisonDmg} poison damage.`);
        }
      }
      if (nextEnemies.every((e) => e.hp <= 0)) {
        return awardVictory({ ...state, enemies: nextEnemies, log: nextLog }, party, rng);
      }
      nextRound += 1;
      nextDefending = [];
      nextTurnOrder = buildTurnOrder(party, nextEnemies);
      nextCursor = 0;
      if (nextTurnOrder.length === 0) break;
    }

    const candidate = nextTurnOrder[nextCursor];
    if (!candidate) break;
    if (candidate.side === 'hero') {
      const hero = party.heroes[candidate.index];
      if (hero && isHeroAlive(hero)) break;
    } else {
      const enemy = nextEnemies[candidate.index];
      if (enemy && enemy.hp > 0) break;
    }
    nextCursor += 1;
  }

  return {
    state: {
      ...state,
      round: nextRound,
      enemies: nextEnemies,
      turnOrder: nextTurnOrder,
      turnCursor: nextCursor,
      defendingHeroIds: nextDefending,
      log: nextLog,
    },
    party,
  };
}

export function executeHeroAction(
  state: CombatEncounterState,
  party: PartyState,
  action: HeroCombatAction,
  rng: () => number = Math.random,
): { state: CombatEncounterState; party: PartyState } {
  if (state.status !== 'active') return { state, party };
  const turn = getActiveTurn(state);
  if (!turn || turn.side !== 'hero') return { state, party };

  const hero = party.heroes[turn.index];
  if (!hero || !isHeroAlive(hero)) {
    return advanceTurn(state, party, rng);
  }

  let nextParty = party;
  let nextHero = hero;
  const nextEnemies = state.enemies.map((e) => ({ ...e }));
  const nextLog = [...state.log];
  let nextDefending = [...state.defendingHeroIds];
  const nextLastActions = { ...state.lastHeroActions, [hero.id]: action };

  const resolveAliveEnemyIndex = (requested: number): number => {
    const target = nextEnemies[requested];
    if (target && target.hp > 0) return requested;
    return nextEnemies.findIndex((e) => e.hp > 0);
  };

  switch (action.type) {
    case 'melee': {
      const idx = resolveAliveEnemyIndex(action.targetEnemyIndex);
      const target = nextEnemies[idx];
      if (!target) break;
      const derived = computeHeroDerivedStats(nextHero);
      const mainWeapon = nextHero.equipment.mainHand;
      const brokenPenalty = mainWeapon && isItemBroken(mainWeapon) ? 0.45 : 1.0;
      const isBlessed = nextHero.statuses.includes('blessed');
      const crit = rng() < derived.critChance;
      const baseDmg =
        derived.weaponDamageMin +
        Math.floor(rng() * Math.max(1, derived.weaponDamageMax - derived.weaponDamageMin + 1));
      const effectiveAbsorption = Math.max(0, target.absorption - target.acidArmorPenalty);
      const raw = Math.round((baseDmg + (isBlessed ? 3 : 0)) * brokenPenalty * (crit ? 1.65 : 1.0));
      const dealt = Math.max(1, raw - Math.floor(effectiveAbsorption * 0.45));
      target.hp = Math.max(0, target.hp - dealt);
      target.animationState = 'pain';
      nextLog.push(
        `${nextHero.name} strikes ${target.name} for ${dealt} damage${crit ? ' (CRITICAL!)' : ''}.`,
      );
      if (mainWeapon) {
        nextHero = {
          ...nextHero,
          equipment: { ...nextHero.equipment, mainHand: applyDurabilityWear(mainWeapon, 1) },
        };
      }
      break;
    }

    case 'ranged': {
      const idx = resolveAliveEnemyIndex(action.targetEnemyIndex);
      const target = nextEnemies[idx];
      if (!target) break;
      const rangedWeapon = nextHero.equipment.ranged;
      const ammo = nextHero.equipment.ammo;
      if (!rangedWeapon) {
        nextLog.push(`${nextHero.name} has no bow equipped — throwing a rock for 3 damage.`);
        target.hp = Math.max(0, target.hp - 3);
      } else if (!ammo || ammo.durability <= 0) {
        nextLog.push(`${nextHero.name} is out of arrows!`);
      } else {
        const tpl = ITEM_CATALOG[rangedWeapon.itemId];
        const archeryBonus = Math.floor(nextHero.skills.archery / 5) + Math.floor((nextHero.attributes.dex - 10) / 2);
        const raw = (tpl?.damageBonus ?? 5) + rangedWeapon.enhancement * 2 + archeryBonus + Math.floor(rng() * 5);
        const dealt = Math.max(2, raw - Math.floor(Math.max(0, target.absorption - target.acidArmorPenalty) * 0.35));
        target.hp = Math.max(0, target.hp - dealt);
        target.animationState = 'pain';
        nextHero = {
          ...nextHero,
          equipment: {
            ...nextHero.equipment,
            ammo: { ...ammo, durability: Math.max(0, ammo.durability - 1) },
          },
        };
        nextLog.push(`${nextHero.name} fires ${rangedWeapon.name} at ${target.name} for ${dealt} damage.`);
      }
      break;
    }

    case 'spell': {
      const check = canCastSpell(nextHero, nextParty, action.spellId, state.difficulty);
      if (!check.ok || !check.spell) {
        nextLog.push(check.reason ?? `${nextHero.name} failed to cast spell.`);
        return { state: { ...state, log: nextLog }, party: nextParty };
      }
      const spent = consumeSpellResources(nextHero, nextParty, action.spellId, state.difficulty);
      if (!spent) break;
      nextHero = spent.hero;
      nextParty = spent.party;
      const spell = spent.spell;

      if (spell.target === 'ally' || spell.target === 'self') {
        const allyIdx = Math.max(0, Math.min(nextParty.heroes.length - 1, action.targetIndex));
        const ally = nextParty.heroes[allyIdx];
        if (ally) {
          if (spell.id === 2) {
            const heal = computeSpellMagnitude(nextHero, spell, state.difficulty, rng);
            const healedHero: HeroState = { ...ally, hp: Math.min(ally.maxHp, ally.hp + heal) };
            nextParty = {
              ...nextParty,
              heroes: nextParty.heroes.map((h, i) => (i === allyIdx ? healedHero : h)),
            };
            nextHero = nextParty.heroes[turn.index] ?? nextHero;
            nextLog.push(`${nextHero.name} casts Heal on ${ally.name} (+${heal} HP).`);
          } else if (spell.id === 3) {
            const curedHero: HeroState = {
              ...ally,
              statuses: ally.statuses.filter((s) => s !== 'poisoned' && s !== 'diseased'),
            };
            nextParty = {
              ...nextParty,
              heroes: nextParty.heroes.map((h, i) => (i === allyIdx ? curedHero : h)),
            };
            nextHero = nextParty.heroes[turn.index] ?? nextHero;
            nextLog.push(`${nextHero.name} casts Cure Poison on ${ally.name}.`);
          }
        }
      } else if (spell.target === 'party') {
        nextParty = {
          ...nextParty,
          heroes: nextParty.heroes.map((h) =>
            isHeroAlive(h) && !h.statuses.includes('blessed')
              ? { ...h, statuses: [...h.statuses, 'blessed'] }
              : h,
          ),
        };
        nextHero = nextParty.heroes[turn.index] ?? nextHero;
        nextLog.push(`${nextHero.name} casts ${spell.name} on the party!`);
      } else if (spell.target === 'enemy') {
        const idx = resolveAliveEnemyIndex(action.targetIndex);
        const target = nextEnemies[idx];
        if (target) {
          const dmg = computeSpellMagnitude(nextHero, spell, state.difficulty, rng);
          target.hp = Math.max(0, target.hp - dmg);
          target.animationState = 'pain';
          nextLog.push(`${nextHero.name} casts ${spell.name} at ${target.name} for ${dmg} damage!`);
        }
      } else if (spell.target === 'all_enemies') {
        const dmg = computeSpellMagnitude(nextHero, spell, state.difficulty, rng);
        for (const enemy of nextEnemies) {
          if (enemy.hp > 0) {
            enemy.hp = Math.max(0, enemy.hp - dmg);
            enemy.animationState = 'pain';
          }
        }
        nextLog.push(`${nextHero.name} casts ${spell.name} across all enemies for ${dmg} damage each!`);
      } else {
        nextLog.push(`${nextHero.name} casts ${spell.name}.`);
      }
      break;
    }

    case 'potion': {
      const bpIdx = nextHero.backpack.findIndex((i) => i.itemId === action.itemId && i.quantity > 0);
      const sharedIdx =
        bpIdx < 0
          ? nextParty.sharedBackpack.findIndex((i) => i.itemId === action.itemId && i.quantity > 0)
          : -1;
      if (bpIdx < 0 && sharedIdx < 0) {
        nextLog.push(`${nextHero.name} has no potion of that type left.`);
        return { state: { ...state, log: nextLog }, party: nextParty };
      }

      const tpl = ITEM_CATALOG[action.itemId];
      const alchemistBonus = nextHero.characterClass === 'alchemist' ? 1.35 : 1.0;

      if (bpIdx >= 0) {
        nextHero = {
          ...nextHero,
          backpack: nextHero.backpack
            .map((it, i) => (i === bpIdx ? { ...it, quantity: it.quantity - 1 } : it))
            .filter((it) => it.quantity > 0),
        };
      } else if (sharedIdx >= 0) {
        nextParty = {
          ...nextParty,
          sharedBackpack: nextParty.sharedBackpack
            .map((it, i) => (i === sharedIdx ? { ...it, quantity: it.quantity - 1 } : it))
            .filter((it) => it.quantity > 0),
        };
      }

      if (tpl?.potionKind === 'heal') {
        const healAmt = Math.round(24 * alchemistBonus);
        nextHero = { ...nextHero, hp: Math.min(nextHero.maxHp, nextHero.hp + healAmt) };
        nextLog.push(`${nextHero.name} drinks White Healing Potion (+${healAmt} HP).`);
      } else if (tpl?.potionKind === 'mana') {
        const mpAmt = Math.round(18 * alchemistBonus);
        nextHero = { ...nextHero, mp: Math.min(nextHero.maxMp, nextHero.mp + mpAmt) };
        nextLog.push(`${nextHero.name} drinks Purple Mana Potion (+${mpAmt} MP).`);
      } else if (tpl?.potionKind === 'poison') {
        const idx = resolveAliveEnemyIndex(action.targetIndex);
        const target = nextEnemies[idx];
        if (target) {
          const dmg = Math.round(10 * alchemistBonus);
          target.hp = Math.max(0, target.hp - dmg);
          target.poisonedTurns = Math.max(target.poisonedTurns, 3);
          target.animationState = 'pain';
          nextLog.push(`${nextHero.name} throws Silver Poison Flask at ${target.name} (${dmg} dmg + Poison)!`);
        }
      } else if (tpl?.potionKind === 'acid') {
        const idx = resolveAliveEnemyIndex(action.targetIndex);
        const target = nextEnemies[idx];
        if (target) {
          const dmg = Math.round(16 * alchemistBonus);
          target.hp = Math.max(0, target.hp - dmg);
          target.acidArmorPenalty += 4;
          target.animationState = 'pain';
          nextLog.push(`${nextHero.name} throws Gold Acid Flask at ${target.name} (${dmg} dmg, armor corroded)!`);
        }
      }
      break;
    }

    case 'defend': {
      if (!nextDefending.includes(nextHero.id)) {
        nextDefending.push(nextHero.id);
      }
      nextLog.push(`${nextHero.name} raises guard (+50% defense this round).`);
      break;
    }

    case 'flee': {
      const fleeChance = state.difficulty === 'classic' ? 0.55 : 0.72;
      if (rng() < fleeChance) {
        return {
          state: {
            ...state,
            status: 'fled',
            log: [...nextLog, `${nextHero.name} leads a successful retreat!`],
          },
          party: nextParty,
        };
      }
      nextLog.push(`${nextHero.name} tried to flee, but the enemies cut off escape!`);
      break;
    }
  }

  nextParty = {
    ...nextParty,
    heroes: nextParty.heroes.map((h, i) => (i === turn.index ? nextHero : h)),
  };

  return advanceTurn(
    {
      ...state,
      enemies: nextEnemies,
      defendingHeroIds: nextDefending,
      lastHeroActions: nextLastActions,
      log: nextLog,
    },
    nextParty,
    rng,
  );
}

export function executeEnemyTurn(
  state: CombatEncounterState,
  party: PartyState,
  rng: () => number = Math.random,
): { state: CombatEncounterState; party: PartyState } {
  if (state.status !== 'active') return { state, party };
  const turn = getActiveTurn(state);
  if (!turn || turn.side !== 'enemy') return { state, party };

  const enemy = state.enemies[turn.index];
  if (!enemy || enemy.hp <= 0) {
    return advanceTurn(state, party, rng);
  }

  const aliveIndices = party.heroes
    .map((h, idx) => (isHeroAlive(h) ? idx : -1))
    .filter((idx) => idx >= 0);
  if (aliveIndices.length === 0) {
    return advanceTurn(state, party, rng);
  }

  const targetHeroIndex = aliveIndices[Math.floor(rng() * aliveIndices.length)]!;
  const targetHero = party.heroes[targetHeroIndex]!;
  const derived = computeHeroDerivedStats(targetHero);
  const defending = state.defendingHeroIds.includes(targetHero.id);
  const nextEnemies = state.enemies.map((e, i) =>
    i === turn.index ? { ...e, animationState: 'attack' as const } : e,
  );
  const nextLog = [...state.log];

  if (rng() < derived.dodgeChance) {
    nextLog.push(`${enemy.name} swings at ${targetHero.name}, but ${targetHero.name} dodges!`);
    return advanceTurn({ ...state, enemies: nextEnemies, log: nextLog }, party, rng);
  }

  const defenseVal = defending ? Math.round(derived.defense * 1.5) : derived.defense;
  const raw = enemy.damage + Math.floor(rng() * 5);
  const dmg = Math.max(1, raw - Math.floor(defenseVal * 0.45));
  const nextHp = Math.max(0, targetHero.hp - dmg);
  const nextStatuses =
    nextHp <= 0 && !targetHero.statuses.includes('unconscious')
      ? [...targetHero.statuses, 'unconscious' as const]
      : targetHero.statuses;

  const updatedHero: HeroState = {
    ...targetHero,
    hp: nextHp,
    statuses: nextStatuses,
  };
  const nextParty: PartyState = {
    ...party,
    heroes: party.heroes.map((h, i) => (i === targetHeroIndex ? updatedHero : h)),
  };

  nextLog.push(
    `${enemy.name} hits ${targetHero.name} for ${dmg} damage${nextHp <= 0 ? ' (FALLEN!)' : ''}.`,
  );

  return advanceTurn({ ...state, enemies: nextEnemies, log: nextLog }, nextParty, rng);
}

/**
 * Repeats each living hero's last combat action (defaulting to melee on first living enemy)
 * and resolves intervening enemy turns until the current round advances or combat ends.
 */
export function quickRepeatRound(
  state: CombatEncounterState,
  party: PartyState,
  rng: () => number = Math.random,
): { state: CombatEncounterState; party: PartyState } {
  let curState = state;
  let curParty = party;
  const startRound = state.round;
  let guard = 0;

  while (curState.status === 'active' && curState.round === startRound && guard < 24) {
    guard += 1;
    const turn = getActiveTurn(curState);
    if (!turn) break;
    if (turn.side === 'enemy') {
      const res = executeEnemyTurn(curState, curParty, rng);
      curState = res.state;
      curParty = res.party;
    } else {
      const hero = curParty.heroes[turn.index];
      const last = hero ? curState.lastHeroActions[hero.id] : undefined;
      const action: HeroCombatAction =
        last && last.type !== 'flee' ? last : { type: 'melee', targetEnemyIndex: 0 };
      const res = executeHeroAction(curState, curParty, action, rng);
      curState = res.state;
      curParty = res.party;
    }
  }
  return { state: curState, party: curParty };
}

export type ChestOpenMethod = 'force' | 'rogue_disarm' | 'cleric_safe_open';

export function resolveLootChest(
  state: CombatEncounterState,
  party: PartyState,
  method: ChestOpenMethod,
  actorHeroIndex: number,
  rng: () => number = Math.random,
): { state: CombatEncounterState; party: PartyState; message: string } {
  const chest = state.lootChest;
  if (!chest || chest.opened) {
    return { state, party, message: 'No unopened loot chest remains.' };
  }

  let nextParty = party;
  let trapTriggered = false;
  let unlocked = !chest.locked;
  let disarmed = !chest.trapped || chest.disarmed;
  const actor = party.heroes[actorHeroIndex] ?? party.heroes[0]!;
  let message = '';

  if (method === 'cleric_safe_open') {
    const spellCheck = canCastSpell(actor, nextParty, 4, state.difficulty);
    if (!spellCheck.ok) {
      return {
        state,
        party,
        message: spellCheck.reason ?? `${actor.name} cannot cast ${SPELL_BOOK[4]?.name}.`,
      };
    }
    const spent = consumeSpellResources(actor, nextParty, 4, state.difficulty);
    if (spent) {
      nextParty = spent.party;
    }
    unlocked = true;
    disarmed = true;
    message = `${actor.name} casts Safe Chest Open — traps disarmed and lock sprung!`;
  } else if (method === 'rogue_disarm') {
    const derived = computeHeroDerivedStats(actor);
    if (rng() <= derived.trapDisarmChance) {
      unlocked = true;
      disarmed = true;
      message = `${actor.name} expertly disarms the trap and picks the lock!`;
    } else {
      unlocked = true;
      trapTriggered = chest.trapped;
      message = `${actor.name} slipped while disarming — the trap snaps!`;
    }
  } else {
    unlocked = true;
    trapTriggered = chest.trapped && !chest.disarmed;
    message = trapTriggered
      ? `${actor.name} forces the chest open — a dart trap fires!`
      : `${actor.name} opens the chest safely.`;
  }

  if (trapTriggered) {
    nextParty = {
      ...nextParty,
      heroes: nextParty.heroes.map((h) =>
        isHeroAlive(h) ? { ...h, hp: Math.max(1, h.hp - chest.trapDamage) } : h,
      ),
    };
  }

  if (!unlocked) {
    return { state, party: nextParty, message: 'The chest remains locked.' };
  }

  const nextOre = {
    ...nextParty.ore,
    [chest.oreType]: nextParty.ore[chest.oreType] + chest.oreAmount,
    nuore: nextParty.ore.nuore + chest.rawNuore,
  };
  nextParty = {
    ...nextParty,
    gold: nextParty.gold + chest.gold,
    ore: nextOre,
    sharedBackpack: [...nextParty.sharedBackpack, ...chest.items],
  };

  const nextChest: CombatLootChest = {
    ...chest,
    opened: true,
    disarmed,
  };

  const rewardSummary = `Found ${chest.gold}g, ${chest.oreAmount} ${chest.oreType}, ${chest.rawNuore} raw Nuore${
    chest.items.length > 0 ? `, and ${chest.items.map((i) => i.name).join(', ')}` : ''
  }.`;

  return {
    state: {
      ...state,
      lootChest: nextChest,
      log: [...state.log, message, rewardSummary],
    },
    party: nextParty,
    message: `${message} ${rewardSummary}`,
  };
}
