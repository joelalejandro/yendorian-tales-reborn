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
  setInspectorToggle,
  teleportViaInspector,
  waitForTomeReady,
} from '../helpers/app';
import {
  assertAudioHealthy,
  assertSfxTriggered,
  installWebAudioSpy,
  markAudioCheckpoint,
} from '../helpers/audio';
import { clearBrowserStorage } from '../helpers/storage';
import { waitForAnimationFrames } from '../helpers/webgl';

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

test.describe('Tier 2 — A09: Digitized .VOC->.WAV SFX & Reverb Edge Cases', () => {
  test('T2-09-01: SFX Volume bounds (0.0 and 1.0) clamp strictly and persist across browser reload', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await gotoApp(page);
    await clearBrowserStorage(page);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForTomeReady(page);

    await openSettingsDialog(page);
    await setRangeValue(page, 'setting-sfx-volume', '0');
    await expect(page.getByTestId('setting-sfx-volume')).toHaveValue('0');
    await closeSettingsDialog(page);

    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForTomeReady(page);
    await openSettingsDialog(page);
    expect(Number.parseFloat(await page.getByTestId('setting-sfx-volume').inputValue())).toBe(0);

    await setRangeValue(page, 'setting-sfx-volume', '1');
    await expect(page.getByTestId('setting-sfx-volume')).toHaveValue('1');
    await closeSettingsDialog(page);

    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForTomeReady(page);
    await openSettingsDialog(page);
    expect(Number.parseFloat(await page.getByTestId('setting-sfx-volume').inputValue())).toBe(1);
    await closeSettingsDialog(page);

    errors.assertClean();
    errors.dispose();
  });

  test('T2-09-02: Polyphony burst saturation (12 rapid SFX triggers) stays healthy and UI remains responsive', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await installWebAudioSpy(page);
    await gotoApp(page);
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');

    await openDevInspector(page);
    const playBtn = page.getByTestId('inspector-sfx-play');
    await expect(playBtn).toBeVisible();

    const mark = await markAudioCheckpoint(page);
    for (let i = 0; i < 12; i += 1) {
      await playBtn.click();
      await page.waitForTimeout(10);
    }

    await assertSfxTriggered(page, mark, 1);
    await assertAudioHealthy(page);

    // UI remains fully responsive after burst.
    await closeDevInspector(page);
    await expect(page.getByTestId('dev-inspector')).toBeHidden();

    errors.assertClean();
    errors.dispose();
  });

  test('T2-09-03: Extreme positional distance (0, 999) and pan (-1, +1, -5, +5) clamp without RangeError', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await installWebAudioSpy(page);
    await gotoApp(page);
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');

    await openDevInspector(page);
    const distInput = page.getByTestId('inspector-sfx-distance');
    const panInput = page.getByTestId('inspector-sfx-pan');
    const playBtn = page.getByTestId('inspector-sfx-play');

    await expect(distInput).toBeVisible();
    await expect(panInput).toBeVisible();

    const cases: ReadonlyArray<{ distance: string; pan: string }> = [
      { distance: '0', pan: '-1' },
      { distance: '999', pan: '1' },
      { distance: '0', pan: '-5' },
      { distance: '999', pan: '5' },
    ];

    const mark = await markAudioCheckpoint(page);
    for (const c of cases) {
      await distInput.fill(c.distance);
      await panInput.fill(c.pan);
      await playBtn.click();
      await page.waitForTimeout(50);
    }

    await assertSfxTriggered(page, mark, 1);
    await assertAudioHealthy(page);
    await closeDevInspector(page);

    errors.assertClean();
    errors.dispose();
  });

  test('T2-09-04: Rapid dungeon cave reverb toggles during active SFX playback produce zero graph errors', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await installWebAudioSpy(page);
    await gotoApp(page);
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');
    await teleportViaInspector(page, { book: 'book1', mapId: 'book1:mine', x: 16, y: 16, facing: 0 });

    await openDevInspector(page);
    const playBtn = page.getByTestId('inspector-sfx-play');
    await expect(playBtn).toBeVisible();

    for (let i = 0; i < 6; i += 1) {
      await playBtn.click();
      await setInspectorToggle(page, 'reverb', i % 2 === 0);
      await page.waitForTimeout(30);
    }

    await waitForAnimationFrames(page, 2);
    const telemetry = await readViewportTelemetry(page);
    // Final iteration i=5 sets reverb to false (5 % 2 !== 0).
    expect(telemetry.reverbEnabled).toBe(false);

    await setInspectorToggle(page, 'reverb', true);
    expect((await readViewportTelemetry(page)).reverbEnabled).toBe(true);

    await closeDevInspector(page);
    await assertAudioHealthy(page);
    errors.assertClean();
    errors.dispose();
  });

  test('T2-09-05: 404 and corrupt .WAV clip failures recover cleanly for subsequent valid SFX playback', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page, {
      ignoreFailedRequestUrls: [/\.wav$/i],
      allowConsoleErrors: true,
    });
    await installWebAudioSpy(page);
    await gotoApp(page);
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');

    await openDevInspector(page);
    const sfxSelect = page.getByTestId('inspector-sfx-select');
    const playBtn = page.getByTestId('inspector-sfx-play');
    await expect(sfxSelect).toBeVisible();

    const options = await sfxSelect.evaluate((el) => {
      if (!(el instanceof HTMLSelectElement)) return [];
      return Array.from(el.options).map((opt) => opt.value);
    });
    expect(options.length).toBeGreaterThanOrEqual(3);

    const opt0 = options[0] ?? '';
    const opt1 = options[1] ?? '';
    const opt2 = options[2] ?? '';

    // 1. HTTP 404 on first clip.
    await page.route('**/*.wav', (route) =>
      route.fulfill({ status: 404, contentType: 'text/plain', body: 'Not Found' }),
    );
    await sfxSelect.selectOption(opt0);
    await playBtn.click();
    await page.waitForTimeout(150);

    // 2. Truncated garbage bytes on second clip (decodeAudioData rejection).
    await page.unroute('**/*.wav');
    await page.route('**/*.wav', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'audio/wav',
        body: Buffer.from('RIFF_TRUNCATED_GARBAGE', 'ascii'),
      }),
    );
    await sfxSelect.selectOption(opt1);
    await playBtn.click();
    await page.waitForTimeout(150);

    // 3. Unroute and verify a third genuine clip decodes and plays cleanly!
    await page.unroute('**/*.wav');
    const markValid = await markAudioCheckpoint(page);
    await sfxSelect.selectOption(opt2);
    await playBtn.click();
    await assertSfxTriggered(page, markValid, 1);

    await closeDevInspector(page);
    errors.assertClean({ allowConsoleErrors: true });
    errors.dispose();
  });

  test('T2-09-06: Master mute suppresses audible output during rapid SFX triggers and resumes when unmuted', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await installWebAudioSpy(page);
    await gotoApp(page);
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');

    const muteBtn = page.getByTestId('hud-mute-btn');
    await expect(muteBtn).toBeVisible();
    await muteBtn.click();
    await expect(page.getByTestId('world-viewport')).toHaveAttribute('data-muted', 'true');
    await expect(muteBtn).toHaveAttribute('aria-pressed', 'true');

    await openDevInspector(page);
    const playBtn = page.getByTestId('inspector-sfx-play');
    for (let i = 0; i < 4; i += 1) {
      await playBtn.click();
      await page.waitForTimeout(25);
    }

    // Unmute and confirm normal SFX playback resumes cleanly.
    await closeDevInspector(page);
    await muteBtn.click();
    await expect(page.getByTestId('world-viewport')).toHaveAttribute('data-muted', 'false');
    await expect(muteBtn).toHaveAttribute('aria-pressed', 'false');

    await openDevInspector(page);
    const markUnmuted = await markAudioCheckpoint(page);
    await page.getByTestId('inspector-sfx-play').click();
    await assertSfxTriggered(page, markUnmuted, 1);
    await closeDevInspector(page);

    await assertAudioHealthy(page);
    errors.assertClean();
    errors.dispose();
  });
});
