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
  assertAudioHealthy,
  assertSfxTriggered,
  installWebAudioSpy,
  markAudioCheckpoint,
} from '../helpers/audio';
import {
  connectSyntheticGamepad,
  disconnectSyntheticGamepad,
  GAMEPAD_BUTTONS,
  installSyntheticGamepad,
  pressGamepadButton,
  pressInteract,
  pressStep,
  setGamepadRightStick,
  tapTouchControl,
} from '../helpers/input';
import {
  assertCanvasChanged,
  assertCanvasNonBlank,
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

async function locateBook1UnlockedDoor(
  page: Parameters<typeof findCellNeighborInAssetMap>[0],
) {
  const candidates = ['book1:town', 'book1:world', 'book1:mine'] as const;
  for (const mapId of candidates) {
    const match = await findCellNeighborInAssetMap(page, 'book1', mapId, 'unlockedDoor');
    if (match) {
      return { mapId, match };
    }
  }
  return null;
}

test.describe('Tier 3 — Keyboard & Gamepad Input, GridCameraRig, Doors & Dirty Chunk Rebuild', () => {
  test('T3-16: keyboard movement is blocked by closed door until Space opens it with SFX and dirty chunk rebuild, then W steps through', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await installWebAudioSpy(page);

    await gotoApp(page);
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');

    const foundDoor = await locateBook1UnlockedDoor(page);
    expect(
      foundDoor,
      'Expected at least one closed unlocked door with a passable neighbor in Book I maps',
    ).not.toBeNull();

    const { mapId, match } = foundDoor!;
    await teleportViaInspector(page, {
      book: 'book1',
      mapId,
      x: match.standX,
      y: match.standY,
      facing: match.facing,
    });

    const closedDoorPng = await captureCanvasPng(page);
    assertCanvasNonBlank(closedDoorPng);

    // Attempt W step into the closed door -> pose must remain blocked
    await pressStep(page, 'forward');
    const blockedPose = await readViewportTelemetry(page);
    expect(blockedPose.poseX).toBe(match.standX);
    expect(blockedPose.poseY).toBe(match.standY);

    // Press Space to open the door -> SFX plays and dirty chunk rebuild updates the 3D scene
    const doorCp = await markAudioCheckpoint(page);
    await pressInteract(page, 'Space', 220);

    await assertSfxTriggered(page, doorCp, 1);
    await expect(page.getByTestId('hud-status-log')).not.toHaveText('');

    const openDoorPng = await captureCanvasPng(page);
    assertCanvasNonBlank(openDoorPng);
    assertCanvasChanged(closedDoorPng, openDoorPng, { minDiffRatio: 0.01 });

    // Press W again -> party steps cleanly through the opened doorway
    await pressStep(page, 'forward');
    const steppedPose = await readViewportTelemetry(page);
    expect(steppedPose.poseX).toBe(match.targetX);
    expect(steppedPose.poseY).toBe(match.targetY);

    const throughDoorPng = await captureCanvasPng(page);
    assertCanvasNonBlank(throughDoorPng);
    assertCanvasChanged(openDoorPng, throughDoorPng, { minDiffRatio: 0.015 });

    await assertAudioHealthy(page);
    errors.assertClean();
  });

  test('T3-18: synthetic Gamepad API drives D-pad step, RB turn, right-stick freelook with spring-back, and A-button door interaction', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await installWebAudioSpy(page);
    await installSyntheticGamepad(page);

    await gotoApp(page);
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');
    await connectSyntheticGamepad(page);

    const corridor = await findPassableCorridorInAssetMap(page, 'book1', 'book1:world', 3);
    expect(corridor, 'Expected a 3-cell passable corridor in book1:world').not.toBeNull();

    await teleportViaInspector(page, {
      book: 'book1',
      mapId: 'book1:world',
      x: corridor!.startX,
      y: corridor!.startY,
      facing: corridor!.facing,
    });

    const startPose = await readViewportTelemetry(page);
    const basePng = await captureCanvasPng(page);
    assertCanvasNonBlank(basePng);

    // 1. D-Pad Up steps 1 cell forward
    const stepDelta = FACING_DELTAS[corridor!.facing];
    await pressGamepadButton(page, GAMEPAD_BUTTONS.DPAD_UP);
    const afterStep = await readViewportTelemetry(page);
    expect(afterStep.poseX).toBe(startPose.poseX + stepDelta.dx);
    expect(afterStep.poseY).toBe(startPose.poseY + stepDelta.dy);
    const afterStepPng = await captureCanvasPng(page);
    assertCanvasNonBlank(afterStepPng);
    assertCanvasChanged(basePng, afterStepPng, { minDiffRatio: 0.015 });

    // 2. RB turns right (+1 mod 4)
    await pressGamepadButton(page, GAMEPAD_BUTTONS.RB);
    const afterTurn = await readViewportTelemetry(page);
    expect(afterTurn.poseFacing).toBe((startPose.poseFacing + 1) % 4);
    const afterTurnPng = await captureCanvasPng(page);
    assertCanvasNonBlank(afterTurnPng);
    assertCanvasChanged(afterStepPng, afterTurnPng, { minDiffRatio: 0.02 });

    // 3. Right-stick freelook deflection -> canvas shifts & yaw/pitch telemetry deflects
    const preFreelookPng = await captureCanvasPng(page);
    await setGamepadRightStick(page, 0.8, -0.4, 240);
    const deflectedTelemetry = await readViewportTelemetry(page);
    expect(
      Math.max(Math.abs(deflectedTelemetry.cameraYaw), Math.abs(deflectedTelemetry.cameraPitch)),
      `Expected right-stick freelook to deflect camera yaw (${deflectedTelemetry.cameraYaw}) or pitch (${deflectedTelemetry.cameraPitch})`,
    ).toBeGreaterThan(1.0);
    const deflectedPng = await captureCanvasPng(page);
    assertCanvasNonBlank(deflectedPng);
    assertCanvasChanged(preFreelookPng, deflectedPng, { minDiffRatio: 0.02 });

    // 4. Center right stick -> spring-back returns camera toward baseline
    await setGamepadRightStick(page, 0, 0, 420);
    await waitForAnimationFrames(page, 3);
    const sprungTelemetry = await readViewportTelemetry(page);
    expect(Math.abs(sprungTelemetry.cameraYaw)).toBeLessThanOrEqual(2.5);
    expect(Math.abs(sprungTelemetry.cameraPitch)).toBeLessThanOrEqual(2.5);
    const sprungPng = await captureCanvasPng(page);
    assertCanvasStable(preFreelookPng, sprungPng, { maxDiffRatio: 0.08, channelThreshold: 14 });

    // 5. Press A facing an unlocked door -> door opens with SFX & dirty chunk rebuild
    const foundDoor = await locateBook1UnlockedDoor(page);
    expect(foundDoor, 'Expected an unlocked door in Book I maps').not.toBeNull();
    await teleportViaInspector(page, {
      book: 'book1',
      mapId: foundDoor!.mapId,
      x: foundDoor!.match.standX,
      y: foundDoor!.match.standY,
      facing: foundDoor!.match.facing,
    });

    const beforeDoorPng = await captureCanvasPng(page);
    const interactCp = await markAudioCheckpoint(page);
    await pressGamepadButton(page, GAMEPAD_BUTTONS.A);

    await assertSfxTriggered(page, interactCp, 1);
    const afterDoorPng = await captureCanvasPng(page);
    assertCanvasChanged(beforeDoorPng, afterDoorPng, { minDiffRatio: 0.01 });

    await disconnectSyntheticGamepad(page);
    await assertAudioHealthy(page);
    errors.assertClean();
  });
});

test.describe('Tier 3 — TouchGamepad Mobile Viewport (390x844, hasTouch)', () => {
  test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });

  test('T3-17: TouchGamepad auto-renders on mobile touch viewport and drives camera movement and door interaction identically to keyboard', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await installWebAudioSpy(page);

    await gotoApp(page);
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');

    // TouchGamepad must auto-render with touch-friendly >= 44x44 controls
    const touchPad = page.getByTestId('touch-gamepad');
    await expect(touchPad).toBeVisible();

    for (const controlId of ['touch-forward', 'touch-turn-right', 'touch-interact']) {
      const box = await page.getByTestId(controlId).boundingBox();
      expect(box, `Expected ${controlId} to be visible`).not.toBeNull();
      expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    }

    const corridor = await findPassableCorridorInAssetMap(page, 'book1', 'book1:world', 3);
    expect(corridor, 'Expected a 3-cell passable corridor in book1:world').not.toBeNull();

    await teleportViaInspector(page, {
      book: 'book1',
      mapId: 'book1:world',
      x: corridor!.startX,
      y: corridor!.startY,
      facing: corridor!.facing,
    });

    const basePose = await readViewportTelemetry(page);
    const basePng = await captureCanvasPng(page);
    assertCanvasNonBlank(basePng);

    // Tap Turn Right then Turn Left via TouchGamepad
    await tapTouchControl(page, 'turnRight');
    const turnedPose = await readViewportTelemetry(page);
    expect(turnedPose.poseFacing).toBe((basePose.poseFacing + 1) % 4);
    const turnedPng = await captureCanvasPng(page);
    assertCanvasChanged(basePng, turnedPng, { minDiffRatio: 0.02 });

    await tapTouchControl(page, 'turnLeft');
    const restoredFacing = await readViewportTelemetry(page);
    expect(restoredFacing.poseFacing).toBe(basePose.poseFacing);

    // Tap Forward along corridor
    const delta = FACING_DELTAS[corridor!.facing];
    await tapTouchControl(page, 'forward');
    const steppedPose = await readViewportTelemetry(page);
    expect(steppedPose.poseX).toBe(basePose.poseX + delta.dx);
    expect(steppedPose.poseY).toBe(basePose.poseY + delta.dy);
    const steppedPng = await captureCanvasPng(page);
    assertCanvasChanged(basePng, steppedPng, { minDiffRatio: 0.015 });

    // Face a closed unlocked door and tap Interact + Forward via TouchGamepad
    const foundDoor = await locateBook1UnlockedDoor(page);
    expect(foundDoor, 'Expected an unlocked door in Book I maps').not.toBeNull();

    await teleportViaInspector(page, {
      book: 'book1',
      mapId: foundDoor!.mapId,
      x: foundDoor!.match.standX,
      y: foundDoor!.match.standY,
      facing: foundDoor!.match.facing,
    });

    const beforeDoorPng = await captureCanvasPng(page);
    const interactCp = await markAudioCheckpoint(page);
    await tapTouchControl(page, 'interact');

    await assertSfxTriggered(page, interactCp, 1);
    const openDoorPng = await captureCanvasPng(page);
    assertCanvasChanged(beforeDoorPng, openDoorPng, { minDiffRatio: 0.01 });

    await tapTouchControl(page, 'forward');
    const throughPose = await readViewportTelemetry(page);
    expect(throughPose.poseX).toBe(foundDoor!.match.targetX);
    expect(throughPose.poseY).toBe(foundDoor!.match.targetY);

    await assertAudioHealthy(page);
    errors.assertClean();
  });
});
