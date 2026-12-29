import type { GameRuntime } from '../../engine/game-runtime';
import { FACING_LABELS, FACING_NAMES } from '../../engine/types';
import { resolveHazardForArea } from '../../engine/book3-hazards-puzzles';

export interface GameHudProps {
  runtime: GameRuntime;
}

export function GameHud({ runtime }: GameHudProps) {
  const pose = runtime.pose.value;
  const party = runtime.party.value;
  const settings = runtime.settings.value;
  const torchLit = runtime.torchLit.value;
  const onRail = runtime.onRail.value;
  const hazard =
    runtime.activeBook.value === 'book3'
      ? resolveHazardForArea(runtime.areaName.value)
      : 'none';

  return (
    <div
      class="game-hud"
      data-testid="game-hud"
      data-hud-mode={settings.hudMode}
    >
      <div class="hud-top-bar">
        <div class="hud-location-panel">
          <span class="hud-area-name" data-testid="hud-area-name">
            {runtime.areaName.value}
          </span>
          <span class="hud-compass" data-testid="hud-compass">
            {FACING_LABELS[pose.facing]} ({FACING_NAMES[pose.facing]})
          </span>
          <span class="hud-coords" data-testid="hud-coords">
            ({pose.x}, {pose.y})
          </span>
          {onRail && (
            <span class="hud-rail-indicator" data-testid="hud-rail-indicator">
              MINECART 2.0x
            </span>
          )}
          {party.hasHorse && !onRail && runtime.lightingProfile.value === 'outdoor' && (
            <span class="hud-rail-indicator" data-testid="hud-horse-indicator">
              HORSE 1.6x
            </span>
          )}
          {hazard !== 'none' && (
            <span
              class="hud-rail-indicator"
              data-testid="hud-hazard-badge"
              data-hazard={hazard}
            >
              {hazard === 'blizzard' ? 'FREEZING BLIZZARD' : 'VOLCANIC HEAT'}
            </span>
          )}
          <span class="hud-coords" data-testid="hud-nuore-badge">
            Nuore: {party.processedNuore}
          </span>
        </div>

        <div class="hud-toolbar" role="toolbar" aria-label="Game controls">
          <button
            type="button"
            class="yt-btn"
            data-testid="hud-talk-btn"
            onClick={() =>
              runtime.openNpcDialogue(
                runtime.activeBook.value === 'book2' ? 'governor_port_hope' : 'dewey',
              )
            }
          >
            Talk
          </button>
          <button
            type="button"
            class="yt-btn"
            data-testid="hud-battle-btn"
            onClick={() => runtime.startBook1Combat(1)}
          >
            Battle
          </button>
          {runtime.activeBook.value === 'book3' && (
            <button
              type="button"
              class="yt-btn"
              data-testid="hud-stronghold-btn"
              onClick={() => {
                runtime.activeModal.value = 'stronghold';
              }}
            >
              Stronghold
            </button>
          )}
          <button
            type="button"
            class="yt-btn"
            data-testid="hud-torch-btn"
            aria-pressed={torchLit ? 'true' : 'false'}
            onClick={() => runtime.setTorchLit(!torchLit)}
          >
            Torch
          </button>
          <button
            type="button"
            class="yt-btn"
            data-testid="hud-mute-btn"
            aria-pressed={settings.muted ? 'true' : 'false'}
            onClick={() => runtime.toggleMute()}
          >
            {settings.muted ? 'Unmute' : 'Mute'}
          </button>
          <button
            type="button"
            class="yt-btn"
            data-testid="hud-inventory-btn"
            onClick={() => {
              runtime.activeModal.value = 'inventory';
            }}
          >
            Inventory
          </button>
          <button
            type="button"
            class="yt-btn"
            data-testid="hud-map-btn"
            onClick={() => {
              runtime.activeModal.value = 'map';
            }}
          >
            Map
          </button>
          <button
            type="button"
            class="yt-btn"
            data-testid="hud-journal-btn"
            onClick={() => {
              runtime.activeModal.value = 'journal';
            }}
          >
            Journal
          </button>
          <button
            type="button"
            class="yt-btn"
            data-testid="hud-saves-btn"
            onClick={() => {
              runtime.activeModal.value = 'saves';
            }}
          >
            Saves
          </button>
          <button
            type="button"
            class="yt-btn"
            data-testid="hud-settings-btn"
            onClick={() => {
              runtime.activeModal.value = 'settings';
            }}
          >
            Settings
          </button>
          <button
            type="button"
            class="yt-btn"
            data-testid="hud-inspector-btn"
            aria-pressed={runtime.inspectorOpen.value ? 'true' : 'false'}
            onClick={() => {
              runtime.inspectorOpen.value = !runtime.inspectorOpen.value;
            }}
          >
            Inspector
          </button>
          <button
            type="button"
            class="yt-btn"
            data-testid="return-to-tome-btn"
            onClick={() => void runtime.returnToTome()}
          >
            Tome
          </button>
        </div>
      </div>

      <div class="hud-bottom-bar">
        <div
          class="hud-party-panel"
          data-testid="hud-party"
          role="group"
          aria-label="Party heroes"
        >
          {party.heroes.slice(0, 4).map((hero, idx) => {
            const heroIdx = idx as 0 | 1 | 2 | 3;
            const selected = party.activeHeroIndex === idx;
            return (
              <button
                key={hero.id}
                type="button"
                class="yt-btn hud-hero-btn"
                data-testid={`hud-hero-${idx}`}
                aria-pressed={selected ? 'true' : 'false'}
                onClick={() => runtime.selectHero(heroIdx)}
              >
                <span>
                  {idx + 1}. {hero.name}
                </span>
                <span class="hud-hero-stats">
                  HP {hero.hp}/{hero.maxHp} • MP {hero.mp}/{hero.maxMp}
                </span>
              </button>
            );
          })}
        </div>

        <div
          class="hud-status-bar"
          data-testid="hud-status-log"
          role="status"
          aria-live="polite"
        >
          {runtime.statusLog.value}
        </div>
      </div>
    </div>
  );
}
