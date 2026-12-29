import { createHash } from 'node:crypto';
import { expect, type Page, type Request, type Response } from '@playwright/test';
import type {
  AppScreen,
  AssetManifest,
  BookId,
  CellKind,
  Facing,
  FacingLabel,
  HudMode,
  LightingProfile,
  MusicMood,
  ViewportMode,
} from '../../../src/engine/types';
import { waitForAnimationFrames } from './webgl';

export interface ErrorCollectorOptions {
  readonly ignoreConsoleErrors?: readonly (string | RegExp)[];
  readonly ignoreFailedRequestUrls?: readonly (string | RegExp)[];
  readonly allowConsoleErrors?: boolean;
  readonly allowFailedRequests?: boolean;
}

export interface CollectedErrors {
  readonly pageErrors: string[];
  readonly consoleErrors: string[];
  readonly failedAssetRequests: string[];
  assertClean(opts?: { allowConsoleErrors?: boolean; allowFailedRequests?: boolean }): void;
  clear(): void;
  dispose(): void;
}

export interface ViewportTelemetry {
  readonly screen: AppScreen;
  readonly viewportMode: ViewportMode;
  readonly crt: boolean;
  readonly hudMode: HudMode;
  readonly lightingProfile: LightingProfile;
  readonly book: BookId;
  readonly mapId: string;
  readonly poseX: number;
  readonly poseY: number;
  readonly poseFacing: Facing;
  readonly cameraYaw: number;
  readonly cameraPitch: number;
  readonly classicStep: boolean;
  readonly torchLit: boolean;
  readonly musicMood: MusicMood;
  readonly musicTrack: string;
  readonly sfxLast: string;
  readonly reverbEnabled: boolean;
  readonly loadedChunks: number;
  readonly activeHero: 0 | 1 | 2 | 3;
  readonly onRail: boolean;
  readonly speedMult: number;
  readonly muted: boolean;
  readonly headBob: boolean;
  readonly entityCount: number;
}

export interface HudPoseReadout {
  readonly x: number;
  readonly y: number;
  readonly facing: FacingLabel;
  readonly facingIndex: Facing;
  readonly book: BookId;
  readonly mapId: string;
  readonly areaName: string;
}

export type InspectorToggleControl =
  | 'torch'
  | 'crt'
  | 'classicStep'
  | 'dungeonReverb'
  | 'reverb'
  | 'minecart'
  | 'miningTools'
  | 'viewport'
  | 'hud'
  | 'headBob';

export interface AssetMapCellInfo {
  readonly x: number;
  readonly y: number;
  readonly kind: CellKind | string;
  readonly passable: boolean;
  readonly water: boolean;
  readonly door: boolean;
  readonly doorLocked: boolean;
  readonly doorOpen: boolean;
  readonly rail: boolean;
  readonly railBroken: boolean;
  readonly vein: boolean;
  readonly nuoreVein: boolean;
  readonly chest: boolean;
  readonly portal: boolean;
  readonly wall: boolean;
  readonly rawFlags: number;
}

export interface CellNeighborMatch {
  readonly standX: number;
  readonly standY: number;
  readonly facing: Facing;
  readonly targetX: number;
  readonly targetY: number;
  readonly standCell: AssetMapCellInfo;
  readonly targetCell: AssetMapCellInfo;
}

export type CellMatchFeature =
  | 'door'
  | 'unlockedDoor'
  | 'lockedDoor'
  | 'rail'
  | 'intactRail'
  | 'brokenRail'
  | 'vein'
  | 'oreVein'
  | 'nuoreVein'
  | 'chest'
  | 'water'
  | 'wall'
  | 'portal'
  | 'passable'
  | 'impassable';

export type AssetCellPredicate =
  | CellKind
  | CellMatchFeature
  | ((cell: AssetMapCellInfo) => boolean);

export interface FindCellNeighborOptions {
  readonly requireClearBack?: boolean;
  readonly avoidPortalStand?: boolean;
  readonly excludeCoords?: readonly { x: number; y: number }[];
}

export interface PassableCorridorMatch {
  readonly startX: number;
  readonly startY: number;
  readonly facing: Facing;
  readonly cells: readonly AssetMapCellInfo[];
}

const FACING_INDEX_TO_LABEL: Readonly<Record<Facing, FacingLabel>> = {
  0: 'N',
  1: 'E',
  2: 'S',
  3: 'W',
};

const FACING_DELTAS: ReadonlyArray<{ readonly facing: Facing; readonly dx: number; readonly dy: number }> = [
  { facing: 0, dx: 0, dy: -1 },
  { facing: 1, dx: 1, dy: 0 },
  { facing: 2, dx: 0, dy: 1 },
  { facing: 3, dx: -1, dy: 0 },
];

function matchesAnyPattern(value: string, patterns?: readonly (string | RegExp)[]): boolean {
  if (!patterns || patterns.length === 0) {
    return false;
  }
  return patterns.some((pat) => (typeof pat === 'string' ? value.includes(pat) : pat.test(value)));
}

/**
 * Attaches listeners for uncaught `pageerror`, `console.error`, HTTP `>= 400` responses,
 * and failed network requests with opt-out filters for negative E2E tests.
 */
export function attachErrorCollectors(
  page: Page,
  opts?: ErrorCollectorOptions,
): CollectedErrors {
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  const failedAssetRequests: string[] = [];

  const onPageError = (err: Error): void => {
    pageErrors.push(err.message || String(err));
  };

  const onConsole = (msg: { type(): string; text(): string }): void => {
    if (msg.type() !== 'error') {
      return;
    }
    const text = msg.text();
    if (!matchesAnyPattern(text, opts?.ignoreConsoleErrors)) {
      consoleErrors.push(text);
    }
  };

  const onResponse = (res: Response): void => {
    if (res.status() < 400) {
      return;
    }
    const url = res.url();
    if (!matchesAnyPattern(url, opts?.ignoreFailedRequestUrls)) {
      failedAssetRequests.push(`${res.status()} ${url}`);
    }
  };

  const onRequestFailed = (req: Request): void => {
    const url = req.url();
    const reason = req.failure()?.errorText ?? 'requestfailed';
    if (!matchesAnyPattern(url, opts?.ignoreFailedRequestUrls)) {
      failedAssetRequests.push(`FAILED(${reason}) ${url}`);
    }
  };

  page.on('pageerror', onPageError);
  page.on('console', onConsole);
  page.on('response', onResponse);
  page.on('requestfailed', onRequestFailed);

  return {
    pageErrors,
    consoleErrors,
    failedAssetRequests,
    assertClean(callOpts?: { allowConsoleErrors?: boolean; allowFailedRequests?: boolean }): void {
      expect(
        pageErrors,
        `Expected zero uncaught pageerror(s), got: ${pageErrors.join(' | ')}`,
      ).toEqual([]);

      const allowConsole = callOpts?.allowConsoleErrors ?? opts?.allowConsoleErrors ?? false;
      if (!allowConsole) {
        expect(
          consoleErrors,
          `Expected zero console.error(s), got: ${consoleErrors.join(' | ')}`,
        ).toEqual([]);
      }

      const allowFailed = callOpts?.allowFailedRequests ?? opts?.allowFailedRequests ?? false;
      if (!allowFailed) {
        expect(
          failedAssetRequests,
          `Expected zero failed HTTP/asset requests, got: ${failedAssetRequests.join(' | ')}`,
        ).toEqual([]);
      }
    },
    clear(): void {
      pageErrors.length = 0;
      consoleErrors.length = 0;
      failedAssetRequests.length = 0;
    },
    dispose(): void {
      page.off('pageerror', onPageError);
      page.off('console', onConsole);
      page.off('response', onResponse);
      page.off('requestfailed', onRequestFailed);
    },
  };
}

/** Navigates to the application root (or optional subpath). */
export async function gotoApp(page: Page, opts?: { path?: string }): Promise<void> {
  await page.goto(opts?.path ?? '/', { waitUntil: 'domcontentloaded' });
}

/** Waits for TomeLauncher (`data-screen="tome"`) and the mounted WebGL2 canvas to be ready. */
export async function waitForTomeReady(page: Page, timeoutMs = 15_000): Promise<void> {
  await expect(page.getByTestId('app-shell')).toHaveAttribute('data-screen', 'tome', {
    timeout: timeoutMs,
  });
  await expect(page.getByTestId('tome-launcher')).toBeVisible({ timeout: timeoutMs });
  await expect(page.locator('#game-canvas')).toHaveAttribute('data-webgl-ready', 'true', {
    timeout: timeoutMs,
  });
  await waitForAnimationFrames(page, 2);
}

/** Waits for the live 3D world screen (`data-screen="world"`) and WebGL2 canvas readiness. */
export async function waitForWorldReady(page: Page, timeoutMs = 15_000): Promise<void> {
  await expect(page.getByTestId('app-shell')).toHaveAttribute('data-screen', 'world', {
    timeout: timeoutMs,
  });
  await expect(page.getByTestId('game-hud')).toBeVisible({ timeout: timeoutMs });
  await expect(page.locator('#game-canvas')).toHaveAttribute('data-webgl-ready', 'true', {
    timeout: timeoutMs,
  });
  await expect
    .poll(
      async () => {
        const attr = await page.getByTestId('world-viewport').getAttribute('data-loaded-chunks');
        return Number.parseInt(attr ?? '0', 10);
      },
      { timeout: timeoutMs, message: 'Expected at least 1 loaded 32x32 chunk on world ready' },
    )
    .toBeGreaterThanOrEqual(1);
  await waitForAnimationFrames(page, 2);
}

/** Launches `book` from TomeLauncher and waits until the live 3D world viewport is ready. */
export async function launchBookFromTome(
  page: Page,
  book: BookId,
  opts?: { skipCutscene?: boolean; timeoutMs?: number },
): Promise<void> {
  const timeoutMs = opts?.timeoutMs ?? 15_000;
  await expect(page.getByTestId(`launch-${book}`)).toBeVisible({ timeout: timeoutMs });
  await page.getByTestId(`launch-${book}`).click();

  if (opts?.skipCutscene) {
    const screen = await page.getByTestId('app-shell').getAttribute('data-screen');
    if (screen === 'cutscene') {
      await page.getByTestId('cutscene-skip-btn').click();
    }
  }

  await waitForWorldReady(page, timeoutMs);
  await expect(page.getByTestId('world-viewport')).toHaveAttribute('data-book', book, {
    timeout: timeoutMs,
  });
  await waitForAnimationFrames(page, 2);
}

/** Returns from the 3D world (or cutscene) back to TomeLauncher (`data-screen="tome"`). */
export async function returnToTomeLauncher(page: Page): Promise<void> {
  const screen = await page.getByTestId('app-shell').getAttribute('data-screen');
  if (screen === 'tome') {
    return;
  }

  if (screen === 'cutscene') {
    const skipBtn = page.getByTestId('cutscene-skip-btn');
    if (await skipBtn.isVisible()) {
      await skipBtn.click();
      await waitForWorldReady(page);
    }
  }

  const inspector = page.getByTestId('dev-inspector');
  if (await inspector.isVisible()) {
    await closeDevInspector(page);
  }

  const returnBtn = page.getByTestId('return-to-tome-btn');
  if (await returnBtn.isVisible()) {
    await returnBtn.click();
  }
  await waitForTomeReady(page);
}

function parseBooleanAttr(val: string | null): boolean {
  return val === 'true';
}

function parseIntAttr(val: string | null, fallback = 0): number {
  const parsed = Number.parseInt(val ?? '', 10);
  return Number.isNaN(parsed) ? fallback : parsed;
}

function parseFloatAttr(val: string | null, fallback = 0): number {
  const parsed = Number.parseFloat(val ?? '');
  return Number.isNaN(parsed) ? fallback : parsed;
}

function parseFacingAttr(val: string | null): Facing {
  const n = parseIntAttr(val, 0);
  if (n === 1 || n === 2 || n === 3) {
    return n;
  }
  return 0;
}

function parseHeroIndexAttr(val: string | null): 0 | 1 | 2 | 3 {
  const n = parseIntAttr(val, 0);
  if (n === 1 || n === 2 || n === 3) {
    return n;
  }
  return 0;
}

/**
 * Reads and parses all canonical read-only `data-*` telemetry attributes from
 * `[data-testid="world-viewport"]` (`TEST_INFRA.md` §3.3) and `data-screen` from `app-shell`.
 */
export async function readViewportTelemetry(page: Page): Promise<ViewportTelemetry> {
  const raw = await page.evaluate(() => {
    const stage = document.querySelector('[data-testid="world-viewport"]');
    const shell = document.querySelector('[data-testid="app-shell"]');
    const get = (name: string): string | null => (stage ? stage.getAttribute(name) : null);
    return {
      screen: shell ? shell.getAttribute('data-screen') : null,
      viewportMode: get('data-viewport-mode'),
      crt: get('data-crt'),
      hudMode: get('data-hud-mode'),
      lightingProfile: get('data-lighting-profile'),
      book: get('data-book'),
      mapId: get('data-map-id'),
      poseX: get('data-pose-x'),
      poseY: get('data-pose-y'),
      poseFacing: get('data-pose-facing'),
      cameraYaw: get('data-camera-yaw'),
      cameraPitch: get('data-camera-pitch'),
      classicStep: get('data-classic-step'),
      torchLit: get('data-torch-lit'),
      musicMood: get('data-music-mood'),
      musicTrack: get('data-music-track'),
      sfxLast: get('data-sfx-last'),
      reverbEnabled: get('data-reverb-enabled'),
      loadedChunks: get('data-loaded-chunks'),
      activeHero: get('data-active-hero'),
      onRail: get('data-on-rail'),
      speedMult: get('data-speed-mult'),
      muted: get('data-muted'),
      headBob: get('data-head-bob'),
      entityCount: get('data-entity-count'),
    };
  });

  const screen: AppScreen =
    raw.screen === 'world' || raw.screen === 'cutscene' ? raw.screen : 'tome';
  const viewportMode: ViewportMode =
    raw.viewportMode === 'classic43' ? 'classic43' : 'widescreen';
  const hudMode: HudMode = raw.hudMode === 'classic' ? 'classic' : 'modern';
  const lightingProfile: LightingProfile =
    raw.lightingProfile === 'town' ||
    raw.lightingProfile === 'mine' ||
    raw.lightingProfile === 'dungeon'
      ? raw.lightingProfile
      : 'outdoor';
  const book: BookId =
    raw.book === 'book2' || raw.book === 'book3' ? raw.book : 'book1';
  const musicMood: MusicMood =
    raw.musicMood === 'town' ||
    raw.musicMood === 'overworld' ||
    raw.musicMood === 'mine' ||
    raw.musicMood === 'combat' ||
    raw.musicMood === 'shop' ||
    raw.musicMood === 'cutscene'
      ? raw.musicMood
      : 'title';

  return {
    screen,
    viewportMode,
    crt: parseBooleanAttr(raw.crt),
    hudMode,
    lightingProfile,
    book,
    mapId: raw.mapId ?? '',
    poseX: parseIntAttr(raw.poseX, 0),
    poseY: parseIntAttr(raw.poseY, 0),
    poseFacing: parseFacingAttr(raw.poseFacing),
    cameraYaw: parseFloatAttr(raw.cameraYaw, 0),
    cameraPitch: parseFloatAttr(raw.cameraPitch, 0),
    classicStep: parseBooleanAttr(raw.classicStep),
    torchLit: parseBooleanAttr(raw.torchLit),
    musicMood,
    musicTrack: raw.musicTrack ?? '',
    sfxLast: raw.sfxLast ?? '',
    reverbEnabled: parseBooleanAttr(raw.reverbEnabled),
    loadedChunks: parseIntAttr(raw.loadedChunks, 0),
    activeHero: parseHeroIndexAttr(raw.activeHero),
    onRail: parseBooleanAttr(raw.onRail),
    speedMult: parseFloatAttr(raw.speedMult, 1.0),
    muted: parseBooleanAttr(raw.muted),
    headBob: parseBooleanAttr(raw.headBob),
    entityCount: parseIntAttr(raw.entityCount, 0),
  };
}

/** Reads the current grid pose and area readout from viewport telemetry and visible HUD. */
export async function readHudPose(page: Page): Promise<HudPoseReadout> {
  const telemetry = await readViewportTelemetry(page);
  const areaEl = page.getByTestId('hud-area-name');
  const areaName = (await areaEl.isVisible()) ? ((await areaEl.textContent()) ?? '').trim() : '';

  return {
    x: telemetry.poseX,
    y: telemetry.poseY,
    facing: FACING_INDEX_TO_LABEL[telemetry.poseFacing],
    facingIndex: telemetry.poseFacing,
    book: telemetry.book,
    mapId: telemetry.mapId,
    areaName,
  };
}

/** Opens the `DevInspector` drawer if it is not already visible. */
export async function openDevInspector(page: Page): Promise<void> {
  const drawer = page.getByTestId('dev-inspector');
  if (await drawer.isVisible()) {
    return;
  }

  const hudBtn = page.getByTestId('hud-inspector-btn');
  if (await hudBtn.isVisible()) {
    await hudBtn.click();
  } else {
    await page.keyboard.press('Backquote');
  }

  await expect(drawer).toBeVisible({ timeout: 5_000 });
}

/** Closes the `DevInspector` drawer if it is visible. */
export async function closeDevInspector(page: Page): Promise<void> {
  const drawer = page.getByTestId('dev-inspector');
  if (!(await drawer.isVisible())) {
    return;
  }

  const closeBtn = page.getByTestId('inspector-close-btn');
  if (await closeBtn.isVisible()) {
    await closeBtn.click();
  } else {
    await page.keyboard.press('Escape');
  }

  await expect(drawer).toBeHidden({ timeout: 5_000 });
}

/**
 * Teleports to target book/map/coordinates/facing through the `DevInspector` drawer UI.
 * Closes the drawer afterward unless it was already open or `keepOpen: true` is passed.
 */
export async function teleportViaInspector(
  page: Page,
  target: {
    book?: BookId;
    mapId?: string;
    x: number;
    y: number;
    facing?: Facing;
    keepOpen?: boolean;
    expectError?: boolean;
  },
): Promise<void> {
  const drawer = page.getByTestId('dev-inspector');
  const wasOpen = await drawer.isVisible();
  if (!wasOpen) {
    await openDevInspector(page);
  }

  if (target.book) {
    await page.getByTestId('inspector-book-select').selectOption(target.book);
  }

  if (target.mapId) {
    const mapSelect = page.getByTestId('inspector-map-select');
    await expect
      .poll(
        async () =>
          mapSelect.evaluate((el, id) => {
            if (!(el instanceof HTMLSelectElement)) return false;
            return Array.from(el.options).some((opt) => opt.value === id);
          }, target.mapId),
        { timeout: 5_000, message: `Expected map option "${target.mapId}" in inspector-map-select` },
      )
      .toBe(true);
    await mapSelect.selectOption(target.mapId);
  }

  await page.getByTestId('inspector-x-input').fill(String(target.x));
  await page.getByTestId('inspector-y-input').fill(String(target.y));

  if (target.facing !== undefined) {
    await page.getByTestId('inspector-facing-select').selectOption(String(target.facing));
  }

  await page.getByTestId('inspector-teleport-btn').click();

  if (target.expectError) {
    await expect(page.getByTestId('inspector-teleport-error')).toBeVisible({ timeout: 5_000 });
  } else {
    const stage = page.getByTestId('world-viewport');
    if (target.book) {
      await expect(stage).toHaveAttribute('data-book', target.book, { timeout: 10_000 });
    }
    if (target.mapId) {
      await expect(stage).toHaveAttribute('data-map-id', target.mapId, { timeout: 10_000 });
    }
    await expect(stage).toHaveAttribute('data-pose-x', String(target.x), { timeout: 10_000 });
    await expect(stage).toHaveAttribute('data-pose-y', String(target.y), { timeout: 10_000 });
    if (target.facing !== undefined) {
      await expect(stage).toHaveAttribute('data-pose-facing', String(target.facing), {
        timeout: 10_000,
      });
    }
  }

  if (!wasOpen && !target.keepOpen) {
    await closeDevInspector(page);
  }
  await waitForAnimationFrames(page, 2);
}

/** Switches the active lighting profile through `DevInspector`. */
export async function setInspectorLighting(
  page: Page,
  profile: LightingProfile,
): Promise<void> {
  const drawer = page.getByTestId('dev-inspector');
  const wasOpen = await drawer.isVisible();
  if (!wasOpen) {
    await openDevInspector(page);
  }

  await page.getByTestId('inspector-lighting-select').selectOption(profile);
  await expect(page.getByTestId('world-viewport')).toHaveAttribute(
    'data-lighting-profile',
    profile,
    { timeout: 5_000 },
  );

  if (!wasOpen) {
    await closeDevInspector(page);
  }
  await waitForAnimationFrames(page, 2);
}

async function setCheckboxOrToggleButton(
  page: Page,
  testId: string,
  enabled: boolean,
): Promise<void> {
  const locator = page.getByTestId(testId);
  await expect(locator).toBeVisible({ timeout: 5_000 });
  const isCheckbox = await locator.evaluate(
    (el) => el instanceof HTMLInputElement && el.type === 'checkbox',
  );
  if (isCheckbox) {
    await locator.setChecked(enabled);
    return;
  }

  const pressedAttr = await locator.getAttribute('aria-pressed');
  const isCurrentlyPressed = pressedAttr === 'true';
  if (isCurrentlyPressed !== enabled) {
    await locator.click();
  }
}

/** Toggles a live renderer/gameplay control via `DevInspector` (or Settings for `headBob`). */
export async function setInspectorToggle(
  page: Page,
  control: InspectorToggleControl,
  enabled: boolean,
): Promise<void> {
  if (control === 'headBob') {
    const dialog = page.getByTestId('settings-dialog');
    const wasOpen = await dialog.isVisible();
    if (!wasOpen) {
      await openSettingsDialog(page);
    }
    await setCheckboxOrToggleButton(page, 'setting-head-bob', enabled);
    if (!wasOpen) {
      await closeSettingsDialog(page);
    }
    await waitForAnimationFrames(page, 2);
    return;
  }

  const testIdMap: Record<Exclude<InspectorToggleControl, 'headBob'>, string> = {
    torch: 'inspector-torch-toggle',
    crt: 'inspector-crt-toggle',
    classicStep: 'inspector-classic-step-toggle',
    dungeonReverb: 'inspector-reverb-toggle',
    reverb: 'inspector-reverb-toggle',
    minecart: 'inspector-minecart-toggle',
    miningTools: 'inspector-mining-tools-toggle',
    viewport: 'inspector-viewport-toggle',
    hud: 'inspector-hud-toggle',
  };

  const drawer = page.getByTestId('dev-inspector');
  const wasOpen = await drawer.isVisible();
  if (!wasOpen) {
    await openDevInspector(page);
  }

  await setCheckboxOrToggleButton(page, testIdMap[control], enabled);

  if (!wasOpen) {
    await closeDevInspector(page);
  }
  await waitForAnimationFrames(page, 2);
}

/** Opens the native `<dialog data-testid="settings-dialog">` from either TomeLauncher or World HUD. */
export async function openSettingsDialog(page: Page): Promise<void> {
  const dialog = page.getByTestId('settings-dialog');
  if (await dialog.isVisible()) {
    return;
  }

  const tomeBtn = page.getByTestId('open-settings-btn');
  if (await tomeBtn.isVisible()) {
    await tomeBtn.click();
  } else {
    await page.getByTestId('hud-settings-btn').click();
  }

  await expect(dialog).toBeVisible({ timeout: 5_000 });
}

/** Closes the native `<dialog data-testid="settings-dialog">` if open. */
export async function closeSettingsDialog(page: Page): Promise<void> {
  const dialog = page.getByTestId('settings-dialog');
  if (!(await dialog.isVisible())) {
    return;
  }

  const closeBtn = page.getByTestId('settings-dialog-close');
  if (await closeBtn.isVisible()) {
    await closeBtn.click();
  } else {
    await page.keyboard.press('Escape');
  }

  await expect(dialog).toBeHidden({ timeout: 5_000 });
}

/** Sets viewport framing mode (`widescreen` | `classic43`) via the Settings dialog UI. */
export async function setViewportModeUI(page: Page, mode: ViewportMode): Promise<void> {
  const dialog = page.getByTestId('settings-dialog');
  const wasOpen = await dialog.isVisible();
  if (!wasOpen) {
    await openSettingsDialog(page);
  }

  await page.getByTestId('setting-viewport-mode').selectOption(mode);
  await expect(page.getByTestId('world-viewport')).toHaveAttribute('data-viewport-mode', mode, {
    timeout: 5_000,
  });

  if (!wasOpen) {
    await closeSettingsDialog(page);
  }
  await waitForAnimationFrames(page, 2);
}

/** Sets HUD mode (`modern` | `classic`) via the Settings dialog UI. */
export async function setHudModeUI(page: Page, mode: HudMode): Promise<void> {
  const dialog = page.getByTestId('settings-dialog');
  const wasOpen = await dialog.isVisible();
  if (!wasOpen) {
    await openSettingsDialog(page);
  }

  await page.getByTestId('setting-hud-mode').selectOption(mode);
  await expect(page.getByTestId('world-viewport')).toHaveAttribute('data-hud-mode', mode, {
    timeout: 5_000,
  });

  if (!wasOpen) {
    await closeSettingsDialog(page);
  }
  await waitForAnimationFrames(page, 2);
}

/** Asserts that `#game-canvas`'s rendered bounding-box aspect ratio matches `expected`. */
export async function assertViewportAspectRatio(
  page: Page,
  expected: ViewportMode,
  tolerance = 0.08,
): Promise<{ width: number; height: number; ratio: number }> {
  const box = await page.locator('#game-canvas').boundingBox();
  expect(box, 'Expected #game-canvas to have a visible bounding box').not.toBeNull();
  const width = box?.width ?? 0;
  const height = box?.height ?? 0;
  expect(width).toBeGreaterThan(0);
  expect(height).toBeGreaterThan(0);

  const ratio = width / height;

  if (expected === 'classic43') {
    const target = 4 / 3;
    expect(
      Math.abs(ratio - target),
      `Expected classic43 aspect ratio ~1.333 ± ${tolerance}, got ${ratio.toFixed(3)} (${width}x${height})`,
    ).toBeLessThanOrEqual(tolerance);
  } else {
    const vp = page.viewportSize();
    const vpRatio = vp && vp.height > 0 ? vp.width / vp.height : 16 / 9;
    if (vpRatio >= 1.5) {
      expect(
        ratio,
        `Expected widescreen canvas ratio > 1.45, got ${ratio.toFixed(3)} (${width}x${height})`,
      ).toBeGreaterThan(1.45);
      expect(
        Math.abs(ratio - vpRatio),
        `Expected widescreen canvas ratio near viewport ${vpRatio.toFixed(3)}, got ${ratio.toFixed(3)}`,
      ).toBeLessThanOrEqual(Math.max(tolerance, 0.2));
    }
  }

  return { width, height, ratio };
}

/** Normalizes a manifest-relative asset path into an absolute `/assets/...` HTTP URL path. */
export function resolveAssetUrl(assetPath: string): string {
  const cleaned = assetPath.replace(/^\.\//, '').replace(/^\/+/, '');
  if (cleaned.startsWith('assets/')) {
    return `/${cleaned}`;
  }
  return `/assets/${cleaned}`;
}

/** Computes lowercase hex SHA-256 digest of a Buffer, Uint8Array, or UTF-8 string. */
export function sha256Hex(data: Buffer | Uint8Array | string): string {
  return createHash('sha256').update(data).digest('hex');
}

/** Fetches and returns `./assets/manifest.json` via Playwright's HTTP request context. */
export async function fetchAssetManifest(page: Page): Promise<AssetManifest> {
  const res = await page.request.get('/assets/manifest.json');
  expect(
    res.ok(),
    `Expected /assets/manifest.json to return HTTP 200, got ${res.status()}`,
  ).toBe(true);
  return (await res.json()) as AssetManifest;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeRawCell(raw: unknown, x: number, y: number): AssetMapCellInfo {
  if (typeof raw === 'number') {
    const u32 = raw >>> 0;
    const playerFlags = (u32 >>> 4) & 0xf;
    const door = (u32 & (1 << 30)) !== 0;
    const portal = (u32 & (1 << 31)) !== 0;
    const passable = playerFlags === 0 && !door;
    const kind: CellKind = door ? 'door' : portal ? 'portal' : passable ? 'grass' : 'wall';
    return {
      x,
      y,
      kind,
      passable,
      water: false,
      door,
      doorLocked: false,
      doorOpen: false,
      rail: false,
      railBroken: false,
      vein: false,
      nuoreVein: false,
      chest: false,
      portal,
      wall: !passable && !door,
      rawFlags: u32,
    };
  }

  if (isRecord(raw)) {
    const kindVal =
      typeof raw['kind'] === 'string'
        ? raw['kind']
        : typeof raw['semanticKind'] === 'string'
          ? raw['semanticKind']
          : 'void';
    const doorObj = isRecord(raw['door']) ? raw['door'] : null;
    const railObj = isRecord(raw['rail']) ? raw['rail'] : null;
    const veinObj = isRecord(raw['vein']) ? raw['vein'] : null;
    const chestObj = isRecord(raw['chest']) ? raw['chest'] : null;
    const portalObj = isRecord(raw['portal']) ? raw['portal'] : null;

    const door = raw['door'] === true || doorObj !== null || kindVal === 'door';
    const doorLocked = Boolean(doorObj?.['locked'] ?? raw['locked'] ?? false);
    const doorOpen = Boolean(doorObj?.['open'] ?? raw['open'] ?? false);
    const railBroken =
      Boolean(railObj?.['broken']) || kindVal === 'rail_broken';
    const rail =
      raw['rail'] === true ||
      railObj !== null ||
      kindVal === 'rail_track' ||
      kindVal === 'rail_broken';
    const nuoreVein =
      veinObj?.['oreType'] === 'nuore' || kindVal === 'nuore_vein';
    const vein =
      raw['vein'] === true ||
      veinObj !== null ||
      kindVal === 'ore_vein' ||
      kindVal === 'nuore_vein';
    const chest = raw['chest'] === true || chestObj !== null || kindVal === 'chest';
    const portal = raw['portal'] === true || portalObj !== null || kindVal === 'portal';
    const water = raw['water'] === true || kindVal === 'water';
    const wall =
      kindVal === 'wall' ||
      kindVal === 'town_wall' ||
      kindVal === 'mine_wall' ||
      kindVal === 'mountain';
    const passable =
      typeof raw['passable'] === 'boolean'
        ? raw['passable']
        : !wall && !water && (!door || doorOpen) && kindVal !== 'void';
    const rawFlags =
      typeof raw['rawFlags'] === 'number'
        ? raw['rawFlags']
        : typeof raw['flags'] === 'number'
          ? raw['flags']
          : 0;

    return {
      x,
      y,
      kind: kindVal,
      passable,
      water,
      door,
      doorLocked,
      doorOpen,
      rail,
      railBroken,
      vein,
      nuoreVein,
      chest,
      portal,
      wall,
      rawFlags,
    };
  }

  return {
    x,
    y,
    kind: 'void',
    passable: false,
    water: false,
    door: false,
    doorLocked: false,
    doorOpen: false,
    rail: false,
    railBroken: false,
    vein: false,
    nuoreVein: false,
    chest: false,
    portal: false,
    wall: false,
    rawFlags: 0,
  };
}

interface ParsedAssetMapGrid {
  readonly width: number;
  readonly height: number;
  getCell(x: number, y: number): AssetMapCellInfo | null;
}

function parseAssetMapGrid(
  json: unknown,
  fallbackWidth: number,
  fallbackHeight: number,
): ParsedAssetMapGrid {
  if (!isRecord(json)) {
    return { width: 0, height: 0, getCell: () => null };
  }

  const width = typeof json['width'] === 'number' ? json['width'] : fallbackWidth;
  const height = typeof json['height'] === 'number' ? json['height'] : fallbackHeight;

  const hasResolvedPortals =
    (Array.isArray(json['portals']) && json['portals'].length > 0) ||
    (Array.isArray(json['teleports']) && json['teleports'].length > 0);
  const overlays = new Map<string, Partial<AssetMapCellInfo>>();
  const mergeOverlayList = (
    listVal: unknown,
    patchFn: (entry: Record<string, unknown>) => Partial<AssetMapCellInfo>,
  ): void => {
    if (!Array.isArray(listVal)) return;
    for (const item of listVal) {
      if (!isRecord(item)) continue;
      const x =
        typeof item['x'] === 'number'
          ? item['x']
          : typeof item['srcX'] === 'number'
            ? item['srcX']
            : -1;
      const y =
        typeof item['y'] === 'number'
          ? item['y']
          : typeof item['srcY'] === 'number'
            ? item['srcY']
            : -1;
      if (x < 0 || y < 0) continue;
      const key = `${x},${y}`;
      const prev = overlays.get(key) ?? {};
      overlays.set(key, { ...prev, ...patchFn(item) });
    }
  };

  mergeOverlayList(json['doors'], (e) => ({
    door: true,
    doorLocked: Boolean(e['locked']),
    doorOpen: Boolean(e['open']),
  }));
  mergeOverlayList(json['chests'], () => ({ chest: true }));
  mergeOverlayList(json['portals'], () => ({ portal: true }));
  mergeOverlayList(json['teleports'], () => ({ portal: true }));
  mergeOverlayList(json['rails'], (e) => ({
    rail: true,
    railBroken: Boolean(e['broken']),
  }));
  mergeOverlayList(json['veins'], (e) => ({
    vein: true,
    nuoreVein: e['oreType'] === 'nuore',
  }));

  const applyOverlay = (cell: AssetMapCellInfo): AssetMapCellInfo => {
    const extra = overlays.get(`${cell.x},${cell.y}`);
    const merged = extra ? { ...cell, ...extra } : cell;
    if (hasResolvedPortals) {
      return { ...merged, portal: Boolean(extra?.portal) };
    }
    return merged;
  };

  const cellsField = json['cells'] ?? json['grid'] ?? json['rawCells'] ?? json['raw'];

  if (Array.isArray(cellsField) && cellsField.length > 0) {
    // 2D grid: cells[y][x]
    if (Array.isArray(cellsField[0])) {
      const grid2d = cellsField as unknown[][];
      return {
        width,
        height,
        getCell(x: number, y: number): AssetMapCellInfo | null {
          if (x < 0 || y < 0 || x >= width || y >= height) return null;
          const row = grid2d[y];
          if (!row) return null;
          return applyOverlay(normalizeRawCell(row[x], x, y));
        },
      };
    }

    // Flat 1D grid: cells[y * width + x]
    const flat = cellsField as unknown[];
    return {
      width,
      height,
      getCell(x: number, y: number): AssetMapCellInfo | null {
        if (x < 0 || y < 0 || x >= width || y >= height) return null;
        return applyOverlay(normalizeRawCell(flat[y * width + x], x, y));
      },
    };
  }

  // Parallel typed arrays (kinds[], passable[], flags[])
  const kindsArr = Array.isArray(json['kinds'])
    ? (json['kinds'] as unknown[])
    : Array.isArray(json['semanticKinds'])
      ? (json['semanticKinds'] as unknown[])
      : null;
  if (kindsArr) {
    const passableArr = Array.isArray(json['passable']) ? (json['passable'] as unknown[]) : null;
    const flagsArr = Array.isArray(json['flags'])
      ? (json['flags'] as unknown[])
      : Array.isArray(json['rawFlags'])
        ? (json['rawFlags'] as unknown[])
        : null;
    return {
      width,
      height,
      getCell(x: number, y: number): AssetMapCellInfo | null {
        if (x < 0 || y < 0 || x >= width || y >= height) return null;
        const idx = y * width + x;
        const kind = typeof kindsArr[idx] === 'string' ? kindsArr[idx] : 'void';
        const passVal = passableArr ? passableArr[idx] : undefined;
        const passable = typeof passVal === 'boolean' ? passVal : passVal === 1;
        const flagVal = flagsArr ? flagsArr[idx] : 0;
        return applyOverlay(
          normalizeRawCell(
            {
              kind,
              passable,
              rawFlags: typeof flagVal === 'number' ? flagVal : 0,
            },
            x,
            y,
          ),
        );
      },
    };
  }

  return { width, height, getCell: () => null };
}

function evalCellPredicate(cell: AssetMapCellInfo, predicate: AssetCellPredicate): boolean {
  if (typeof predicate === 'function') {
    return predicate(cell);
  }
  switch (predicate) {
    case 'door':
      return cell.door || cell.kind === 'door';
    case 'unlockedDoor':
      return (cell.door || cell.kind === 'door') && !cell.doorLocked;
    case 'lockedDoor':
      return (cell.door || cell.kind === 'door') && cell.doorLocked;
    case 'rail':
      return cell.rail || cell.kind === 'rail_track' || cell.kind === 'rail_broken';
    case 'intactRail':
      return (cell.rail && !cell.railBroken) || cell.kind === 'rail_track';
    case 'brokenRail':
      return cell.railBroken || cell.kind === 'rail_broken';
    case 'vein':
      return cell.vein || cell.nuoreVein || cell.kind === 'ore_vein' || cell.kind === 'nuore_vein';
    case 'oreVein':
      return (cell.vein && !cell.nuoreVein) || cell.kind === 'ore_vein';
    case 'nuoreVein':
      return cell.nuoreVein || cell.kind === 'nuore_vein';
    case 'chest':
      return cell.chest || cell.kind === 'chest';
    case 'water':
      return cell.water || cell.kind === 'water';
    case 'wall':
      return (
        cell.wall ||
        cell.kind === 'wall' ||
        cell.kind === 'town_wall' ||
        cell.kind === 'mine_wall' ||
        cell.kind === 'mountain'
      );
    case 'portal':
      return cell.portal;
    case 'passable':
      return cell.passable && !cell.water;
    case 'impassable':
      return !cell.passable;
    default:
      return cell.kind === predicate;
  }
}

async function fetchParsedAssetMap(
  page: Page,
  book: BookId,
  mapId: string,
): Promise<ParsedAssetMapGrid> {
  const manifest = await fetchAssetManifest(page);
  const bookManifest = manifest.books[book];
  const mapEntry = bookManifest.maps.find(
    (m) => m.id === mapId || m.id.endsWith(`:${mapId}`) || m.layer === mapId,
  );

  if (!mapEntry) {
    throw new Error(
      `Map "${mapId}" not found in manifest for book "${book}". Available: ${bookManifest.maps.map((m) => m.id).join(', ')}`,
    );
  }

  const res = await page.request.get(resolveAssetUrl(mapEntry.path));
  expect(
    res.ok(),
    `Expected map asset ${mapEntry.path} to return HTTP 200, got ${res.status()}`,
  ).toBe(true);
  const json: unknown = await res.json();

  if (isRecord(json)) {
    const width = typeof json['width'] === 'number' ? json['width'] : mapEntry.width;
    const height = typeof json['height'] === 'number' ? json['height'] : mapEntry.height;

    // 1. Book I compact binary companion format (`binaryPath` + `binaryLayout` + `kindTable`)
    const binaryPath = typeof json['binaryPath'] === 'string' ? json['binaryPath'] : null;
    const binaryLayout = isRecord(json['binaryLayout']) ? json['binaryLayout'] : null;
    const kindTable = Array.isArray(json['kindTable'])
      ? (json['kindTable'] as unknown[]).map((k) => (typeof k === 'string' ? k : 'void'))
      : null;

    if (binaryPath && binaryLayout && kindTable) {
      const binRes = await page.request.get(resolveAssetUrl(binaryPath));
      expect(
        binRes.ok(),
        `Expected binary map asset ${binaryPath} to return HTTP 200, got ${binRes.status()}`,
      ).toBe(true);
      const binBuf = await binRes.body();
      const rawU32Offset =
        typeof binaryLayout['rawU32Offset'] === 'number' ? binaryLayout['rawU32Offset'] : 0;
      const kindIndexOffset =
        typeof binaryLayout['kindIndexOffset'] === 'number'
          ? binaryLayout['kindIndexOffset']
          : width * height * 4;
      const metaBitsOffset =
        typeof binaryLayout['metaBitsOffset'] === 'number'
          ? binaryLayout['metaBitsOffset']
          : width * height * 5;

      const hasResolvedPortals = Array.isArray(json['portals']) && json['portals'].length > 0;
      const overlays = new Map<string, Partial<AssetMapCellInfo>>();
      const mergeList = (
        listVal: unknown,
        patchFn: (entry: Record<string, unknown>) => Partial<AssetMapCellInfo>,
      ): void => {
        if (!Array.isArray(listVal)) return;
        for (const item of listVal) {
          if (!isRecord(item)) continue;
          const x =
            typeof item['x'] === 'number'
              ? item['x']
              : typeof item['srcX'] === 'number'
                ? item['srcX']
                : -1;
          const y =
            typeof item['y'] === 'number'
              ? item['y']
              : typeof item['srcY'] === 'number'
                ? item['srcY']
                : -1;
          if (x < 0 || y < 0) continue;
          const key = `${x},${y}`;
          overlays.set(key, { ...(overlays.get(key) ?? {}), ...patchFn(item) });
        }
      };

      mergeList(json['doors'], (e) => ({
        door: true,
        doorLocked: Boolean(e['locked']),
        doorOpen: Boolean(e['open']),
      }));
      mergeList(json['portals'], () => ({ portal: true }));
      mergeList(json['rails'], (e) => ({
        rail: true,
        railBroken: Boolean(e['broken']),
      }));
      mergeList(json['veins'], (e) => ({
        vein: true,
        nuoreVein: e['oreType'] === 'nuore',
      }));

      // Also overlay populated chest coordinates from book1 chests.json when available
      const chestsPath = bookManifest.dataPaths['chests'];
      if (typeof chestsPath === 'string' && chestsPath.length > 0) {
        const chestRes = await page.request.get(resolveAssetUrl(chestsPath));
        if (chestRes.ok()) {
          const chestPayload: unknown = await chestRes.json();
          const chestList = Array.isArray(chestPayload)
            ? chestPayload
            : isRecord(chestPayload) && Array.isArray(chestPayload['chests'])
              ? (chestPayload['chests'] as unknown[])
              : [];
          for (const ch of chestList) {
            if (!isRecord(ch)) continue;
            if (ch['empty'] === true) continue;
            const chMapId = typeof ch['mapId'] === 'string' ? ch['mapId'] : '';
            if (chMapId && chMapId !== mapEntry.id) continue;
            const cx = typeof ch['x'] === 'number' ? ch['x'] : -1;
            const cy = typeof ch['y'] === 'number' ? ch['y'] : -1;
            if (cx >= 0 && cy >= 0) {
              const key = `${cx},${cy}`;
              overlays.set(key, { ...(overlays.get(key) ?? {}), chest: true });
            }
          }
        }
      }

      return {
        width,
        height,
        getCell(x: number, y: number): AssetMapCellInfo | null {
          if (x < 0 || y < 0 || x >= width || y >= height) return null;
          const idx = y * width + x;
          const kindIdx = binBuf[kindIndexOffset + idx] ?? 0;
          const kindVal = kindTable[kindIdx] ?? 'void';
          const metaBits = binBuf[metaBitsOffset + idx] ?? 0;
          const rawFlags =
            rawU32Offset + idx * 4 + 4 <= binBuf.byteLength
              ? binBuf.readUInt32LE(rawU32Offset + idx * 4)
              : 0;
          const base = normalizeRawCell(
            {
              kind: kindVal,
              passable: (metaBits & 1) !== 0,
              water: (metaBits & 2) !== 0,
              rawFlags,
            },
            x,
            y,
          );
          const extra = overlays.get(`${x},${y}`);
          const merged = extra ? { ...base, ...extra } : base;
          if (hasResolvedPortals) {
            return { ...merged, portal: Boolean(extra?.portal) };
          }
          return merged;
        },
      };
    }

    // 2. Book II / III binary grid companion format (`gridBinPath` + `worldTables`)
    const gridBinPath = typeof json['gridBinPath'] === 'string' ? json['gridBinPath'] : null;
    if (gridBinPath) {
      const binRes = await page.request.get(resolveAssetUrl(gridBinPath));
      expect(
        binRes.ok(),
        `Expected grid binary asset ${gridBinPath} to return HTTP 200, got ${binRes.status()}`,
      ).toBe(true);
      const binBuf = await binRes.body();

      let cellKinds: Record<string, { wall?: number; floor?: number; ceiling?: number }> = {};
      const wtPath = bookManifest.dataPaths['worldTables'];
      if (typeof wtPath === 'string' && wtPath.length > 0) {
        const wtRes = await page.request.get(resolveAssetUrl(wtPath));
        if (wtRes.ok()) {
          const wtJson: unknown = await wtRes.json();
          if (isRecord(wtJson) && isRecord(wtJson['cellKinds'])) {
            cellKinds = wtJson['cellKinds'] as Record<
              string,
              { wall?: number; floor?: number; ceiling?: number }
            >;
          }
        }
      }

      const overlays = new Map<string, Partial<AssetMapCellInfo>>();
      const specialCells = Array.isArray(json['specialCells'])
        ? (json['specialCells'] as unknown[])
        : [];
      for (const sc of specialCells) {
        if (!isRecord(sc)) continue;
        const sx = typeof sc['x'] === 'number' ? sc['x'] : -1;
        const sy = typeof sc['y'] === 'number' ? sc['y'] : -1;
        if (sx < 0 || sy < 0) continue;
        const flags = typeof sc['flags'] === 'number' ? sc['flags'] : 0;
        if ((flags & 0x8000) !== 0) {
          const key = `${sx},${sy}`;
          overlays.set(key, { ...(overlays.get(key) ?? {}), portal: true });
        }
      }

      return {
        width,
        height,
        getCell(x: number, y: number): AssetMapCellInfo | null {
          if (x < 0 || y < 0 || x >= width || y >= height) return null;
          const idx = y * width + x;
          const byteOff = idx * 4;
          if (byteOff + 4 > binBuf.byteLength) return null;
          const cellKindId = binBuf.readUInt16LE(byteOff);
          const rawFlags = binBuf.readUInt32LE(byteOff);
          const ck = cellKinds[String(cellKindId)];
          const isWall = ck !== undefined ? (ck.wall ?? 0) > 0 : cellKindId >= 2;
          const base = normalizeRawCell(
            {
              kind: isWall ? 'wall' : 'grass',
              passable: !isWall,
              water: false,
              rawFlags,
            },
            x,
            y,
          );
          const extra = overlays.get(`${x},${y}`);
          return extra ? { ...base, ...extra } : base;
        },
      };
    }
  }

  return parseAssetMapGrid(json, mapEntry.width, mapEntry.height);
}

/**
 * Fetches static map JSON from `./assets/manifest.json` and dynamically locates a real
 * passable cell `(standX, standY)` with cardinal `facing` pointing directly at a neighbor
 * matching `predicate`. Keeps Tier 1-4 tests 100% opaque-box and immune to hardcoded coords.
 */
export async function findCellNeighborInAssetMap(
  page: Page,
  book: BookId,
  mapId: string,
  predicate: AssetCellPredicate,
  opts?: FindCellNeighborOptions,
): Promise<CellNeighborMatch | null> {
  const grid = await fetchParsedAssetMap(page, book, mapId);
  const avoidPortalStand = opts?.avoidPortalStand ?? true;
  const requireClearBack = opts?.requireClearBack ?? false;
  const excluded = new Set(
    (opts?.excludeCoords ?? []).map((c) => `${c.x},${c.y}`),
  );

  for (let ty = 1; ty < grid.height - 1; ty += 1) {
    for (let tx = 1; tx < grid.width - 1; tx += 1) {
      if (excluded.has(`${tx},${ty}`)) {
        continue;
      }
      const targetCell = grid.getCell(tx, ty);
      if (!targetCell || !evalCellPredicate(targetCell, predicate)) {
        continue;
      }

      for (const dir of FACING_DELTAS) {
        const sx = tx - dir.dx;
        const sy = ty - dir.dy;
        if (excluded.has(`${sx},${sy}`)) {
          continue;
        }
        const standCell = grid.getCell(sx, sy);
        if (!standCell || !standCell.passable || standCell.water) {
          continue;
        }
        if (avoidPortalStand && standCell.portal) {
          continue;
        }
        if (requireClearBack) {
          const backCell = grid.getCell(sx - dir.dx, sy - dir.dy);
          if (!backCell || !backCell.passable || backCell.water) {
            continue;
          }
        }
        return {
          standX: sx,
          standY: sy,
          facing: dir.facing,
          targetX: tx,
          targetY: ty,
          standCell,
          targetCell,
        };
      }
    }
  }

  return null;
}

/**
 * Dynamically locates a straight passable corridor of `length` contiguous cells
 * (optionally matching a predicate such as `'intactRail'` or crossing a `32x32` chunk seam).
 */
export async function findPassableCorridorInAssetMap(
  page: Page,
  book: BookId,
  mapId: string,
  length: number,
  opts?: {
    predicate?: AssetCellPredicate;
    crossChunkSeam?: boolean;
  },
): Promise<PassableCorridorMatch | null> {
  const grid = await fetchParsedAssetMap(page, book, mapId);
  const minLen = Math.max(2, length);

  for (let y = 1; y < grid.height - 1; y += 1) {
    for (let x = 1; x < grid.width - 1; x += 1) {
      for (const dir of FACING_DELTAS) {
        const cells: AssetMapCellInfo[] = [];
        let ok = true;
        for (let step = 0; step < minLen; step += 1) {
          const cx = x + dir.dx * step;
          const cy = y + dir.dy * step;
          const cell = grid.getCell(cx, cy);
          if (!cell || !cell.passable || cell.water || cell.portal) {
            ok = false;
            break;
          }
          if (opts?.predicate && !evalCellPredicate(cell, opts.predicate)) {
            ok = false;
            break;
          }
          cells.push(cell);
        }
        if (!ok || cells.length < minLen) {
          continue;
        }

        if (opts?.crossChunkSeam) {
          const first = cells[0];
          const last = cells[cells.length - 1];
          if (!first || !last) continue;
          const sameChunk =
            Math.floor(first.x / 32) === Math.floor(last.x / 32) &&
            Math.floor(first.y / 32) === Math.floor(last.y / 32);
          if (sameChunk) continue;
        }

        return {
          startX: x,
          startY: y,
          facing: dir.facing,
          cells,
        };
      }
    }
  }

  return null;
}
