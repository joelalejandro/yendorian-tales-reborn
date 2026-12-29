import { expect, test } from '@playwright/test';
import {
  attachErrorCollectors,
  closeDevInspector,
  findCellNeighborInAssetMap,
  gotoApp,
  launchBookFromTome,
  openDevInspector,
  readHudPose,
  readViewportTelemetry,
  setInspectorToggle,
  teleportViaInspector,
  waitForTomeReady,
} from '../helpers/app';
import { pressInteract, pressStep } from '../helpers/input';
import {
  assertCanvasNonBlank,
  captureCanvasPng,
  waitForAnimationFrames,
} from '../helpers/webgl';

test.describe('Tier 2 — A05: ChunkBuilder & World Geometry Edge Cases', () => {
  test('T2-05-01: Map outer edges (x=0, y=0, x=255, y=255) clamp movement strictly within 0..255', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await gotoApp(page);
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');

    const edges: ReadonlyArray<{ x: number; y: number; facing: 0 | 1 | 2 | 3 }> = [
      { x: 0, y: 16, facing: 3 }, // West edge facing West
      { x: 255, y: 16, facing: 1 }, // East edge facing East
      { x: 16, y: 0, facing: 0 }, // North edge facing North
      { x: 16, y: 255, facing: 2 }, // South edge facing South
    ];

    for (const edge of edges) {
      await teleportViaInspector(page, {
        book: 'book1',
        mapId: 'book1:world',
        x: edge.x,
        y: edge.y,
        facing: edge.facing,
      });

      await pressStep(page, 'forward');
      const pose = await readHudPose(page);
      expect(pose.x).toBeGreaterThanOrEqual(0);
      expect(pose.x).toBeLessThanOrEqual(255);
      expect(pose.y).toBeGreaterThanOrEqual(0);
      expect(pose.y).toBeLessThanOrEqual(255);
      expect(pose.x).toBe(edge.x);
      expect(pose.y).toBe(edge.y);
    }

    assertCanvasNonBlank(await captureCanvasPng(page), { minUniqueColors: 8 });
    errors.assertClean();
    errors.dispose();
  });

  test('T2-05-02: Impassable solid wall / mountain blocks forward and lateral strafe movement', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await gotoApp(page);
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');

    let wallFound: {
      mapId: string;
      match: NonNullable<Awaited<ReturnType<typeof findCellNeighborInAssetMap>>>;
    } | null = null;
    for (const candidateMapId of ['book1:mine', 'book1:world'] as const) {
      const m = await findCellNeighborInAssetMap(page, 'book1', candidateMapId, 'wall');
      if (m) {
        wallFound = { mapId: candidateMapId, match: m };
        break;
      }
    }
    expect(wallFound, 'Expected at least one passable cell adjacent to a wall/mountain').not.toBeNull();
    if (!wallFound) return;

    const { mapId, match: wallMatch } = wallFound;
    await teleportViaInspector(page, {
      book: 'book1',
      mapId,
      x: wallMatch.standX,
      y: wallMatch.standY,
      facing: wallMatch.facing,
    });

    // Forward into solid wall must be blocked.
    await pressStep(page, 'forward');
    const afterForward = await readHudPose(page);
    expect(afterForward.x).toBe(wallMatch.standX);
    expect(afterForward.y).toBe(wallMatch.standY);

    // Turn left 90° so the wall is now to our right, then strafe right into wall — still blocked.
    const leftFacing = ((wallMatch.facing + 3) % 4) as 0 | 1 | 2 | 3;
    await teleportViaInspector(page, {
      book: 'book1',
      mapId,
      x: wallMatch.standX,
      y: wallMatch.standY,
      facing: leftFacing,
    });
    await pressStep(page, 'strafeRight');
    const afterStrafe = await readHudPose(page);
    expect(afterStrafe.x).toBe(wallMatch.standX);
    expect(afterStrafe.y).toBe(wallMatch.standY);

    errors.assertClean();
    errors.dispose();
  });

  test('T2-05-03: Impassable water tile blocks movement when party does not own a boat', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await gotoApp(page);
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');

    const waterMatch = await findCellNeighborInAssetMap(page, 'book1', 'book1:world', 'water');
    expect(waterMatch, 'Expected a passable shore cell adjacent to water in book1:world').not.toBeNull();
    if (!waterMatch) return;

    await teleportViaInspector(page, {
      book: 'book1',
      mapId: 'book1:world',
      x: waterMatch.standX,
      y: waterMatch.standY,
      facing: waterMatch.facing,
    });

    await pressStep(page, 'forward');
    const afterStep = await readHudPose(page);
    expect(afterStep.x).toBe(waterMatch.standX);
    expect(afterStep.y).toBe(waterMatch.standY);

    errors.assertClean();
    errors.dispose();
  });

  test('T2-05-04: Locked door blocks opening and forward passage without required key', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await gotoApp(page);
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');

    const candidates: ReadonlyArray<{ book: 'book1' | 'book2' | 'book3'; mapId: string }> = [
      { book: 'book1', mapId: 'book1:town' },
      { book: 'book1', mapId: 'book1:mine' },
      { book: 'book1', mapId: 'book1:world' },
      { book: 'book2', mapId: 'book2:world' },
      { book: 'book3', mapId: 'book3:world' },
    ];

    let found: {
      book: 'book1' | 'book2' | 'book3';
      mapId: string;
      standX: number;
      standY: number;
      facing: 0 | 1 | 2 | 3;
    } | null = null;

    for (const candidate of candidates) {
      const match = await findCellNeighborInAssetMap(
        page,
        candidate.book,
        candidate.mapId,
        'lockedDoor',
      );
      if (match) {
        found = {
          book: candidate.book,
          mapId: candidate.mapId,
          standX: match.standX,
          standY: match.standY,
          facing: match.facing,
        };
        break;
      }
    }

    expect(found, 'Expected at least one locked door across book1/book2/book3 static maps').not.toBeNull();
    if (!found) return;

    await teleportViaInspector(page, {
      book: found.book,
      mapId: found.mapId,
      x: found.standX,
      y: found.standY,
      facing: found.facing,
    });

    // Attempting to interact with a locked door without key reports locked feedback.
    await pressInteract(page, 'Space');
    const statusLog = page.getByTestId('hud-status-log');
    await expect(statusLog).toContainText(/lock|key|sealed/i, { timeout: 5_000 });

    // Attempting to walk through must remain blocked.
    await pressStep(page, 'forward');
    const pose = await readHudPose(page);
    expect(pose.x).toBe(found.standX);
    expect(pose.y).toBe(found.standY);

    errors.assertClean();
    errors.dispose();
  });

  test('T2-05-05: Broken rail rejects repair and blocks cart passage when Mining Tools are absent', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await gotoApp(page);
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');

    const brokenMatch = await findCellNeighborInAssetMap(page, 'book1', 'book1:mine', 'brokenRail');
    expect(brokenMatch, 'Expected a passable cell adjacent to a broken rail in book1:mine').not.toBeNull();
    if (!brokenMatch) return;

    await teleportViaInspector(page, {
      book: 'book1',
      mapId: 'book1:mine',
      x: brokenMatch.standX,
      y: brokenMatch.standY,
      facing: brokenMatch.facing,
    });

    // Explicitly disable Mining Tools before trying to repair or cross the broken rail.
    await setInspectorToggle(page, 'miningTools', false);

    await pressInteract(page, 'Space');
    const statusLog = page.getByTestId('hud-status-log');
    await expect(statusLog).toContainText(/mining tools|broken|repair|need/i, { timeout: 5_000 });

    await pressStep(page, 'forward');
    const afterStep = await readHudPose(page);
    expect(afterStep.x).toBe(brokenMatch.standX);
    expect(afterStep.y).toBe(brokenMatch.standY);

    // Verify broken rail key was NOT added to repairedRailKeys in Save JSON.
    await openDevInspector(page);
    const saveText = await page.getByTestId('inspector-save-json').inputValue();
    if (saveText.trim().length > 0) {
      const parsed = JSON.parse(saveText) as { world?: { repairedRailKeys?: string[] } };
      const repaired = parsed.world?.repairedRailKeys ?? [];
      expect(repaired).not.toContain(`book1:mine:${brokenMatch.targetX},${brokenMatch.targetY}`);
    }
    await closeDevInspector(page);

    errors.assertClean();
    errors.dispose();
  });

  test('T2-05-06: Re-interacting with an already-opened chest or depleted vein is strictly idempotent', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await gotoApp(page);
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');

    let chestFound: {
      mapId: string;
      match: NonNullable<Awaited<ReturnType<typeof findCellNeighborInAssetMap>>>;
    } | null = null;
    for (const candidateMapId of ['book1:world', 'book1:mine'] as const) {
      const m = await findCellNeighborInAssetMap(page, 'book1', candidateMapId, 'chest');
      if (m) {
        chestFound = { mapId: candidateMapId, match: m };
        break;
      }
    }
    const veinMatch = await findCellNeighborInAssetMap(page, 'book1', 'book1:mine', 'vein');

    expect(
      chestFound ?? veinMatch,
      'Expected at least one chest or ore/Nuore vein in Book I maps',
    ).not.toBeNull();

    if (chestFound) {
      const { mapId: chestMapId, match: chestMatch } = chestFound;
      await teleportViaInspector(page, {
        book: 'book1',
        mapId: chestMapId,
        x: chestMatch.standX,
        y: chestMatch.standY,
        facing: chestMatch.facing,
      });

      await pressInteract(page, 'Space');
      await openDevInspector(page);
      const firstSaveRaw = await page.getByTestId('inspector-save-json').inputValue();
      const firstSave = JSON.parse(firstSaveRaw) as {
        world: { openedChestIds: number[] };
      };
      const firstCount = firstSave.world.openedChestIds.length;
      expect(firstCount).toBeGreaterThanOrEqual(1);
      await closeDevInspector(page);

      // Re-interact a second time — must not duplicate chest ID.
      await pressInteract(page, 'Space');
      await openDevInspector(page);
      const secondSaveRaw = await page.getByTestId('inspector-save-json').inputValue();
      const secondSave = JSON.parse(secondSaveRaw) as {
        world: { openedChestIds: number[] };
      };
      expect(secondSave.world.openedChestIds.length).toBe(firstCount);
      await closeDevInspector(page);
    }

    if (veinMatch) {
      await teleportViaInspector(page, {
        book: 'book1',
        mapId: 'book1:mine',
        x: veinMatch.standX,
        y: veinMatch.standY,
        facing: veinMatch.facing,
      });
      await setInspectorToggle(page, 'miningTools', true);

      await pressInteract(page, 'Space');
      await openDevInspector(page);
      const firstVeinRaw = await page.getByTestId('inspector-save-json').inputValue();
      const firstVeinSave = JSON.parse(firstVeinRaw) as {
        world: { depletedVeinKeys: string[] };
      };
      const firstVeinCount = firstVeinSave.world.depletedVeinKeys.length;
      expect(firstVeinCount).toBeGreaterThanOrEqual(1);
      await closeDevInspector(page);

      // Re-interact a second time — must not duplicate depleted vein entry.
      await pressInteract(page, 'Space');
      await openDevInspector(page);
      const secondVeinRaw = await page.getByTestId('inspector-save-json').inputValue();
      const secondVeinSave = JSON.parse(secondVeinRaw) as {
        world: { depletedVeinKeys: string[] };
      };
      expect(secondVeinSave.world.depletedVeinKeys.length).toBe(firstVeinCount);
      await closeDevInspector(page);
    }

    errors.assertClean();
    errors.dispose();
  });

  test('T2-05-07: Chunk disposal keeps loadedChunks bounded across 8 distant 32x32 chunk teleports', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await gotoApp(page);
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');

    const waypoints: ReadonlyArray<{ x: number; y: number }> = [
      { x: 16, y: 16 },
      { x: 80, y: 16 },
      { x: 144, y: 16 },
      { x: 224, y: 16 },
      { x: 224, y: 112 },
      { x: 144, y: 192 },
      { x: 48, y: 224 },
      { x: 16, y: 128 },
    ];

    const chunkCounts: number[] = [];

    for (const pt of waypoints) {
      await teleportViaInspector(page, {
        book: 'book1',
        mapId: 'book1:world',
        x: pt.x,
        y: pt.y,
        facing: 0,
      });
      await waitForAnimationFrames(page, 2);
      const telemetry = await readViewportTelemetry(page);
      chunkCounts.push(telemetry.loadedChunks);
      expect(telemetry.loadedChunks).toBeGreaterThanOrEqual(1);
      expect(
        telemetry.loadedChunks,
        `Expected bounded loadedChunks <= 25 at (${pt.x},${pt.y}), got ${telemetry.loadedChunks}`,
      ).toBeLessThanOrEqual(25);
    }

    const firstCount = chunkCounts[0] ?? 0;
    const lastCount = chunkCounts[chunkCounts.length - 1] ?? 0;
    expect(lastCount).toBeLessThanOrEqual(Math.max(25, firstCount + 16));

    assertCanvasNonBlank(await captureCanvasPng(page), { minUniqueColors: 10 });
    errors.assertClean();
    errors.dispose();
  });
});
