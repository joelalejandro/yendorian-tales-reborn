import { expect, test } from '@playwright/test';
import {
  attachErrorCollectors,
  closeDevInspector,
  findPassableCorridorInAssetMap,
  gotoApp,
  launchBookFromTome,
  openDevInspector,
  openSettingsDialog,
  readViewportTelemetry,
  teleportViaInspector,
  waitForTomeReady,
} from '../helpers/app';
import {
  connectSyntheticGamepad,
  disconnectSyntheticGamepad,
  installSyntheticGamepad,
  pressStep,
  setGamepadLeftStick,
  setGamepadRightStick,
} from '../helpers/input';
import { waitForAnimationFrames } from '../helpers/webgl';

test.describe('Tier 2 — A11: Unified Input Controls Edge Cases', () => {
  test('T2-11-01: Typing movement & panel hotkeys inside focused <input> suppresses all world actions', async ({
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

    const before = await readViewportTelemetry(page);

    // Open Saves dialog and focus text <input>.
    await page.getByTestId('hud-saves-btn').click();
    await expect(page.getByTestId('save-dialog')).toBeVisible();

    const nameInput = page.getByTestId('save-name-input');
    await nameInput.click();
    await nameInput.fill('');
    await page.keyboard.type('wasdqe1234imj ');
    await waitForAnimationFrames(page, 3);

    await expect(nameInput).toHaveValue('wasdqe1234imj ');

    const after = await readViewportTelemetry(page);
    expect(after.poseX).toBe(before.poseX);
    expect(after.poseY).toBe(before.poseY);
    expect(after.poseFacing).toBe(before.poseFacing);
    expect(after.activeHero).toBe(before.activeHero);
    await expect(page.getByTestId('dev-inspector')).toBeHidden();

    await page.getByTestId('save-dialog-close').click();
    errors.assertClean();
    errors.dispose();
  });

  test('T2-11-02: Focus suppression in <textarea> and <select> blocks world movement and turns', async ({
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

    const before = await readViewportTelemetry(page);
    await openDevInspector(page);

    // 1. Focused <textarea> suppresses WASD/QE/Space.
    const textarea = page.getByTestId('inspector-save-json');
    await textarea.focus();
    for (const key of ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'Space'] as const) {
      await page.keyboard.press(key);
    }
    await waitForAnimationFrames(page, 2);

    const afterTextarea = await readViewportTelemetry(page);
    expect(afterTextarea.poseX).toBe(before.poseX);
    expect(afterTextarea.poseY).toBe(before.poseY);
    expect(afterTextarea.poseFacing).toBe(before.poseFacing);

    // 2. Focused <select> suppresses WASD/QE.
    const select = page.getByTestId('inspector-lighting-select');
    await select.focus();
    for (const key of ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE'] as const) {
      await page.keyboard.press(key);
    }
    await waitForAnimationFrames(page, 2);

    const afterSelect = await readViewportTelemetry(page);
    expect(afterSelect.poseX).toBe(before.poseX);
    expect(afterSelect.poseY).toBe(before.poseY);
    expect(afterSelect.poseFacing).toBe(before.poseFacing);

    await closeDevInspector(page);
    errors.assertClean();
    errors.dispose();
  });

  test('T2-11-03: Escape bypasses focus suppression inside <input> and <select> to close active drawer/dialog', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await gotoApp(page);
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');

    // 1. Escape while focused inside DevInspector <input> closes DevInspector.
    await openDevInspector(page);
    const xInput = page.getByTestId('inspector-x-input');
    await xInput.focus();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('dev-inspector')).toBeHidden({ timeout: 5_000 });

    // 2. Escape while focused inside Settings <select> closes Settings dialog.
    await openSettingsDialog(page);
    await page.getByTestId('setting-viewport-mode').focus();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('settings-dialog')).toBeHidden({ timeout: 5_000 });

    errors.assertClean();
    errors.dispose();
  });

  test('T2-11-04: Window blur releases held movement keys and freelook with zero phantom repeat steps', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await gotoApp(page);
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');

    const corridor = await findPassableCorridorInAssetMap(page, 'book1', 'book1:world', 5);
    expect(corridor).not.toBeNull();
    if (!corridor) return;

    await teleportViaInspector(page, {
      book: 'book1',
      mapId: 'book1:world',
      x: corridor.startX,
      y: corridor.startY,
      facing: corridor.facing,
    });

    // Hold W, then trigger window blur without firing keyup first.
    await page.keyboard.down('KeyW');
    await page.waitForTimeout(80);
    await page.evaluate(() => {
      window.dispatchEvent(new Event('blur'));
    });
    await page.waitForTimeout(350);
    const poseAfterBlur = await readViewportTelemetry(page);

    // Wait another 400ms to ensure no stuck repeat movement continues.
    await page.waitForTimeout(400);
    const poseLater = await readViewportTelemetry(page);
    expect(poseLater.poseX).toBe(poseAfterBlur.poseX);
    expect(poseLater.poseY).toBe(poseAfterBlur.poseY);

    await page.keyboard.up('KeyW');

    // Also verify blur ends active RMB freelook.
    const box = await page.locator('#game-canvas').boundingBox();
    expect(box).not.toBeNull();
    const cx = (box?.x ?? 0) + (box?.width ?? 1280) / 2;
    const cy = (box?.y ?? 0) + (box?.height ?? 720) / 2;

    await page.mouse.move(cx, cy);
    await page.mouse.down({ button: 'right' });
    try {
      await page.mouse.move(cx + 150, cy - 50, { steps: 6 });
      await waitForAnimationFrames(page, 2);
      await page.evaluate(() => {
        window.dispatchEvent(new Event('blur'));
      });
      await expect
        .poll(
          async () => {
            const t = await readViewportTelemetry(page);
            return Math.abs(t.cameraYaw) <= 1.0 && Math.abs(t.cameraPitch) <= 1.0;
          },
          { timeout: 3_000 },
        )
        .toBe(true);
    } finally {
      await page.mouse.up({ button: 'right' });
    }

    errors.assertClean();
    errors.dispose();
  });

  test('T2-11-05: Gamepad stick values inside deadzone (0.05) trigger zero movement and disconnect is clean', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await installSyntheticGamepad(page);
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

    await connectSyntheticGamepad(page);
    const before = await readViewportTelemetry(page);

    // Apply tiny sub-deadzone deflections to both sticks.
    await setGamepadLeftStick(page, 0.05, -0.05, 220);
    await setGamepadRightStick(page, 0.05, 0.05, 220);

    const duringDeadzone = await readViewportTelemetry(page);
    expect(duringDeadzone.poseX).toBe(before.poseX);
    expect(duringDeadzone.poseY).toBe(before.poseY);
    expect(duringDeadzone.poseFacing).toBe(before.poseFacing);
    expect(Math.abs(duringDeadzone.cameraYaw)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(duringDeadzone.cameraPitch)).toBeLessThanOrEqual(0.5);

    // Disconnect gamepad abruptly — polling must not throw and keyboard remains usable.
    await disconnectSyntheticGamepad(page);
    await page.waitForTimeout(250);

    await pressStep(page, 'forward');
    const afterKeyboard = await readViewportTelemetry(page);
    expect(afterKeyboard.poseX !== before.poseX || afterKeyboard.poseY !== before.poseY).toBe(true);

    errors.assertClean();
    errors.dispose();
  });
});

test.describe('Tier 2 — A11: Fine-Pointer Desktop TouchGamepad Visibility', () => {
  test.use({
    hasTouch: false,
    viewport: { width: 1280, height: 720 },
  });

  test('T2-11-06: TouchGamepad stays hidden on fine-pointer desktop viewport (1280x720)', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await gotoApp(page);
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');

    const touchGamepad = page.getByTestId('touch-gamepad');
    await expect(touchGamepad).toBeHidden();

    errors.assertClean();
    errors.dispose();
  });
});
