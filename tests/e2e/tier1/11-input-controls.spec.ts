import { expect, test } from '@playwright/test';
import type { Facing } from '../../../src/engine/types';
import {
  attachErrorCollectors,
  findCellNeighborInAssetMap,
  findPassableCorridorInAssetMap,
  gotoApp,
  launchBookFromTome,
  readViewportTelemetry,
  teleportViaInspector,
  waitForTomeReady,
} from '../helpers/app';
import {
  connectSyntheticGamepad,
  disconnectSyntheticGamepad,
  GAMEPAD_BUTTONS,
  installSyntheticGamepad,
  performRmbFreelook,
  pressGamepadButton,
  pressHotkey,
  pressInteract,
  pressStep,
  pressTurn,
  setGamepadRightStick,
  tapTouchControl,
} from '../helpers/input';
import { clearBrowserStorage } from '../helpers/storage';
import {
  assertCanvasChanged,
  assertCanvasStable,
  captureCanvasPng,
  waitForAnimationFrames,
} from '../helpers/webgl';

const FACING_DELTAS: Readonly<Record<Facing, { readonly dx: number; readonly dy: number }>> = {
  0: { dx: 0, dy: -1 },
  1: { dx: 1, dy: 0 },
  2: { dx: 0, dy: 1 },
  3: { dx: -1, dy: 0 },
};

test.describe('Tier 1 — Area A11: Unified Keyboard, Mouse & Gamepad Input Controls', () => {
  test('T1-11-01: Primary keyboard movement, turns & interact bindings (WASD, Arrows, Q/E, Space/F)', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await gotoApp(page);
    await clearBrowserStorage(page);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');

    const corridor = await findPassableCorridorInAssetMap(page, 'book1', 'book1:world', 2);
    expect(corridor, 'Expected 2-tile passable corridor in Book I world').not.toBeNull();
    if (!corridor) return;

    const delta = FACING_DELTAS[corridor.facing];
    await teleportViaInspector(page, {
      book: 'book1',
      mapId: 'book1:world',
      x: corridor.startX,
      y: corridor.startY,
      facing: corridor.facing,
    });

    // W / S
    await pressStep(page, 'forward');
    expect((await readViewportTelemetry(page)).poseX).toBe(corridor.startX + delta.dx);
    expect((await readViewportTelemetry(page)).poseY).toBe(corridor.startY + delta.dy);
    await pressStep(page, 'back');
    expect((await readViewportTelemetry(page)).poseX).toBe(corridor.startX);
    expect((await readViewportTelemetry(page)).poseY).toBe(corridor.startY);

    // ArrowUp / ArrowDown
    await pressStep(page, 'forward', { useArrows: true });
    expect((await readViewportTelemetry(page)).poseX).toBe(corridor.startX + delta.dx);
    await pressStep(page, 'back', { useArrows: true });
    expect((await readViewportTelemetry(page)).poseX).toBe(corridor.startX);

    // Q / E and ArrowLeft / ArrowRight
    const startFacing = corridor.facing;
    await pressTurn(page, 'right');
    expect((await readViewportTelemetry(page)).poseFacing).toBe((startFacing + 1) % 4);
    await pressTurn(page, 'left');
    expect((await readViewportTelemetry(page)).poseFacing).toBe(startFacing);
    await pressTurn(page, 'right', { useArrows: true });
    expect((await readViewportTelemetry(page)).poseFacing).toBe((startFacing + 1) % 4);
    await pressTurn(page, 'left', { useArrows: true });
    expect((await readViewportTelemetry(page)).poseFacing).toBe(startFacing);

    // A / D strafe when facing 90 deg left of corridor
    const strafeFacing = ((corridor.facing + 3) % 4) as Facing;
    await teleportViaInspector(page, {
      book: 'book1',
      mapId: 'book1:world',
      x: corridor.startX,
      y: corridor.startY,
      facing: strafeFacing,
    });
    await pressStep(page, 'strafeRight');
    expect((await readViewportTelemetry(page)).poseX).toBe(corridor.startX + delta.dx);
    await pressStep(page, 'strafeLeft');
    expect((await readViewportTelemetry(page)).poseX).toBe(corridor.startX);

    // Space / F interact on an unlocked door
    let doorMap = 'book1:town';
    let doorMatch = await findCellNeighborInAssetMap(page, 'book1', doorMap, 'unlockedDoor');
    if (!doorMatch) {
      doorMap = 'book1:mine';
      doorMatch = await findCellNeighborInAssetMap(page, 'book1', doorMap, 'unlockedDoor');
    }
    expect(doorMatch, 'Expected an unlocked door in Book I town or mine').not.toBeNull();
    if (!doorMatch) return;

    await teleportViaInspector(page, {
      book: 'book1',
      mapId: doorMap,
      x: doorMatch.standX,
      y: doorMatch.standY,
      facing: doorMatch.facing,
    });
    const beforeDoor = await captureCanvasPng(page);
    await pressInteract(page, 'KeyF', 320);
    const afterDoor = await captureCanvasPng(page);
    assertCanvasChanged(beforeDoor, afterDoor, { minDiffRatio: 0.02 });

    errors.assertClean();
    errors.dispose();
  });

  test('T1-11-02: Hero select (1-4) & panel hotkeys (I, M, J, Backquote, Escape)', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await gotoApp(page);
    await clearBrowserStorage(page);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');

    const heroCases = [
      { key: 'Digit2' as const, index: 1 },
      { key: 'Digit3' as const, index: 2 },
      { key: 'Digit4' as const, index: 3 },
      { key: 'Digit1' as const, index: 0 },
    ];
    for (const hc of heroCases) {
      await pressHotkey(page, hc.key);
      await expect(page.getByTestId('world-viewport')).toHaveAttribute(
        'data-active-hero',
        String(hc.index),
      );
      await expect(page.getByTestId(`hud-hero-${hc.index}`)).toHaveAttribute(
        'aria-pressed',
        'true',
      );
    }

    const overlays = [
      { key: 'KeyI' as const, testId: 'overlay-inventory' },
      { key: 'KeyM' as const, testId: 'overlay-map' },
      { key: 'KeyJ' as const, testId: 'overlay-journal' },
      { key: 'Backquote' as const, testId: 'dev-inspector' },
    ];

    for (const ov of overlays) {
      await pressHotkey(page, ov.key);
      await expect(page.getByTestId(ov.testId)).toBeVisible();
      await pressHotkey(page, 'Escape');
      await expect(page.getByTestId(ov.testId)).toBeHidden();
    }

    errors.assertClean();
    errors.dispose();
  });

  test('T1-11-03: Mouse canvas click interact & right-click freelook suppresses context menu', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await gotoApp(page);
    await clearBrowserStorage(page);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');

    // Verify contextmenu is defaultPrevented on #game-canvas during RMB freelook
    await page.evaluate(() => {
      const win = window as unknown as Record<string, unknown>;
      win['__ytCtxPrevented'] = null;
      const canvas = document.querySelector('#game-canvas');
      canvas?.addEventListener('contextmenu', (ev) => {
        win['__ytCtxPrevented'] = ev.defaultPrevented;
      });
    });

    const beforePng = await captureCanvasPng(page);
    let heldPng: Buffer = beforePng;
    let yawWhileHeld = 0;

    await performRmbFreelook(page, {
      dx: 110,
      dy: -45,
      onHeld: async () => {
        yawWhileHeld = (await readViewportTelemetry(page)).cameraYaw;
        heldPng = await captureCanvasPng(page);
      },
    });

    expect(Math.abs(yawWhileHeld)).toBeGreaterThan(2);
    assertCanvasChanged(beforePng, heldPng, { minDiffRatio: 0.04 });

    const canvasBox = await page.locator('#game-canvas').boundingBox();
    expect(canvasBox).not.toBeNull();
    if (canvasBox) {
      await page.mouse.click(canvasBox.x + canvasBox.width / 2, canvasBox.y + canvasBox.height / 2, {
        button: 'right',
      });
    }
    const ctxPrevented = await page.evaluate(
      () => (window as unknown as Record<string, unknown>)['__ytCtxPrevented'],
    );
    expect(ctxPrevented).toBe(true);

    // Left-click canvas while facing an unlocked door dispatches interact
    let doorMap = 'book1:town';
    let doorMatch = await findCellNeighborInAssetMap(page, 'book1', doorMap, 'unlockedDoor');
    if (!doorMatch) {
      doorMap = 'book1:mine';
      doorMatch = await findCellNeighborInAssetMap(page, 'book1', doorMap, 'unlockedDoor');
    }
    expect(doorMatch, 'Expected an unlocked door in Book I town or mine').not.toBeNull();
    if (!doorMatch || !canvasBox) return;

    await teleportViaInspector(page, {
      book: 'book1',
      mapId: doorMap,
      x: doorMatch.standX,
      y: doorMatch.standY,
      facing: doorMatch.facing,
    });
    const beforeClick = await captureCanvasPng(page);
    await page.mouse.click(
      canvasBox.x + canvasBox.width / 2,
      canvasBox.y + canvasBox.height / 2,
      { button: 'left' },
    );
    await page.waitForTimeout(320);
    await waitForAnimationFrames(page, 2);
    const afterClick = await captureCanvasPng(page);
    assertCanvasChanged(beforeClick, afterClick, { minDiffRatio: 0.02 });

    errors.assertClean();
    errors.dispose();
  });

  test('T1-11-05: Gamepad API polling drives movement, turns, interact & right-stick freelook', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await installSyntheticGamepad(page);
    await gotoApp(page);
    await clearBrowserStorage(page);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');
    await connectSyntheticGamepad(page);

    const corridor = await findPassableCorridorInAssetMap(page, 'book1', 'book1:world', 2);
    expect(corridor).not.toBeNull();
    if (!corridor) return;
    const delta = FACING_DELTAS[corridor.facing];

    await teleportViaInspector(page, {
      book: 'book1',
      mapId: 'book1:world',
      x: corridor.startX,
      y: corridor.startY,
      facing: corridor.facing,
    });

    // D-pad Up moves forward
    await pressGamepadButton(page, GAMEPAD_BUTTONS.DPAD_UP);
    const afterForward = await readViewportTelemetry(page);
    expect(afterForward.poseX).toBe(corridor.startX + delta.dx);
    expect(afterForward.poseY).toBe(corridor.startY + delta.dy);

    // RB shoulder turns right 90 degrees
    await pressGamepadButton(page, GAMEPAD_BUTTONS.RB);
    expect((await readViewportTelemetry(page)).poseFacing).toBe((corridor.facing + 1) % 4);

    // Right-stick deflects camera freelook and springs back when centered
    const beforeLook = await captureCanvasPng(page);
    await setGamepadRightStick(page, 0.85, -0.45, 220);
    const lookTelemetry = await readViewportTelemetry(page);
    expect(Math.abs(lookTelemetry.cameraYaw)).toBeGreaterThan(2);
    const duringLook = await captureCanvasPng(page);
    assertCanvasChanged(beforeLook, duringLook, { minDiffRatio: 0.03 });

    await setGamepadRightStick(page, 0, 0, 380);
    const springTelemetry = await readViewportTelemetry(page);
    expect(Math.abs(springTelemetry.cameraYaw)).toBeLessThanOrEqual(1.5);

    // A button triggers interact cleanly
    await pressGamepadButton(page, GAMEPAD_BUTTONS.A);
    await disconnectSyntheticGamepad(page);

    errors.assertClean();
    errors.dispose();
  });

  test('T1-11-06: Seamless switching between keyboard, mouse freelook, and HUD/button inputs', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await gotoApp(page);
    await clearBrowserStorage(page);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');

    const corridor = await findPassableCorridorInAssetMap(page, 'book1', 'book1:world', 2);
    expect(corridor).not.toBeNull();
    if (!corridor) return;
    const delta = FACING_DELTAS[corridor.facing];

    await teleportViaInspector(page, {
      book: 'book1',
      mapId: 'book1:world',
      x: corridor.startX,
      y: corridor.startY,
      facing: corridor.facing,
    });

    // 1. Keyboard forward step
    await pressStep(page, 'forward');
    expect((await readViewportTelemetry(page)).poseX).toBe(corridor.startX + delta.dx);

    // 2. Mouse RMB freelook + spring-back
    const beforeLook = await captureCanvasPng(page);
    await performRmbFreelook(page, { dx: 95, dy: -30, settleSpringMs: 360 });
    const afterLook = await captureCanvasPng(page);
    assertCanvasStable(beforeLook, afterLook, { maxDiffRatio: 0.04 });

    // 3. HUD button click (hero select + torch) followed by keyboard turn
    await page.getByTestId('hud-hero-2').click();
    await expect(page.getByTestId('world-viewport')).toHaveAttribute('data-active-hero', '2');

    await pressTurn(page, 'right');
    const finalTelemetry = await readViewportTelemetry(page);
    expect(finalTelemetry.poseFacing).toBe((corridor.facing + 1) % 4);
    expect(Math.abs(finalTelemetry.cameraYaw)).toBeLessThanOrEqual(1.0);

    errors.assertClean();
    errors.dispose();
  });
});

test.describe('Tier 1 — Area A11 (Mobile Touch): T1-11-04 Responsive TouchGamepad', () => {
  test.use({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 844 },
  });

  test('T1-11-04: TouchGamepad appears on touch devices with >=44px targets and drives movement', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await gotoApp(page);
    await clearBrowserStorage(page);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');

    const touchPad = page.getByTestId('touch-gamepad');
    await expect(touchPad).toBeVisible();

    const requiredButtons = [
      'touch-forward',
      'touch-back',
      'touch-turn-left',
      'touch-turn-right',
      'touch-strafe-left',
      'touch-strafe-right',
      'touch-interact',
    ] as const;

    for (const testId of requiredButtons) {
      const btn = page.getByTestId(testId);
      await expect(btn).toBeVisible();
      const box = await btn.boundingBox();
      expect(box, `Expected bounding box for ${testId}`).not.toBeNull();
      expect(box?.width ?? 0, `Expected ${testId} width >= 44px`).toBeGreaterThanOrEqual(44);
      expect(box?.height ?? 0, `Expected ${testId} height >= 44px`).toBeGreaterThanOrEqual(44);
    }

    const corridor = await findPassableCorridorInAssetMap(page, 'book1', 'book1:world', 2);
    expect(corridor).not.toBeNull();
    if (!corridor) return;
    const delta = FACING_DELTAS[corridor.facing];

    await teleportViaInspector(page, {
      book: 'book1',
      mapId: 'book1:world',
      x: corridor.startX,
      y: corridor.startY,
      facing: corridor.facing,
    });

    const beforePng = await captureCanvasPng(page);
    await tapTouchControl(page, 'forward');
    const afterStep = await readViewportTelemetry(page);
    expect(afterStep.poseX).toBe(corridor.startX + delta.dx);
    expect(afterStep.poseY).toBe(corridor.startY + delta.dy);
    const afterStepPng = await captureCanvasPng(page);
    assertCanvasChanged(beforePng, afterStepPng, { minDiffRatio: 0.04 });

    await tapTouchControl(page, 'turnRight');
    const afterTurn = await readViewportTelemetry(page);
    expect(afterTurn.poseFacing).toBe((corridor.facing + 1) % 4);

    errors.assertClean();
    errors.dispose();
  });
});
