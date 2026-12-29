import { expect, test } from '@playwright/test';
import type { Facing } from '../../../src/engine/types';
import {
  attachErrorCollectors,
  findPassableCorridorInAssetMap,
  gotoApp,
  launchBookFromTome,
  readViewportTelemetry,
  returnToTomeLauncher,
  setInspectorToggle,
  teleportViaInspector,
  waitForTomeReady,
  waitForWorldReady,
} from '../helpers/app';
import { performRmbFreelook, pressStep, pressTurn } from '../helpers/input';
import {
  clearBrowserStorage,
  createTestParty,
  createValidSaveFixture,
  uploadJsonFile,
} from '../helpers/storage';
import {
  assertCanvasChanged,
  assertCanvasStable,
  captureCanvasPng,
  computeImageDiffRatio,
  waitForAnimationFrames,
} from '../helpers/webgl';

const FACING_DELTAS: Readonly<Record<Facing, { readonly dx: number; readonly dy: number }>> = {
  0: { dx: 0, dy: -1 },
  1: { dx: 1, dy: 0 },
  2: { dx: 0, dy: 1 },
  3: { dx: -1, dy: 0 },
};

test.describe('Tier 1 — Area A07: GridCameraRig Movement, Turns, 150ms/0ms Step & Freelook', () => {
  test.beforeEach(async ({ page }) => {
    await gotoApp(page);
    await clearBrowserStorage(page);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');
  });

  test('T1-07-01: Forward (W/ArrowUp) & backward (S/ArrowDown) grid movement', async ({ page }) => {
    const errors = attachErrorCollectors(page);

    const corridor = await findPassableCorridorInAssetMap(page, 'book1', 'book1:world', 3);
    expect(corridor, 'Expected 3-tile passable corridor in Book I world').not.toBeNull();
    if (!corridor) return;

    await teleportViaInspector(page, {
      book: 'book1',
      mapId: 'book1:world',
      x: corridor.startX,
      y: corridor.startY,
      facing: corridor.facing,
    });

    const delta = FACING_DELTAS[corridor.facing];
    const startPng = await captureCanvasPng(page);

    await pressStep(page, 'forward');
    const afterForward = await readViewportTelemetry(page);
    expect(afterForward.poseX).toBe(corridor.startX + delta.dx);
    expect(afterForward.poseY).toBe(corridor.startY + delta.dy);
    const forwardPng = await captureCanvasPng(page);
    assertCanvasChanged(startPng, forwardPng, { minDiffRatio: 0.05 });

    await pressStep(page, 'back');
    const afterBack = await readViewportTelemetry(page);
    expect(afterBack.poseX).toBe(corridor.startX);
    expect(afterBack.poseY).toBe(corridor.startY);

    // Verify ArrowUp / ArrowDown mirror W / S
    await pressStep(page, 'forward', { useArrows: true });
    const afterArrowUp = await readViewportTelemetry(page);
    expect(afterArrowUp.poseX).toBe(corridor.startX + delta.dx);
    expect(afterArrowUp.poseY).toBe(corridor.startY + delta.dy);

    await pressStep(page, 'back', { useArrows: true });
    const afterArrowDown = await readViewportTelemetry(page);
    expect(afterArrowDown.poseX).toBe(corridor.startX);
    expect(afterArrowDown.poseY).toBe(corridor.startY);

    errors.assertClean();
    errors.dispose();
  });

  test('T1-07-02: Lateral strafe left (A) & right (D) preserves facing', async ({ page }) => {
    const errors = attachErrorCollectors(page);

    // Find a 2-tile straight passable corridor; stand facing 90° left of corridor direction so strafeRight steps along corridor
    const corridor = await findPassableCorridorInAssetMap(page, 'book1', 'book1:world', 2);
    expect(corridor, 'Expected 2-tile passable corridor in Book I world').not.toBeNull();
    if (!corridor) return;

    const facingForStrafeRight = ((corridor.facing + 3) % 4) as Facing;
    const rightDelta = FACING_DELTAS[corridor.facing];

    await teleportViaInspector(page, {
      book: 'book1',
      mapId: 'book1:world',
      x: corridor.startX,
      y: corridor.startY,
      facing: facingForStrafeRight,
    });

    await pressStep(page, 'strafeRight');
    const afterRight = await readViewportTelemetry(page);
    expect(afterRight.poseX).toBe(corridor.startX + rightDelta.dx);
    expect(afterRight.poseY).toBe(corridor.startY + rightDelta.dy);
    expect(afterRight.poseFacing).toBe(facingForStrafeRight);

    await pressStep(page, 'strafeLeft');
    const afterLeft = await readViewportTelemetry(page);
    expect(afterLeft.poseX).toBe(corridor.startX);
    expect(afterLeft.poseY).toBe(corridor.startY);
    expect(afterLeft.poseFacing).toBe(facingForStrafeRight);

    errors.assertClean();
    errors.dispose();
  });

  test('T1-07-03: 90-degree turns (Q/E, ArrowLeft/ArrowRight) cycle cardinal facings', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);

    const corridor = await findPassableCorridorInAssetMap(page, 'book1', 'book1:world', 2);
    await teleportViaInspector(page, {
      book: 'book1',
      mapId: 'book1:world',
      x: corridor?.startX ?? 16,
      y: corridor?.startY ?? 16,
      facing: 0,
    });

    let prevPng = await captureCanvasPng(page);
    const expectedOrder: readonly Facing[] = [1, 2, 3, 0];
    for (const expectedFacing of expectedOrder) {
      await pressTurn(page, 'right');
      const telemetry = await readViewportTelemetry(page);
      expect(telemetry.poseFacing).toBe(expectedFacing);
      const nextPng = await captureCanvasPng(page);
      assertCanvasChanged(prevPng, nextPng, { minDiffRatio: 0.1 });
      prevPng = nextPng;
    }

    // Q reverses N -> W
    await pressTurn(page, 'left');
    expect((await readViewportTelemetry(page)).poseFacing).toBe(3);

    // ArrowRight -> N, ArrowLeft -> W
    await pressTurn(page, 'right', { useArrows: true });
    expect((await readViewportTelemetry(page)).poseFacing).toBe(0);
    await pressTurn(page, 'left', { useArrows: true });
    expect((await readViewportTelemetry(page)).poseFacing).toBe(3);

    errors.assertClean();
    errors.dispose();
  });

  test('T1-07-04: Default 150ms cubic-out smooth tween renders intermediate frames', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);

    await setInspectorToggle(page, 'classicStep', false);
    await expect(page.getByTestId('world-viewport')).toHaveAttribute('data-classic-step', 'false');
    await waitForAnimationFrames(page, 2);

    const startPng = await captureCanvasPng(page);
    await page.keyboard.press('KeyE');
    await waitForAnimationFrames(page, 1);
    const midPng = await captureCanvasPng(page);

    await page.waitForTimeout(260);
    await waitForAnimationFrames(page, 2);
    const endPng = await captureCanvasPng(page);

    const diffStartMid = computeImageDiffRatio(startPng, midPng);
    const diffMidEnd = computeImageDiffRatio(midPng, endPng);

    expect(
      diffStartMid,
      `Expected intermediate tween frame diff(start, mid) > 0.02, got ${diffStartMid.toFixed(4)}`,
    ).toBeGreaterThan(0.02);
    expect(
      diffMidEnd,
      `Expected intermediate tween frame diff(mid, end) > 0.02, got ${diffMidEnd.toFixed(4)}`,
    ).toBeGreaterThan(0.02);

    errors.assertClean();
    errors.dispose();
  });

  test('T1-07-05: Classic 90s Step (0ms instant snap) completes immediately', async ({ page }) => {
    const errors = attachErrorCollectors(page);

    await setInspectorToggle(page, 'classicStep', true);
    await expect(page.getByTestId('world-viewport')).toHaveAttribute('data-classic-step', 'true');

    const beforeFacing = (await readViewportTelemetry(page)).poseFacing;
    const expectedFacing = ((beforeFacing + 1) % 4) as Facing;

    await page.keyboard.press('KeyE');
    await waitForAnimationFrames(page, 1);

    const immediateTelemetry = await readViewportTelemetry(page);
    expect(immediateTelemetry.poseFacing).toBe(expectedFacing);
    const immediatePng = await captureCanvasPng(page);

    await page.waitForTimeout(250);
    await waitForAnimationFrames(page, 2);
    const settledPng = await captureCanvasPng(page);

    assertCanvasStable(immediatePng, settledPng, { maxDiffRatio: 0.01 });

    errors.assertClean();
    errors.dispose();
  });

  test('T1-07-06: Hold-RMB freelook shifts camera angle and springs back on release', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);

    const beforeTelemetry = await readViewportTelemetry(page);
    const beforePng = await captureCanvasPng(page);
    let heldPng: Buffer = beforePng;
    let heldYaw = 0;
    let heldPitch = 0;
    let heldFacing: Facing = beforeTelemetry.poseFacing;

    await performRmbFreelook(page, {
      dx: 120,
      dy: -60,
      steps: 8,
      settleSpringMs: 400,
      onHeld: async () => {
        const heldTelemetry = await readViewportTelemetry(page);
        heldYaw = heldTelemetry.cameraYaw;
        heldPitch = heldTelemetry.cameraPitch;
        heldFacing = heldTelemetry.poseFacing;
        heldPng = await captureCanvasPng(page);
      },
    });

    expect(Math.abs(heldYaw)).toBeGreaterThan(3);
    expect(Math.abs(heldPitch)).toBeGreaterThan(1);
    expect(heldFacing).toBe(beforeTelemetry.poseFacing);
    assertCanvasChanged(beforePng, heldPng, { minDiffRatio: 0.05 });

    const afterTelemetry = await readViewportTelemetry(page);
    expect(Math.abs(afterTelemetry.cameraYaw)).toBeLessThanOrEqual(1.0);
    expect(Math.abs(afterTelemetry.cameraPitch)).toBeLessThanOrEqual(1.0);
    expect(afterTelemetry.poseFacing).toBe(beforeTelemetry.poseFacing);

    const afterPng = await captureCanvasPng(page);
    assertCanvasStable(beforePng, afterPng, { maxDiffRatio: 0.03 });

    errors.assertClean();
    errors.dispose();
  });

  test('T1-07-07: Speed multipliers (1.6x horse & 2.0x minecart rail) accelerate grid movement cleanly', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);

    const baselineTelemetry = await readViewportTelemetry(page);
    expect(baselineTelemetry.speedMult).toBeCloseTo(1.0, 1);

    // 1. Verify 1.6x horse speed multiplier on Book I overworld via valid GameSaveData import
    const horseCorridor = await findPassableCorridorInAssetMap(page, 'book1', 'book1:world', 2);
    expect(horseCorridor, 'Expected 2-tile passable corridor in Book I world for horse test').not.toBeNull();
    if (!horseCorridor) return;

    const horseSave = createValidSaveFixture({
      book: 'book1',
      mapId: 'book1:world',
      areaName: 'Overworld',
      pose: {
        x: horseCorridor.startX,
        y: horseCorridor.startY,
        facing: horseCorridor.facing,
      },
      party: createTestParty({ hasHorse: true }),
    });

    await returnToTomeLauncher(page);
    await uploadJsonFile(
      page,
      page.getByTestId('tome-import-json-input'),
      horseSave,
      'horse-speed-save.json',
    );
    await waitForWorldReady(page);

    const horseTelemetry = await readViewportTelemetry(page);
    expect(horseTelemetry.onRail).toBe(false);
    expect(horseTelemetry.speedMult).toBeCloseTo(1.6, 1);

    const horseDelta = FACING_DELTAS[horseCorridor.facing];
    await pressStep(page, 'forward', { settleMs: 180 });
    const afterHorseStep = await readViewportTelemetry(page);
    expect(afterHorseStep.poseX).toBe(horseCorridor.startX + horseDelta.dx);
    expect(afterHorseStep.poseY).toBe(horseCorridor.startY + horseDelta.dy);
    expect(afterHorseStep.speedMult).toBeCloseTo(1.6, 1);

    // 2. Verify 2.0x minecart rail speed multiplier on Book I mine intact rail corridor
    const railCorridor = await findPassableCorridorInAssetMap(page, 'book1', 'book1:mine', 3, {
      predicate: 'intactRail',
    });
    expect(railCorridor, 'Expected 3-tile straight intact rail corridor in Book I mine').not.toBeNull();
    if (!railCorridor) return;

    await setInspectorToggle(page, 'minecart', true);
    await teleportViaInspector(page, {
      book: 'book1',
      mapId: 'book1:mine',
      x: railCorridor.startX,
      y: railCorridor.startY,
      facing: railCorridor.facing,
    });

    const railTelemetry = await readViewportTelemetry(page);
    expect(railTelemetry.onRail).toBe(true);
    expect(railTelemetry.speedMult).toBeGreaterThanOrEqual(1.9);

    const delta = FACING_DELTAS[railCorridor.facing];
    // At 2.0x speed, a 75ms tween settles cleanly within 140ms without overshooting target cell
    await pressStep(page, 'forward', { settleMs: 140 });
    const step1 = await readViewportTelemetry(page);
    expect(step1.poseX).toBe(railCorridor.startX + delta.dx);
    expect(step1.poseY).toBe(railCorridor.startY + delta.dy);

    await pressStep(page, 'forward', { settleMs: 140 });
    const step2 = await readViewportTelemetry(page);
    expect(step2.poseX).toBe(railCorridor.startX + delta.dx * 2);
    expect(step2.poseY).toBe(railCorridor.startY + delta.dy * 2);

    errors.assertClean();
    errors.dispose();
  });
});
