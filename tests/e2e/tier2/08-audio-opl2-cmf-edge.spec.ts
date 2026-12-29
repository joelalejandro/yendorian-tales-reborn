import { Buffer } from 'node:buffer';
import { expect, test } from '@playwright/test';
import {
  attachErrorCollectors,
  closeDevInspector,
  closeSettingsDialog,
  gotoApp,
  launchBookFromTome,
  openDevInspector,
  openSettingsDialog,
  readViewportTelemetry,
  teleportViaInspector,
  waitForTomeReady,
} from '../helpers/app';
import {
  assertAudioHealthy,
  assertGainReached,
  assertOpl2SynthActive,
  getAudioTelemetry,
  installWebAudioSpy,
  markAudioCheckpoint,
} from '../helpers/audio';
import { clearBrowserStorage } from '../helpers/storage';
import { assertCanvasNonBlank, captureCanvasPng, waitForAnimationFrames } from '../helpers/webgl';

async function setRangeValue(
  page: import('@playwright/test').Page,
  testId: string,
  value: string,
): Promise<void> {
  const slider = page.getByTestId(testId);
  await expect(slider).toBeVisible();
  await slider.fill(value);
  await slider.dispatchEvent('input');
  await slider.dispatchEvent('change');
}

test.describe('Tier 2 — A08: OPL2 FM .CMF Audio Edge Cases', () => {
  test('T2-08-01: Music Volume lower bound (0.0) and upper bound (1.0) clamp cleanly without GainNode warnings', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await installWebAudioSpy(page);
    await gotoApp(page);
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');
    await assertOpl2SynthActive(page);

    await openSettingsDialog(page);

    const markZero = await markAudioCheckpoint(page);
    await setRangeValue(page, 'setting-music-volume', '0');
    await expect(page.getByTestId('setting-music-volume')).toHaveValue('0');
    await assertGainReached(page, 0, markZero, 0.05);

    const markOne = await markAudioCheckpoint(page);
    await setRangeValue(page, 'setting-music-volume', '1');
    await expect(page.getByTestId('setting-music-volume')).toHaveValue('1');
    await assertGainReached(page, 1, markOne, 0.05);

    await closeSettingsDialog(page);
    await assertAudioHealthy(page);
    errors.assertClean();
    errors.dispose();
  });

  test('T2-08-02: Out-of-range persisted musicVolume (-5 and 3.5) clamps strictly into [0, 1] on load', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await gotoApp(page);
    await clearBrowserStorage(page);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForTomeReady(page);

    // Trigger settings persistence so the app writes its real storage key.
    await openSettingsDialog(page);
    await setRangeValue(page, 'setting-music-volume', '0.5');
    await closeSettingsDialog(page);

    // Mutate persisted musicVolume to -5 and reload.
    await page.evaluate(() => {
      for (const key of Object.keys(window.localStorage)) {
        const raw = window.localStorage.getItem(key);
        if (!raw) continue;
        try {
          const parsed = JSON.parse(raw) as Record<string, unknown>;
          if (typeof parsed === 'object' && parsed !== null && 'musicVolume' in parsed) {
            parsed['musicVolume'] = -5;
            window.localStorage.setItem(key, JSON.stringify(parsed));
          }
        } catch {
          // ignore non-JSON entries
        }
      }
    });

    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForTomeReady(page);
    await openSettingsDialog(page);
    const lowVal = Number.parseFloat(await page.getByTestId('setting-music-volume').inputValue());
    expect(lowVal).toBeGreaterThanOrEqual(0);
    expect(lowVal).toBeLessThanOrEqual(1);
    expect(lowVal).toBe(0);
    await closeSettingsDialog(page);

    // Mutate persisted musicVolume to 3.5 and reload.
    await page.evaluate(() => {
      for (const key of Object.keys(window.localStorage)) {
        const raw = window.localStorage.getItem(key);
        if (!raw) continue;
        try {
          const parsed = JSON.parse(raw) as Record<string, unknown>;
          if (typeof parsed === 'object' && parsed !== null && 'musicVolume' in parsed) {
            parsed['musicVolume'] = 3.5;
            window.localStorage.setItem(key, JSON.stringify(parsed));
          }
        } catch {
          // ignore non-JSON entries
        }
      }
    });

    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForTomeReady(page);
    await openSettingsDialog(page);
    const highVal = Number.parseFloat(await page.getByTestId('setting-music-volume').inputValue());
    expect(highVal).toBeGreaterThanOrEqual(0);
    expect(highVal).toBeLessThanOrEqual(1);
    expect(highVal).toBe(1);
    await closeSettingsDialog(page);

    errors.assertClean();
    errors.dispose();
  });

  test('T2-08-03: Muting, adjusting music volume to 0.25, and unmuting preserves 0.25 without reset', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await installWebAudioSpy(page);
    await gotoApp(page);
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');

    await openSettingsDialog(page);
    await page.getByTestId('setting-mute').setChecked(true);
    await expect(page.getByTestId('world-viewport')).toHaveAttribute('data-muted', 'true');

    await setRangeValue(page, 'setting-music-volume', '0.25');

    const markUnmute = await markAudioCheckpoint(page);
    await page.getByTestId('setting-mute').setChecked(false);
    await expect(page.getByTestId('world-viewport')).toHaveAttribute('data-muted', 'false');
    await closeSettingsDialog(page);

    await assertGainReached(page, 0.25, markUnmute, 0.08);

    // Reopen Settings and confirm 0.25 persisted cleanly.
    await openSettingsDialog(page);
    const vol = Number.parseFloat(await page.getByTestId('setting-music-volume').inputValue());
    expect(Math.abs(vol - 0.25)).toBeLessThanOrEqual(0.01);
    await expect(page.getByTestId('setting-mute')).not.toBeChecked();
    await closeSettingsDialog(page);

    await assertAudioHealthy(page);
    errors.assertClean();
    errors.dispose();
  });

  test('T2-08-04: Rapid consecutive mood switches settle cleanly on final town mood with zero errors', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await installWebAudioSpy(page);
    await gotoApp(page);
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');
    await assertOpl2SynthActive(page);

    const hops: ReadonlyArray<{ mapId: string; x: number; y: number }> = [
      { mapId: 'book1:mine', x: 16, y: 16 },
      { mapId: 'book1:town', x: 16, y: 16 },
      { mapId: 'book1:world', x: 16, y: 16 },
      { mapId: 'book1:mine', x: 16, y: 16 },
      { mapId: 'book1:town', x: 16, y: 16 },
    ];

    await openDevInspector(page);
    for (const hop of hops) {
      await teleportViaInspector(page, {
        book: 'book1',
        mapId: hop.mapId,
        x: hop.x,
        y: hop.y,
        keepOpen: true,
      });
    }
    await closeDevInspector(page);
    await waitForAnimationFrames(page, 4);

    await expect
      .poll(async () => (await readViewportTelemetry(page)).musicMood, { timeout: 5_000 })
      .toBe('town');

    await assertAudioHealthy(page);
    errors.assertClean();
    errors.dispose();
  });

  test('T2-08-05: Intercepted 404 or invalid-magic .CMF fails gracefully without uncaught pageerror', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page, {
      ignoreFailedRequestUrls: [/\.cmf$/i],
      allowConsoleErrors: true,
    });
    await installWebAudioSpy(page);
    await gotoApp(page);
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');

    // Phase 1: HTTP 404 on .cmf audition.
    await page.route('**/*.cmf', (route) =>
      route.fulfill({ status: 404, contentType: 'text/plain', body: 'Not Found' }),
    );

    await openDevInspector(page);
    const cmfSelect = page.getByTestId('inspector-cmf-select');
    const cmfPlay = page.getByTestId('inspector-cmf-play');
    await expect(cmfSelect).toBeVisible();
    await cmfPlay.click();
    await page.waitForTimeout(200);

    // Phase 2: Invalid non-CTMF magic bytes.
    await page.unroute('**/*.cmf');
    await page.route('**/*.cmf', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/octet-stream',
        body: Buffer.from('NOT_A_VALID_CTMF_FILE_0000', 'ascii'),
      }),
    );
    await cmfPlay.click();
    await page.waitForTimeout(200);

    // Unroute and verify UI + WebGL2 remain completely responsive.
    await page.unroute('**/*.cmf');
    await closeDevInspector(page);
    await expect(page.locator('#game-canvas')).toHaveAttribute('data-webgl-ready', 'true');
    assertCanvasNonBlank(await captureCanvasPng(page), { minUniqueColors: 8 });

    errors.assertClean({ allowConsoleErrors: true });
    errors.dispose();
  });

  test('T2-08-06: Pre-gesture autoplay restriction causes zero NotAllowedError; first gesture unlocks OPL2', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await installWebAudioSpy(page);
    await gotoApp(page);
    await waitForTomeReady(page);

    // Wait with zero user interaction — must not throw NotAllowedError or any unhandled rejection.
    await page.waitForTimeout(500);
    expect(errors.pageErrors).toEqual([]);
    expect(errors.consoleErrors).toEqual([]);

    const preGesture = await getAudioTelemetry(page);
    expect(preGesture.errors).toEqual([]);

    // First real user gesture launches Book I and unlocks running AudioContext + OPL2 worklet.
    await launchBookFromTome(page, 'book1');
    const postGesture = await assertOpl2SynthActive(page);
    expect(postGesture.contextStates).toContain('running');

    errors.assertClean();
    errors.dispose();
  });
});
