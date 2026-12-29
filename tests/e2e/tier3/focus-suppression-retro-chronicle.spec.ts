import { expect, test } from '@playwright/test';
import type { Facing, PartyChronicle } from '../../../src/engine/types';
import {
  assertViewportAspectRatio,
  attachErrorCollectors,
  closeSettingsDialog,
  findCellNeighborInAssetMap,
  findPassableCorridorInAssetMap,
  gotoApp,
  launchBookFromTome,
  openDevInspector,
  openSettingsDialog,
  readViewportTelemetry,
  setInspectorToggle,
  teleportViaInspector,
  waitForTomeReady,
} from '../helpers/app';
import { pressStep, pressTurn } from '../helpers/input';
import {
  captureJsonDownload,
  clearBrowserStorage,
  createValidChronicleFixture,
  uploadJsonFile,
} from '../helpers/storage';
import {
  assertCanvasChanged,
  assertCanvasNonBlank,
  assertCanvasStable,
  captureCanvasPng,
  measureScanlineContrast,
  waitForAnimationFrames,
  type CropRegion,
} from '../helpers/webgl';

const DRAWER_SAFE_CROP: CropRegion = {
  xRatio: 0.12,
  yRatio: 0.22,
  wRatio: 0.44,
  hRatio: 0.52,
};

const FACING_DELTAS: Readonly<Record<Facing, { readonly dx: number; readonly dy: number }>> = {
  0: { dx: 0, dy: -1 },
  1: { dx: 1, dy: 0 },
  2: { dx: 0, dy: 1 },
  3: { dx: -1, dy: 0 },
};

test.describe('Tier 3 — Input Focus Suppression, Retro 90s Combo & PartyChronicle Carryover', () => {
  test('T3-19: typing gameplay hotkeys inside DevInspector inputs keeps grid pose and WebGL2 canvas stationary while Escape closes cleanly', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);

    await gotoApp(page);
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');

    // Position on a calm indoor town cell with torch off so the scene is completely stationary
    const townSpot = await findCellNeighborInAssetMap(page, 'book1', 'book1:town', 'passable');
    expect(townSpot, 'Expected a passable cell in book1:town').not.toBeNull();
    await teleportViaInspector(page, {
      book: 'book1',
      mapId: 'book1:town',
      x: townSpot!.standX,
      y: townSpot!.standY,
      facing: townSpot!.facing,
    });
    await setInspectorToggle(page, 'torch', false);

    await openDevInspector(page);
    await waitForAnimationFrames(page, 2);

    const basePose = await readViewportTelemetry(page);
    const basePng = await captureCanvasPng(page);
    assertCanvasNonBlank(basePng, { region: DRAWER_SAFE_CROP });

    // 1. Focus numeric Teleport X input and type hero-selection digits (1-4) -> must stay suppressed
    const xInput = page.getByTestId('inspector-x-input');
    await xInput.click();
    await xInput.fill('');
    await page.keyboard.type('1234');
    await expect(xInput).toHaveValue('1234');

    const afterNumericTelemetry = await readViewportTelemetry(page);
    expect(afterNumericTelemetry.activeHero).toBe(basePose.activeHero);
    expect(afterNumericTelemetry.poseX).toBe(basePose.poseX);
    expect(afterNumericTelemetry.poseY).toBe(basePose.poseY);

    // 2. Focus DevInspector Save JSON textarea and type all movement/overlay/inspector hotkeys
    const jsonTextarea = page.getByTestId('inspector-save-json');
    await jsonTextarea.click();
    await jsonTextarea.fill('');
    const hotkeyPayload = 'wasdqe1mji`';
    await page.keyboard.type(hotkeyPayload);
    await expect(jsonTextarea).toHaveValue(hotkeyPayload);

    await waitForAnimationFrames(page, 2);
    const afterTypeTelemetry = await readViewportTelemetry(page);
    expect(afterTypeTelemetry.poseX).toBe(basePose.poseX);
    expect(afterTypeTelemetry.poseY).toBe(basePose.poseY);
    expect(afterTypeTelemetry.poseFacing).toBe(basePose.poseFacing);
    expect(afterTypeTelemetry.activeHero).toBe(basePose.activeHero);

    // Inspector must still be open (` suppressed) and I/M/J overlays must not have opened
    await expect(page.getByTestId('dev-inspector')).toBeVisible();
    await expect(page.getByTestId('overlay-inventory')).toBeHidden();
    await expect(page.getByTestId('overlay-map')).toBeHidden();
    await expect(page.getByTestId('overlay-journal')).toBeHidden();

    const afterTypePng = await captureCanvasPng(page);
    assertCanvasStable(basePng, afterTypePng, {
      region: DRAWER_SAFE_CROP,
      maxDiffRatio: 0.02,
    });

    // 3. Escape must remain unsuppressed and close DevInspector cleanly
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('dev-inspector')).toBeHidden();

    errors.assertClean();
  });

  test('T3-20: typing gameplay hotkeys inside Save Name dialog keeps canvas stationary, persists exact slot name, and restores controls on close', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);

    await gotoApp(page);
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');

    const townSpot = await findCellNeighborInAssetMap(page, 'book1', 'book1:town', 'passable');
    expect(townSpot, 'Expected a passable cell in book1:town').not.toBeNull();
    await teleportViaInspector(page, {
      book: 'book1',
      mapId: 'book1:town',
      x: townSpot!.standX,
      y: townSpot!.standY,
      facing: townSpot!.facing,
    });
    await setInspectorToggle(page, 'torch', false);

    const basePose = await readViewportTelemetry(page);
    const basePng = await captureCanvasPng(page);
    assertCanvasNonBlank(basePng);

    // Open Save dialog and type movement/hero/overlay letters into save-name-input
    await page.getByTestId('hud-saves-btn').click();
    const saveDialog = page.getByTestId('save-dialog');
    await expect(saveDialog).toBeVisible();

    const saveNameInput = page.getByTestId('save-name-input');
    await saveNameInput.click();
    await saveNameInput.fill('');
    await page.keyboard.type('Wasd Qe 1234 Mine');
    await expect(saveNameInput).toHaveValue('Wasd Qe 1234 Mine');

    // Pose, hero selection, and world overlays must be completely unaffected
    const midModalTelemetry = await readViewportTelemetry(page);
    expect(midModalTelemetry.poseX).toBe(basePose.poseX);
    expect(midModalTelemetry.poseY).toBe(basePose.poseY);
    expect(midModalTelemetry.poseFacing).toBe(basePose.poseFacing);
    expect(midModalTelemetry.activeHero).toBe(basePose.activeHero);
    await expect(page.getByTestId('overlay-map')).toBeHidden();
    await expect(page.getByTestId('overlay-inventory')).toBeHidden();
    await expect(page.getByTestId('overlay-journal')).toBeHidden();

    // Save slot with exact typed name
    await page.getByTestId('save-create-btn').click();
    const createdSlot = page
      .getByTestId('save-slot-list')
      .getByTestId('save-slot-item')
      .filter({ hasText: 'Wasd Qe 1234 Mine' });
    await expect(createdSlot).toBeVisible();

    // Close modal -> canvas must still match baseline stationary frame
    await page.getByTestId('save-dialog-close').click();
    await expect(saveDialog).toBeHidden();
    await waitForAnimationFrames(page, 2);

    const afterClosePng = await captureCanvasPng(page);
    assertCanvasStable(basePng, afterClosePng, { maxDiffRatio: 0.02 });

    // Confirm keyboard movement resumes immediately once the dialog closes
    await pressTurn(page, 'right');
    const afterTurnPose = await readViewportTelemetry(page);
    expect(afterTurnPose.poseFacing).toBe((basePose.poseFacing + 1) % 4);
    const afterTurnPng = await captureCanvasPng(page);
    assertCanvasChanged(afterClosePng, afterTurnPng, { minDiffRatio: 0.02 });

    errors.assertClean();
  });

  test('T3-21: combining Classic 90s Step (0ms), Classic 4:3, CRT scanlines, and Classic HUD works together and restores Modern Widescreen cleanly', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);

    await gotoApp(page);
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');

    const corridor = await findPassableCorridorInAssetMap(page, 'book1', 'book1:world', 3);
    expect(corridor, 'Expected a 3-cell passable corridor in book1:world').not.toBeNull();
    await teleportViaInspector(page, {
      book: 'book1',
      mapId: 'book1:world',
      x: corridor!.startX,
      y: corridor!.startY,
      facing: corridor!.facing,
    });

    const modernPng = await captureCanvasPng(page);
    assertCanvasNonBlank(modernPng);

    // Enable all 4 retro 1990s flags simultaneously via Settings dialog
    await openSettingsDialog(page);
    await page.getByTestId('setting-viewport-mode').selectOption('classic43');
    await page.getByTestId('setting-hud-mode').selectOption('classic');
    await page.getByTestId('setting-crt').setChecked(true);
    await page.getByTestId('setting-classic-step').setChecked(true);
    await closeSettingsDialog(page);
    await waitForAnimationFrames(page, 3);

    const retroTelemetry = await readViewportTelemetry(page);
    expect(retroTelemetry.viewportMode).toBe('classic43');
    expect(retroTelemetry.hudMode).toBe('classic');
    expect(retroTelemetry.crt).toBe(true);
    expect(retroTelemetry.classicStep).toBe(true);

    await assertViewportAspectRatio(page, 'classic43');
    const retroPng = await captureCanvasPng(page);
    assertCanvasNonBlank(retroPng);

    const scanlines = measureScanlineContrast(retroPng);
    expect(
      scanlines.rowPairDeltaMean,
      `Expected CRT scanlines to introduce measurable row luminance contrast (got ${scanlines.rowPairDeltaMean.toFixed(3)})`,
    ).toBeGreaterThan(0);

    // Verify 0ms instant snap movement on W and E with zero tween wait (settleMs: 0)
    const stepDelta = FACING_DELTAS[corridor!.facing];
    await pressStep(page, 'forward', { settleMs: 0 });
    const afterInstantStep = await readViewportTelemetry(page);
    expect(afterInstantStep.poseX).toBe(corridor!.startX + stepDelta.dx);
    expect(afterInstantStep.poseY).toBe(corridor!.startY + stepDelta.dy);
    const afterStepPng = await captureCanvasPng(page);
    assertCanvasNonBlank(afterStepPng);
    assertCanvasChanged(retroPng, afterStepPng, { minDiffRatio: 0.015 });

    await pressTurn(page, 'right', { settleMs: 0 });
    const afterInstantTurn = await readViewportTelemetry(page);
    expect(afterInstantTurn.poseFacing).toBe((corridor!.facing + 1) % 4);
    const afterTurnPng = await captureCanvasPng(page);
    assertCanvasChanged(afterStepPng, afterTurnPng, { minDiffRatio: 0.02 });

    // Restore all 4 flags back to Modern Widescreen + smooth step
    await openSettingsDialog(page);
    await page.getByTestId('setting-viewport-mode').selectOption('widescreen');
    await page.getByTestId('setting-hud-mode').selectOption('modern');
    await page.getByTestId('setting-crt').setChecked(false);
    await page.getByTestId('setting-classic-step').setChecked(false);
    await closeSettingsDialog(page);
    await waitForAnimationFrames(page, 3);

    const restoredTelemetry = await readViewportTelemetry(page);
    expect(restoredTelemetry.viewportMode).toBe('widescreen');
    expect(restoredTelemetry.hudMode).toBe('modern');
    expect(restoredTelemetry.crt).toBe(false);
    expect(restoredTelemetry.classicStep).toBe(false);

    await assertViewportAspectRatio(page, 'widescreen');
    const restoredPng = await captureCanvasPng(page);
    assertCanvasNonBlank(restoredPng);

    errors.assertClean();
  });

  test('T3-22: PartyChronicle JSON export/import survives storage wipe & reload and binds carryover party when launching Chapter 2', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);

    await gotoApp(page);
    await waitForTomeReady(page);

    const fixtureChronicle = createValidChronicleFixture({
      id: 'chronicle-t3-22-wardens',
      partyName: 'Wardens of Saccate',
      completedBook: 'book1',
      deeds: ['Recovered the Orb of Zamora', 'Slain the Mine Wyrm of Yendor'],
    });

    // Open Chronicles dialog on TomeLauncher and import valid Book I Chronicle JSON
    await page.getByTestId('open-chronicles-btn').click();
    const chroniclesDialog = page.getByTestId('chronicles-dialog');
    await expect(chroniclesDialog).toBeVisible();
    await expect(page.getByTestId('chronicle-empty-state')).toBeVisible();

    await uploadJsonFile(
      page,
      page.getByTestId('chronicle-import-input'),
      fixtureChronicle,
      'wardens-of-saccate.chronicle.json',
    );
    await expect(page.getByTestId('chronicle-error')).toBeHidden();

    const chronicleItem = page
      .getByTestId('chronicle-list')
      .locator('[data-testid="chronicle-item"][data-completed-book="book1"]')
      .filter({ hasText: 'Wardens of Saccate' });
    await expect(chronicleItem).toBeVisible();

    // Verify veteran heroes and deeds render on the TomeLauncher Chronicle card
    await expect(chronicleItem).toContainText('Aldric');
    await expect(chronicleItem).toContainText('Lyra');
    await expect(chronicleItem).toContainText('Kael');
    await expect(chronicleItem).toContainText('Seraphina');
    await expect(chronicleItem).toContainText('Recovered the Orb of Zamora');

    // Export Chronicle to JSON and verify payload integrity
    const downloaded = await captureJsonDownload(page, async () => {
      await chronicleItem.getByTestId('chronicle-export-btn').click();
    });
    const exportedChronicle = downloaded.parsed as PartyChronicle;
    expect(exportedChronicle.schemaVersion).toBe(1);
    expect(exportedChronicle.partyName).toBe('Wardens of Saccate');
    expect(exportedChronicle.completedBook).toBe('book1');
    expect(exportedChronicle.heroes).toHaveLength(4);
    expect(exportedChronicle.deeds).toContain('Recovered the Orb of Zamora');

    await page.getByTestId('chronicles-dialog-close').click();
    await expect(chroniclesDialog).toBeHidden();

    // Clear IndexedDB + reload, then re-import the exported Chronicle JSON
    await clearBrowserStorage(page);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForTomeReady(page);

    await page.getByTestId('open-chronicles-btn').click();
    await expect(chroniclesDialog).toBeVisible();
    await expect(page.getByTestId('chronicle-empty-state')).toBeVisible();

    await uploadJsonFile(
      page,
      page.getByTestId('chronicle-import-input'),
      downloaded.rawText,
      downloaded.filename,
    );
    await expect(page.getByTestId('chronicle-error')).toBeHidden();

    const reimportedItem = page
      .getByTestId('chronicle-list')
      .locator('[data-testid="chronicle-item"][data-completed-book="book1"]')
      .filter({ hasText: 'Wardens of Saccate' });
    await expect(reimportedItem).toBeVisible();
    await expect(reimportedItem).toContainText('Slain the Mine Wyrm of Yendor');

    // Select the Chronicle for cross-book carryover and launch Chapter 2
    await reimportedItem.getByTestId('chronicle-select-btn').click();
    await page.getByTestId('chronicles-dialog-close').click();
    await expect(chroniclesDialog).toBeHidden();

    await launchBookFromTome(page, 'book2');
    const ch2Telemetry = await readViewportTelemetry(page);
    expect(ch2Telemetry.book).toBe('book2');
    expect(ch2Telemetry.mapId).toBe('book2:world');

    // Confirm 4-hero party HUD carries the veteran heroes into Chapter 2
    const hudParty = page.getByTestId('hud-party');
    await expect(hudParty).toBeVisible();
    await expect(page.getByTestId('hud-hero-0')).toContainText('Aldric');
    await expect(page.getByTestId('hud-hero-1')).toContainText('Lyra');
    await expect(page.getByTestId('hud-hero-2')).toContainText('Kael');
    await expect(page.getByTestId('hud-hero-3')).toContainText('Seraphina');

    const ch2Png = await captureCanvasPng(page);
    assertCanvasNonBlank(ch2Png);

    errors.assertClean();
  });
});
