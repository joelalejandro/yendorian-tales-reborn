import { expect, test } from '@playwright/test';
import {
  attachErrorCollectors,
  fetchAssetManifest,
  gotoApp,
  readViewportTelemetry,
  resolveAssetUrl,
  returnToTomeLauncher,
  waitForTomeReady,
  waitForWorldReady,
} from '../helpers/app';
import {
  assertAudioHealthy,
  assertOpl2SynthActive,
  assertSfxTriggered,
  installWebAudioSpy,
  markAudioCheckpoint,
} from '../helpers/audio';
import { clearBrowserStorage } from '../helpers/storage';
import {
  assertCanvasChanged,
  assertCanvasNonBlank,
  FULL_CANVAS_CROP,
  waitForAnimationFrames,
} from '../helpers/webgl';

test.describe('Tier 1 — Area A12: CutscenePlayer (318x198 Paintings, Fades, Subtitles & Audio)', () => {
  test.beforeEach(async ({ page }) => {
    await installWebAudioSpy(page);
    await gotoApp(page);
    await clearBrowserStorage(page);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForTomeReady(page);
  });

  test('T1-12-01: Cutscene Theater launches authentic 318x198 VGA painting', async ({ page }) => {
    const errors = attachErrorCollectors(page);

    await page.getByTestId('cutscene-book2').click();
    await expect(page.getByTestId('app-shell')).toHaveAttribute('data-screen', 'cutscene');

    const player = page.getByTestId('cutscene-player');
    await expect(player).toBeVisible();
    await expect(player).toHaveAttribute('data-book', 'book2');

    const image = page.getByTestId('cutscene-image');
    await expect(image).toBeVisible();

    const dimensions = await image.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      if (el instanceof HTMLImageElement) {
        return {
          tag: 'img',
          complete: el.complete,
          naturalWidth: el.naturalWidth,
          naturalHeight: el.naturalHeight,
          renderedWidth: rect.width,
          renderedHeight: rect.height,
        };
      }
      if (el instanceof HTMLCanvasElement) {
        return {
          tag: 'canvas',
          complete: true,
          naturalWidth: el.width,
          naturalHeight: el.height,
          renderedWidth: rect.width,
          renderedHeight: rect.height,
        };
      }
      return {
        tag: el.tagName.toLowerCase(),
        complete: false,
        naturalWidth: 0,
        naturalHeight: 0,
        renderedWidth: rect.width,
        renderedHeight: rect.height,
      };
    });

    expect(dimensions.complete).toBe(true);
    expect(dimensions.renderedWidth).toBeGreaterThan(0);
    expect(dimensions.renderedHeight).toBeGreaterThan(0);

    if (dimensions.tag === 'img') {
      expect(dimensions.naturalWidth).toBe(318);
      expect(dimensions.naturalHeight).toBe(198);
    }

    const aspect = dimensions.renderedWidth / dimensions.renderedHeight;
    expect(Math.abs(aspect - 318 / 198)).toBeLessThanOrEqual(0.06);

    await waitForAnimationFrames(page, 3);
    const screenshot = await image.screenshot({ type: 'png', animations: 'allow' });
    assertCanvasNonBlank(screenshot, { region: FULL_CANVAS_CROP, minUniqueColors: 12 });

    errors.assertClean();
    errors.dispose();
  });

  test('T1-12-02: Synchronized subtitles display with speaker & caption text', async ({ page }) => {
    const errors = attachErrorCollectors(page);

    await page.getByTestId('cutscene-book2').click();
    await expect(page.getByTestId('app-shell')).toHaveAttribute('data-screen', 'cutscene');

    const subtitle = page.getByTestId('cutscene-subtitle');
    await expect(subtitle).toBeVisible();
    await expect(subtitle).toHaveAttribute('role', 'status');
    await expect(subtitle).toHaveAttribute('aria-live', 'polite');

    await expect
      .poll(async () => ((await subtitle.textContent()) ?? '').trim().length, { timeout: 5_000 })
      .toBeGreaterThan(0);

    errors.assertClean();
    errors.dispose();
  });

  test('T1-12-03: Multi-slide playback transitions through 3-stage fades and updates painting & subtitle', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);

    await page.getByTestId('cutscene-book2').click();
    await expect(page.getByTestId('app-shell')).toHaveAttribute('data-screen', 'cutscene');

    const image = page.getByTestId('cutscene-image');
    const indicator = page.getByTestId('cutscene-slide-indicator');
    const subtitle = page.getByTestId('cutscene-subtitle');

    const totalSlides = Number.parseInt(
      (await indicator.getAttribute('data-slide-total')) ?? '0',
      10,
    );
    expect(totalSlides).toBeGreaterThanOrEqual(2);
    await expect(image).toHaveAttribute('data-slide-index', '0');

    const initialFade = await image.getAttribute('data-fade-stage');
    expect(['fade-in', 'hold', 'fade-out']).toContain(initialFade);

    await expect(image).toHaveAttribute('data-fade-stage', 'hold', { timeout: 5_000 });
    const slide0Png = await image.screenshot({ type: 'png', animations: 'allow' });
    const slide0Subtitle = ((await subtitle.textContent()) ?? '').trim();

    await page.getByTestId('cutscene-next-btn').click();
    await expect(image).toHaveAttribute('data-slide-index', '1', { timeout: 5_000 });
    await expect(image).toHaveAttribute('data-fade-stage', 'hold', { timeout: 5_000 });

    const slide1Png = await image.screenshot({ type: 'png', animations: 'allow' });
    const slide1Subtitle = ((await subtitle.textContent()) ?? '').trim();

    assertCanvasChanged(slide0Png, slide1Png, { region: FULL_CANVAS_CROP, minDiffRatio: 0.02 });
    expect(slide1Subtitle.length).toBeGreaterThan(0);
    expect(slide1Subtitle).not.toBe(slide0Subtitle);

    errors.assertClean();
    errors.dispose();
  });

  test('T1-12-04: Voiced Ch.2/Tyrants cutscene triggers .CMF music & .VOC->.WAV voice clip', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    const manifest = await fetchAssetManifest(page);

    // Verify Book 2 .CMF music and .VOC->.WAV voice/SFX assets are served HTTP 200 with valid magic headers
    const b2Cmf = manifest.audio.cmf.find((t) => t.book === 'book2');
    const b2Wav = manifest.audio.sfx.find((s) => s.book === 'book2');
    expect(b2Cmf, 'Expected Book 2 .CMF track in manifest').toBeDefined();
    expect(b2Wav, 'Expected Book 2 .WAV voice/SFX clip in manifest').toBeDefined();
    if (!b2Cmf || !b2Wav) return;

    const cmfRes = await page.request.get(resolveAssetUrl(b2Cmf.path));
    expect(cmfRes.status(), `Expected HTTP 200 for ${b2Cmf.path}`).toBe(200);
    expect((await cmfRes.body()).subarray(0, 4).toString('ascii')).toBe('CTMF');

    const wavRes = await page.request.get(resolveAssetUrl(b2Wav.path));
    expect(wavRes.status(), `Expected HTTP 200 for ${b2Wav.path}`).toBe(200);
    const wavBuf = await wavRes.body();
    expect(wavBuf.subarray(0, 4).toString('ascii')).toBe('RIFF');
    expect(wavBuf.subarray(8, 12).toString('ascii')).toBe('WAVE');

    // Launch voiced Book 2 cutscene and assert live WebAudio playback for BOTH .CMF music & .WAV voice clip
    const cp = await markAudioCheckpoint(page);
    await page.getByTestId('cutscene-book2').click();
    await expect(page.getByTestId('app-shell')).toHaveAttribute('data-screen', 'cutscene');

    await expect(page.getByTestId('world-viewport')).toHaveAttribute(
      'data-music-mood',
      'cutscene',
      { timeout: 6_000 },
    );
    await expect
      .poll(async () => (await readViewportTelemetry(page)).musicTrack, {
        timeout: 6_000,
        message: 'Expected active non-empty data-music-track during cutscene',
      })
      .not.toBe('');

    await assertOpl2SynthActive(page);
    await assertSfxTriggered(page, cp, 1);

    await expect
      .poll(async () => (await readViewportTelemetry(page)).sfxLast, {
        timeout: 6_000,
        message: 'Expected active non-empty data-sfx-last voice clip during cutscene',
      })
      .not.toBe('');

    const telemetry = await readViewportTelemetry(page);
    expect(telemetry.musicMood).toBe('cutscene');
    expect(telemetry.musicTrack.length).toBeGreaterThan(0);
    expect(telemetry.sfxLast.length).toBeGreaterThan(0);

    await assertAudioHealthy(page);
    errors.assertClean();
    errors.dispose();
  });

  test('T1-12-05: Pause & Resume freezes and resumes cutscene slide timer cleanly', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);

    await page.getByTestId('cutscene-book2').click();
    await expect(page.getByTestId('app-shell')).toHaveAttribute('data-screen', 'cutscene');

    const player = page.getByTestId('cutscene-player');
    const pauseBtn = page.getByTestId('cutscene-pause-btn');
    const image = page.getByTestId('cutscene-image');

    await expect(player).toHaveAttribute('data-paused', 'false');
    await expect(pauseBtn).toHaveAttribute('aria-pressed', 'false');

    await pauseBtn.click();
    await expect(player).toHaveAttribute('data-paused', 'true');
    await expect(pauseBtn).toHaveAttribute('aria-pressed', 'true');

    const frozenSlide = await image.getAttribute('data-slide-index');
    await page.waitForTimeout(1_200);
    expect(await image.getAttribute('data-slide-index')).toBe(frozenSlide);

    // Resume playback
    await pauseBtn.click();
    await expect(player).toHaveAttribute('data-paused', 'false');
    await expect(pauseBtn).toHaveAttribute('aria-pressed', 'false');

    errors.assertClean();
    errors.dispose();
  });

  test('T1-12-06: Skip button & Escape immediately exit cutscene cleanly', async ({ page }) => {
    const errors = attachErrorCollectors(page);

    // Skip button exits Tyrants cutscene directly into book3 world
    await page.getByTestId('cutscene-book3').click();
    await expect(page.getByTestId('app-shell')).toHaveAttribute('data-screen', 'cutscene');

    await page.getByTestId('cutscene-skip-btn').click();
    await waitForWorldReady(page);
    await expect(page.getByTestId('world-viewport')).toHaveAttribute('data-book', 'book3');
    await expect(page.getByTestId('cutscene-player')).toBeHidden();

    // Return to Tome, then verify Escape exits Book I cutscene directly into book1 world
    await returnToTomeLauncher(page);

    await page.getByTestId('cutscene-book1').click();
    await expect(page.getByTestId('app-shell')).toHaveAttribute('data-screen', 'cutscene');
    await page.keyboard.press('Escape');
    await waitForWorldReady(page);
    await expect(page.getByTestId('world-viewport')).toHaveAttribute('data-book', 'book1');
    await expect(page.getByTestId('cutscene-player')).toBeHidden();

    errors.assertClean();
    errors.dispose();
  });
});
