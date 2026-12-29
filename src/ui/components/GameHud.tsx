import type { GameRuntime } from '../../engine/game-runtime';
import {
  FACING_LABELS,
  FACING_NAMES,
  type BookId,
  type CharacterClass,
} from '../../engine/types';
import { resolveHazardForArea } from '../../engine/book3-hazards-puzzles';
import { xpForLevel } from '../../engine/stats-and-skills';
import { AutomapPanel } from './AutomapPanel';

export interface GameHudProps {
  runtime: GameRuntime;
}

const BOOK_PLAQUE_TITLES: Readonly<Record<BookId, readonly string[]>> = {
  book1: ['YENDORIAN', 'TALES', 'BOOK I'],
  book2: ['YENDORIAN', 'TALES', 'CHAPTER 2'],
  book3: ['THE', 'TYRANTS', 'OF', 'THAINE'],
};

/**
 * Column index in book2/atlases/cat7_portraits.png (row 0, 32x32 tiles) for authentic
 * 1995/1997 VGA hero portraits matched to each class archetype.
 */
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

export function GameHud({ runtime }: GameHudProps) {
  const pose = runtime.pose.value;
  const party = runtime.party.value;
  const settings = runtime.settings.value;
  const torchLit = runtime.torchLit.value;
  const onRail = runtime.onRail.value;
  const book = runtime.activeBook.value;
  const world = runtime.worldProgress.value;
  const hazard =
    book === 'book3' ? resolveHazardForArea(runtime.areaName.value) : 'none';
  const titleLines = BOOK_PLAQUE_TITLES[book];

  const handleRest = () => {
    runtime.party.value = {
      ...party,
      heroes: party.heroes.map((h) => ({
        ...h,
        hp: h.maxHp,
        mp: h.maxMp,
        statuses: h.statuses.filter((s) => s !== 'poisoned' && s !== 'diseased'),
      })),
    };
    void runtime.triggerAutosave('rest');
  };

  return (
    <div
      class="game-hud yt-stone-hud"
      data-testid="game-hud"
      data-hud-mode={settings.hudMode}
    >
      {/* Top-left open 3D viewport cutout with subtle area banner & compact utility strip */}
      <div class="stone-viewport-well">
        <div class="stone-viewport-top">
          <div class="hud-location-panel stone-plaque-bar">
            <span class="hud-area-name" data-testid="hud-area-name">
              {runtime.areaName.value}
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

          <div class="hud-toolbar stone-mini-bar" role="toolbar" aria-label="Game controls">
            <button
              type="button"
              class="yt-btn stone-btn"
              data-testid="hud-talk-btn"
              onClick={() =>
                runtime.openNpcDialogue(
                  book === 'book2' ? 'governor_port_hope' : 'dewey',
                )
              }
            >
              Talk
            </button>
            {book === 'book3' && (
              <button
                type="button"
                class="yt-btn stone-btn"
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
              class="yt-btn stone-btn"
              data-testid="hud-inventory-btn"
              onClick={() => {
                runtime.activeModal.value = 'inventory';
              }}
            >
              Inventory
            </button>
            <button
              type="button"
              class="yt-btn stone-btn"
              data-testid="hud-map-btn"
              onClick={() => {
                runtime.activeModal.value = 'map';
              }}
            >
              Map
            </button>
            <button
              type="button"
              class="yt-btn stone-btn"
              data-testid="hud-journal-btn"
              onClick={() => {
                runtime.activeModal.value = 'journal';
              }}
            >
              Journal
            </button>
            <button
              type="button"
              class="yt-btn stone-btn"
              data-testid="hud-mute-btn"
              aria-pressed={settings.muted ? 'true' : 'false'}
              onClick={() => runtime.toggleMute()}
            >
              {settings.muted ? 'Unmute' : 'Mute'}
            </button>
            <button
              type="button"
              class="yt-btn stone-btn"
              data-testid="hud-settings-btn"
              onClick={() => {
                runtime.activeModal.value = 'settings';
              }}
            >
              Settings
            </button>
            <button
              type="button"
              class="yt-btn stone-btn"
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
              class="yt-btn stone-btn"
              data-testid="return-to-tome-btn"
              onClick={() => void runtime.returnToTome()}
            >
              Tome
            </button>
          </div>
        </div>
      </div>

      {/* Right Granite Stone Sidebar (authentic 1996/1997 Yendorian Tales frame) */}
      <aside class="stone-sidebar" aria-label="Command Panel">
        <div class="stone-title-plaque" aria-label="Active Book Title">
          {titleLines.map((line, i) => (
            <div key={i} class="stone-title-line">
              {line}
            </div>
          ))}
        </div>

        {/* 4 Classic Beveled Action Icons: Combat, Torch/Magic, Rest, Save */}
        <div class="stone-icon-row" role="group" aria-label="Quick Actions">
          <button
            type="button"
            class="stone-icon-btn"
            title="Engage Combat"
            data-testid="hud-battle-btn"
            onClick={() => runtime.startBook1Combat(1)}
          >
            <span aria-hidden="true">⚔</span>
            <span class="sr-only">Battle</span>
          </button>
          <button
            type="button"
            class={`stone-icon-btn ${torchLit ? 'is-lit' : ''}`}
            title="Toggle Torch / Light"
            data-testid="hud-torch-btn"
            aria-pressed={torchLit ? 'true' : 'false'}
            onClick={() => runtime.setTorchLit(!torchLit)}
          >
            <span aria-hidden="true">☀</span>
            <span class="sr-only">Torch</span>
          </button>
          <button
            type="button"
            class="stone-icon-btn"
            title="Rest & Autosave"
            data-testid="hud-rest-btn"
            onClick={handleRest}
          >
            <span aria-hidden="true">Zz</span>
            <span class="sr-only">Rest</span>
          </button>
          <button
            type="button"
            class="stone-icon-btn"
            title="Save & Load"
            data-testid="hud-saves-btn"
            onClick={() => {
              runtime.activeModal.value = 'saves';
            }}
          >
            <span aria-hidden="true">💾</span>
            <span class="sr-only">Saves</span>
          </button>
        </div>

        {/* Compass Plaque */}
        <div class="stone-compass-bar" data-testid="hud-compass">
          {FACING_NAMES[pose.facing].toUpperCase()} ({FACING_LABELS[pose.facing]})
        </div>

        {/* Embedded Live Automap Window */}
        <div
          class="stone-automap-well"
          onClick={() => {
            runtime.activeModal.value = 'map';
          }}
          title="Click to open full Automap"
        >
          <AutomapPanel
            map={runtime.getCurrentMap()}
            pose={pose}
            party={party}
            world={world}
            areaName={runtime.areaName.value}
            compact
          />
        </div>

        {/* 6-Button Classic Beveled Stone D-Pad */}
        <div class="stone-dpad" role="group" aria-label="Movement Controls">
          <button
            type="button"
            class="stone-dpad-btn"
            aria-label="Turn Left"
            onClick={() => runtime.handleInputAction({ type: 'turnLeft', source: 'mouse' })}
          >
            ↰
          </button>
          <button
            type="button"
            class="stone-dpad-btn"
            aria-label="Move Forward"
            onClick={() => runtime.handleInputAction({ type: 'moveForward', source: 'mouse' })}
          >
            ▲
          </button>
          <button
            type="button"
            class="stone-dpad-btn"
            aria-label="Turn Right"
            onClick={() => runtime.handleInputAction({ type: 'turnRight', source: 'mouse' })}
          >
            ↱
          </button>
          <button
            type="button"
            class="stone-dpad-btn"
            aria-label="Strafe Left"
            onClick={() => runtime.handleInputAction({ type: 'strafeLeft', source: 'mouse' })}
          >
            ◀
          </button>
          <button
            type="button"
            class="stone-dpad-btn"
            aria-label="Move Back"
            onClick={() => runtime.handleInputAction({ type: 'moveBack', source: 'mouse' })}
          >
            ▼
          </button>
          <button
            type="button"
            class="stone-dpad-btn"
            aria-label="Strafe Right"
            onClick={() => runtime.handleInputAction({ type: 'strafeRight', source: 'mouse' })}
          >
            ▶
          </button>
        </div>
      </aside>

      {/* Bottom Granite Stone Bar: 4 Authentic VGA Hero Portrait Cards + Status Ticker */}
      <footer class="stone-bottom-deck">
        <div
          class="hud-party-panel stone-party-strip"
          data-testid="hud-party"
          role="group"
          aria-label="Party heroes"
        >
          {party.heroes.slice(0, 4).map((hero, idx) => {
            const heroIdx = idx as 0 | 1 | 2 | 3;
            const selected = party.activeHeroIndex === idx;
            const col = CLASS_PORTRAIT_COL[hero.characterClass] ?? (20 + idx);
            const hpPct = Math.max(0, Math.min(100, Math.round((hero.hp / Math.max(1, hero.maxHp)) * 100)));
            const mpPct =
              hero.maxMp > 0
                ? Math.max(0, Math.min(100, Math.round((hero.mp / hero.maxMp) * 100)))
                : 0;
            const nextXp = xpForLevel(hero.level + 1);
            const prevXp = xpForLevel(hero.level);
            const xpPct = Math.max(
              4,
              Math.min(100, Math.round(((hero.xp - prevXp) / Math.max(1, nextXp - prevXp)) * 100)),
            );

            return (
              <button
                key={hero.id}
                type="button"
                class={`stone-hero-card hud-hero-btn ${selected ? 'is-selected' : ''}`}
                data-testid={`hud-hero-${idx}`}
                aria-pressed={selected ? 'true' : 'false'}
                onClick={() => runtime.selectHero(heroIdx)}
              >
                <div class="stone-hero-top">
                  <div
                    class="stone-vga-portrait"
                    style={{
                      backgroundImage: "url('./assets/book2/atlases/cat7_portraits.png')",
                      '--portrait-col': String(col),
                    } as Record<string, string>}
                    aria-hidden="true"
                  />
                  <div class="stone-status-pips" aria-hidden="true">
                    <span class={`stone-pip ${hero.statuses.includes('poisoned') ? 'pip-poison' : ''}`} />
                    <span class={`stone-pip ${hero.statuses.includes('blessed') ? 'pip-bless' : ''}`} />
                    <span class={`stone-pip ${hero.hp <= 0 ? 'pip-down' : ''}`} />
                  </div>
                </div>
                <div class="stone-bars">
                  <div class="stone-bar-track">
                    <div class="stone-bar-hp" style={{ width: `${hpPct}%` }} />
                  </div>
                  <div class="stone-bar-track">
                    <div class="stone-bar-mp" style={{ width: `${mpPct}%` }} />
                  </div>
                  <div class="stone-bar-track">
                    <div class="stone-bar-xp" style={{ width: `${xpPct}%` }} />
                  </div>
                </div>
                <div class="stone-hero-caption">
                  <span class="stone-hero-name">
                    {idx + 1}. {hero.name}
                  </span>
                  <span class="hud-hero-stats">
                    {hero.hp}/{hero.maxHp}
                  </span>
                </div>
              </button>
            );
          })}
        </div>

        <div
          class="hud-status-bar stone-status-ticker"
          data-testid="hud-status-log"
          role="status"
          aria-live="polite"
        >
          {runtime.statusLog.value}
        </div>
      </footer>
    </div>
  );
}
