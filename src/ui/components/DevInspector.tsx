import { useEffect, useRef, useState } from 'preact/hooks';
import type { GameRuntime } from '../../engine/game-runtime';
import {
  BOOK_IDS,
  LIGHTING_PROFILES,
  type AtlasFrame,
  type BookId,
  type ExtractedEnemyRecord,
  type Facing,
  type LightingProfile,
  type MonsterAnimationState,
} from '../../engine/types';
import { resolveRelativeAssetUrl } from '../../engine/world-loader';
import { computeIdleFrame } from '../../renderer';

export interface DevInspectorProps {
  runtime: GameRuntime;
}

interface LoadedSpriteAtlas {
  readonly image: HTMLImageElement;
  readonly frames: readonly AtlasFrame[];
}

function triggerJsonDownload(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function DevInspector({ runtime }: DevInspectorProps) {
  const manifest = runtime.manifest.value;
  const activeBook = runtime.activeBook.value;
  const currentMapId = runtime.mapId.value;
  const pose = runtime.pose.value;
  const settings = runtime.settings.value;
  const party = runtime.party.value;
  const enemies = runtime.enemies.value;
  const cell = runtime.currentCell.value;

  // Teleporter form state
  const [tpBook, setTpBook] = useState<BookId>(activeBook);
  const [tpMapId, setTpMapId] = useState<string>(currentMapId);
  const [tpX, setTpX] = useState<string>(String(pose.x));
  const [tpY, setTpY] = useState<string>(String(pose.y));
  const [tpFacing, setTpFacing] = useState<string>(String(pose.facing));
  const [tpError, setTpError] = useState<string | null>(null);
  const xInputRef = useRef<HTMLInputElement | null>(null);
  const yInputRef = useRef<HTMLInputElement | null>(null);

  // Sync teleporter fields ONLY when the active runtime book/map/pose actually changes after mount
  const runtimeKey = `${activeBook}|${currentMapId}|${pose.x}|${pose.y}|${pose.facing}`;
  const prevRuntimeKeyRef = useRef<string>(runtimeKey);
  useEffect(() => {
    if (prevRuntimeKeyRef.current === runtimeKey) return;
    prevRuntimeKeyRef.current = runtimeKey;
    setTpBook(activeBook);
    setTpMapId(currentMapId);
    setTpX(String(pose.x));
    setTpY(String(pose.y));
    setTpFacing(String(pose.facing));
  }, [runtimeKey, activeBook, currentMapId, pose.x, pose.y, pose.facing]);

  const bookMaps = manifest ? manifest.books[tpBook].maps : [];

  const handleTpBookChange = (nextBook: BookId) => {
    setTpBook(nextBook);
    const nextMaps = manifest ? manifest.books[nextBook].maps : [];
    if (nextMaps.length > 0) {
      setTpMapId(nextMaps[0]!.id);
    }
  };

  // Atlas preview state
  const atlasEntries = manifest ? Object.entries(manifest.books[activeBook].atlases) : [];
  const [selectedAtlas, setSelectedAtlas] = useState<string>(atlasEntries[0]?.[0] ?? '');
  useEffect(() => {
    const entries = manifest ? Object.entries(manifest.books[activeBook].atlases) : [];
    if (entries.length > 0 && !entries.some(([k]) => k === selectedAtlas)) {
      setSelectedAtlas(entries[0]![0]);
    }
  }, [activeBook, manifest]);

  const activeAtlasRef = atlasEntries.find(([k]) => k === selectedAtlas)?.[1] ?? atlasEntries[0]?.[1];

  // 10-frame monster previewer state
  const [selectedEnemyIdx, setSelectedEnemyIdx] = useState<string>('0');
  const [animState, setAnimState] = useState<MonsterAnimationState>('idle');
  const [frameIndex, setFrameIndex] = useState<number>(0);
  const monsterCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const spriteCacheRef = useRef<Map<string, LoadedSpriteAtlas>>(new Map());

  const selectedEnemy: ExtractedEnemyRecord | null =
    enemies[Number.parseInt(selectedEnemyIdx, 10)] ?? enemies[0] ?? null;

  // Animate monster preview canvas
  useEffect(() => {
    if (!selectedEnemy || !manifest) return;
    let cancelled = false;
    const sourceBook: 'book2' | 'book3' = activeBook === 'book3' ? 'book3' : 'book2';
    const atlasKey =
      selectedEnemy.spriteCategory === 3 ? 'cat3_monsters_wide' : 'cat2_monsters_narrow';
    const cacheKey = `${sourceBook}:${atlasKey}`;
    const atlasRef = manifest.books[sourceBook].atlases[atlasKey];

    const loadSpriteAtlas = async (): Promise<LoadedSpriteAtlas | null> => {
      const cached = spriteCacheRef.current.get(cacheKey);
      if (cached) return cached;
      if (!atlasRef) return null;

      const framesRes = await fetch(resolveRelativeAssetUrl(atlasRef.framesPath));
      if (!framesRes.ok) return null;
      const framesJson = (await framesRes.json()) as { frames?: AtlasFrame[] };
      const frames = Array.isArray(framesJson.frames) ? framesJson.frames : [];

      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Failed to load monster atlas image'));
        el.src = resolveRelativeAssetUrl(atlasRef.imagePath);
      });
      const entry: LoadedSpriteAtlas = { image: img, frames };
      spriteCacheRef.current.set(cacheKey, entry);
      return entry;
    };

    let atlasData: LoadedSpriteAtlas | null = null;
    void loadSpriteAtlas()
      .then((loaded) => {
        if (!cancelled) {
          atlasData = loaded;
        }
      })
      .catch(() => undefined);

    const startTime = performance.now();
    let raf = 0;

    const renderFrame = (now: number) => {
      if (cancelled) return;
      const elapsedSec = (now - startTime) / 1000;
      let nextFrame = 0;
      if (animState === 'idle') {
        nextFrame = computeIdleFrame(selectedEnemy.idleMode, elapsedSec, 6, 6);
      } else if (animState === 'attack') {
        nextFrame = 6 + (Math.floor(elapsedSec * 6) % 3);
      } else {
        nextFrame = 9;
      }

      setFrameIndex((prev) => (prev === nextFrame ? prev : nextFrame));

      const canvas = monsterCanvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.clearRect(0, 0, canvas.width, canvas.height);
          // Subtle checkerboard backdrop so 0x80 50% translucency is clearly visible
          ctx.fillStyle = '#120e09';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.fillStyle = '#1e170f';
          for (let gy = 0; gy < canvas.height; gy += 16) {
            for (let gx = (gy / 16) % 2 === 0 ? 0 : 16; gx < canvas.width; gx += 32) {
              ctx.fillRect(gx, gy, 16, 16);
            }
          }

          if (atlasData && atlasData.frames.length > 0) {
            const absIdx =
              (selectedEnemy.startFrameOffset + nextFrame) % atlasData.frames.length;
            const frame = atlasData.frames[absIdx] ?? atlasData.frames[0];
            if (frame) {
              ctx.save();
              ctx.imageSmoothingEnabled = false;
              ctx.globalAlpha = selectedEnemy.translucent ? 0.5 : 1.0;
              const scale = Math.min(
                (canvas.width - 12) / Math.max(1, frame.w),
                (canvas.height - 12) / Math.max(1, frame.h),
              );
              const dw = Math.round(frame.w * scale);
              const dh = Math.round(frame.h * scale);
              const dx = Math.round((canvas.width - dw) / 2);
              const dy = Math.round((canvas.height - dh) / 2);
              ctx.drawImage(
                atlasData.image,
                frame.x,
                frame.y,
                frame.w,
                frame.h,
                dx,
                dy,
                dw,
                dh,
              );
              ctx.restore();
            }
          }
        }
      }

      raf = requestAnimationFrame(renderFrame);
    };

    raf = requestAnimationFrame(renderFrame);
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
    };
  }, [selectedEnemy, animState, activeBook, manifest]);

  // Audio auditioner state
  const cmfList = manifest?.audio.cmf ?? [];
  const sfxList = manifest?.audio.sfx ?? [];
  const [selectedCmf, setSelectedCmf] = useState<string>('');
  const [selectedSfx, setSelectedSfx] = useState<string>('');
  const [sfxDistance, setSfxDistance] = useState<string>('1');
  const [sfxPan, setSfxPan] = useState<string>('0');
  const [audioStatus, setAudioStatus] = useState<string>('Ready');

  useEffect(() => {
    if (cmfList.length > 0 && !selectedCmf) setSelectedCmf(cmfList[0]!.id);
    if (sfxList.length > 0 && !selectedSfx) setSelectedSfx(sfxList[0]!.id);
  }, [cmfList, sfxList, selectedCmf, selectedSfx]);

  // Save JSON textarea state — only refresh when actual game state changes (never on unrelated animation ticks)
  const saveStateKey = `${activeBook}|${currentMapId}|${pose.x}|${pose.y}|${pose.facing}|${runtime.torchLit.value}|${JSON.stringify(settings)}|${JSON.stringify(runtime.worldProgress.value)}`;
  const [saveJsonText, setSaveJsonText] = useState<string>(() =>
    JSON.stringify(runtime.buildSaveSnapshot(), null, 2),
  );
  const [saveJsonError, setSaveJsonError] = useState<string | null>(null);
  const [jsonDirty, setJsonDirty] = useState<boolean>(false);
  const saveFileRef = useRef<HTMLInputElement | null>(null);
  const prevSaveStateKeyRef = useRef<string>(saveStateKey);

  useEffect(() => {
    if (prevSaveStateKeyRef.current === saveStateKey) return;
    prevSaveStateKeyRef.current = saveStateKey;
    if (!jsonDirty) {
      setSaveJsonText(JSON.stringify(runtime.buildSaveSnapshot(), null, 2));
    }
  }, [saveStateKey, jsonDirty, runtime]);

  const handleTeleport = async (event: Event) => {
    event.preventDefault();
    setTpError(null);
    const rawX = (xInputRef.current?.value ?? tpX).trim();
    const rawY = (yInputRef.current?.value ?? tpY).trim();
    if (!/^-?\d+$/.test(rawX) || !/^-?\d+$/.test(rawY)) {
      setTpError('Coordinates must be valid integers.');
      return;
    }
    const x = Number.parseInt(rawX, 10);
    const y = Number.parseInt(rawY, 10);
    const facing = Number(tpFacing) as Facing;
    const err = await runtime.teleport(tpBook, tpMapId, x, y, facing);
    if (err) {
      setTpError(err);
    }
  };

  const handleApplyJson = async () => {
    setSaveJsonError(null);
    try {
      const validated = runtime.saveManager.importJson(saveJsonText);
      await runtime.applySaveData(validated);
      setJsonDirty(false);
    } catch (err) {
      setSaveJsonError(err instanceof Error ? err.message : 'Invalid Save JSON');
    }
  };

  const handleImportJsonFile = async (event: Event) => {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    setSaveJsonError(null);
    try {
      const text = await file.text();
      setSaveJsonText(text);
      setJsonDirty(true);
      const validated = runtime.saveManager.importJson(text);
      await runtime.applySaveData(validated);
      setJsonDirty(false);
    } catch (err) {
      setSaveJsonError(err instanceof Error ? err.message : 'Invalid Save JSON file');
    }
  };

  return (
    <aside
      class="dev-inspector"
      role="region"
      aria-label="Dev World Inspector"
      data-testid="dev-inspector"
    >
      <header class="inspector-header">
        <h2>Dev World Inspector</h2>
        <button
          type="button"
          class="yt-btn"
          data-testid="inspector-close-btn"
          onClick={() => {
            runtime.inspectorOpen.value = false;
          }}
        >
          Close
        </button>
      </header>

      {/* 1. Cross-Book Teleporter */}
      <section class="inspector-section" aria-label="Map Teleporter">
        <h3>Teleporter</h3>
        <form noValidate onSubmit={(e) => void handleTeleport(e)}>
          <div class="inspector-grid-2">
            <label>
              Book
              <select
                class="yt-select"
                style={{ width: '100%' }}
                data-testid="inspector-book-select"
                value={tpBook}
                onChange={(e) =>
                  handleTpBookChange((e.currentTarget as HTMLSelectElement).value as BookId)
                }
              >
                {BOOK_IDS.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Map
              <select
                class="yt-select"
                style={{ width: '100%' }}
                data-testid="inspector-map-select"
                value={tpMapId}
                onChange={(e) => setTpMapId((e.currentTarget as HTMLSelectElement).value)}
              >
                {bookMaps.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.id} ({m.width}×{m.height})
                  </option>
                ))}
              </select>
            </label>
            <label>
              X
              <input
                ref={xInputRef}
                type="text"
                inputMode="numeric"
                class="yt-input"
                style={{ width: '100%' }}
                data-testid="inspector-x-input"
                value={tpX}
                onInput={(e) => setTpX((e.currentTarget as HTMLInputElement).value)}
              />
            </label>
            <label>
              Y
              <input
                ref={yInputRef}
                type="text"
                inputMode="numeric"
                class="yt-input"
                style={{ width: '100%' }}
                data-testid="inspector-y-input"
                value={tpY}
                onInput={(e) => setTpY((e.currentTarget as HTMLInputElement).value)}
              />
            </label>
          </div>
          <div class="inspector-row" style={{ marginTop: '0.45rem' }}>
            <label style={{ flex: 1 }}>
              Facing
              <select
                class="yt-select"
                style={{ width: '100%' }}
                data-testid="inspector-facing-select"
                value={tpFacing}
                onChange={(e) => setTpFacing((e.currentTarget as HTMLSelectElement).value)}
              >
                <option value="0">0 — North</option>
                <option value="1">1 — East</option>
                <option value="2">2 — South</option>
                <option value="3">3 — West</option>
              </select>
            </label>
            <button
              type="submit"
              class="yt-btn yt-btn-primary"
              data-testid="inspector-teleport-btn"
              style={{ alignSelf: 'flex-end' }}
            >
              Teleport
            </button>
          </div>
          {tpError && (
            <div
              class="yt-alert"
              role="alert"
              data-testid="inspector-teleport-error"
              style={{ marginTop: '0.45rem' }}
            >
              {tpError}
            </div>
          )}
        </form>
      </section>

      {/* 2. Cell Flags & Block Telemetry */}
      <section class="inspector-section" aria-label="Cell Flags">
        <h3>Cell &amp; Block Telemetry</h3>
        <div
          class="inspector-cell-flags"
          data-testid="inspector-cell-flags"
          data-cell-kind={cell?.kind ?? 'void'}
          data-cell-passable={String(cell?.passable ?? false)}
          data-cell-raw-flags={`0x${((cell?.rawFlags ?? 0) >>> 0).toString(16).padStart(8, '0')}`}
        >
          {`Kind: ${cell?.kind ?? 'void'} | Passable: ${String(cell?.passable ?? false)} | Water: ${String(cell?.water ?? false)}\n`}
          {`RawFlags: 0x${((cell?.rawFlags ?? 0) >>> 0).toString(16).padStart(8, '0')} | Chunks: ${runtime.loadedChunks.value}\n`}
          {`Block: ${runtime.currentBlockLabel.value || runtime.areaName.value}`}
        </div>
      </section>

      {/* 3. Live Renderer & Gameplay Toggles */}
      <section class="inspector-section" aria-label="Renderer & Gameplay Toggles">
        <h3>Live Toggles &amp; Effects</h3>
        <label class="yt-setting-row">
          <span>Lighting Profile</span>
          <select
            class="yt-select"
            data-testid="inspector-lighting-select"
            value={runtime.lightingProfile.value}
            onChange={(e) =>
              runtime.setLightingProfile(
                (e.currentTarget as HTMLSelectElement).value as LightingProfile,
              )
            }
          >
            {LIGHTING_PROFILES.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </label>

        <div class="inspector-grid-2">
          <label class="inspector-row">
            <input
              type="checkbox"
              data-testid="inspector-classic-step-toggle"
              checked={settings.classicStep}
              onChange={(e) =>
                runtime.updateSettings({
                  classicStep: (e.currentTarget as HTMLInputElement).checked,
                })
              }
            />
            <span>Classic Step</span>
          </label>
          <label class="inspector-row">
            <input
              type="checkbox"
              data-testid="inspector-crt-toggle"
              checked={settings.crtScanlines}
              onChange={(e) =>
                runtime.updateSettings({
                  crtScanlines: (e.currentTarget as HTMLInputElement).checked,
                })
              }
            />
            <span>CRT Scanlines</span>
          </label>
          <label class="inspector-row">
            <input
              type="checkbox"
              data-testid="inspector-viewport-toggle"
              checked={settings.viewportMode === 'classic43'}
              onChange={(e) =>
                runtime.updateSettings({
                  viewportMode: (e.currentTarget as HTMLInputElement).checked
                    ? 'classic43'
                    : 'widescreen',
                })
              }
            />
            <span>Classic 4:3</span>
          </label>
          <label class="inspector-row">
            <input
              type="checkbox"
              data-testid="inspector-hud-toggle"
              checked={settings.hudMode === 'classic'}
              onChange={(e) =>
                runtime.updateSettings({
                  hudMode: (e.currentTarget as HTMLInputElement).checked ? 'classic' : 'modern',
                })
              }
            />
            <span>Classic HUD</span>
          </label>
          <label class="inspector-row">
            <input
              type="checkbox"
              data-testid="inspector-torch-toggle"
              checked={runtime.torchLit.value}
              onChange={(e) => runtime.setTorchLit((e.currentTarget as HTMLInputElement).checked)}
            />
            <span>Party Torch</span>
          </label>
          <label class="inspector-row">
            <input
              type="checkbox"
              data-testid="inspector-reverb-toggle"
              checked={runtime.reverbEnabled.value}
              onChange={(e) =>
                runtime.setDungeonReverbOverride((e.currentTarget as HTMLInputElement).checked)
              }
            />
            <span>Cave Reverb</span>
          </label>
          <label class="inspector-row">
            <input
              type="checkbox"
              data-testid="inspector-minecart-toggle"
              checked={party.hasMineCart}
              onChange={(e) =>
                runtime.setHasMineCart((e.currentTarget as HTMLInputElement).checked)
              }
            />
            <span>Mine Cart</span>
          </label>
          <label class="inspector-row">
            <input
              type="checkbox"
              data-testid="inspector-mining-tools-toggle"
              checked={party.hasMiningTools}
              onChange={(e) =>
                runtime.setHasMiningTools((e.currentTarget as HTMLInputElement).checked)
              }
            />
            <span>Mining Tools</span>
          </label>
        </div>

        <div class="inspector-row">
          <button
            type="button"
            class="yt-btn"
            data-testid="inspector-spell-light-btn"
            onClick={() => runtime.spawnDemoSpellLight()}
          >
            Spell Light
          </button>
          <button
            type="button"
            class="yt-btn"
            data-testid="inspector-projectile-btn"
            onClick={() => runtime.spawnDemoProjectile()}
          >
            Fireball
          </button>
          <button
            type="button"
            class="yt-btn"
            data-testid="inspector-rest-autosave-btn"
            onClick={() => void runtime.triggerAutosave('rest')}
          >
            Rest Autosave
          </button>
        </div>
      </section>

      {/* 4. VGA Texture Atlas Preview */}
      <section class="inspector-section" aria-label="VGA Texture Preview">
        <h3>VGA Texture Atlas</h3>
        <select
          class="yt-select"
          data-testid="inspector-atlas-select"
          value={selectedAtlas}
          onChange={(e) => setSelectedAtlas((e.currentTarget as HTMLSelectElement).value)}
        >
          {atlasEntries.map(([key]) => (
            <option key={key} value={key}>
              {key}
            </option>
          ))}
        </select>
        {activeAtlasRef && (
          <img
            class="inspector-preview-img"
            data-testid="inspector-texture-preview"
            src={resolveRelativeAssetUrl(activeAtlasRef.imagePath)}
            alt={`VGA texture atlas ${selectedAtlas}`}
          />
        )}
      </section>

      {/* 5. 10-Frame Monster Previewer */}
      <section
        class="inspector-section"
        data-testid="inspector-monster-preview"
        aria-label="Monster Animation Preview"
      >
        <h3>10-Frame Monster Preview</h3>
        <select
          class="yt-select"
          data-testid="inspector-monster-select"
          value={selectedEnemyIdx}
          onChange={(e) => setSelectedEnemyIdx((e.currentTarget as HTMLSelectElement).value)}
        >
          {enemies.map((enemy, idx) => (
            <option key={`${enemy.index}-${enemy.name}`} value={String(idx)}>
              #{enemy.index} {enemy.name}
              {enemy.translucent ? ' (0x80 Translucent)' : ''}
            </option>
          ))}
        </select>

        <div class="inspector-row" style={{ alignItems: 'flex-start' }}>
          <canvas
            ref={monsterCanvasRef}
            width={128}
            height={128}
            class="inspector-monster-canvas"
            data-testid="inspector-monster-canvas"
            data-anim-state={animState}
            data-frame-index={String(
              animState === 'pain'
                ? 9
                : animState === 'attack'
                  ? Math.max(6, Math.min(8, frameIndex))
                  : frameIndex,
            )}
            data-translucent={String(Boolean(selectedEnemy?.translucent))}
            data-idle-mode={selectedEnemy?.idleMode ?? 'static'}
          />
          {selectedEnemy && (
            <div style={{ flex: 1, fontSize: '0.75rem', color: 'var(--yt-text-muted)' }}>
              <div>
                <strong>{selectedEnemy.name}</strong>
              </div>
              <div>
                HP: {selectedEnemy.health} • DMG: {selectedEnemy.damage}
              </div>
              <div>
                Gold: {selectedEnemy.gold} • XP: {selectedEnemy.experience}
              </div>
              <div>
                Ore: {selectedEnemy.ore} • Nuore: {selectedEnemy.nuore}
              </div>
              <div>
                Idle: {selectedEnemy.idleMode} • Alpha:{' '}
                {selectedEnemy.translucent ? '50% (0x80)' : '100%'}
              </div>
            </div>
          )}
        </div>

        <div class="inspector-row">
          <button
            type="button"
            class="yt-btn"
            data-testid="inspector-anim-idle"
            aria-pressed={animState === 'idle' ? 'true' : 'false'}
            onClick={() => {
              setAnimState('idle');
              setFrameIndex(0);
            }}
          >
            Idle (0–5)
          </button>
          <button
            type="button"
            class="yt-btn"
            data-testid="inspector-anim-attack"
            aria-pressed={animState === 'attack' ? 'true' : 'false'}
            onClick={() => {
              setAnimState('attack');
              setFrameIndex(6);
            }}
          >
            Attack (6–8)
          </button>
          <button
            type="button"
            class="yt-btn"
            data-testid="inspector-anim-pain"
            aria-pressed={animState === 'pain' ? 'true' : 'false'}
            onClick={() => {
              setAnimState('pain');
              setFrameIndex(9);
            }}
          >
            Pain (9)
          </button>
        </div>
      </section>

      {/* 6. .CMF & .VOC Audio Auditioner */}
      <section
        class="inspector-section"
        data-testid="inspector-audio"
        aria-label="OPL2 and SFX Auditioner"
      >
        <h3>OPL2 .CMF &amp; .VOC Auditioner</h3>
        <div class="inspector-row">
          <select
            class="yt-select"
            style={{ flex: 1 }}
            data-testid="inspector-cmf-select"
            value={selectedCmf}
            onChange={(e) => setSelectedCmf((e.currentTarget as HTMLSelectElement).value)}
          >
            {cmfList.map((track) => (
              <option key={track.id} value={track.id}>
                {track.id} ({track.mood ?? 'misc'})
              </option>
            ))}
          </select>
          <button
            type="button"
            class="yt-btn"
            data-testid="inspector-cmf-play"
            onClick={() => {
              if (!selectedCmf) return;
              setAudioStatus(`Playing CMF: ${selectedCmf}`);
              void runtime.playCmfTrack(selectedCmf);
            }}
          >
            Play
          </button>
          <button
            type="button"
            class="yt-btn"
            data-testid="inspector-cmf-stop"
            onClick={() => {
              runtime.stopCmf();
              setAudioStatus('Stopped CMF playback');
            }}
          >
            Stop
          </button>
        </div>

        <div class="inspector-row">
          <select
            class="yt-select"
            style={{ flex: 1 }}
            data-testid="inspector-sfx-select"
            value={selectedSfx}
            onChange={(e) => setSelectedSfx((e.currentTarget as HTMLSelectElement).value)}
          >
            {sfxList.map((clip) => (
              <option key={clip.id} value={clip.id}>
                {clip.id} ({clip.durationMs}ms)
              </option>
            ))}
          </select>
          <button
            type="button"
            class="yt-btn"
            data-testid="inspector-sfx-play"
            onClick={() => {
              if (!selectedSfx) return;
              const dist = Number.parseFloat(sfxDistance);
              const pan = Number.parseFloat(sfxPan);
              runtime.playSfx(selectedSfx, {
                distance: Number.isFinite(dist) ? dist : 1,
                pan: Number.isFinite(pan) ? pan : 0,
              });
              setAudioStatus(`Triggered SFX: ${selectedSfx}`);
            }}
          >
            Play SFX
          </button>
        </div>

        <div class="inspector-grid-2">
          <label>
            Distance
            <input
              type="number"
              step="0.5"
              class="yt-input"
              style={{ width: '100%' }}
              data-testid="inspector-sfx-distance"
              value={sfxDistance}
              onInput={(e) => setSfxDistance((e.currentTarget as HTMLInputElement).value)}
            />
          </label>
          <label>
            Stereo Pan (-1..1)
            <input
              type="number"
              step="0.1"
              min="-1"
              max="1"
              class="yt-input"
              style={{ width: '100%' }}
              data-testid="inspector-sfx-pan"
              value={sfxPan}
              onInput={(e) => setSfxPan((e.currentTarget as HTMLInputElement).value)}
            />
          </label>
        </div>

        <div data-testid="inspector-audio-status" style={{ color: 'var(--yt-text-muted)' }}>
          {audioStatus} (Track: {runtime.musicTrack.value || 'none'} | SFX:{' '}
          {runtime.sfxLast.value || 'none'})
        </div>
      </section>

      {/* 7. Live Save JSON Panel */}
      <section class="inspector-section" aria-label="Save JSON Inspector">
        <h3>Save JSON</h3>
        <textarea
          class="yt-textarea"
          rows={6}
          data-testid="inspector-save-json"
          aria-label="Live Save JSON"
          value={saveJsonText}
          onInput={(e) => {
            setSaveJsonText((e.currentTarget as HTMLTextAreaElement).value);
            setJsonDirty(true);
          }}
        />
        {saveJsonError && (
          <div class="yt-alert" role="alert">
            {saveJsonError}
          </div>
        )}
        <div class="inspector-row">
          <button
            type="button"
            class="yt-btn"
            data-testid="inspector-save-export"
            onClick={() =>
              triggerJsonDownload(
                `yendor-${activeBook}-save.json`,
                JSON.stringify(runtime.buildSaveSnapshot(), null, 2),
              )
            }
          >
            Export JSON
          </button>
          <button
            type="button"
            class="yt-btn"
            onClick={() => saveFileRef.current?.click()}
          >
            Import File
          </button>
          <input
            ref={saveFileRef}
            type="file"
            accept=".json,application/json"
            class="sr-only-file-input"
            data-testid="inspector-save-import-input"
            aria-label="Import Save JSON in Inspector"
            onChange={(e) => void handleImportJsonFile(e)}
          />
          <button
            type="button"
            class="yt-btn yt-btn-primary"
            data-testid="inspector-save-apply"
            onClick={() => void handleApplyJson()}
          >
            Apply JSON
          </button>
        </div>
      </section>
    </aside>
  );
}
