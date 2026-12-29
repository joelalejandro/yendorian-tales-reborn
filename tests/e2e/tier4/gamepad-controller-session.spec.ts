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
import {
  connectSyntheticGamepad,
  disconnectSyntheticGamepad,
  GAMEPAD_BUTTONS,
  installSyntheticGamepad,
  pressGamepadButton,
  setGamepadRightStick,
} from '../helpers/input';
import {
  assertCanvasChanged,
  assertCanvasNonBlank,
  assertCanvasStable,
  captureCanvasPng,
  waitForAnimationFrames,
} from '../helpers/webgl';

test.describe('Tier 4 — T4-06: Gamepad Controller Session', () => {
  test('T4-06: Synthetic navigator.getGamepads polling -> D-pad step & turn -> right-stick freelook sweep & spring-back -> A-button interact', async ({
    page,
  }) => {
    test.setTimeout(60_000);

    const errors = attachErrorCollectors(page);
    await installWebAudioSpy(page);
    await installSyntheticGamepad(page);

    // 1. Boot TomeLauncher, launch Book I, and connect synthetic W3C Standard Gamepad
    await gotoApp(page);
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');
    await connectSyntheticGamepad(page, 'Yendorian Standard Pad (STANDARD GAMEPAD)');

    // 2. Position on a passable corridor and drive D-pad Up step & Shoulder/D-pad turn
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

    // D-pad Up -> forward grid step
    await pressGamepadButton(page, GAMEPAD_BUTTONS.DPAD_UP);
    const afterStepPose = await readHudPose(page);
    const secondCell = corridor.cells[1];
    expect(secondCell).toBeDefined();
    if (secondCell) {
      expect(afterStepPose.x).toBe(secondCell.x);
      expect(afterStepPose.y).toBe(secondCell.y);
    }
    const steppedPng = await captureCanvasPng(page);
    assertCanvasChanged(baselinePng, steppedPng, { minDiffRatio: 0.02 });

    // Right Bumper (RB) -> 90-degree right turn; Left Bumper (LB) -> back to original heading
    const headingBeforeTurn = afterStepPose.facingIndex;
    await pressGamepadButton(page, GAMEPAD_BUTTONS.RB);
    const afterTurnRight = await readHudPose(page);
    expect(afterTurnRight.facingIndex).toBe((headingBeforeTurn + 1) % 4);
    const turnedPng = await captureCanvasPng(page);
    assertCanvasChanged(steppedPng, turnedPng, { minDiffRatio: 0.02 });

    await pressGamepadButton(page, GAMEPAD_BUTTONS.LB);
    const afterTurnLeft = await readHudPose(page);
    expect(afterTurnLeft.facingIndex).toBe(headingBeforeTurn);

    // 3. Right-stick freelook sweep (horizontal + vertical) and spring-back to cardinal alignment
    const preLookPng = await captureCanvasPng(page);
    await setGamepadRightStick(page, 0.85, -0.45, 220);

    const deflectedTel = await readViewportTelemetry(page);
    expect(deflectedTel.poseFacing).toBe(headingBeforeTurn);
    expect(Math.abs(deflectedTel.cameraYaw)).toBeGreaterThan(5);
    expect(Math.abs(deflectedTel.cameraYaw)).toBeLessThanOrEqual(65.5);
    expect(Math.abs(deflectedTel.cameraPitch)).toBeLessThanOrEqual(35.5);

    const deflectedPng = await captureCanvasPng(page);
    assertCanvasChanged(preLookPng, deflectedPng, { minDiffRatio: 0.03 });

    // Sweep opposite quadrant
    await setGamepadRightStick(page, -0.8, 0.4, 220);
    const oppositePng = await captureCanvasPng(page);
    assertCanvasChanged(deflectedPng, oppositePng, { minDiffRatio: 0.03 });

    // Release right stick to center (0, 0) and confirm spring-back settles near baseline
    await setGamepadRightStick(page, 0, 0, 400);
    await waitForAnimationFrames(page, 3);

    const sprungTel = await readViewportTelemetry(page);
    expect(Math.abs(sprungTel.cameraYaw)).toBeLessThanOrEqual(1.5);
    expect(Math.abs(sprungTel.cameraPitch)).toBeLessThanOrEqual(1.5);

    const sprungPng = await captureCanvasPng(page);
    assertCanvasStable(preLookPng, sprungPng, { maxDiffRatio: 0.05 });

    // 4. Press A button facing an unlocked town door to verify interaction
    const doorMatch =
      (await findCellNeighborInAssetMap(page, 'book1', 'book1:town', 'unlockedDoor')) ??
      (await findCellNeighborInAssetMap(page, 'book1', 'book1:town', 'door'));
    expect(doorMatch).not.toBeNull();
    if (!doorMatch) {
      throw new Error('Expected an accessible door in book1:town');
    }

    await teleportViaInspector(page, {
      book: 'book1',
      mapId: 'book1:town',
      x: doorMatch.standX,
      y: doorMatch.standY,
      facing: doorMatch.facing,
    });

    const preDoorPng = await captureCanvasPng(page);
    await pressGamepadButton(page, GAMEPAD_BUTTONS.A);
    const postDoorPng = await captureCanvasPng(page);
    assertCanvasNonBlank(postDoorPng);
    assertCanvasChanged(preDoorPng, postDoorPng, { minDiffRatio: 0.01 });

    // Clean disconnect of synthetic gamepad causes zero errors
    await disconnectSyntheticGamepad(page);
    errors.assertClean();
  });
});
