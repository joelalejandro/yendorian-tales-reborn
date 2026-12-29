import { expect, test } from '@playwright/test';
import {
  attachErrorCollectors,
  gotoApp,
  readViewportTelemetry,
  waitForTomeReady,
  waitForWorldReady,
} from '../helpers/app';
import {
  assertAudioHealthy,
  assertCrossfadeOrTrackSwitch,
  assertOpl2SynthActive,
  installWebAudioSpy,
  markAudioCheckpoint,
} from '../helpers/audio';
import { pressTurn } from '../helpers/input';
import {
  assertCanvasChanged,
  assertCanvasNonBlank,
  captureCanvasPng,
  FULL_CANVAS_CROP,
  waitForAnimationFrames,
} from '../helpers/webgl';

test.describe('Tier 3 — CutscenePlayer, Synchronized Subtitles & Audio Gameplay Transitions', () => {
  test('T3-14: CutscenePlayer renders 318x198 VGA painting with OPL2/SFX audio, synchronized subtitles, and clean pause/resume', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await installWebAudioSpy(page);

    await gotoApp(page);
    await waitForTomeReady(page);

    // Launch Tyrants of Thaine intro cutscene from TomeLauncher
    await page.getByTestId('cutscene-book3').click();

    await expect(page.getByTestId('app-shell')).toHaveAttribute('data-screen', 'cutscene');
    const player = page.getByTestId('cutscene-player');
    await expect(player).toBeVisible();
    await expect(player).toHaveAttribute('data-book', 'book3');
    await expect(player).toHaveAttribute('data-paused', 'false');

    // Verify 318x198 VGA painting renders non-blank at ~1.606 aspect ratio
    const painting = page.getByTestId('cutscene-image');
    await expect(painting).toBeVisible();
    const box = await painting.boundingBox();
    expect(box, 'Expected cutscene-image to have a visible bounding box').not.toBeNull();
    const ratio = (box?.width ?? 0) / Math.max(1, box?.height ?? 1);
    const expectedRatio = 318 / 198;
    expect(
      Math.abs(ratio - expectedRatio),
      `Expected cutscene painting aspect ratio ~${expectedRatio.toFixed(3)} ± 0.08, got ${ratio.toFixed(3)}`,
    ).toBeLessThanOrEqual(0.08);

    await waitForAnimationFrames(page, 2);
    const paintingPng = await painting.screenshot({ type: 'png', animations: 'allow' });
    assertCanvasNonBlank(paintingPng, {
      region: FULL_CANVAS_CROP,
      minStdDev: 1.5,
      minNonBgRatio: 0.05,
    });

    // Verify slide indicator & synchronized subtitle live region
    const indicator = page.getByTestId('cutscene-slide-indicator');
    await expect(indicator).toBeVisible();
    const slideTotal = Number.parseInt((await indicator.getAttribute('data-slide-total')) ?? '0', 10);
    expect(slideTotal).toBeGreaterThanOrEqual(1);

    const subtitle = page.getByTestId('cutscene-subtitle');
    await expect(subtitle).toBeVisible();
    await expect(subtitle).toHaveAttribute('role', 'status');
    await expect(subtitle).toHaveAttribute('aria-live', 'polite');
    await expect(subtitle).not.toHaveText('');

    // Verify OPL2 cutscene audio is active
    await assertOpl2SynthActive(page);
    const telemetry = await readViewportTelemetry(page);
    expect(telemetry.musicMood).toBe('cutscene');

    // Pause cutscene and confirm timeline freezes cleanly
    const pauseBtn = page.getByTestId('cutscene-pause-btn');
    await pauseBtn.click();
    await expect(player).toHaveAttribute('data-paused', 'true');
    await expect(pauseBtn).toHaveAttribute('aria-pressed', 'true');

    const pausedSlide = await painting.getAttribute('data-slide-index');
    const pausedSubtitle = ((await subtitle.textContent()) ?? '').trim();
    await page.waitForTimeout(600);

    expect(await painting.getAttribute('data-slide-index')).toBe(pausedSlide);
    expect(((await subtitle.textContent()) ?? '').trim()).toBe(pausedSubtitle);

    // Resume cutscene and advance slide cleanly
    await pauseBtn.click();
    await expect(player).toHaveAttribute('data-paused', 'false');
    await expect(pauseBtn).toHaveAttribute('aria-pressed', 'false');

    if (slideTotal > 1) {
      await page.getByTestId('cutscene-next-btn').click();
      await expect
        .poll(async () => painting.getAttribute('data-slide-index'), {
          timeout: 4_000,
          message: 'Expected cutscene slide index to advance after resume + Next',
        })
        .not.toBe(pausedSlide);
    }

    await assertAudioHealthy(page);
    errors.assertClean();
  });

  test('T3-15: skipping CutscenePlayer unmounts overlay, crossfades OPL2 from cutscene to gameplay mood, and unlocks immediate movement', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await installWebAudioSpy(page);

    await gotoApp(page);
    await waitForTomeReady(page);

    // Start Chapter 2 intro cutscene
    await page.getByTestId('cutscene-book2').click();
    await expect(page.getByTestId('app-shell')).toHaveAttribute('data-screen', 'cutscene');
    await expect(page.getByTestId('cutscene-player')).toBeVisible();
    await expect(page.getByTestId('cutscene-image')).toBeVisible();

    await assertOpl2SynthActive(page);
    const cutsceneTelemetry = await readViewportTelemetry(page);
    expect(cutsceneTelemetry.musicMood).toBe('cutscene');

    // Skip cutscene and observe clean transition into live Book II world
    const skipCp = await markAudioCheckpoint(page);
    await page.getByTestId('cutscene-skip-btn').click();

    await waitForWorldReady(page);
    await expect(page.getByTestId('cutscene-player')).toBeHidden();

    const worldTelemetry = await readViewportTelemetry(page);
    expect(worldTelemetry.screen).toBe('world');
    expect(worldTelemetry.book).toBe('book2');
    expect(worldTelemetry.musicMood).not.toBe('cutscene');

    await assertCrossfadeOrTrackSwitch(page, skipCp);

    // Live WebGL2 canvas must immediately accept keyboard turn input (E / Q)
    const beforeTurnPng = await captureCanvasPng(page);
    assertCanvasNonBlank(beforeTurnPng);
    const initialFacing = worldTelemetry.poseFacing;

    await pressTurn(page, 'right');
    const afterRight = await readViewportTelemetry(page);
    expect(afterRight.poseFacing).toBe((initialFacing + 1) % 4);
    const afterRightPng = await captureCanvasPng(page);
    assertCanvasNonBlank(afterRightPng);
    assertCanvasChanged(beforeTurnPng, afterRightPng, { minDiffRatio: 0.02 });

    await pressTurn(page, 'left');
    const afterLeft = await readViewportTelemetry(page);
    expect(afterLeft.poseFacing).toBe(initialFacing);

    await assertAudioHealthy(page);
    errors.assertClean();
  });
});
