import { expect, test } from '@playwright/test';
import type { GameSaveData } from '../../../src/engine/types';
import {
  assertViewportAspectRatio,
  attachErrorCollectors,
  closeDevInspector,
  findCellNeighborInAssetMap,
  findPassableCorridorInAssetMap,
  gotoApp,
  launchBookFromTome,
  openDevInspector,
  readViewportTelemetry,
  setInspectorToggle,
  setViewportModeUI,
  teleportViaInspector,
  waitForTomeReady,
  waitForWorldReady,
} from '../helpers/app';
import { pressInteract } from '../helpers/input';
import {
  captureJsonDownload,
  clearBrowserStorage,
  inspectIndexedDBCounts,
  uploadJsonFile,
} from '../helpers/storage';
import {
  assertCanvasChanged,
  assertCanvasNonBlank,
  captureCanvasPng,
  waitForAnimationFrames,
} from '../helpers/webgl';

test.describe('Tier 3 — Save Persistence, Rolling Autosaves & JSON Export/Import Round-Trip', () => {
  test('T3-08: manual save -> JSON export -> IndexedDB wipe & reload -> JSON import restores exact pose, torch, settings, and world flags', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);

    await gotoApp(page);
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');

    // Find an interactable in Book I Mine (broken rail, vein, or unlocked door) so world progress mutates
    const mineBrokenRail = await findCellNeighborInAssetMap(
      page,
      'book1',
      'book1:mine',
      'brokenRail',
    );
    const mineVein = mineBrokenRail
      ? null
      : await findCellNeighborInAssetMap(page, 'book1', 'book1:mine', 'vein');
    const mineDoor =
      mineBrokenRail || mineVein
        ? null
        : await findCellNeighborInAssetMap(page, 'book1', 'book1:mine', 'unlockedDoor');
    const mineFallback =
      mineBrokenRail || mineVein || mineDoor
        ? null
        : await findPassableCorridorInAssetMap(page, 'book1', 'book1:mine', 2);

    const mineTarget = mineBrokenRail ?? mineVein ?? mineDoor;
    const pose = mineTarget
      ? { x: mineTarget.standX, y: mineTarget.standY, facing: mineTarget.facing }
      : mineFallback
        ? { x: mineFallback.startX, y: mineFallback.startY, facing: mineFallback.facing }
        : null;
    expect(pose, 'Expected a valid Book I Mine target pose').not.toBeNull();

    await teleportViaInspector(page, {
      book: 'book1',
      mapId: 'book1:mine',
      x: pose!.x,
      y: pose!.y,
      facing: pose!.facing,
    });

    await setInspectorToggle(page, 'torch', true);
    await setInspectorToggle(page, 'miningTools', true);
    await setInspectorToggle(page, 'crt', true);
    await setViewportModeUI(page, 'classic43');

    if (mineTarget) {
      await pressInteract(page, 'Space', 200);
    }

    const preSaveTelemetry = await readViewportTelemetry(page);
    expect(preSaveTelemetry.book).toBe('book1');
    expect(preSaveTelemetry.mapId).toBe('book1:mine');
    expect(preSaveTelemetry.poseX).toBe(pose!.x);
    expect(preSaveTelemetry.poseY).toBe(pose!.y);
    expect(preSaveTelemetry.poseFacing).toBe(pose!.facing);
    expect(preSaveTelemetry.torchLit).toBe(true);
    expect(preSaveTelemetry.viewportMode).toBe('classic43');
    expect(preSaveTelemetry.crt).toBe(true);

    // Create manual named save and export it to JSON
    await page.getByTestId('hud-saves-btn').click();
    const saveDialog = page.getByTestId('save-dialog');
    await expect(saveDialog).toBeVisible();

    await page.getByTestId('save-name-input').fill('Mine Roundtrip Expedition');
    await page.getByTestId('save-create-btn').click();

    const slotItem = page
      .getByTestId('save-slot-list')
      .getByTestId('save-slot-item')
      .filter({ hasText: 'Mine Roundtrip Expedition' });
    await expect(slotItem).toBeVisible();

    const exported = await captureJsonDownload(page, async () => {
      await slotItem.getByTestId('save-export-btn').click();
    });
    expect(exported.filename.toLowerCase()).toContain('.json');

    const exportedSave = exported.parsed as GameSaveData;
    expect(exportedSave.schemaVersion).toBe(1);
    expect(exportedSave.book).toBe('book1');
    expect(exportedSave.mapId).toBe('book1:mine');
    expect(exportedSave.pose).toEqual({
      x: pose!.x,
      y: pose!.y,
      facing: pose!.facing,
    });
    expect(exportedSave.torchLit).toBe(true);
    expect(exportedSave.settings.viewportMode).toBe('classic43');
    expect(exportedSave.settings.crtScanlines).toBe(true);

    const exportedWorldMutations =
      exportedSave.world.repairedRailKeys.length +
      exportedSave.world.depletedVeinKeys.length +
      exportedSave.world.unlockedDoorKeys.length;
    if (mineTarget) {
      expect(exportedWorldMutations).toBeGreaterThanOrEqual(1);
    }

    await page.getByTestId('save-dialog-close').click();
    await expect(saveDialog).toBeHidden();

    // Wipe IndexedDB & localStorage completely and reload the page
    await clearBrowserStorage(page);
    const clearedCounts = await inspectIndexedDBCounts(page);
    expect(Object.keys(clearedCounts)).toEqual([]);

    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForTomeReady(page);
    await expect(page.getByTestId('tome-continue')).toBeDisabled();

    // Import exported JSON from TomeLauncher Save dialog and load the restored slot
    await page.getByTestId('open-saves-btn').click();
    await expect(saveDialog).toBeVisible();

    await uploadJsonFile(
      page,
      page.getByTestId('save-import-input'),
      exported.rawText,
      exported.filename,
    );
    await expect(page.getByTestId('save-error')).toBeHidden();

    const importedSlot = page
      .getByTestId('save-slot-list')
      .getByTestId('save-slot-item')
      .first();
    await expect(importedSlot).toBeVisible();
    await importedSlot.getByTestId('save-load-btn').click();

    await waitForWorldReady(page);
    await waitForAnimationFrames(page, 2);

    const restoredTelemetry = await readViewportTelemetry(page);
    expect(restoredTelemetry.book).toBe('book1');
    expect(restoredTelemetry.mapId).toBe('book1:mine');
    expect(restoredTelemetry.poseX).toBe(pose!.x);
    expect(restoredTelemetry.poseY).toBe(pose!.y);
    expect(restoredTelemetry.poseFacing).toBe(pose!.facing);
    expect(restoredTelemetry.torchLit).toBe(true);
    expect(restoredTelemetry.viewportMode).toBe('classic43');
    expect(restoredTelemetry.crt).toBe(true);

    await assertViewportAspectRatio(page, 'classic43');
    const restoredPng = await captureCanvasPng(page);
    assertCanvasNonBlank(restoredPng);

    // Verify world progress arrays survived the full round-trip
    await openDevInspector(page);
    const restoredSaveJson = JSON.parse(
      await page.getByTestId('inspector-save-json').inputValue(),
    ) as GameSaveData;
    await closeDevInspector(page);

    expect(restoredSaveJson.world.repairedRailKeys).toEqual(exportedSave.world.repairedRailKeys);
    expect(restoredSaveJson.world.depletedVeinKeys).toEqual(exportedSave.world.depletedVeinKeys);
    expect(restoredSaveJson.world.unlockedDoorKeys).toEqual(exportedSave.world.unlockedDoorKeys);

    errors.assertClean();
  });

  test('T3-09: rolling autosaves cap at 3 (FIFO eviction) while manual save survives, then manual delete persists across reload', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);

    await gotoApp(page);
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');

    // Create 1 manual named save first
    await page.getByTestId('hud-saves-btn').click();
    const saveDialog = page.getByTestId('save-dialog');
    await expect(saveDialog).toBeVisible();
    await page.getByTestId('save-name-input').fill('Manual Anchor Slot');
    await page.getByTestId('save-create-btn').click();

    const manualSlot = page
      .getByTestId('save-slot-list')
      .getByTestId('save-slot-item')
      .filter({ hasText: 'Manual Anchor Slot' });
    await expect(manualSlot).toBeVisible();
    await page.getByTestId('save-dialog-close').click();
    await expect(saveDialog).toBeHidden();

    // Trigger autosave #1 (rest) and record its slot ID so we can verify FIFO eviction after 4 total autosaves
    await openDevInspector(page);
    const restBtn = page.getByTestId('inspector-rest-autosave-btn');
    await expect(restBtn).toBeVisible();
    await restBtn.click();
    await page.waitForTimeout(80);
    await closeDevInspector(page);

    await page.getByTestId('hud-saves-btn').click();
    await expect(saveDialog).toBeVisible();
    const firstAutosaveItems = page.getByTestId('autosave-slot-list').getByTestId('autosave-slot-item');
    await expect(firstAutosaveItems).toHaveCount(1);
    const oldestSlotId = await firstAutosaveItems.first().getAttribute('data-slot-id');
    expect(oldestSlotId).toBeTruthy();
    await page.getByTestId('save-dialog-close').click();

    // Trigger 3 more autosaves (map transition + 2 rests = 4 autosaves total > cap of 3)
    const townSpot = await findCellNeighborInAssetMap(page, 'book1', 'book1:town', 'passable');
    expect(townSpot, 'Expected passable cell in book1:town').not.toBeNull();
    await teleportViaInspector(page, {
      book: 'book1',
      mapId: 'book1:town',
      x: townSpot!.standX,
      y: townSpot!.standY,
      facing: townSpot!.facing,
    });

    await openDevInspector(page);
    await restBtn.click();
    await page.waitForTimeout(80);
    await restBtn.click();
    await page.waitForTimeout(80);
    await restBtn.click();
    await page.waitForTimeout(80);
    await closeDevInspector(page);

    // Verify rolling autosaves cap strictly at 3, oldest was evicted, and manual save remains intact
    await page.getByTestId('hud-saves-btn').click();
    await expect(saveDialog).toBeVisible();

    const autosaveItems = page.getByTestId('autosave-slot-list').getByTestId('autosave-slot-item');
    await expect(autosaveItems).toHaveCount(3);

    const survivingAutosaveIds = await autosaveItems.evaluateAll((els) =>
      els.map((el) => el.getAttribute('data-slot-id') ?? ''),
    );
    expect(survivingAutosaveIds).not.toContain(oldestSlotId);

    const manualItems = page.getByTestId('save-slot-list').getByTestId('save-slot-item');
    await expect(manualItems).toHaveCount(1);
    await expect(manualSlot).toBeVisible();

    // Delete the manual save and reload the page
    await manualSlot.getByTestId('save-delete-btn').click();
    await expect(manualItems).toHaveCount(0);
    await expect(page.getByTestId('save-empty-state')).toBeVisible();
    await expect(autosaveItems).toHaveCount(3);
    await page.getByTestId('save-dialog-close').click();

    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForTomeReady(page);
    await expect(page.getByTestId('tome-continue')).toBeEnabled();

    // Verify deleted manual save stays gone while all 3 rolling autosaves survive and load cleanly
    await page.getByTestId('open-saves-btn').click();
    await expect(saveDialog).toBeVisible();
    await expect(page.getByTestId('save-slot-list').getByTestId('save-slot-item')).toHaveCount(0);
    await expect(page.getByTestId('autosave-slot-list').getByTestId('autosave-slot-item')).toHaveCount(3);

    await page
      .getByTestId('autosave-slot-list')
      .getByTestId('autosave-slot-item')
      .first()
      .getByTestId('save-load-btn')
      .click();
    await waitForWorldReady(page);

    const recoveredPng = await captureCanvasPng(page);
    assertCanvasNonBlank(recoveredPng);

    errors.assertClean();
  });

  test('T3-10: multi-book save slots coexist cleanly and isolate per-slot viewport, CRT, torch, and lighting settings', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);

    await gotoApp(page);
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');

    // Slot A: Book I Mine with Classic 4:3 + CRT + Torch ON
    const mineSpot = await findCellNeighborInAssetMap(page, 'book1', 'book1:mine', 'passable');
    expect(mineSpot, 'Expected passable cell in book1:mine').not.toBeNull();

    await teleportViaInspector(page, {
      book: 'book1',
      mapId: 'book1:mine',
      x: mineSpot!.standX,
      y: mineSpot!.standY,
      facing: mineSpot!.facing,
    });
    await setViewportModeUI(page, 'classic43');
    await setInspectorToggle(page, 'crt', true);
    await setInspectorToggle(page, 'torch', true);

    await page.getByTestId('hud-saves-btn').click();
    const saveDialog = page.getByTestId('save-dialog');
    await expect(saveDialog).toBeVisible();
    await page.getByTestId('save-name-input').fill('Slot A Book1 Mine');
    await page.getByTestId('save-create-btn').click();
    await expect(
      page.getByTestId('save-slot-list').getByTestId('save-slot-item').filter({ hasText: 'Slot A Book1 Mine' }),
    ).toBeVisible();
    await page.getByTestId('save-dialog-close').click();

    // Slot B: Chapter 2 Outdoor with Widescreen + CRT OFF + Torch OFF
    const ch2Spot = await findCellNeighborInAssetMap(page, 'book2', 'book2:world', 'passable');
    expect(ch2Spot, 'Expected passable cell in book2:world').not.toBeNull();

    await teleportViaInspector(page, {
      book: 'book2',
      mapId: 'book2:world',
      x: ch2Spot!.standX,
      y: ch2Spot!.standY,
      facing: ch2Spot!.facing,
    });
    await setViewportModeUI(page, 'widescreen');
    await setInspectorToggle(page, 'crt', false);
    await setInspectorToggle(page, 'torch', false);

    await page.getByTestId('hud-saves-btn').click();
    await expect(saveDialog).toBeVisible();
    await page.getByTestId('save-name-input').fill('Slot B Ch2 Outdoor');
    await page.getByTestId('save-create-btn').click();

    const slotList = page.getByTestId('save-slot-list');
    const slotA = slotList.getByTestId('save-slot-item').filter({ hasText: 'Slot A Book1 Mine' });
    const slotB = slotList.getByTestId('save-slot-item').filter({ hasText: 'Slot B Ch2 Outdoor' });
    await expect(slotA).toBeVisible();
    await expect(slotB).toBeVisible();

    // Load Slot A -> verify Book I Mine + Classic 4:3 + CRT + Torch ON
    await slotA.getByTestId('save-load-btn').click();
    await waitForWorldReady(page);
    await waitForAnimationFrames(page, 2);

    const loadedATelemetry = await readViewportTelemetry(page);
    expect(loadedATelemetry.book).toBe('book1');
    expect(loadedATelemetry.mapId).toBe('book1:mine');
    expect(loadedATelemetry.lightingProfile).toBe('mine');
    expect(loadedATelemetry.viewportMode).toBe('classic43');
    expect(loadedATelemetry.crt).toBe(true);
    expect(loadedATelemetry.torchLit).toBe(true);
    await assertViewportAspectRatio(page, 'classic43');

    const loadedAPng = await captureCanvasPng(page);
    assertCanvasNonBlank(loadedAPng);

    // Load Slot B -> verify Chapter 2 Outdoor + Widescreen + CRT OFF + distinct render
    await page.getByTestId('hud-saves-btn').click();
    await expect(saveDialog).toBeVisible();
    await slotB.getByTestId('save-load-btn').click();
    await waitForWorldReady(page);
    await waitForAnimationFrames(page, 2);

    const loadedBTelemetry = await readViewportTelemetry(page);
    expect(loadedBTelemetry.book).toBe('book2');
    expect(loadedBTelemetry.mapId).toBe('book2:world');
    expect(loadedBTelemetry.viewportMode).toBe('widescreen');
    expect(loadedBTelemetry.crt).toBe(false);
    await assertViewportAspectRatio(page, 'widescreen');

    const loadedBPng = await captureCanvasPng(page);
    assertCanvasNonBlank(loadedBPng);
    assertCanvasChanged(loadedAPng, loadedBPng, { minDiffRatio: 0.05 });

    errors.assertClean();
  });
});
