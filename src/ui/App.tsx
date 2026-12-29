import type { GameRuntime } from '../engine/game-runtime';
import { CombatOverlay } from './components/CombatOverlay';
import { CutscenePlayer } from './components/CutscenePlayer';
import { DevInspector } from './components/DevInspector';
import { GameHud } from './components/GameHud';
import { Modals } from './components/Modals';
import { TomeLauncher } from './components/TomeLauncher';
import { TouchGamepad } from './components/TouchGamepad';

export interface AppProps {
  runtime: GameRuntime;
}

export function App({ runtime }: AppProps) {
  const screen = runtime.screen.value;
  const activeCutscene = runtime.activeCutscene.value;
  const activeCombat = runtime.activeCombat.value;
  const webglUnavailable = runtime.webglUnavailable.value;
  const appError = runtime.appError.value;
  const inspectorOpen = runtime.inspectorOpen.value;

  return (
    <div class="app-shell" data-testid="app-shell" data-screen={screen}>
      {/* Global WebGL2 Unavailable & Asset Error Alerts */}
      {(webglUnavailable || appError) && (
        <div class="global-alert-overlay">
          {webglUnavailable && (
            <div class="yt-alert" role="alert" data-testid="webgl-fallback">
              <h2>WebGL2 Unavailable</h2>
              <p>
                Unable to initialize a WebGL2 rendering context. Enable hardware acceleration or use
                a modern Chromium, Firefox, or Safari browser to render Yendorian Tales Reborn.
              </p>
            </div>
          )}
          {appError && (
            <div class="yt-alert" role="alert" data-testid="app-error-alert">
              <h2>Asset Load Error</h2>
              <p>{appError}</p>
              <div class="inspector-row" style={{ marginTop: '0.5rem' }}>
                <button
                  type="button"
                  class="yt-btn yt-btn-primary"
                  onClick={() => void runtime.retryLoad()}
                >
                  Retry
                </button>
                <button
                  type="button"
                  class="yt-btn"
                  onClick={() => void runtime.returnToTome()}
                >
                  Return to Tome
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Active Screen Router */}
      {screen === 'tome' && <TomeLauncher runtime={runtime} />}
      {screen === 'cutscene' && activeCutscene && (
        <CutscenePlayer runtime={runtime} script={activeCutscene} />
      )}
      {screen === 'world' && <GameHud runtime={runtime} />}
      {screen === 'world' && activeCombat && (
        <CombatOverlay
          encounter={activeCombat}
          party={runtime.party.value}
          combatSpeed={runtime.settings.value.combatSpeed}
          onAction={(action) => runtime.performCombatAction(action)}
          onQuickRepeat={() => runtime.performQuickRepeatRound()}
          onSetSpeed={(combatSpeed) => runtime.updateSettings({ combatSpeed })}
          onOpenChest={(method, actorIdx) => runtime.openCombatLootChest(method, actorIdx)}
          onClose={() => runtime.closeCombat()}
        />
      )}

      {/* Touch Gamepad on Coarse/Touch Devices in World */}
      <TouchGamepad
        visible={screen === 'world'}
        onAction={(action) => runtime.handleInputAction(action)}
        onOpenMenu={() => {
          runtime.activeModal.value = 'settings';
        }}
      />

      {/* Dev World Inspector Drawer */}
      {inspectorOpen && <DevInspector runtime={runtime} />}

      {/* Native <dialog> Modals */}
      <Modals runtime={runtime} />
    </div>
  );
}
