import { expect, test } from '@playwright/test';
import {
  attachErrorCollectors,
  closeDevInspector,
  fetchAssetManifest,
  gotoApp,
  launchBookFromTome,
  openDevInspector,
  readHudPose,
  teleportViaInspector,
  waitForTomeReady,
} from '../helpers/app';
import {
  assertCanvasNonBlank,
  captureCanvasPng,
  waitForAnimationFrames,
} from '../helpers/webgl';

test.describe('Tier 2 — A13: DevInspector Edge Cases', () => {
  test('T2-13-01: Negative (-1, 10) and overflow (999, 999) teleport coordinates reject cleanly without moving camera', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await gotoApp(page);
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');

    const initialPose = await readHudPose(page);
    await openDevInspector(page);

    await teleportViaInspector(page, {
      book: 'book1',
      mapId: 'book1:world',
      x: -1,
      y: 10,
      keepOpen: true,
      expectError: true,
    });
    const errorAlert = page.getByTestId('inspector-teleport-error');
    await expect(errorAlert).toHaveAttribute('role', 'alert');

    const afterNeg = await readHudPose(page);
    expect(afterNeg.x).toBe(initialPose.x);
    expect(afterNeg.y).toBe(initialPose.y);

    await teleportViaInspector(page, {
      book: 'book1',
      mapId: 'book1:world',
      x: 999,
      y: 999,
      keepOpen: true,
      expectError: true,
    });
    await expect(errorAlert).toBeVisible();

    const afterOverflow = await readHudPose(page);
    expect(afterOverflow.x).toBe(initialPose.x);
    expect(afterOverflow.y).toBe(initialPose.y);

    await closeDevInspector(page);
    errors.assertClean();
    errors.dispose();
  });

  test('T2-13-02: Cross-book map dimension bounds (256x256 vs Ch.2 144x800 vs Tyrants 168x800) enforce exact limits', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await gotoApp(page);
    await waitForTomeReady(page);
    const manifest = await fetchAssetManifest(page);

    const book2Map = manifest.books.book2.maps[0];
    const book3Map = manifest.books.book3.maps[0];
    expect(book2Map, 'Expected Chapter 2 map entry in manifest').toBeDefined();
    expect(book3Map, 'Expected Tyrants map entry in manifest').toBeDefined();
    if (!book2Map || !book3Map) return;

    await launchBookFromTome(page, 'book2');
    const b2Pose = await readHudPose(page);
    await openDevInspector(page);

    // Test exact out-of-bounds X == width and Y == height for Chapter 2.
    await teleportViaInspector(page, {
      book: 'book2',
      mapId: book2Map.id,
      x: book2Map.width,
      y: 10,
      keepOpen: true,
      expectError: true,
    });
    await teleportViaInspector(page, {
      book: 'book2',
      mapId: book2Map.id,
      x: 10,
      y: book2Map.height,
      keepOpen: true,
      expectError: true,
    });
    const b2After = await readHudPose(page);
    expect(b2After.x).toBe(b2Pose.x);
    expect(b2After.y).toBe(b2Pose.y);

    // Switch to Tyrants (book3) at valid coords, then verify exact OOB bounds for Tyrants.
    await teleportViaInspector(page, {
      book: 'book3',
      mapId: book3Map.id,
      x: 10,
      y: 10,
      keepOpen: true,
    });
    await teleportViaInspector(page, {
      book: 'book3',
      mapId: book3Map.id,
      x: book3Map.width,
      y: 10,
      keepOpen: true,
      expectError: true,
    });
    await teleportViaInspector(page, {
      book: 'book3',
      mapId: book3Map.id,
      x: 10,
      y: book3Map.height,
      keepOpen: true,
      expectError: true,
    });
    const b3After = await readHudPose(page);
    expect(b3After.x).toBe(10);
    expect(b3After.y).toBe(10);

    await closeDevInspector(page);
    assertCanvasNonBlank(await captureCanvasPng(page), { minUniqueColors: 8 });
    errors.assertClean();
    errors.dispose();
  });

  test('T2-13-03: Empty and non-numeric NaN teleport inputs reject cleanly while preserving current pose', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await gotoApp(page);
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');

    const initialPose = await readHudPose(page);
    await openDevInspector(page);

    const xInput = page.getByTestId('inspector-x-input');
    const yInput = page.getByTestId('inspector-y-input');
    const goBtn = page.getByTestId('inspector-teleport-btn');
    const errAlert = page.getByTestId('inspector-teleport-error');

    // Empty coordinates.
    await xInput.fill('');
    await yInput.fill('');
    await goBtn.click();
    await expect(errAlert).toBeVisible({ timeout: 5_000 });
    await expect(errAlert).toHaveAttribute('role', 'alert');

    // Non-numeric / NaN input via DOM value assignment (covers both type="text" and type="number").
    await page.evaluate(() => {
      const xEl = document.querySelector('[data-testid="inspector-x-input"]');
      const yEl = document.querySelector('[data-testid="inspector-y-input"]');
      if (xEl instanceof HTMLInputElement) {
        xEl.type = 'text';
        xEl.value = 'abc';
        xEl.dispatchEvent(new Event('input', { bubbles: true }));
      }
      if (yEl instanceof HTMLInputElement) {
        yEl.type = 'text';
        yEl.value = 'NaN';
        yEl.dispatchEvent(new Event('input', { bubbles: true }));
      }
    });
    await goBtn.click();
    await expect(errAlert).toBeVisible({ timeout: 5_000 });

    const afterPose = await readHudPose(page);
    expect(afterPose.x).toBe(initialPose.x);
    expect(afterPose.y).toBe(initialPose.y);

    await closeDevInspector(page);
    errors.assertClean();
    errors.dispose();
  });

  test('T2-13-04: Pressing Backquote on TomeLauncher never throws null-map errors and world inspector still opens', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await gotoApp(page);
    await waitForTomeReady(page);

    // Press Backquote while on TomeLauncher — must either open safely or no-op with zero errors.
    await page.keyboard.press('Backquote');
    await waitForAnimationFrames(page, 3);

    const drawer = page.getByTestId('dev-inspector');
    if (await drawer.isVisible()) {
      await closeDevInspector(page);
      await expect(drawer).toBeHidden();
    }

    await expect(page.getByTestId('app-shell')).toHaveAttribute('data-screen', 'tome');
    await expect(page.getByTestId('tome-launcher')).toBeVisible();

    // Now enter Book I world and confirm Backquote opens DevInspector normally.
    await launchBookFromTome(page, 'book1');
    await page.keyboard.press('Backquote');
    await expect(drawer).toBeVisible({ timeout: 5_000 });
    await page.keyboard.press('Backquote');
    await expect(drawer).toBeHidden({ timeout: 5_000 });

    errors.assertClean();
    errors.dispose();
  });

  test('T2-13-05: Rapidly cycling all DevInspector panels & controls causes zero render or interval errors', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await gotoApp(page);
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');

    await openDevInspector(page);
    const drawer = page.getByTestId('dev-inspector');
    await expect(drawer).toBeVisible();

    // Perform two rapid sweeps across every DevInspector section & control.
    for (let sweep = 0; sweep < 2; sweep += 1) {
      await expect(page.getByTestId('inspector-cell-flags')).toBeVisible();

      const atlasSelect = page.getByTestId('inspector-atlas-select');
      const atlasOpts = await atlasSelect.evaluate((el) =>
        el instanceof HTMLSelectElement ? Array.from(el.options).map((o) => o.value) : [],
      );
      const nextAtlas = atlasOpts[sweep % Math.max(1, atlasOpts.length)];
      if (nextAtlas !== undefined) {
        await atlasSelect.selectOption(nextAtlas);
      }

      const monsterSelect = page.getByTestId('inspector-monster-select');
      const monsterOpts = await monsterSelect.evaluate((el) =>
        el instanceof HTMLSelectElement ? Array.from(el.options).map((o) => o.value) : [],
      );
      const nextMonster = monsterOpts[sweep % Math.max(1, monsterOpts.length)];
      if (nextMonster !== undefined) {
        await monsterSelect.selectOption(nextMonster);
      }
      await page.getByTestId('inspector-anim-attack').click();
      await page.getByTestId('inspector-anim-idle').click();

      await page.getByTestId('inspector-lighting-select').selectOption(sweep === 0 ? 'mine' : 'outdoor');

      const saveJsonText = await page.getByTestId('inspector-save-json').inputValue();
      expect(saveJsonText.trim().length).toBeGreaterThan(2);
      expect(() => JSON.parse(saveJsonText)).not.toThrow();

      await waitForAnimationFrames(page, 2);
    }

    await closeDevInspector(page);
    assertCanvasNonBlank(await captureCanvasPng(page), { minUniqueColors: 8 });
    errors.assertClean();
    errors.dispose();
  });

  test('T2-13-06: DevInspector drawer at 320x568 mobile width stays non-overflowing and dismisses via Close & Escape', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await page.setViewportSize({ width: 320, height: 568 });
    await gotoApp(page);
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');

    await openDevInspector(page);
    const drawer = page.getByTestId('dev-inspector');
    await expect(drawer).toBeVisible();

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(
      overflow,
      `Expected no horizontal page overflow with DevInspector open at 320x568 (scrollWidth=${overflow})`,
    ).toBeLessThanOrEqual(320);

    const box = await drawer.boundingBox();
    expect(box).not.toBeNull();
    expect(box?.x ?? -1).toBeGreaterThanOrEqual(0);
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(321);

    // Dismiss via Close button.
    const closeBtn = page.getByTestId('inspector-close-btn');
    await closeBtn.scrollIntoViewIfNeeded();
    await expect(closeBtn).toBeVisible();
    await closeBtn.click();
    await expect(drawer).toBeHidden();

    // Reopen and dismiss via Escape.
    await openDevInspector(page);
    await page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();

    errors.assertClean();
    errors.dispose();
  });
});
