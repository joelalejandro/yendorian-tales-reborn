import { expect, test } from '@playwright/test';
import type { GameSaveData } from '../../../src/engine/types';
import {
  attachErrorCollectors,
  closeDevInspector,
  fetchAssetManifest,
  findPassableCorridorInAssetMap,
  gotoApp,
  launchBookFromTome,
  openDevInspector,
  readViewportTelemetry,
  resolveAssetUrl,
  teleportViaInspector,
  waitForTomeReady,
} from '../helpers/app';
import {
  assertAudioHealthy,
  assertCrossfadeOrTrackSwitch,
  assertOpl2SynthActive,
  assertSfxTriggered,
  installWebAudioSpy,
  markAudioCheckpoint,
} from '../helpers/audio';
import { pressHotkey, pressStep } from '../helpers/input';
import { clearBrowserStorage } from '../helpers/storage';
import {
  assertCanvasChanged,
  assertCanvasNonBlank,
  captureCanvasPng,
  FULL_CANVAS_CROP,
  waitForAnimationFrames,
} from '../helpers/webgl';

test.describe('Tier 1 — Area A13: DevInspector Drawer & Cross-Book Telemetry', () => {
  test.beforeEach(async ({ page }) => {
    await installWebAudioSpy(page);
    await gotoApp(page);
    await clearBrowserStorage(page);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');
  });

  test('T1-13-01: Backquote (`) opens & closes accessible DevInspector drawer', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    const drawer = page.getByTestId('dev-inspector');

    await expect(drawer).toBeHidden();
    await pressHotkey(page, 'Backquote');

    await expect(drawer).toBeVisible();
    await expect(drawer).toHaveAttribute('role', 'region');
    await expect(drawer).toHaveAttribute('aria-label', 'Dev World Inspector');

    // Backquote again closes
    await pressHotkey(page, 'Backquote');
    await expect(drawer).toBeHidden();

    // Reopen and close via Escape
    await pressHotkey(page, 'Backquote');
    await expect(drawer).toBeVisible();
    await pressHotkey(page, 'Escape');
    await expect(drawer).toBeHidden();

    errors.assertClean();
    errors.dispose();
  });

  test('T1-13-02: Cross-book map teleporter switches Book I <-> Ch.2 <-> Tyrants with distinct renders', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);

    const mineSpot = await findPassableCorridorInAssetMap(page, 'book1', 'book1:mine', 2);
    const b2Spot = await findPassableCorridorInAssetMap(page, 'book2', 'book2:world', 2);
    const b3Spot = await findPassableCorridorInAssetMap(page, 'book3', 'book3:world', 2);

    await teleportViaInspector(page, {
      book: 'book1',
      mapId: 'book1:mine',
      x: mineSpot?.startX ?? 16,
      y: mineSpot?.startY ?? 16,
      facing: mineSpot?.facing ?? 0,
    });
    const b1Png = await captureCanvasPng(page);
    assertCanvasNonBlank(b1Png, { minUniqueColors: 6, minStdDev: 1.0 });

    await teleportViaInspector(page, {
      book: 'book2',
      mapId: 'book2:world',
      x: b2Spot?.startX ?? 16,
      y: b2Spot?.startY ?? 16,
      facing: b2Spot?.facing ?? 0,
    });
    const b2Telemetry = await readViewportTelemetry(page);
    expect(b2Telemetry.book).toBe('book2');
    expect(b2Telemetry.mapId).toBe('book2:world');
    const b2Png = await captureCanvasPng(page);
    assertCanvasNonBlank(b2Png, { minUniqueColors: 10 });

    await teleportViaInspector(page, {
      book: 'book3',
      mapId: 'book3:world',
      x: b3Spot?.startX ?? 16,
      y: b3Spot?.startY ?? 16,
      facing: b3Spot?.facing ?? 0,
    });
    const b3Telemetry = await readViewportTelemetry(page);
    expect(b3Telemetry.book).toBe('book3');
    expect(b3Telemetry.mapId).toBe('book3:world');
    const b3Png = await captureCanvasPng(page);
    assertCanvasNonBlank(b3Png, { minUniqueColors: 10 });

    assertCanvasChanged(b1Png, b2Png, { minDiffRatio: 0.05 });
    assertCanvasChanged(b2Png, b3Png, { minDiffRatio: 0.05 });

    errors.assertClean();
    errors.dispose();
  });

  test('T1-13-03: Cell flag & block metadata telemetry readout updates live on movement', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);

    const corridor = await findPassableCorridorInAssetMap(page, 'book2', 'book2:world', 2);
    expect(corridor).not.toBeNull();
    if (!corridor) return;

    await teleportViaInspector(page, {
      book: 'book2',
      mapId: 'book2:world',
      x: corridor.startX,
      y: corridor.startY,
      facing: corridor.facing,
      keepOpen: true,
    });

    const cellFlags = page.getByTestId('inspector-cell-flags');
    await expect(cellFlags).toBeVisible();
    await expect(cellFlags).toHaveAttribute('data-cell-kind', /.+/);
    await expect(cellFlags).toHaveAttribute('data-cell-passable', 'true');
    await expect(cellFlags).toHaveAttribute('data-cell-raw-flags', /.+/);

    const textBefore = ((await cellFlags.textContent()) ?? '').trim();
    expect(textBefore.length).toBeGreaterThan(0);

    await closeDevInspector(page);
    await pressStep(page, 'forward');
    await openDevInspector(page);

    await expect(cellFlags).toHaveAttribute('data-cell-kind', /.+/);
    await expect(cellFlags).toHaveAttribute('data-cell-passable', 'true');
    await closeDevInspector(page);

    errors.assertClean();
    errors.dispose();
  });

  test('T1-13-04: VGA texture atlas inspector previews extracted wall/floor/prop sprites', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await openDevInspector(page);

    const atlasSelect = page.getByTestId('inspector-atlas-select');
    const preview = page.getByTestId('inspector-texture-preview');
    await expect(atlasSelect).toBeVisible();
    await expect(preview).toBeVisible();

    const options = await atlasSelect.evaluate((el) =>
      el instanceof HTMLSelectElement ? Array.from(el.options).map((o) => o.value) : [],
    );
    expect(options.length).toBeGreaterThanOrEqual(2);

    for (const val of options.slice(0, 2)) {
      await atlasSelect.selectOption(val);
      await waitForAnimationFrames(page, 2);

      const loaded = await preview.evaluate((el) => {
        if (el instanceof HTMLImageElement) {
          return el.complete && el.naturalWidth > 0 && el.naturalHeight > 0;
        }
        if (el instanceof HTMLCanvasElement) {
          return el.width > 0 && el.height > 0;
        }
        return false;
      });
      expect(loaded, `Expected texture preview to load cleanly for atlas ${val}`).toBe(true);

      const previewPng = await preview.screenshot({ type: 'png', animations: 'allow' });
      assertCanvasNonBlank(previewPng, { region: FULL_CANVAS_CROP, minUniqueColors: 6 });
    }

    await closeDevInspector(page);
    errors.assertClean();
    errors.dispose();
  });

  test('T1-13-05: 10-frame monster sprite previewer cycles Idle/Attack/Pain & displays decoded stats', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);

    await teleportViaInspector(page, {
      book: 'book2',
      mapId: 'book2:world',
      x: 16,
      y: 16,
      facing: 0,
      keepOpen: true,
    });

    const previewSection = page.getByTestId('inspector-monster-preview');
    const monsterSelect = page.getByTestId('inspector-monster-select');
    const monsterCanvas = page.getByTestId('inspector-monster-canvas');

    await expect(previewSection).toBeVisible();
    const count = await monsterSelect.evaluate((el) =>
      el instanceof HTMLSelectElement ? el.options.length : 0,
    );
    expect(count).toBeGreaterThanOrEqual(61);

    await expect(previewSection).toContainText(/hp|gold|xp|exp/i);

    for (const state of ['idle', 'attack', 'pain'] as const) {
      await page.getByTestId(`inspector-anim-${state}`).click();
      await expect(monsterCanvas).toHaveAttribute('data-anim-state', state);
      await waitForAnimationFrames(page, 2);
      const png = await monsterCanvas.screenshot({ type: 'png', animations: 'allow' });
      assertCanvasNonBlank(png, { region: FULL_CANVAS_CROP, minUniqueColors: 4 });
    }

    await closeDevInspector(page);
    errors.assertClean();
    errors.dispose();
  });

  test('T1-13-06: .CMF & .VOC audio auditioner lists all 45 tracks / 221 clips and plays them', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    const manifest = await fetchAssetManifest(page);
    const firstSfx = manifest.audio.sfx[0];
    expect(manifest.audio.cmf.length, 'Expected at least one CMF track in manifest').toBeGreaterThan(
      0,
    );
    expect(firstSfx, 'Expected at least one WAV SFX clip in manifest').toBeDefined();
    if (!firstSfx) return;

    await openDevInspector(page);

    const currentTrack =
      (await page.getByTestId('world-viewport').getAttribute('data-music-track')) ?? '';
    const targetCmf =
      manifest.audio.cmf.find((t) => t.id !== currentTrack) ?? manifest.audio.cmf[0];
    expect(targetCmf, 'Expected at least one CMF track in manifest').toBeDefined();
    if (!targetCmf) return;

    // Verify HTTP 200 static availability & binary headers (immune to preload/in-memory cache hits)
    const cmfAssetResp = await page.request.get(resolveAssetUrl(targetCmf.path));
    expect(cmfAssetResp.status(), `Expected HTTP 200 for ${targetCmf.path}`).toBe(200);
    expect((await cmfAssetResp.body()).subarray(0, 4).toString('ascii')).toBe('CTMF');

    const sfxAssetResp = await page.request.get(resolveAssetUrl(firstSfx.path));
    expect(sfxAssetResp.status(), `Expected HTTP 200 for ${firstSfx.path}`).toBe(200);
    const sfxAssetBuf = await sfxAssetResp.body();
    expect(sfxAssetBuf.subarray(0, 4).toString('ascii')).toBe('RIFF');
    expect(sfxAssetBuf.subarray(8, 12).toString('ascii')).toBe('WAVE');

    const cmfSelect = page.getByTestId('inspector-cmf-select');
    const sfxSelect = page.getByTestId('inspector-sfx-select');

    const cmfCount = await cmfSelect.evaluate((el) =>
      el instanceof HTMLSelectElement ? el.options.length : 0,
    );
    const sfxCount = await sfxSelect.evaluate((el) =>
      el instanceof HTMLSelectElement ? el.options.length : 0,
    );

    expect(cmfCount).toBe(45);
    expect(sfxCount).toBe(221);

    if (currentTrack === targetCmf.id) {
      await page.getByTestId('inspector-cmf-stop').click();
    }
    const cmfCheckpoint = await markAudioCheckpoint(page);
    await cmfSelect.selectOption(targetCmf.id);
    await page.getByTestId('inspector-cmf-play').click();
    await expect(page.getByTestId('world-viewport')).toHaveAttribute(
      'data-music-track',
      targetCmf.id,
      { timeout: 6_000 },
    );
    await assertOpl2SynthActive(page);
    await assertCrossfadeOrTrackSwitch(page, cmfCheckpoint);

    const sfxCheckpoint = await markAudioCheckpoint(page);
    await sfxSelect.selectOption(firstSfx.id);
    await page.getByTestId('inspector-sfx-play').click();
    await expect(page.getByTestId('world-viewport')).toHaveAttribute('data-sfx-last', firstSfx.id, {
      timeout: 6_000,
    });
    await assertSfxTriggered(page, sfxCheckpoint, 1);

    await expect(page.getByTestId('inspector-audio-status')).toContainText(/\S+/);
    await closeDevInspector(page);
    await assertAudioHealthy(page);

    errors.assertClean();
    errors.dispose();
  });

  test('T1-13-07: Live renderer toggles & Save JSON dump work immediately', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await openDevInspector(page);

    // Lighting profile toggle
    await page.getByTestId('inspector-lighting-select').selectOption('mine');
    await expect(page.getByTestId('world-viewport')).toHaveAttribute(
      'data-lighting-profile',
      'mine',
    );

    // Torch toggle flips state immediately
    const torchBefore = await page.getByTestId('world-viewport').getAttribute('data-torch-lit');
    const expectedTorchAfter = torchBefore === 'true' ? 'false' : 'true';
    await page.getByTestId('inspector-torch-toggle').click();
    await expect(page.getByTestId('world-viewport')).toHaveAttribute(
      'data-torch-lit',
      expectedTorchAfter,
    );

    // Classic step toggle
    const stepToggle = page.getByTestId('inspector-classic-step-toggle');
    await stepToggle.click();
    await expect(page.getByTestId('world-viewport')).toHaveAttribute('data-classic-step', 'true');

    // CRT toggle
    const crtToggle = page.getByTestId('inspector-crt-toggle');
    await crtToggle.click();
    await expect(page.getByTestId('world-viewport')).toHaveAttribute('data-crt', 'true');

    // Viewport toggle (widescreen -> classic43)
    const viewportToggle = page.getByTestId('inspector-viewport-toggle');
    await viewportToggle.click();
    await expect(page.getByTestId('world-viewport')).toHaveAttribute(
      'data-viewport-mode',
      'classic43',
    );

    // Save JSON panel displays valid parseable GameSaveData
    const saveJsonText = await page.getByTestId('inspector-save-json').inputValue();
    const parsed = JSON.parse(saveJsonText) as GameSaveData;
    expect(parsed.schemaVersion).toBe(1);
    expect(parsed.book).toBe('book1');
    expect(parsed.party.heroes).toHaveLength(4);
    expect(parsed.settings.crtScanlines).toBe(true);
    expect(parsed.settings.classicStep).toBe(true);
    expect(parsed.settings.viewportMode).toBe('classic43');

    await closeDevInspector(page);
    errors.assertClean();
    errors.dispose();
  });
});
