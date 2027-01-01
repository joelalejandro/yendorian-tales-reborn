import { useState } from 'preact/hooks';
import type { GameRuntime } from '../../engine/game-runtime';
import {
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

/**
 * Renders a 16x16 DOS UI sprite from cat8_icons.png (4096x32, 256 cols x 2 rows)
 * scaled cleanly at 2x (32x32) with crisp nearest-neighbor pixel art.
 */
function DosCat8Sprite({ frame }: { frame: number }) {
  const col = frame % 256;
  const row = Math.floor(frame / 256);
  return (
    <span
      class="dos-cat8-sprite"
      style={{
        backgroundImage: "url('./assets/book2/atlases/cat8_icons.png')",
        backgroundPosition: `-${col * 32}px -${row * 32}px`,
      }}
      aria-hidden="true"
    />
  );
}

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
  const [showTopPlaque, setShowTopPlaque] = useState<boolean>(false);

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
    runtime.statusLog.value = 'The party camps and recovers health and mana.';
    void runtime.triggerAutosave('rest');
  };

  return (
    <div
      class="game-hud yt-stone-hud"
      data-testid="game-hud"
      data-hud-mode={settings.hudMode}
    >
      {/* Top-left open 3D WebGL2 viewport cutout — completely unobstructed sky & walls */}
      <div class="stone-viewport-well">
        {(onRail ||
          (party.hasHorse && !onRail && runtime.lightingProfile.value === 'outdoor') ||
          hazard !== 'none') && (
          <div class="stone-viewport-badges">
            {onRail && (
              <span class="hud-rail-indicator stone-corner-badge" data-testid="hud-rail-indicator">
                MINECART
              </span>
            )}
            {party.hasHorse && !onRail && runtime.lightingProfile.value === 'outdoor' && (
              <span class="hud-rail-indicator stone-corner-badge" data-testid="hud-horse-indicator">
                MOUNTED
              </span>
            )}
            {hazard !== 'none' && (
              <span
                class="hud-rail-indicator stone-corner-badge"
                data-testid="hud-hazard-badge"
                data-hazard={hazard}
              >
                {hazard === 'blizzard' ? 'BLIZZARD' : 'VOLCANIC HEAT'}
              </span>
            )}
          </div>
        )}
      </div>

      {/* Right Granite Stone Command Sidebar (1:1 with 5f74d9c2a7bf4.jpg & yendor2-6.png) */}
      <aside class="stone-sidebar" aria-label="Command Panel">
        {showTopPlaque ? (
          <div
            class="stone-title-plaque"
            aria-label="Active Book Title"
            title="Click to show Automap"
            onClick={() => setShowTopPlaque(false)}
          >
            {titleLines.map((line, i) => (
              <div key={i} class="stone-title-line">
                {line}
              </div>
            ))}
          </div>
        ) : (
          <div
            class="stone-automap-well"
            onClick={() => {
              runtime.activeModal.value = 'map';
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              setShowTopPlaque(true);
            }}
            title="Click for full Automap (M) • Right-click for Title Plaque"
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
        )}

        {/* 4 Extracted DOS Pixel-Art Action Buttons from cat8_icons.png:
            Frame 1: Bow/Use Ahead, Frame 5/6: Magic/Light, Frame 7: ZzZ Rest, Frame 9: Floppy Disk System */}
        <div class="stone-icon-row" role="group" aria-label="Quick Actions">
          <button
            type="button"
            class="stone-icon-btn stone-sprite-btn"
            title="Use / Interact / Engage Ahead (Space / F)"
            data-testid="hud-interact-btn"
            onClick={() => runtime.handleInputAction({ type: 'interact', source: 'mouse' })}
          >
            <DosCat8Sprite frame={1} />
            <span class="sr-only">Interact</span>
          </button>
          <button
            type="button"
            class={`stone-icon-btn stone-sprite-btn ${torchLit ? 'is-lit' : ''}`}
            title="Light / Torch (T)"
            data-testid="hud-torch-btn"
            aria-pressed={torchLit ? 'true' : 'false'}
            onClick={() => runtime.setTorchLit(!torchLit)}
          >
            <DosCat8Sprite frame={torchLit ? 6 : 5} />
            <span class="sr-only">Torch</span>
          </button>
          <button
            type="button"
            class="stone-icon-btn stone-sprite-btn"
            title="Rest Camp"
            data-testid="hud-rest-btn"
            onClick={handleRest}
          >
            <DosCat8Sprite frame={7} />
            <span class="sr-only">Rest</span>
          </button>
          <button
            type="button"
            class="stone-icon-btn stone-sprite-btn"
            title="System Menu &amp; Saves"
            data-testid="hud-saves-btn"
            onClick={() => {
              runtime.activeModal.value = 'saves';
            }}
          >
            <DosCat8Sprite frame={9} />
            <span class="sr-only">Saves</span>
          </button>
        </div>

        {/* Compass Plaque ("NORTH" / "EAST" / "SOUTH" / "WEST") */}
        <div class="stone-compass-bar" data-testid="hud-compass">
          {FACING_NAMES[pose.facing].toUpperCase()}
        </div>

        {/* Recessed Dark Slate Message & Area Well (right above the 6-button stone D-Pad) */}
        <div class="stone-slate-well">
          <div class="stone-slate-header">
            <span class="hud-area-name" data-testid="hud-area-name">
              {runtime.areaName.value}
            </span>
            <span class="hud-coords" data-testid="hud-coords">
              ({pose.x}, {pose.y})
            </span>
          </div>
          <div
            class="stone-slate-log"
            data-testid="hud-status-log"
            role="status"
            aria-live="polite"
          >
            {runtime.statusLog.value}
          </div>
          <div class="stone-slate-footer">
            <button
              type="button"
              class="stone-micro-btn"
              data-testid="hud-mute-btn"
              aria-pressed={settings.muted ? 'true' : 'false'}
              title={settings.muted ? 'Unmute Audio' : 'Mute Audio'}
              onClick={() => runtime.toggleMute()}
            >
              {settings.muted ? 'SND:OFF' : 'SND:ON'}
            </button>
            <button
              type="button"
              class="stone-micro-btn"
              data-testid="hud-settings-btn"
              title="Options &amp; Display"
              onClick={() => {
                runtime.activeModal.value = 'settings';
              }}
            >
              OPT
            </button>
            <button
              type="button"
              class="stone-micro-btn"
              data-testid="return-to-tome-btn"
              title="Return to Tome"
              onClick={() => void runtime.returnToTome()}
            >
              QUIT
            </button>
          </div>
        </div>

        {/* 6-Button Stone D-Pad rendered with authentic cat8_icons.png frames 17, 19, 21, 23, 25, 27 */}
        <div class="stone-dpad" role="group" aria-label="Movement Controls">
          <button
            type="button"
            class="stone-dpad-btn stone-sprite-btn"
            aria-label="Turn Left"
            onClick={() => runtime.handleInputAction({ type: 'turnLeft', source: 'mouse' })}
          >
            <DosCat8Sprite frame={17} />
          </button>
          <button
            type="button"
            class="stone-dpad-btn stone-sprite-btn"
            aria-label="Move Forward"
            onClick={() => runtime.handleInputAction({ type: 'moveForward', source: 'mouse' })}
          >
            <DosCat8Sprite frame={19} />
          </button>
          <button
            type="button"
            class="stone-dpad-btn stone-sprite-btn"
            aria-label="Turn Right"
            onClick={() => runtime.handleInputAction({ type: 'turnRight', source: 'mouse' })}
          >
            <DosCat8Sprite frame={21} />
          </button>
          <button
            type="button"
            class="stone-dpad-btn stone-sprite-btn"
            aria-label="Strafe Left"
            onClick={() => runtime.handleInputAction({ type: 'strafeLeft', source: 'mouse' })}
          >
            <DosCat8Sprite frame={23} />
          </button>
          <button
            type="button"
            class="stone-dpad-btn stone-sprite-btn"
            aria-label="Move Back"
            onClick={() => runtime.handleInputAction({ type: 'moveBack', source: 'mouse' })}
          >
            <DosCat8Sprite frame={25} />
          </button>
          <button
            type="button"
            class="stone-dpad-btn stone-sprite-btn"
            aria-label="Strafe Right"
            onClick={() => runtime.handleInputAction({ type: 'strafeRight', source: 'mouse' })}
          >
            <DosCat8Sprite frame={27} />
          </button>
        </div>
      </aside>

      {/* Bottom Granite Stone Bar: 4 Authentic VGA Hero Portrait Cards */}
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
            const hpPct = Math.max(
              0,
              Math.min(100, Math.round((hero.hp / Math.max(1, hero.maxHp)) * 100)),
            );
            const mpPct =
              hero.maxMp > 0
                ? Math.max(0, Math.min(100, Math.round((hero.mp / hero.maxMp) * 100)))
                : 0;
            const nextXp = xpForLevel(hero.level + 1);
            const prevXp = xpForLevel(hero.level);
            const xpPct = Math.max(
              4,
              Math.min(
                100,
                Math.round(((hero.xp - prevXp) / Math.max(1, nextXp - prevXp)) * 100),
              ),
            );

            return (
              <button
                key={hero.id}
                type="button"
                class={`stone-hero-card hud-hero-btn ${selected ? 'is-selected' : ''}`}
                data-testid={`hud-hero-${idx}`}
                aria-pressed={selected ? 'true' : 'false'}
                title={`${hero.name} (HP ${hero.hp}/${hero.maxHp}) — Click again for Character Sheet`}
                onClick={() => {
                  if (selected) {
                    runtime.activeModal.value = 'inventory';
                  } else {
                    runtime.selectHero(heroIdx);
                  }
                }}
              >
                <span class="sr-only">
                  {hero.name} HP {hero.hp}/{hero.maxHp}
                </span>
                <div class="stone-hero-top">
                  <div
                    class="stone-vga-portrait"
                    style={
                      {
                        backgroundImage: "url('./assets/book2/atlases/cat7_portraits.png')",
                        '--portrait-col': String(col),
                      } as Record<string, string>
                    }
                    aria-hidden="true"
                  />
                  <div class="stone-status-pips" aria-hidden="true">
                    <span
                      class={`stone-pip ${hero.statuses.includes('poisoned') ? 'pip-poison' : ''}`}
                    />
                    <span
                      class={`stone-pip ${hero.statuses.includes('blessed') ? 'pip-bless' : ''}`}
                    />
                    <span class={`stone-pip ${hero.hp <= 0 ? 'pip-down' : ''}`} />
                  </div>
                  <div class="stone-slot-studs" aria-hidden="true">
                    <span class="stone-stud" />
                    <span class="stone-stud" />
                    <span class="stone-stud" />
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
              </button>
            );
          })}
        </div>
      </footer>
    </div>
  );
}
