import { expect, test } from '@playwright/test';
import type { GameSaveData } from '../../../src/engine/types';
import {
  attachErrorCollectors,
  closeDevInspector,
  findCellNeighborInAssetMap,
  findPassableCorridorInAssetMap,
  gotoApp,
  launchBookFromTome,
  openDevInspector,
  readViewportTelemetry,
  setInspectorToggle,
  teleportViaInspector,
  waitForTomeReady,
} from '../helpers/app';
import { pressInteract, pressStep } from '../helpers/input';
import { clearBrowserStorage } from '../helpers/storage';
import {
  assertCanvasChanged,
  assertCanvasNonBlank,
  captureCanvasPng,
  waitForAnimationFrames,
} from '../helpers/webgl';

async function readInspectorSaveJson(page: Parameters<typeof openDevInspector>[0]): Promise<GameSaveData> {
  await openDevInspector(page);
  const raw = await page.getByTestId('inspector-save-json').inputValue();
  await closeDevInspector(page);
  return JSON.parse(raw) as GameSaveData;
}

test.describe('Tier 1 — Area A05: Streamed 32x32 ChunkBuilder & 1.5:1 Corridor Geometry', () => {
  test.beforeEach(async ({ page }) => {
    await gotoApp(page);
    await clearBrowserStorage(page);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');
  });

  test('T1-05-01: 32x32 chunk streaming loads chunks around camera and disposes distant chunks', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);

    const initialTelemetry = await readViewportTelemetry(page);
    expect(initialTelemetry.loadedChunks).toBeGreaterThanOrEqual(1);
    expect(initialTelemetry.loadedChunks).toBeLessThanOrEqual(25);
    const startPng = await captureCanvasPng(page);
    assertCanvasNonBlank(startPng, { minUniqueColors: 12 });

    // Locate a passable tile at least 64 cells away (2+ chunks distant)
    const farMatch = await findCellNeighborInAssetMap(page, 'book1', 'book1:world', (cell) => {
      const dist =
        Math.abs(cell.x - initialTelemetry.poseX) + Math.abs(cell.y - initialTelemetry.poseY);
      return cell.passable && !cell.water && !cell.portal && dist >= 80;
    });
    expect(farMatch, 'Expected a distant passable tile in Book I world').not.toBeNull();

    await teleportViaInspector(page, {
      book: 'book1',
      mapId: 'book1:world',
      x: farMatch?.standX ?? 160,
      y: farMatch?.standY ?? 160,
      facing: farMatch?.facing ?? 0,
    });

    const farTelemetry = await readViewportTelemetry(page);
    expect(farTelemetry.loadedChunks).toBeGreaterThanOrEqual(1);
    expect(farTelemetry.loadedChunks).toBeLessThanOrEqual(25);

    const farPng = await captureCanvasPng(page);
    assertCanvasNonBlank(farPng, { minUniqueColors: 10 });
    assertCanvasChanged(startPng, farPng, { minDiffRatio: 0.05 });

    errors.assertClean();
    errors.dispose();
  });

  test('T1-05-02: 1.5:1 corridor geometry renders across Book I, Chapter 2 & Tyrants', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);

    const targets = [
      { book: 'book1' as const, mapId: 'book1:mine', torch: true },
      { book: 'book2' as const, mapId: 'book2:world', torch: true },
      { book: 'book3' as const, mapId: 'book3:world', torch: true },
    ];

    for (const target of targets) {
      const corridor = await findPassableCorridorInAssetMap(page, target.book, target.mapId, 3);
      expect(corridor, `Expected passable corridor in ${target.mapId}`).not.toBeNull();

      await teleportViaInspector(page, {
        book: target.book,
        mapId: target.mapId,
        x: corridor?.startX ?? 16,
        y: corridor?.startY ?? 16,
        facing: corridor?.facing ?? 0,
      });

      if (target.torch) {
        await setInspectorToggle(page, 'torch', true);
      }

      await waitForAnimationFrames(page, 3);
      const png = await captureCanvasPng(page);
      assertCanvasNonBlank(png, { minUniqueColors: 16, minNonBgRatio: 0.12 });
    }

    errors.assertClean();
    errors.dispose();
  });

  test('T1-05-03: Recessed animated 3D door opens on interact and permits passage', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);

    let mapId = 'book1:town';
    let doorMatch = await findCellNeighborInAssetMap(page, 'book1', mapId, 'unlockedDoor');
    if (!doorMatch) {
      mapId = 'book1:mine';
      doorMatch = await findCellNeighborInAssetMap(page, 'book1', mapId, 'unlockedDoor');
    }
    expect(doorMatch, 'Expected an unlocked door neighbor in Book I town or mine').not.toBeNull();
    if (!doorMatch) return;

    await teleportViaInspector(page, {
      book: 'book1',
      mapId,
      x: doorMatch.standX,
      y: doorMatch.standY,
      facing: doorMatch.facing,
    });
    await setInspectorToggle(page, 'torch', true);
    await waitForAnimationFrames(page, 3);

    const closedPng = await captureCanvasPng(page);
    await pressInteract(page, 'Space', 350);
    await waitForAnimationFrames(page, 3);

    const openPng = await captureCanvasPng(page);
    assertCanvasChanged(closedPng, openPng, { minDiffRatio: 0.03 });

    // Stepping forward should now pass through the opened doorway
    await pressStep(page, 'forward', { settleMs: 280 });
    const afterStep = await readViewportTelemetry(page);
    expect(afterStep.poseX).toBe(doorMatch.targetX);
    expect(afterStep.poseY).toBe(doorMatch.targetY);

    errors.assertClean();
    errors.dispose();
  });

  test('T1-05-04: 3D treasure chest renders and opens on interact', async ({ page }) => {
    const errors = attachErrorCollectors(page);

    const candidateMaps = ['book1:mine', 'book1:town', 'book1:world'] as const;
    let chosenMap: string = candidateMaps[0];
    let chestMatch = null;
    for (const candidate of candidateMaps) {
      chestMatch = await findCellNeighborInAssetMap(page, 'book1', candidate, 'chest');
      if (chestMatch) {
        chosenMap = candidate;
        break;
      }
    }
    expect(chestMatch, 'Expected a reachable Book I chest cell').not.toBeNull();
    if (!chestMatch) return;

    await teleportViaInspector(page, {
      book: 'book1',
      mapId: chosenMap,
      x: chestMatch.standX,
      y: chestMatch.standY,
      facing: chestMatch.facing,
    });
    await setInspectorToggle(page, 'torch', true);
    await waitForAnimationFrames(page, 3);

    const beforePng = await captureCanvasPng(page);
    assertCanvasNonBlank(beforePng, { minUniqueColors: 10 });

    await pressInteract(page, 'Space', 300);
    await waitForAnimationFrames(page, 3);

    const afterPng = await captureCanvasPng(page);
    assertCanvasChanged(beforePng, afterPng, { minDiffRatio: 0.01 });

    await expect(page.getByTestId('hud-status-log')).toContainText(/chest|open|found|loot/i);
    const saveJson = await readInspectorSaveJson(page);
    expect(saveJson.world.openedChestIds.length).toBeGreaterThanOrEqual(1);

    errors.assertClean();
    errors.dispose();
  });

  test('T1-05-05: Raised 3D minecart rails render & allow boarding with Mine Cart', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);

    const railMatch = await findCellNeighborInAssetMap(page, 'book1', 'book1:mine', 'intactRail');
    expect(railMatch, 'Expected an intact rail_track cell in Book I mine').not.toBeNull();
    if (!railMatch) return;

    await teleportViaInspector(page, {
      book: 'book1',
      mapId: 'book1:mine',
      x: railMatch.standX,
      y: railMatch.standY,
      facing: railMatch.facing,
    });
    await setInspectorToggle(page, 'torch', true);
    await setInspectorToggle(page, 'minecart', true);
    await waitForAnimationFrames(page, 3);

    const beforeRailPng = await captureCanvasPng(page);
    assertCanvasNonBlank(beforeRailPng, { minUniqueColors: 10 });

    await pressStep(page, 'forward', { settleMs: 280 });
    const railTelemetry = await readViewportTelemetry(page);
    expect(railTelemetry.poseX).toBe(railMatch.targetX);
    expect(railTelemetry.poseY).toBe(railMatch.targetY);
    expect(railTelemetry.onRail).toBe(true);
    expect(railTelemetry.speedMult).toBeGreaterThanOrEqual(1.9);

    await expect(page.getByTestId('hud-rail-indicator')).toBeVisible();

    errors.assertClean();
    errors.dispose();
  });

  test('T1-05-06: Broken rail track repairs permanently with Mining Tools', async ({ page }) => {
    const errors = attachErrorCollectors(page);

    const brokenMatch = await findCellNeighborInAssetMap(
      page,
      'book1',
      'book1:mine',
      'brokenRail',
    );
    expect(brokenMatch, 'Expected a broken rail_broken cell in Book I mine').not.toBeNull();
    if (!brokenMatch) return;

    await teleportViaInspector(page, {
      book: 'book1',
      mapId: 'book1:mine',
      x: brokenMatch.standX,
      y: brokenMatch.standY,
      facing: brokenMatch.facing,
    });
    await setInspectorToggle(page, 'torch', true);
    await setInspectorToggle(page, 'miningTools', true);
    await waitForAnimationFrames(page, 3);

    const brokenPng = await captureCanvasPng(page);
    await pressInteract(page, 'Space', 300);
    await waitForAnimationFrames(page, 3);

    const repairedPng = await captureCanvasPng(page);
    assertCanvasChanged(brokenPng, repairedPng, { minDiffRatio: 0.01 });
    await expect(page.getByTestId('hud-status-log')).toContainText(/repair|rail|track/i);

    const saveJson = await readInspectorSaveJson(page);
    expect(saveJson.world.repairedRailKeys.length).toBeGreaterThanOrEqual(1);

    errors.assertClean();
    errors.dispose();
  });

  test('T1-05-07: Emissive metallic ore & glowing Nuore wall veins render and extract', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);

    const nuoreMatch = await findCellNeighborInAssetMap(page, 'book1', 'book1:mine', 'nuoreVein');
    const oreMatch = await findCellNeighborInAssetMap(page, 'book1', 'book1:mine', 'oreVein');
    expect(nuoreMatch, 'Expected a glowing nuore_vein cell in Book I mine').not.toBeNull();
    expect(oreMatch, 'Expected a metallic ore_vein cell in Book I mine').not.toBeNull();
    if (!nuoreMatch || !oreMatch) return;

    await teleportViaInspector(page, {
      book: 'book1',
      mapId: 'book1:mine',
      x: nuoreMatch.standX,
      y: nuoreMatch.standY,
      facing: nuoreMatch.facing,
    });
    await setInspectorToggle(page, 'miningTools', true);
    await setInspectorToggle(page, 'torch', false);
    await waitForAnimationFrames(page, 3);

    // Emissive Nuore vein remains visibly rendered even with torch OFF
    const nuorePng = await captureCanvasPng(page);
    assertCanvasNonBlank(nuorePng, { minUniqueColors: 4, minStdDev: 1.0 });

    await pressInteract(page, 'Space', 300);
    await expect(page.getByTestId('hud-status-log')).toContainText(/nuore|mine|extract|ore|vein/i);

    // Verify metallic ore vein as well
    await teleportViaInspector(page, {
      book: 'book1',
      mapId: 'book1:mine',
      x: oreMatch.standX,
      y: oreMatch.standY,
      facing: oreMatch.facing,
    });
    await setInspectorToggle(page, 'torch', true);
    await waitForAnimationFrames(page, 3);
    const orePng = await captureCanvasPng(page);
    assertCanvasNonBlank(orePng, { minUniqueColors: 10 });

    await pressInteract(page, 'Space', 300);
    const saveJson = await readInspectorSaveJson(page);
    expect(saveJson.world.depletedVeinKeys.length).toBeGreaterThanOrEqual(2);

    errors.assertClean();
    errors.dispose();
  });
});
