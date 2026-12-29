import { expect, test } from '@playwright/test';
import type { GameSaveData, PartyChronicle } from '../../../src/engine/types';
import {
  attachErrorCollectors,
  closeDevInspector,
  findPassableCorridorInAssetMap,
  gotoApp,
  launchBookFromTome,
  openDevInspector,
  readViewportTelemetry,
  teleportViaInspector,
  waitForTomeReady,
  waitForWorldReady,
} from '../helpers/app';
import {
  captureJsonDownload,
  clearBrowserStorage,
  createValidChronicleFixture,
  createValidSaveFixture,
  inspectIndexedDBCounts,
  uploadJsonFile,
} from '../helpers/storage';
import {
  assertCanvasNonBlank,
  assertCanvasStable,
  captureCanvasPng,
  waitForAnimationFrames,
} from '../helpers/webgl';

test.describe('Tier 1 — Area A10: SaveManager (IndexedDB Slots, Autosaves, JSON I/O & Chronicle)', () => {
  test.beforeEach(async ({ page }) => {
    await gotoApp(page);
    await clearBrowserStorage(page);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForTomeReady(page);
  });

  test('T1-10-01: Create & list named save slot persisted in IndexedDB', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await launchBookFromTome(page, 'book1');

    await page.getByTestId('hud-saves-btn').click();
    await expect(page.getByTestId('save-dialog')).toBeVisible();

    await page.getByTestId('save-name-input').fill('Saccate Arrival');
    await page.getByTestId('save-create-btn').click();

    const slotItem = page
      .getByTestId('save-slot-item')
      .filter({ hasText: 'Saccate Arrival' })
      .first();
    await expect(slotItem).toBeVisible();
    await expect(slotItem).toHaveAttribute('data-slot-id', /.+/);

    const idbCounts = await inspectIndexedDBCounts(page);
    const totalRecords = Object.values(idbCounts).reduce(
      (sum, stores) => sum + Object.values(stores).reduce((s, n) => s + n, 0),
      0,
    );
    expect(totalRecords, 'Expected saved slot persisted in IndexedDB').toBeGreaterThanOrEqual(1);

    await page.getByTestId('save-dialog-close').click();
    errors.assertClean();
    errors.dispose();
  });

  test('T1-10-02: Load named save slot restores exact book, map, pose & 3D view across reload', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await launchBookFromTome(page, 'book1');

    const townSpot = await findPassableCorridorInAssetMap(page, 'book1', 'book1:town', 2);
    expect(townSpot, 'Expected passable tile in Book I town').not.toBeNull();
    const targetX = townSpot?.startX ?? 16;
    const targetY = townSpot?.startY ?? 16;
    const targetFacing = townSpot?.facing ?? 2;

    await teleportViaInspector(page, {
      book: 'book1',
      mapId: 'book1:town',
      x: targetX,
      y: targetY,
      facing: targetFacing,
    });
    await waitForAnimationFrames(page, 3);
    const savedPng = await captureCanvasPng(page);
    assertCanvasNonBlank(savedPng, { minUniqueColors: 10 });

    await page.getByTestId('hud-saves-btn').click();
    await page.getByTestId('save-name-input').fill('Town Reload Checkpoint');
    await page.getByTestId('save-create-btn').click();
    await expect(
      page.getByTestId('save-slot-item').filter({ hasText: 'Town Reload Checkpoint' }),
    ).toBeVisible();
    await page.getByTestId('save-dialog-close').click();

    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForTomeReady(page);
    await expect(page.getByTestId('tome-continue')).toBeEnabled();

    await page.getByTestId('open-saves-btn').click();
    const slot = page
      .getByTestId('save-slot-item')
      .filter({ hasText: 'Town Reload Checkpoint' })
      .first();
    await expect(slot).toBeVisible();
    await slot.getByTestId('save-load-btn').click();

    await waitForWorldReady(page);
    const restored = await readViewportTelemetry(page);
    expect(restored.book).toBe('book1');
    expect(restored.mapId).toBe('book1:town');
    expect(restored.poseX).toBe(targetX);
    expect(restored.poseY).toBe(targetY);
    expect(restored.poseFacing).toBe(targetFacing);

    await waitForAnimationFrames(page, 3);
    const restoredPng = await captureCanvasPng(page);
    assertCanvasNonBlank(restoredPng, { minUniqueColors: 10 });
    assertCanvasStable(savedPng, restoredPng, { maxDiffRatio: 0.08 });

    errors.assertClean();
    errors.dispose();
  });

  test('T1-10-03: Delete named save slot removes from UI & stays absent after reload', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await launchBookFromTome(page, 'book1');

    await page.getByTestId('hud-saves-btn').click();
    await page.getByTestId('save-name-input').fill('Ephemeral Slot');
    await page.getByTestId('save-create-btn').click();

    const slot = page.getByTestId('save-slot-item').filter({ hasText: 'Ephemeral Slot' }).first();
    await expect(slot).toBeVisible();
    await slot.getByTestId('save-delete-btn').click();

    await expect(
      page.getByTestId('save-slot-item').filter({ hasText: 'Ephemeral Slot' }),
    ).toHaveCount(0);
    await expect(page.getByTestId('save-empty-state')).toBeVisible();
    await page.getByTestId('save-dialog-close').click();

    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForTomeReady(page);
    await page.getByTestId('open-saves-btn').click();
    await expect(page.getByTestId('save-slot-item')).toHaveCount(0);
    await expect(page.getByTestId('save-empty-state')).toBeVisible();
    await page.getByTestId('save-dialog-close').click();

    errors.assertClean();
    errors.dispose();
  });

  test('T1-10-04: Rolling autosaves record transition and rest reasons (max 3 slots)', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await launchBookFromTome(page, 'book1');

    // Trigger map transition autosave
    await teleportViaInspector(page, {
      book: 'book1',
      mapId: 'book1:town',
      x: 16,
      y: 16,
      facing: 0,
    });

    // Trigger rest autosave via DevInspector
    await openDevInspector(page);
    await page.getByTestId('inspector-rest-autosave-btn').click();
    await closeDevInspector(page);

    await page.getByTestId('hud-saves-btn').click();
    const autosaveList = page.getByTestId('autosave-slot-list');
    await expect(autosaveList).toBeVisible();

    const autosaves = page.getByTestId('autosave-slot-item');
    const count = await autosaves.count();
    expect(count).toBeGreaterThanOrEqual(1);
    expect(count).toBeLessThanOrEqual(3);

    const reasons = await autosaves.evaluateAll((els) =>
      els.map((el) => el.getAttribute('data-autosave-reason')),
    );
    expect(reasons).toContain('rest');
    for (const reason of reasons) {
      expect(['transition', 'rest']).toContain(reason);
    }

    await page.getByTestId('save-dialog-close').click();
    errors.assertClean();
    errors.dispose();
  });

  test('T1-10-05: Export save downloads valid schemaVersion 1 GameSaveData JSON', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await launchBookFromTome(page, 'book1');

    await page.getByTestId('hud-saves-btn').click();
    await page.getByTestId('save-name-input').fill('JSON Export Save');
    await page.getByTestId('save-create-btn').click();

    const slot = page
      .getByTestId('save-slot-item')
      .filter({ hasText: 'JSON Export Save' })
      .first();
    const downloaded = await captureJsonDownload(page, async () => {
      await slot.getByTestId('save-export-btn').click();
    });

    expect(downloaded.filename.toLowerCase()).toMatch(/\.json$/);
    const save = downloaded.parsed as GameSaveData;
    expect(save.schemaVersion).toBe(1);
    expect(save.book).toBe('book1');
    expect(typeof save.mapId).toBe('string');
    expect(typeof save.pose.x).toBe('number');
    expect(typeof save.pose.y).toBe('number');
    expect([0, 1, 2, 3]).toContain(save.pose.facing);
    expect(save.party.heroes).toHaveLength(4);
    expect(save.world).toBeDefined();
    expect(save.settings).toBeDefined();

    await page.getByTestId('save-dialog-close').click();
    errors.assertClean();
    errors.dispose();
  });

  test('T1-10-06: Import valid save JSON restores state into fresh browser session', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);

    const spot = await findPassableCorridorInAssetMap(page, 'book1', 'book1:town', 2);
    const importX = spot?.startX ?? 16;
    const importY = spot?.startY ?? 16;
    const fixture = createValidSaveFixture({
      book: 'book1',
      mapId: 'book1:town',
      areaName: 'Saccate',
      pose: { x: importX, y: importY, facing: 1 },
    });

    await uploadJsonFile(
      page,
      page.getByTestId('tome-import-json-input'),
      fixture,
      'imported-saccate.json',
    );

    await waitForWorldReady(page);
    const telemetry = await readViewportTelemetry(page);
    expect(telemetry.book).toBe('book1');
    expect(telemetry.mapId).toBe('book1:town');
    expect(telemetry.poseX).toBe(importX);
    expect(telemetry.poseY).toBe(importY);
    expect(telemetry.poseFacing).toBe(1);

    const png = await captureCanvasPng(page);
    assertCanvasNonBlank(png, { minUniqueColors: 10 });

    errors.assertClean();
    errors.dispose();
  });

  test('T1-10-07: PartyChronicle import, listing, JSON export & IndexedDB persistence across reload', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);

    const chronicleFixture = createValidChronicleFixture({
      id: 'chronicle-tier1-book1',
      partyName: 'Heroes of Zamora',
      completedBook: 'book1',
    });

    await page.getByTestId('open-chronicles-btn').click();
    const dialog = page.getByTestId('chronicles-dialog');
    await expect(dialog).toBeVisible();

    await uploadJsonFile(
      page,
      page.getByTestId('chronicle-import-input'),
      chronicleFixture,
      'heroes-of-zamora.chronicle.json',
    );

    const item = page
      .getByTestId('chronicle-item')
      .filter({ hasText: 'Heroes of Zamora' })
      .first();
    await expect(item).toBeVisible();
    await expect(item).toHaveAttribute('data-completed-book', 'book1');

    const exported = await captureJsonDownload(page, async () => {
      await item.getByTestId('chronicle-export-btn').click();
    });
    const parsed = exported.parsed as PartyChronicle;
    expect(parsed.schemaVersion).toBe(1);
    expect(parsed.completedBook).toBe('book1');
    expect(parsed.partyName).toBe('Heroes of Zamora');
    expect(parsed.heroes).toHaveLength(4);

    await page.getByTestId('chronicles-dialog-close').click();

    // Verify IndexedDB persistence across full page reload
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForTomeReady(page);
    await page.getByTestId('open-chronicles-btn').click();
    await expect(
      page.getByTestId('chronicle-item').filter({ hasText: 'Heroes of Zamora' }).first(),
    ).toBeVisible();
    await page.getByTestId('chronicles-dialog-close').click();

    errors.assertClean();
    errors.dispose();
  });
});
