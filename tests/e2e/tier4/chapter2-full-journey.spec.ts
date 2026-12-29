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
  readHudPose,
  readViewportTelemetry,
  teleportViaInspector,
  waitForTomeReady,
  waitForWorldReady,
} from '../helpers/app';
import {
  assertAudioHealthy,
  assertCrossfadeOrTrackSwitch,
  assertOpl2SynthActive,
  assertSfxTriggered,
  installWebAudioSpy,
  markAudioCheckpoint,
} from '../helpers/audio';
import { pressStep, pressTurn } from '../helpers/input';
import {
  captureJsonDownload,
  clearBrowserStorage,
  uploadJsonFile,
} from '../helpers/storage';
import {
  assertCanvasChanged,
  assertCanvasNonBlank,
  captureCanvasPng,
  FULL_CANVAS_CROP,
  waitForAnimationFrames,
} from '../helpers/webgl';

test.describe('Tier 4 — T4-02: Chapter 2 Full Journey', () => {
  test('T4-02: Ch.2 144x800 exploration -> 10-frame monster billboards -> OPL2/SFX audition -> JSON Export/Wipe/Import', async ({
    page,
  }) => {
    test.setTimeout(60_000);

    const errors = attachErrorCollectors(page);
    await installWebAudioSpy(page);

    // 1. Boot TomeLauncher and confirm Chapter 2 144x800 manifest entry
    await gotoApp(page);
    await waitForTomeReady(page);

    const manifest = await fetchAssetManifest(page);
    const ch2Map = manifest.books.book2.maps[0];
    expect(ch2Map).toBeDefined();
    if (ch2Map) {
      expect([ch2Map.width, ch2Map.height].sort((a, b) => a - b)).toEqual([144, 800]);
    }

    // 2. Launch Chapter 2 into live 3D world
    await launchBookFromTome(page, 'book2');
    const initialTel = await readViewportTelemetry(page);
    expect(initialTel.book).toBe('book2');
    expect(initialTel.mapId).toBe('book2:world');
    await expect(page.getByTestId('hud-area-name')).not.toHaveText('');
    await assertOpl2SynthActive(page);

    const ch2Corridor = await findPassableCorridorInAssetMap(page, 'book2', 'book2:world', 3);
    expect(ch2Corridor).not.toBeNull();
    if (!ch2Corridor) {
      throw new Error('Expected a 3-cell passable corridor in book2:world');
    }

    await teleportViaInspector(page, {
      book: 'book2',
      mapId: 'book2:world',
      x: ch2Corridor.startX,
      y: ch2Corridor.startY,
      facing: ch2Corridor.facing,
    });

    const beforeMovePng = await captureCanvasPng(page);
    assertCanvasNonBlank(beforeMovePng);

    // Explore Chapter 2 corridor via keyboard step and turn
    await pressStep(page, 'forward');
    const steppedPose = await readHudPose(page);
    const expectedStep = ch2Corridor.cells[1];
    expect(expectedStep).toBeDefined();
    if (expectedStep) {
      expect(steppedPose.x).toBe(expectedStep.x);
      expect(steppedPose.y).toBe(expectedStep.y);
    }
    const steppedPng = await captureCanvasPng(page);
    assertCanvasChanged(beforeMovePng, steppedPng, { minDiffRatio: 0.02 });

    await pressTurn(page, 'right');
    const turnedPose = await readHudPose(page);
    expect(turnedPose.facingIndex).toBe((ch2Corridor.facing + 1) % 4);
    const turnedPng = await captureCanvasPng(page);
    assertCanvasChanged(steppedPng, turnedPng, { minDiffRatio: 0.02 });

    // 3. Open DevInspector to audit 10-frame monster billboard animations & Ch.2 audio
    await openDevInspector(page);

    const cellFlags = page.getByTestId('inspector-cell-flags');
    await expect(cellFlags).toBeVisible();
    await expect(cellFlags).toHaveAttribute('data-cell-passable', 'true');

    // Audit 10-frame monster billboard states: idle -> attack -> pain
    const monsterSection = page.getByTestId('inspector-monster-preview');
    await expect(monsterSection).toBeVisible();
    const monsterCanvas = page.getByTestId('inspector-monster-canvas');
    await expect(monsterCanvas).toBeVisible();

    await page.getByTestId('inspector-anim-idle').click();
    await expect(monsterCanvas).toHaveAttribute('data-anim-state', 'idle');
    await waitForAnimationFrames(page, 2);
    const idlePng = await captureCanvasPng(page, '[data-testid="inspector-monster-canvas"]');
    assertCanvasNonBlank(idlePng, { region: FULL_CANVAS_CROP, minStdDev: 1.5, minNonBgRatio: 0.02 });

    await page.getByTestId('inspector-anim-attack').click();
    await expect(monsterCanvas).toHaveAttribute('data-anim-state', 'attack');
    await waitForAnimationFrames(page, 2);
    const attackFrameIdx = Number.parseInt(
      (await monsterCanvas.getAttribute('data-frame-index')) ?? '-1',
      10,
    );
    expect(attackFrameIdx).toBeGreaterThanOrEqual(6);
    expect(attackFrameIdx).toBeLessThanOrEqual(8);
    const attackPng = await captureCanvasPng(page, '[data-testid="inspector-monster-canvas"]');
    assertCanvasNonBlank(attackPng, { region: FULL_CANVAS_CROP, minStdDev: 1.5, minNonBgRatio: 0.02 });

    await page.getByTestId('inspector-anim-pain').click();
    await expect(monsterCanvas).toHaveAttribute('data-anim-state', 'pain');
    await waitForAnimationFrames(page, 2);
    const painFrameIdx = Number.parseInt(
      (await monsterCanvas.getAttribute('data-frame-index')) ?? '-1',
      10,
    );
    expect(painFrameIdx).toBe(9);
    const painPng = await captureCanvasPng(page, '[data-testid="inspector-monster-canvas"]');
    assertCanvasNonBlank(painPng, { region: FULL_CANVAS_CROP, minStdDev: 1.5, minNonBgRatio: 0.02 });

    // Audition Chapter 2 .CMF OPL2 music track and .VOC -> .WAV SFX
    const cmfSelect = page.getByTestId('inspector-cmf-select');
    const cmfOptions = await cmfSelect.evaluate((el) =>
      el instanceof HTMLSelectElement ? Array.from(el.options).map((o) => o.value) : [],
    );
    expect(cmfOptions.length).toBeGreaterThan(0);
    const ch2Track = cmfOptions.find((v) => v.includes('book2')) ?? cmfOptions[0];
    if (ch2Track) {
      await cmfSelect.selectOption(ch2Track);
    }
    const cmfCp = await markAudioCheckpoint(page);
    await page.getByTestId('inspector-cmf-play').click();
    await assertCrossfadeOrTrackSwitch(page, cmfCp);

    const sfxSelect = page.getByTestId('inspector-sfx-select');
    const sfxOptions = await sfxSelect.evaluate((el) =>
      el instanceof HTMLSelectElement ? Array.from(el.options).map((o) => o.value) : [],
    );
    expect(sfxOptions.length).toBeGreaterThan(0);
    const ch2Sfx = sfxOptions.find((v) => v.includes('book2')) ?? sfxOptions[0];
    if (ch2Sfx) {
      await sfxSelect.selectOption(ch2Sfx);
    }
    const sfxCp = await markAudioCheckpoint(page);
    await page.getByTestId('inspector-sfx-play').click();
    await assertSfxTriggered(page, sfxCp, 1);
    await expect(page.getByTestId('inspector-audio-status')).not.toHaveText('');
    await assertAudioHealthy(page);

    await closeDevInspector(page);

    // 4. Save Chapter 2 slot & Export JSON backup
    const preExportPose = await readHudPose(page);
    await page.getByTestId('hud-saves-btn').click();
    const saveDialog = page.getByTestId('save-dialog');
    await expect(saveDialog).toBeVisible();

    await page.getByTestId('save-name-input').fill('Chapter 2 Expedition');
    await page.getByTestId('save-create-btn').click();

    const slotRow = page
      .getByTestId('save-slot-item')
      .filter({ hasText: 'Chapter 2 Expedition' })
      .first();
    await expect(slotRow).toBeVisible();

    const exported = await captureJsonDownload(page, async () => {
      await slotRow.getByTestId('save-export-btn').click();
    });

    expect(exported.filename.toLowerCase()).toContain('.json');
    const saveObj = exported.parsed as GameSaveData;
    expect(saveObj.schemaVersion).toBe(1);
    expect(saveObj.book).toBe('book2');
    expect(saveObj.mapId).toBe('book2:world');
    expect(saveObj.pose.x).toBe(preExportPose.x);
    expect(saveObj.pose.y).toBe(preExportPose.y);
    expect(saveObj.pose.facing).toBe(preExportPose.facingIndex);
    expect(saveObj.party.heroes.length).toBe(4);

    // 5. Wipe all browser storage, reload cleanly, and re-import JSON backup
    await clearBrowserStorage(page);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForTomeReady(page);
    await expect(page.getByTestId('tome-continue')).toBeDisabled();

    // Import directly via TomeLauncher JSON import input
    await uploadJsonFile(
      page,
      page.getByTestId('tome-import-json-input'),
      exported.rawText,
      'chapter2-backup.json',
    );

    // Wait for either direct load into world or slot creation in Saves dialog
    await expect
      .poll(
        async () => {
          const screen = await page.getByTestId('app-shell').getAttribute('data-screen');
          if (screen === 'world') return 'world';
          const continueEnabled = await page.getByTestId('tome-continue').isEnabled();
          return continueEnabled ? 'imported-slot' : 'pending';
        },
        { timeout: 10_000, message: 'Expected Chapter 2 JSON import to load world or populate save slot' },
      )
      .not.toBe('pending');

    const currentScreen = await page.getByTestId('app-shell').getAttribute('data-screen');
    if (currentScreen !== 'world') {
      await page.getByTestId('tome-continue').click();
    }

    await waitForWorldReady(page);
    const restoredTel = await readViewportTelemetry(page);
    expect(restoredTel.book).toBe('book2');
    expect(restoredTel.mapId).toBe('book2:world');
    expect(restoredTel.poseX).toBe(preExportPose.x);
    expect(restoredTel.poseY).toBe(preExportPose.y);
    expect(restoredTel.poseFacing).toBe(preExportPose.facingIndex);

    const restoredPng = await captureCanvasPng(page);
    assertCanvasNonBlank(restoredPng);
    errors.assertClean();
  });
});
