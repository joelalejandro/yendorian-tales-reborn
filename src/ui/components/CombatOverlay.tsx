import { useState } from 'preact/hooks';
import type { CombatSpeed, PartyState } from '../../engine/types';
import {
  getActiveTurn,
  type ChestOpenMethod,
  type CombatEncounterState,
  type HeroCombatAction,
} from '../../engine/combat';
import { SPELL_BOOK } from '../../engine/spells';

export interface CombatOverlayProps {
  encounter: CombatEncounterState;
  party: PartyState;
  combatSpeed: CombatSpeed;
  onAction: (action: HeroCombatAction) => void;
  onQuickRepeat: () => void;
  onSetSpeed: (speed: CombatSpeed) => void;
  onOpenChest: (method: ChestOpenMethod, actorHeroIndex: number) => void;
  onClose: () => void;
}

export function CombatOverlay(props: CombatOverlayProps) {
  const {
    encounter,
    party,
    combatSpeed,
    onAction,
    onQuickRepeat,
    onSetSpeed,
    onOpenChest,
    onClose,
  } = props;
  const [selectedEnemyIdx, setSelectedEnemyIdx] = useState(0);
  const [subMenu, setSubMenu] = useState<'none' | 'spells' | 'potions'>('none');

  const activeTurn = getActiveTurn(encounter);
  const activeHero =
    activeTurn?.side === 'hero' ? party.heroes[activeTurn.index] ?? null : null;

  const firstLivingEnemyIdx = encounter.enemies.findIndex((e) => e.hp > 0);
  const effectiveEnemyIdx =
    encounter.enemies[selectedEnemyIdx] && encounter.enemies[selectedEnemyIdx]!.hp > 0
      ? selectedEnemyIdx
      : Math.max(0, firstLivingEnemyIdx);

  const rogueIdx = party.heroes.findIndex(
    (h) => h.hp > 0 && (h.characterClass === 'rogue' || h.skills.lockpickingTraps >= 20),
  );
  const clericIdx = party.heroes.findIndex(
    (h) => h.hp > 0 && h.knownSpellIds.includes(4),
  );

  return (
    <section
      class="combat-overlay"
      data-testid="combat-overlay"
      data-combat-status={encounter.status}
      aria-label="Turn-Based Combat"
    >
      <div class="combat-top-bar">
        <span class="combat-round">Round {encounter.round}</span>
        <span class="combat-nuore">Processed Nuore: {party.processedNuore}</span>
        <div class="combat-speed-group" role="group" aria-label="Combat Speed">
          {(['1x', '2x', 'instant'] as const).map((speed) => (
            <button
              key={speed}
              type="button"
              class={`btn btn-xs ${combatSpeed === speed ? 'btn-primary' : 'btn-ghost'}`}
              aria-pressed={combatSpeed === speed ? 'true' : 'false'}
              data-testid={`combat-speed-${speed}`}
              onClick={() => onSetSpeed(speed)}
            >
              {speed.toUpperCase()}
            </button>
          ))}
        </div>
      </div>

      <div class="combat-enemies" role="list" aria-label="Enemies">
        {encounter.enemies.map((enemy, idx) => {
          const alive = enemy.hp > 0;
          const pct = Math.max(0, Math.round((enemy.hp / Math.max(1, enemy.maxHp)) * 100));
          const isTarget = idx === effectiveEnemyIdx && alive;
          return (
            <button
              key={enemy.id}
              type="button"
              class={`combat-enemy-card ${isTarget ? 'is-target' : ''} ${!alive ? 'is-defeated' : ''} ${
                enemy.animationState === 'pain' ? 'is-hit' : ''
              }`}
              disabled={!alive}
              data-testid={`combat-enemy-${idx}`}
              onClick={() => setSelectedEnemyIdx(idx)}
            >
              <div class="enemy-name">{enemy.name}</div>
              <div class="enemy-hp-bar">
                <div class="enemy-hp-fill" style={{ width: `${pct}%` }} />
              </div>
              <div class="enemy-hp-text">
                {alive ? `${enemy.hp}/${enemy.maxHp} HP` : 'Defeated'}
                {enemy.poisonedTurns > 0 ? ' · PSN' : ''}
              </div>
            </button>
          );
        })}
      </div>

      <div class="combat-log" data-testid="combat-log" aria-live="polite">
        {encounter.log.slice(-5).map((entry, idx) => (
          <div key={`${encounter.log.length}-${idx}`} class="combat-log-line">
            {entry}
          </div>
        ))}
      </div>

      {encounter.status === 'active' && activeHero && (
        <div class="combat-actions" data-testid="combat-actions">
          <div class="combat-active-hero-banner" data-testid="combat-active-hero">
            Active Turn: <strong>{activeHero.name}</strong> ({activeHero.characterClass}) — HP{' '}
            {activeHero.hp}/{activeHero.maxHp} · MP {activeHero.mp}/{activeHero.maxMp}
          </div>
          <div class="combat-btn-row">
            <button
              type="button"
              class="btn btn-primary"
              data-testid="combat-attack-btn"
              onClick={() => {
                setSubMenu('none');
                onAction({ type: 'melee', targetEnemyIndex: effectiveEnemyIdx });
              }}
            >
              Attack
            </button>
            <button
              type="button"
              class="btn btn-secondary"
              data-testid="combat-ranged-btn"
              onClick={() => {
                setSubMenu('none');
                onAction({ type: 'ranged', targetEnemyIndex: effectiveEnemyIdx });
              }}
            >
              Ranged
            </button>
            <button
              type="button"
              class="btn btn-secondary"
              data-testid="combat-spell-menu-btn"
              disabled={activeHero.knownSpellIds.length === 0}
              onClick={() => setSubMenu(subMenu === 'spells' ? 'none' : 'spells')}
            >
              Spells ({activeHero.knownSpellIds.length})
            </button>
            <button
              type="button"
              class="btn btn-secondary"
              data-testid="combat-potion-menu-btn"
              onClick={() => setSubMenu(subMenu === 'potions' ? 'none' : 'potions')}
            >
              Potions
            </button>
            <button
              type="button"
              class="btn btn-ghost"
              data-testid="combat-defend-btn"
              onClick={() => {
                setSubMenu('none');
                onAction({ type: 'defend' });
              }}
            >
              Defend
            </button>
            <button
              type="button"
              class="btn btn-ghost"
              data-testid="combat-repeat-btn"
              onClick={() => {
                setSubMenu('none');
                onQuickRepeat();
              }}
            >
              Repeat Round
            </button>
            <button
              type="button"
              class="btn btn-ghost"
              data-testid="combat-flee-btn"
              onClick={() => {
                setSubMenu('none');
                onAction({ type: 'flee' });
              }}
            >
              Flee
            </button>
          </div>

          {subMenu === 'spells' && (
            <div class="combat-submenu" data-testid="combat-spell-list">
              {activeHero.knownSpellIds.map((spellId) => {
                const spell = SPELL_BOOK[spellId];
                if (!spell) return null;
                const targetIdx =
                  spell.target === 'ally' || spell.target === 'self'
                    ? activeTurn?.index ?? 0
                    : effectiveEnemyIdx;
                return (
                  <button
                    key={spellId}
                    type="button"
                    class="btn btn-xs btn-secondary"
                    data-testid={`combat-cast-${spellId}`}
                    onClick={() => {
                      setSubMenu('none');
                      onAction({ type: 'spell', spellId, targetIndex: targetIdx });
                    }}
                  >
                    {spell.name} ({spell.mpCost}MP/{spell.nuoreCost}N)
                  </button>
                );
              })}
            </div>
          )}

          {subMenu === 'potions' && (
            <div class="combat-submenu" data-testid="combat-potion-list">
              {[
                { id: 40, label: 'White Heal' },
                { id: 41, label: 'Purple Mana' },
                { id: 42, label: 'Silver Poison' },
                { id: 43, label: 'Gold Acid' },
              ].map((p) => (
                <button
                  key={p.id}
                  type="button"
                  class="btn btn-xs btn-secondary"
                  data-testid={`combat-potion-${p.id}`}
                  onClick={() => {
                    setSubMenu('none');
                    onAction({
                      type: 'potion',
                      itemId: p.id,
                      targetIndex: p.id >= 42 ? effectiveEnemyIdx : activeTurn?.index ?? 0,
                    });
                  }}
                >
                  {p.label}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {encounter.status === 'victory' && encounter.lootChest && !encounter.lootChest.opened && (
        <div class="combat-chest-panel" data-testid="combat-loot-chest">
          <h3>Treasure Chest Found!</h3>
          <p>
            Status: {encounter.lootChest.locked ? 'Locked' : 'Unlocked'} ·{' '}
            {encounter.lootChest.trapped ? 'Trapped' : 'Safe'}
          </p>
          <div class="combat-btn-row">
            <button
              type="button"
              class="btn btn-secondary"
              data-testid="chest-force-btn"
              onClick={() => onOpenChest('force', 0)}
            >
              Force Open
            </button>
            {rogueIdx >= 0 && (
              <button
                type="button"
                class="btn btn-primary"
                data-testid="chest-disarm-btn"
                onClick={() => onOpenChest('rogue_disarm', rogueIdx)}
              >
                Disarm ({party.heroes[rogueIdx]?.name})
              </button>
            )}
            {clericIdx >= 0 && (
              <button
                type="button"
                class="btn btn-primary"
                data-testid="chest-safe-open-btn"
                onClick={() => onOpenChest('cleric_safe_open', clericIdx)}
              >
                Safe Chest Open ({party.heroes[clericIdx]?.name})
              </button>
            )}
          </div>
        </div>
      )}

      {(encounter.status === 'fled' ||
        encounter.status === 'defeat' ||
        (encounter.status === 'victory' && (!encounter.lootChest || encounter.lootChest.opened))) && (
        <div class="combat-footer">
          <button
            type="button"
            class="btn btn-primary"
            data-testid="combat-continue-btn"
            onClick={onClose}
          >
            {encounter.status === 'defeat' ? 'Return to Town (Revive)' : 'Continue Adventure'}
          </button>
        </div>
      )}
    </section>
  );
}
