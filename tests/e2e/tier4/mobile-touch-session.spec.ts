import { expect, test } from '@playwright/test';
import {
  attachErrorCollectors,
  findCellNeighborInAssetMap,
  findPassableCorridorInAssetMap,
  gotoApp,
  readHudPose,
  readViewportTelemetry,
  teleportViaInspector,
  waitForTomeReady,
  waitForWorldReady,
} from '../helpers/app';
import { installWebAudioSpy } from '../helpers/audio';
import { tapTouchControl } from '../helpers/input';
import {
  assertCanvasChanged,
  assertCanvasNonBlank,
  captureCanvasPng,
  waitForAnimationFrames,
} from '../helpers/webgl';

test.describe('Tier 4 — T4-05: Mobile Touch Viewport Session', () => {
  test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });

  test('T4-05: 390x844 mobile touch -> TouchGamepad auto-detection -> navigation & interaction -> save & reload', async ({
    page,
  }) => {
    test.setTimeout(60_000);

    const errors = attachErrorCollectors(page);
    await installWebAudioSpy(page);

    // 1. Open TomeLauncher on mobile touch viewport & verify zero horizontal overflow
    await gotoApp(page);
    await waitForTomeReady(page);

    const tomeOverflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    expect(tomeOverflow.scrollWidth).toBeLessThanOrEqual(tomeOverflow.clientWidth + 1);

    // 2. Tap Launch Book I and verify TouchGamepad auto-detects and meets >= 44x44px targets
    await page.getByTestId('launch-book1').tap();
    await waitForWorldReady(page);

    const touchGamepad = page.getByTestId('touch-gamepad');
    await expect(touchGamepad).toBeVisible();

    const worldOverflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    expect(worldOverflow.scrollWidth).toBeLessThanOrEqual(worldOverflow.clientWidth + 1);

    const requiredTouchControls = [
      'touch-forward',
      'touch-back',
      'touch-turn-left',
      'touch-turn-right',
      'touch-strafe-left',
      'touch-strafe-right',
      'touch-interact',
    ] as const;

    for (const controlId of requiredTouchControls) {
      const btn = page.getByTestId(controlId);
      await expect(btn).toBeVisible();
      const box = await btn.boundingBox();
      expect(box, `Expected ${controlId} to have a visible bounding box`).not.toBeNull();
      if (box) {
        expect(box.width).toBeGreaterThanOrEqual(44);
        expect(box.height).toBeGreaterThanOrEqual(44);
      }
    }

    // 3. Position on a passable corridor and navigate purely via TouchGamepad taps
    const corridor = await findPassableCorridorInAssetMap(page, 'book1', 'book1:world', 3);
    expect(corridor).not.toBeNull();
    if (!corridor) {
      throw new Error('Expected a 3-cell passable corridor in book1:world');
    }

    await teleportViaInspector(page, {
      book: 'book1',
      mapId: 'book1:world',
      x: corridor.startX,
      y: corridor.startY,
      facing: corridor.facing,
    });

    const baselinePng = await captureCanvasPng(page);
    assertCanvasNonBlank(baselinePng);

    await tapTouchControl(page, 'forward');
    const afterForward = await readHudPose(page);
    const secondCell = corridor.cells[1];
    expect(secondCell).toBeDefined();
    if (secondCell) {
      expect(afterForward.x).toBe(secondCell.x);
      expect(afterForward.y).toBe(secondCell.y);
    }
    const forwardPng = await captureCanvasPng(page);
    assertCanvasChanged(baselinePng, forwardPng, { minDiffRatio: 0.02 });

    await tapTouchControl(page, 'turnRight');
    const afterTurnRight = await readHudPose(page);
    expect(afterTurnRight.facingIndex).toBe((corridor.facing + 1) % 4);
    const turnRightPng = await captureCanvasPng(page);
    assertCanvasChanged(forwardPng, turnRightPng, { minDiffRatio: 0.02 });

    await tapTouchControl(page, 'turnLeft');
    const afterTurnLeft = await readHudPose(page);
    expect(afterTurnLeft.facingIndex).toBe(corridor.facing);

    // 4. Interact with a town door via TouchGamepad Interact button
    const doorMatch =
      (await findCellNeighborInAssetMap(page, 'book1', 'book1:town', 'unlockedDoor')) ??
      (await findCellNeighborInAssetMap(page, 'book1', 'book1:town', 'door'));
    if (doorMatch) {
      await teleportViaInspector(page, {
        book: 'book1',
        mapId: 'book1:town',
        x: doorMatch.standX,
        y: doorMatch.standY,
        facing: doorMatch.facing,
      });
      const preInteractPng = await captureCanvasPng(page);
      await tapTouchControl(page, 'interact');
      const postInteractPng = await captureCanvasPng(page);
      assertCanvasNonBlank(postInteractPng);
      assertCanvasChanged(preInteractPng, postInteractPng, { minDiffRatio: 0.01 });
    }

    // 5. Save via touch UI, reload, and restore via touch UI
    const preSavePose = await readHudPose(page);
    await page.getByTestId('hud-saves-btn').tap();
    const saveDialog = page.getByTestId('save-dialog');
    await expect(saveDialog).toBeVisible();

    await page.getByTestId('save-name-input').fill('Mobile Touch Save');
    await page.getByTestId('save-create-btn').tap();

    const slotRow = page
      .getByTestId('save-slot-item')
      .filter({ hasText: 'Mobile Touch Save' })
      .first();
    await expect(slotRow).toBeVisible();
    await page.getByTestId('save-dialog-close').tap();
    await expect(saveDialog).toBeHidden();

    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForTomeReady(page);

    await page.getByTestId('open-saves-btn').tap();
    await expect(saveDialog).toBeVisible();
    const reloadedSlot = page
      .getByTestId('save-slot-item')
      .filter({ hasText: 'Mobile Touch Save' })
      .first();
    await expect(reloadedSlot).toBeVisible();
    await reloadedSlot.getByTestId('save-load-btn').tap();

    await waitForWorldReady(page);
    await waitForAnimationFrames(page, 2);

    await expect(page.getByTestId('touch-gamepad')).toBeVisible();
    const restoredTel = await readViewportTelemetry(page);
    expect(restoredTel.book).toBe(preSavePose.book);
    expect(restoredTel.mapId).toBe(preSavePose.mapId);
    expect(restoredTel.poseX).toBe(preSavePose.x);
    expect(restoredTel.poseY).toBe(preSavePose.y);
    expect(restoredTel.poseFacing).toBe(preSavePose.facingIndex);

    const restoredPng = await captureCanvasPng(page);
    assertCanvasNonBlank(restoredPng);
    errors.assertClean();
  });
});
