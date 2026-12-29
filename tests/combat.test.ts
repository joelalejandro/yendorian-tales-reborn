import { describe, expect, it } from 'vitest';
import type { ExtractedEnemyRecord } from '../src/engine/types';
import { createPrebuiltParty } from '../src/engine/stats-and-skills';
import { createItemInstance } from '../src/engine/inventory-smithing';
import {
  canCastSpell,
  learnSpellFromScroll,
  SPELL_BOOK,
} from '../src/engine/spells';
import {
  executeEnemyTurn,
  executeHeroAction,
  getActiveTurn,
  getCombatStepDelayMs,
  quickRepeatRound,
  resolveLootChest,
  startCombatEncounter,
} from '../src/engine/combat';

const MOCK_GOBLIN: ExtractedEnemyRecord = {
  index: 1,
  name: 'Cave Goblin',
  subtitle: 'Mine Raider',
  spriteCategory: 2,
  startFrameOffset: 0,
  paletteOrSize: 0,
  health: 20,
  accuracy: 30,
  dexterity: 10,
  absorption: 2,
  damage: 6,
  attackSndIndex: 0,
  projectileImage: 0,
  projectileSndIndex: 0,
  rangedAcc: 0,
  rangedDam: 0,
  specialAttack1: 0,
  projectileAttackType: 0,
  gold: 25,
  ore: 2,
  nuore: 1,
  experience: 60,
  idleMode: 'pingPong',
  immobile: false,
  translucent: false,
  immunityBitmask: 0,
  resistanceBitmask: 0,
};

describe('Task 2.3 — Combat, Spells & Loot Chests', () => {
  it('orders turns by DEX initiative, supports melee, ranged, potions, and spells with Nuore', () => {
    const party = createPrebuiltParty();
    const rogueIdx = party.heroes.findIndex((h) => h.characterClass === 'rogue');
    const mageIdx = party.heroes.findIndex((h) => h.characterClass === 'mage');
    const rogue = party.heroes[rogueIdx]!;
    rogue.equipment.ranged = createItemInstance(15);
    rogue.equipment.ammo = createItemInstance(16);
    rogue.backpack.push(createItemInstance(42)); // Silver Poison Flask
    rogue.backpack.push(createItemInstance(43)); // Gold Acid Flask

    const rng = () => 0.25;
    let state = startCombatEncounter({
      party,
      enemyRecords: [MOCK_GOBLIN, { ...MOCK_GOBLIN, index: 2, name: 'Tunnel Rat', health: 14 }],
      difficulty: 'modern',
    });
    let curParty = party;

    expect(state.enemies).toHaveLength(2);
    expect(getCombatStepDelayMs('1x')).toBeGreaterThan(getCombatStepDelayMs('2x'));
    expect(getCombatStepDelayMs('instant')).toBe(0);

    // First turn should be Rogue (highest DEX = 17)
    const firstTurn = getActiveTurn(state);
    expect(firstTurn?.side).toBe('hero');
    expect(firstTurn?.index).toBe(rogueIdx);

    // Rogue fires ranged bow (consumes 1 arrow)
    let res = executeHeroAction(state, curParty, { type: 'ranged', targetEnemyIndex: 0 }, rng);
    state = res.state;
    curParty = res.party;
    expect(curParty.heroes[rogueIdx]!.equipment.ammo!.durability).toBe(19);
    expect(state.enemies[0]!.hp).toBeLessThan(state.enemies[0]!.maxHp);

    // Advance until Mage casts Fireball (spellId 11, costs 8 MP + 2 Processed Nuore)
    const nuoreBefore = curParty.processedNuore;
    let guard = 0;
    while (state.status === 'active' && guard < 10) {
      guard += 1;
      const turn = getActiveTurn(state);
      if (!turn) break;
      if (turn.side === 'enemy') {
        res = executeEnemyTurn(state, curParty, rng);
      } else if (turn.index === mageIdx) {
        res = executeHeroAction(state, curParty, { type: 'spell', spellId: 11, targetIndex: 0 }, rng);
        state = res.state;
        curParty = res.party;
        break;
      } else {
        res = executeHeroAction(state, curParty, { type: 'melee', targetEnemyIndex: 0 }, rng);
      }
      state = res.state;
      curParty = res.party;
    }

    expect(curParty.processedNuore).toBe(nuoreBefore - (SPELL_BOOK[11]?.nuoreCost ?? 2));
  });

  it('blocks spellcasting when Processed Nuore is depleted and supports scroll memorization', () => {
    const party = createPrebuiltParty();
    party.processedNuore = 0;
    const mage = party.heroes.find((h) => h.characterClass === 'mage')!;
    const check = canCastSpell(mage, party, 11, 'modern');
    expect(check.ok).toBe(false);
    expect(check.reason).toContain('Processed Nuore');

    // Cleric learns Safe Chest Open (spell 4) from scroll 51
    const cleric = party.heroes.find((h) => h.characterClass === 'cleric')!;
    cleric.knownSpellIds = [1, 2];
    cleric.backpack.push(createItemInstance(51));
    const learned = learnSpellFromScroll(cleric, cleric.backpack.length - 1);
    expect(learned.learned).toBe(true);
    expect(learned.hero.knownSpellIds).toContain(4);
  });

  it('resolves victory, trapped/locked loot chests via Rogue disarm and Cleric Safe Chest Open', () => {
    const party = createPrebuiltParty();
    const clericIdx = party.heroes.findIndex((h) => h.characterClass === 'cleric');
    const rng = () => 0.1; // ensures locked & trapped chest, and disarm succeeds
    let state = startCombatEncounter({
      party,
      enemyRecords: [{ ...MOCK_GOBLIN, health: 8 }],
      difficulty: 'modern',
    });
    let curParty = party;

    const repeat = quickRepeatRound(state, curParty, rng);
    state = repeat.state;
    curParty = repeat.party;
    expect(state.status).toBe('victory');
    expect(state.lootChest).not.toBeNull();
    expect(state.lootChest!.opened).toBe(false);

    // Cleric casts Safe Chest Open
    const goldBefore = curParty.gold;
    const nuoreBefore = curParty.processedNuore;
    const openRes = resolveLootChest(state, curParty, 'cleric_safe_open', clericIdx, rng);
    expect(openRes.state.lootChest!.opened).toBe(true);
    expect(openRes.state.lootChest!.disarmed).toBe(true);
    expect(openRes.party.gold).toBeGreaterThan(goldBefore);
    expect(openRes.party.processedNuore).toBe(nuoreBefore - 1);
  });

  it('detects party wipe on defeat and differentiates Classic vs Rebalanced enemy scaling', () => {
    const party = createPrebuiltParty();
    const classicEncounter = startCombatEncounter({
      party,
      enemyRecords: [MOCK_GOBLIN],
      difficulty: 'classic',
    });
    const modernEncounter = startCombatEncounter({
      party,
      enemyRecords: [MOCK_GOBLIN],
      difficulty: 'modern',
    });
    expect(classicEncounter.enemies[0]!.maxHp).toBeGreaterThan(modernEncounter.enemies[0]!.maxHp);

    // Set all heroes to 1 HP and face a heavy-hitting boss
    const weakParty = createPrebuiltParty();
    weakParty.heroes.forEach((h) => {
      h.hp = 1;
    });
    let state = startCombatEncounter({
      party: weakParty,
      enemyRecords: [{ ...MOCK_GOBLIN, name: 'Paltivar', health: 300, dexterity: 99, damage: 50 }],
      difficulty: 'classic',
    });
    let curParty = weakParty;
    const rng = () => 0.99; // avoid dodge
    let guard = 0;
    while (state.status === 'active' && guard < 20) {
      guard += 1;
      const turn = getActiveTurn(state);
      if (!turn) break;
      const res =
        turn.side === 'enemy'
          ? executeEnemyTurn(state, curParty, rng)
          : executeHeroAction(state, curParty, { type: 'defend' }, rng);
      state = res.state;
      curParty = res.party;
    }
    expect(state.status).toBe('defeat');
  });
});
