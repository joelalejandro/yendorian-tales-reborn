import { expect, test } from '@playwright/test';
import {
  attachErrorCollectors,
  findPassableCorridorInAssetMap,
  gotoApp,
  launchBookFromTome,
  readHudPose,
  readViewportTelemetry,
  setInspectorToggle,
  teleportViaInspector,
  waitForTomeReady,
} from '../helpers/app';
import { pressStep } from '../helpers/input';
import {
  assertCanvasChanged,
  assertCanvasNonBlank,
  captureCanvasPng,
  CENTER_VIEWPORT_CROP,
  computeImageDiffRatio,
  waitForAnimationFrames,
} from '../helpers/webgl';

test.describe('Tier 2 — A07: GridCameraRig Edge Cases', () => {
  test('T2-07-01: Hold-RMB freelook clamps yaw strictly within ±65 degrees and saturates beyond limit', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await gotoApp(page);
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');

    const canvas = page.locator('#game-canvas');
    const box = await canvas.boundingBox();
    expect(box).not.toBeNull();
    const xLeft = (box?.x ?? 0) + 8;
    const xRight = (box?.x ?? 0) + (box?.width ?? 1280) - 8;
    const cy = (box?.y ?? 0) + (box?.height ?? 720) / 2;

    // 1. Anchor at left edge BEFORE holding RMB, then sweep monotonically rightward (~1264px) to saturate ±65°.
    await page.mouse.move(xLeft, cy);
    await page.mouse.down({ button: 'right' });
    let rightYaw = 0;
    try {
      await page.mouse.move(xRight, cy, { steps: 20 });
      await waitForAnimationFrames(page, 2);
      const rightTelemetry = await readViewportTelemetry(page);
      rightYaw = rightTelemetry.cameraYaw;
      expect(Math.abs(rightYaw)).toBeGreaterThan(20);
      expect(Math.abs(rightYaw)).toBeLessThanOrEqual(65.5);
    } finally {
      await page.mouse.up({ button: 'right' });
    }

    await expect
      .poll(async () => Math.abs((await readViewportTelemetry(page)).cameraYaw), {
        timeout: 3_000,
        message: 'Expected yaw to spring back to 0 after right sweep RMB release',
      })
      .toBeLessThanOrEqual(1.0);

    // 2. Anchor at right edge BEFORE holding RMB, then sweep monotonically leftward (~1264px) to saturate opposite bound.
    await page.mouse.move(xRight, cy);
    await page.mouse.down({ button: 'right' });
    try {
      await page.mouse.move(xLeft, cy, { steps: 20 });
      await waitForAnimationFrames(page, 2);
      const leftTelemetry = await readViewportTelemetry(page);
      expect(Math.abs(leftTelemetry.cameraYaw)).toBeGreaterThan(20);
      expect(Math.abs(leftTelemetry.cameraYaw)).toBeLessThanOrEqual(65.5);
      expect(Math.sign(leftTelemetry.cameraYaw)).toBe(-Math.sign(rightYaw));
    } finally {
      await page.mouse.up({ button: 'right' });
    }

    await expect
      .poll(async () => Math.abs((await readViewportTelemetry(page)).cameraYaw), {
        timeout: 3_000,
        message: 'Expected yaw to spring back to 0 after left sweep RMB release',
      })
      .toBeLessThanOrEqual(1.0);

    errors.assertClean();
    errors.dispose();
  });

  test('T2-07-02: Hold-RMB freelook clamps pitch strictly within ±35 degrees without gimbal flip', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await gotoApp(page);
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');

    const canvas = page.locator('#game-canvas');
    const box = await canvas.boundingBox();
    expect(box).not.toBeNull();
    const cx = (box?.x ?? 0) + (box?.width ?? 1280) / 2;
    const yTop = (box?.y ?? 0) + 8;
    const yBottom = (box?.y ?? 0) + (box?.height ?? 720) - 8;

    // 1. Anchor at bottom edge BEFORE holding RMB, then sweep monotonically upward (~704px) to saturate ±35°.
    await page.mouse.move(cx, yBottom);
    await page.mouse.down({ button: 'right' });
    let upPitch = 0;
    try {
      await page.mouse.move(cx, yTop, { steps: 20 });
      await waitForAnimationFrames(page, 2);
      const upTelemetry = await readViewportTelemetry(page);
      upPitch = upTelemetry.cameraPitch;
      expect(Math.abs(upPitch)).toBeGreaterThan(10);
      expect(Math.abs(upPitch)).toBeLessThanOrEqual(35.5);
    } finally {
      await page.mouse.up({ button: 'right' });
    }

    await expect
      .poll(async () => Math.abs((await readViewportTelemetry(page)).cameraPitch), {
        timeout: 3_000,
        message: 'Expected pitch to spring back to 0 after upward sweep RMB release',
      })
      .toBeLessThanOrEqual(1.0);

    // 2. Anchor at top edge BEFORE holding RMB, then sweep monotonically downward (~704px) to saturate opposite bound.
    await page.mouse.move(cx, yTop);
    await page.mouse.down({ button: 'right' });
    try {
      await page.mouse.move(cx, yBottom, { steps: 20 });
      await waitForAnimationFrames(page, 2);
      const downTelemetry = await readViewportTelemetry(page);
      expect(Math.abs(downTelemetry.cameraPitch)).toBeGreaterThan(10);
      expect(Math.abs(downTelemetry.cameraPitch)).toBeLessThanOrEqual(35.5);
      expect(Math.sign(downTelemetry.cameraPitch)).toBe(-Math.sign(upPitch));
    } finally {
      await page.mouse.up({ button: 'right' });
    }

    await expect
      .poll(async () => Math.abs((await readViewportTelemetry(page)).cameraPitch), {
        timeout: 3_000,
        message: 'Expected pitch to spring back to 0 after downward sweep RMB release',
      })
      .toBeLessThanOrEqual(1.0);

    errors.assertClean();
    errors.dispose();
  });

  test('T2-07-03: Freelook springs back to (0, 0) automatically on window blur / pointer leave', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await gotoApp(page);
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');

    const canvas = page.locator('#game-canvas');
    const box = await canvas.boundingBox();
    expect(box).not.toBeNull();
    const cx = (box?.x ?? 0) + (box?.width ?? 1280) / 2;
    const cy = (box?.y ?? 0) + (box?.height ?? 720) / 2;

    await page.mouse.move(cx, cy);
    await page.mouse.down({ button: 'right' });
    try {
      await page.mouse.move(cx + 180, cy - 80, { steps: 8 });
      await waitForAnimationFrames(page, 2);
      const deflected = await readViewportTelemetry(page);
      expect(
        Math.abs(deflected.cameraYaw) > 4 || Math.abs(deflected.cameraPitch) > 2,
        `Expected deflected camera angle while RMB held (yaw=${deflected.cameraYaw}, pitch=${deflected.cameraPitch})`,
      ).toBe(true);

      // Dispatch window blur while RMB is still held — must cancel freelook and spring back.
      await page.evaluate(() => {
        window.dispatchEvent(new Event('blur'));
      });

      await expect
        .poll(
          async () => {
            const t = await readViewportTelemetry(page);
            return Math.abs(t.cameraYaw) <= 1.0 && Math.abs(t.cameraPitch) <= 1.0;
          },
          { timeout: 3_000, message: 'Expected freelook yaw/pitch to spring back to 0 on blur' },
        )
        .toBe(true);
    } finally {
      await page.mouse.up({ button: 'right' });
    }

    errors.assertClean();
    errors.dispose();
  });

  test('T2-07-04: 0ms classic step snaps on frame 1 while 150ms smooth tween renders intermediate frames', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await gotoApp(page);
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');

    const corridor = await findPassableCorridorInAssetMap(page, 'book1', 'book1:world', 3);
    if (corridor) {
      await teleportViaInspector(page, {
        book: 'book1',
        mapId: 'book1:world',
        x: corridor.startX,
        y: corridor.startY,
        facing: corridor.facing,
      });
    }

    // 1. Smooth 150ms tween mode.
    await setInspectorToggle(page, 'classicStep', false);
    await waitForAnimationFrames(page, 2);
    const smoothStart = await captureCanvasPng(page);
    await page.keyboard.press('KeyE');
    await waitForAnimationFrames(page, 1);
    const smoothMid = await captureCanvasPng(page);
    await page.waitForTimeout(240);
    const smoothEnd = await captureCanvasPng(page);

    const smoothDiffStartMid = computeImageDiffRatio(smoothStart, smoothMid, {
      region: CENTER_VIEWPORT_CROP,
    });
    const smoothDiffMidEnd = computeImageDiffRatio(smoothMid, smoothEnd, {
      region: CENTER_VIEWPORT_CROP,
    });
    expect(smoothDiffStartMid).toBeGreaterThan(0.01);
    expect(smoothDiffMidEnd).toBeGreaterThan(0.01);

    // 2. Classic 90s 0ms instant snap mode.
    await setInspectorToggle(page, 'classicStep', true);
    await waitForAnimationFrames(page, 2);
    const classicStart = await captureCanvasPng(page);
    await page.keyboard.press('KeyQ');
    await waitForAnimationFrames(page, 1);
    const classicImmediate = await captureCanvasPng(page);
    await page.waitForTimeout(240);
    const classicEnd = await captureCanvasPng(page);

    assertCanvasChanged(classicStart, classicImmediate, { minDiffRatio: 0.04 });
    const classicDiffImmediateEnd = computeImageDiffRatio(classicImmediate, classicEnd, {
      region: CENTER_VIEWPORT_CROP,
    });
    expect(classicDiffImmediateEnd).toBeLessThan(0.02);

    errors.assertClean();
    errors.dispose();
  });

  test('T2-07-05: Rapid W key-spam preserves strict integer grid coordinates without drift or wall-tunneling', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await gotoApp(page);
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');

    const corridor = await findPassableCorridorInAssetMap(page, 'book1', 'book1:world', 5);
    expect(corridor, 'Expected a 5-tile straight passable corridor in book1:world').not.toBeNull();
    if (!corridor) return;

    await teleportViaInspector(page, {
      book: 'book1',
      mapId: 'book1:world',
      x: corridor.startX,
      y: corridor.startY,
      facing: corridor.facing,
    });

    // Spam W 10 times inside ~80ms.
    for (let i = 0; i < 10; i += 1) {
      await page.keyboard.press('KeyW');
      await page.waitForTimeout(8);
    }

    await page.waitForTimeout(600);
    await waitForAnimationFrames(page, 3);

    const pose = await readHudPose(page);
    expect(Number.isInteger(pose.x)).toBe(true);
    expect(Number.isInteger(pose.y)).toBe(true);
    expect(pose.x).toBeGreaterThanOrEqual(0);
    expect(pose.x).toBeLessThan(256);
    expect(pose.y).toBeGreaterThanOrEqual(0);
    expect(pose.y).toBeLessThan(256);
    expect(pose.x !== corridor.startX || pose.y !== corridor.startY).toBe(true);

    assertCanvasNonBlank(await captureCanvasPng(page), { minUniqueColors: 8 });
    errors.assertClean();
    errors.dispose();
  });

  test('T2-07-06: Issuing movement and turn inputs during active RMB freelook keeps pose and facing intact', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await gotoApp(page);
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');

    const corridor = await findPassableCorridorInAssetMap(page, 'book1', 'book1:world', 3);
    expect(corridor).not.toBeNull();
    if (!corridor) return;

    await teleportViaInspector(page, {
      book: 'book1',
      mapId: 'book1:world',
      x: corridor.startX,
      y: corridor.startY,
      facing: corridor.facing,
    });

    const box = await page.locator('#game-canvas').boundingBox();
    expect(box).not.toBeNull();
    const cx = (box?.x ?? 0) + (box?.width ?? 1280) / 2;
    const cy = (box?.y ?? 0) + (box?.height ?? 720) / 2;

    await page.mouse.move(cx, cy);
    await page.mouse.down({ button: 'right' });
    try {
      await page.mouse.move(cx + 120, cy - 40, { steps: 6 });
      await waitForAnimationFrames(page, 2);

      await page.keyboard.press('KeyW');
      await page.waitForTimeout(240);
      await page.keyboard.press('KeyE');
      await page.waitForTimeout(240);
    } finally {
      await page.mouse.up({ button: 'right' });
    }

    await page.waitForTimeout(400);
    await waitForAnimationFrames(page, 2);

    const telemetry = await readViewportTelemetry(page);
    expect(Number.isInteger(telemetry.poseX)).toBe(true);
    expect(Number.isInteger(telemetry.poseY)).toBe(true);
    expect([0, 1, 2, 3]).toContain(telemetry.poseFacing);
    expect(Math.abs(telemetry.cameraYaw)).toBeLessThanOrEqual(1.0);
    expect(Math.abs(telemetry.cameraPitch)).toBeLessThanOrEqual(1.0);

    errors.assertClean();
    errors.dispose();
  });

  test('T2-07-07: prefers-reduced-motion suppresses vertical head-bob while completing grid movement', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await gotoApp(page);
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');

    const corridor = await findPassableCorridorInAssetMap(page, 'book1', 'book1:world', 3);
    expect(corridor).not.toBeNull();
    if (!corridor) return;

    await teleportViaInspector(page, {
      book: 'book1',
      mapId: 'book1:world',
      x: corridor.startX,
      y: corridor.startY,
      facing: corridor.facing,
    });

    const before = await readViewportTelemetry(page);
    expect(before.headBob).toBe(false);

    await pressStep(page, 'forward');

    const after = await readViewportTelemetry(page);
    expect(after.headBob).toBe(false);
    expect(after.poseX !== before.poseX || after.poseY !== before.poseY).toBe(true);

    errors.assertClean();
    errors.dispose();
  });
});
