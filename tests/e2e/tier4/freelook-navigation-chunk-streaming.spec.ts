import { expect, test } from '@playwright/test';
import {
  attachErrorCollectors,
  findCellNeighborInAssetMap,
  findPassableCorridorInAssetMap,
  gotoApp,
  launchBookFromTome,
  readHudPose,
  readViewportTelemetry,
  teleportViaInspector,
  waitForTomeReady,
} from '../helpers/app';
import { installWebAudioSpy } from '../helpers/audio';
import { performRmbFreelook, pressStep } from '../helpers/input';
import {
  assertCanvasChanged,
  assertCanvasNonBlank,
  assertCanvasStable,
  captureCanvasPng,
  waitForAnimationFrames,
} from '../helpers/webgl';

test.describe('Tier 4 — T4-11: Extended 3D Exploration, 32x32 Chunk Streaming & RMB Freelook', () => {
  test('T4-11: Locate 32x32 chunk seam -> RMB freelook sweeps & spring-back -> walk across chunk boundary -> distant jump & return', async ({
    page,
  }) => {
    test.setTimeout(60_000);

    const errors = attachErrorCollectors(page);
    await installWebAudioSpy(page);

    // 1. Launch Book I Overworld and dynamically locate a passable corridor crossing a 32x32 chunk seam
    await gotoApp(page);
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');

    const seamCorridor =
      (await findPassableCorridorInAssetMap(page, 'book1', 'book1:world', 4, {
        crossChunkSeam: true,
      })) ??
      (await findPassableCorridorInAssetMap(page, 'book1', 'book1:world', 3, {
        crossChunkSeam: true,
      })) ??
      (await findPassableCorridorInAssetMap(page, 'book1', 'book1:world', 2, {
        crossChunkSeam: true,
      }));
    expect(seamCorridor, 'Expected a passable corridor crossing a 32x32 chunk seam in book1:world').not.toBeNull();
    if (!seamCorridor) {
      throw new Error('Could not find a 32x32 chunk-crossing corridor in book1:world');
    }

    const firstCell = seamCorridor.cells[0];
    const lastCell = seamCorridor.cells[seamCorridor.cells.length - 1];
    expect(firstCell).toBeDefined();
    expect(lastCell).toBeDefined();
    if (!firstCell || !lastCell) {
      throw new Error('Seam corridor cells missing endpoints');
    }

    const startChunkX = Math.floor(firstCell.x / 32);
    const startChunkY = Math.floor(firstCell.y / 32);
    const endChunkX = Math.floor(lastCell.x / 32);
    const endChunkY = Math.floor(lastCell.y / 32);
    expect(startChunkX !== endChunkX || startChunkY !== endChunkY).toBe(true);

    // 2. Teleport to corridor start and verify baseline telemetry & chunk count
    await teleportViaInspector(page, {
      book: 'book1',
      mapId: 'book1:world',
      x: seamCorridor.startX,
      y: seamCorridor.startY,
      facing: seamCorridor.facing,
    });

    const baselineTel = await readViewportTelemetry(page);
    expect(baselineTel.loadedChunks).toBeGreaterThanOrEqual(1);
    expect(baselineTel.loadedChunks).toBeLessThanOrEqual(25);
    expect(Math.abs(baselineTel.cameraYaw)).toBeLessThanOrEqual(1.0);
    expect(Math.abs(baselineTel.cameraPitch)).toBeLessThanOrEqual(1.0);

    const baselinePng = await captureCanvasPng(page);
    assertCanvasNonBlank(baselinePng);

    // 3. Perform horizontal + vertical RMB freelook sweeps with live telemetry & spring-back verification
    let sweepRightPng: Buffer | null = null;
    await performRmbFreelook(page, {
      dx: 140,
      dy: -65,
      steps: 8,
      settleSpringMs: 400,
      onHeld: async () => {
        const heldTel = await readViewportTelemetry(page);
        expect(heldTel.poseFacing).toBe(seamCorridor.facing);
        expect(Math.abs(heldTel.cameraYaw)).toBeGreaterThan(5);
        expect(Math.abs(heldTel.cameraYaw)).toBeLessThanOrEqual(65.5);
        expect(Math.abs(heldTel.cameraPitch)).toBeLessThanOrEqual(35.5);
        sweepRightPng = await captureCanvasPng(page);
        assertCanvasNonBlank(sweepRightPng);
        assertCanvasChanged(baselinePng, sweepRightPng, { minDiffRatio: 0.03 });
      },
    });
    expect(sweepRightPng).not.toBeNull();

    const afterRightSpringTel = await readViewportTelemetry(page);
    expect(Math.abs(afterRightSpringTel.cameraYaw)).toBeLessThanOrEqual(1.5);
    expect(Math.abs(afterRightSpringTel.cameraPitch)).toBeLessThanOrEqual(1.5);
    const afterRightSpringPng = await captureCanvasPng(page);
    assertCanvasStable(baselinePng, afterRightSpringPng, { maxDiffRatio: 0.05 });

    // Sweep opposite direction (left + down) and confirm clean spring-back again
    let sweepLeftPng: Buffer | null = null;
    await performRmbFreelook(page, {
      dx: -140,
      dy: 65,
      steps: 8,
      settleSpringMs: 400,
      onHeld: async () => {
        const heldTel = await readViewportTelemetry(page);
        expect(heldTel.poseFacing).toBe(seamCorridor.facing);
        expect(Math.abs(heldTel.cameraYaw)).toBeGreaterThan(5);
        expect(Math.abs(heldTel.cameraYaw)).toBeLessThanOrEqual(65.5);
        expect(Math.abs(heldTel.cameraPitch)).toBeLessThanOrEqual(35.5);
        sweepLeftPng = await captureCanvasPng(page);
        assertCanvasNonBlank(sweepLeftPng);
        assertCanvasChanged(baselinePng, sweepLeftPng, { minDiffRatio: 0.03 });
      },
    });
    expect(sweepLeftPng).not.toBeNull();

    const afterLeftSpringTel = await readViewportTelemetry(page);
    expect(Math.abs(afterLeftSpringTel.cameraYaw)).toBeLessThanOrEqual(1.5);
    expect(Math.abs(afterLeftSpringTel.cameraPitch)).toBeLessThanOrEqual(1.5);

    // 4. Step continuously across the 32x32 chunk boundary
    let previousPng = baselinePng;
    for (let stepIdx = 1; stepIdx < seamCorridor.cells.length; stepIdx += 1) {
      const targetCell = seamCorridor.cells[stepIdx];
      expect(targetCell).toBeDefined();
      if (!targetCell) {
        continue;
      }

      await pressStep(page, 'forward');
      const pose = await readHudPose(page);
      expect(pose.x).toBe(targetCell.x);
      expect(pose.y).toBe(targetCell.y);

      const stepTel = await readViewportTelemetry(page);
      expect(stepTel.loadedChunks).toBeGreaterThanOrEqual(1);
      expect(stepTel.loadedChunks).toBeLessThanOrEqual(25);

      const stepPng = await captureCanvasPng(page);
      assertCanvasNonBlank(stepPng);
      assertCanvasChanged(previousPng, stepPng, { minDiffRatio: 0.015 });
      previousPng = stepPng;
    }

    const crossedPose = await readHudPose(page);
    expect(
      Math.floor(crossedPose.x / 32) !== startChunkX ||
        Math.floor(crossedPose.y / 32) !== startChunkY,
    ).toBe(true);

    // 5. Distant chunk jump (>= 64 tiles away) and return -> confirm bounded chunks & non-blank renders
    const distantMatch = await findCellNeighborInAssetMap(
      page,
      'book1',
      'book1:world',
      (cell) =>
        cell.passable &&
        !cell.water &&
        !cell.portal &&
        (Math.abs(cell.x - seamCorridor.startX) >= 64 ||
          Math.abs(cell.y - seamCorridor.startY) >= 64),
    );
    expect(distantMatch).not.toBeNull();
    if (!distantMatch) {
      throw new Error('Expected a distant passable cell >= 64 tiles away in book1:world');
    }

    await teleportViaInspector(page, {
      book: 'book1',
      mapId: 'book1:world',
      x: distantMatch.standX,
      y: distantMatch.standY,
      facing: distantMatch.facing,
    });

    const distantTel = await readViewportTelemetry(page);
    expect(distantTel.loadedChunks).toBeGreaterThanOrEqual(1);
    expect(distantTel.loadedChunks).toBeLessThanOrEqual(25);
    const distantPng = await captureCanvasPng(page);
    assertCanvasNonBlank(distantPng);
    assertCanvasChanged(baselinePng, distantPng, { minDiffRatio: 0.04 });

    // Return back to original seam start pose -> confirm chunks stream cleanly and scene restores
    await teleportViaInspector(page, {
      book: 'book1',
      mapId: 'book1:world',
      x: seamCorridor.startX,
      y: seamCorridor.startY,
      facing: seamCorridor.facing,
    });
    await waitForAnimationFrames(page, 2);

    const returnTel = await readViewportTelemetry(page);
    expect(returnTel.loadedChunks).toBeGreaterThanOrEqual(1);
    expect(returnTel.loadedChunks).toBeLessThanOrEqual(25);
    const returnPng = await captureCanvasPng(page);
    assertCanvasNonBlank(returnPng);
    assertCanvasStable(baselinePng, returnPng, { maxDiffRatio: 0.08 });

    errors.assertClean();
  });
});
