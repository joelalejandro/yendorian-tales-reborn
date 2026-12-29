import { expect, type Page } from '@playwright/test';
import { PNG } from 'pngjs';

export interface DecodedRgbaImage {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}

export interface CropRegion {
  readonly xRatio: number;
  readonly yRatio: number;
  readonly wRatio: number;
  readonly hRatio: number;
}

export interface ImageDiffResult {
  readonly diffPixels: number;
  readonly totalPixels: number;
  readonly diffRatio: number;
  readonly meanAbsDelta: number;
}

export interface LuminanceStats {
  readonly mean: number;
  readonly min: number;
  readonly max: number;
  readonly stdDev: number;
  readonly nonBackgroundRatio: number;
  readonly meanR: number;
  readonly meanG: number;
  readonly meanB: number;
  readonly warmRedBlueRatio: number;
}

export interface ScanlineContrastStats {
  readonly evenRowMean: number;
  readonly oddRowMean: number;
  readonly rowPairDeltaMean: number;
  readonly contrastRatio: number;
}

export interface WebGL2CapabilityInfo {
  readonly available: boolean;
  readonly renderer: string;
  readonly vendor: string;
  readonly maxTextureSize: number;
  readonly canvasWidth: number;
  readonly canvasHeight: number;
  readonly webglReadyAttr: string | null;
}

/** Central 3D viewport region isolated from docked HUD panels around viewport edges. */
export const CENTER_VIEWPORT_CROP: CropRegion = {
  xRatio: 0.25,
  yRatio: 0.22,
  wRatio: 0.5,
  hRatio: 0.52,
};

/** Full composited canvas region. */
export const FULL_CANVAS_CROP: CropRegion = {
  xRatio: 0,
  yRatio: 0,
  wRatio: 1,
  hRatio: 1,
};

/** Upper skybox / ceiling strip for outdoor vs indoor/mine comparisons. */
export const TOP_SKY_CROP: CropRegion = {
  xRatio: 0.2,
  yRatio: 0.04,
  wRatio: 0.6,
  hRatio: 0.22,
};

/**
 * Probes WebGL2 capabilities using a temporary offscreen canvas so the app's
 * live `#game-canvas` WebGL2 context is never touched or disturbed.
 */
export async function probeWebGL2Context(
  page: Page,
  canvasSelector = '#game-canvas',
): Promise<WebGL2CapabilityInfo> {
  return page.evaluate((selector: string): WebGL2CapabilityInfo => {
    const appCanvas = document.querySelector(selector);
    const canvasWidth = appCanvas instanceof HTMLCanvasElement ? appCanvas.width : 0;
    const canvasHeight = appCanvas instanceof HTMLCanvasElement ? appCanvas.height : 0;
    const webglReadyAttr = appCanvas ? appCanvas.getAttribute('data-webgl-ready') : null;

    const probeCanvas = document.createElement('canvas');
    const gl = probeCanvas.getContext('webgl2');
    if (!gl) {
      return {
        available: false,
        renderer: '',
        vendor: '',
        maxTextureSize: 0,
        canvasWidth,
        canvasHeight,
        webglReadyAttr,
      };
    }

    const debugExt = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = String(
      debugExt
        ? gl.getParameter(debugExt.UNMASKED_RENDERER_WEBGL)
        : gl.getParameter(gl.RENDERER),
    );
    const vendor = String(
      debugExt
        ? gl.getParameter(debugExt.UNMASKED_VENDOR_WEBGL)
        : gl.getParameter(gl.VENDOR),
    );
    const maxTextureSize = Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)) || 0;

    const loseExt = gl.getExtension('WEBGL_lose_context');
    if (loseExt) {
      loseExt.loseContext();
    }

    return {
      available: true,
      renderer,
      vendor,
      maxTextureSize,
      canvasWidth,
      canvasHeight,
      webglReadyAttr,
    };
  }, canvasSelector);
}

/**
 * Installs a pre-navigation platform stub that forces `getContext('webgl2' | 'webgl')`
 * to return `null` while leaving `'2d'` canvas contexts functional.
 */
export async function installWebGL2UnavailableMock(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const proto = HTMLCanvasElement.prototype;
    const originalGetContext = proto.getContext as (
      this: HTMLCanvasElement,
      contextId: string,
      options?: unknown,
    ) => RenderingContext | null;

    Object.defineProperty(proto, 'getContext', {
      configurable: true,
      writable: true,
      value(this: HTMLCanvasElement, contextId: string, options?: unknown): RenderingContext | null {
        if (
          contextId === 'webgl2' ||
          contextId === 'webgl' ||
          contextId === 'experimental-webgl'
        ) {
          return null;
        }
        return originalGetContext.call(this, contextId, options);
      },
    });
  });
}

/** Waits for `frames` browser animation frames so SwiftShader completes compositing. */
export async function waitForAnimationFrames(page: Page, frames = 2): Promise<void> {
  const count = Math.max(1, Math.floor(frames));
  await page.evaluate(
    (remaining: number) =>
      new Promise<void>((resolve) => {
        let left = remaining;
        const step = () => {
          left -= 1;
          if (left <= 0) {
            resolve();
            return;
          }
          window.requestAnimationFrame(step);
        };
        window.requestAnimationFrame(step);
      }),
    count,
  );
}

/**
 * Captures the real composited WebGL2 frame via CDP screenshot on `#game-canvas`.
 * Reliable even when `preserveDrawingBuffer` is `false`.
 */
export async function captureCanvasPng(
  page: Page,
  canvasSelector = '#game-canvas',
): Promise<Buffer> {
  return page.locator(canvasSelector).screenshot({
    type: 'png',
    animations: 'allow',
  });
}

/** Decodes a PNG buffer into packed RGBA bytes using `pngjs`. */
export function decodePng(pngBuffer: Buffer): DecodedRgbaImage {
  const decoded = PNG.sync.read(pngBuffer);
  return {
    width: decoded.width,
    height: decoded.height,
    data: new Uint8Array(decoded.data.buffer, decoded.data.byteOffset, decoded.data.byteLength),
  };
}

/** Alias for `decodePng` for callers expecting explicit RGBA naming. */
export const decodePngToRgba = decodePng;

/** Extracts a proportional sub-rectangle from a decoded RGBA image. */
export function cropRgba(image: DecodedRgbaImage, region: CropRegion): DecodedRgbaImage {
  if (image.width <= 0 || image.height <= 0) {
    return { width: 0, height: 0, data: new Uint8Array(0) };
  }

  const startX = Math.max(0, Math.min(image.width - 1, Math.floor(image.width * region.xRatio)));
  const startY = Math.max(0, Math.min(image.height - 1, Math.floor(image.height * region.yRatio)));
  const cropW = Math.max(
    1,
    Math.min(image.width - startX, Math.floor(image.width * region.wRatio)),
  );
  const cropH = Math.max(
    1,
    Math.min(image.height - startY, Math.floor(image.height * region.hRatio)),
  );

  const out = new Uint8Array(cropW * cropH * 4);
  for (let y = 0; y < cropH; y += 1) {
    const srcOffset = ((startY + y) * image.width + startX) * 4;
    const dstOffset = y * cropW * 4;
    out.set(image.data.subarray(srcOffset, srcOffset + cropW * 4), dstOffset);
  }

  return { width: cropW, height: cropH, data: out };
}

/**
 * Compares two decoded RGBA images pixel-by-pixel across RGB channels.
 * If dimensions differ (e.g., viewport aspect switch), out-of-bounds pixels count as changed.
 */
export function computeImageDiff(
  imgA: DecodedRgbaImage,
  imgB: DecodedRgbaImage,
  channelThreshold = 10,
): ImageDiffResult {
  const maxW = Math.max(imgA.width, imgB.width);
  const maxH = Math.max(imgA.height, imgB.height);
  const totalPixels = maxW * maxH;

  if (totalPixels === 0) {
    return { diffPixels: 0, totalPixels: 0, diffRatio: 0, meanAbsDelta: 0 };
  }

  let diffPixels = 0;
  let totalAbsDelta = 0;

  for (let y = 0; y < maxH; y += 1) {
    const inA = y < imgA.height;
    const inB = y < imgB.height;
    for (let x = 0; x < maxW; x += 1) {
      const hasA = inA && x < imgA.width;
      const hasB = inB && x < imgB.width;

      if (!hasA || !hasB) {
        diffPixels += 1;
        totalAbsDelta += 255;
        continue;
      }

      const idxA = (y * imgA.width + x) * 4;
      const idxB = (y * imgB.width + x) * 4;
      const dr = Math.abs((imgA.data[idxA] ?? 0) - (imgB.data[idxB] ?? 0));
      const dg = Math.abs((imgA.data[idxA + 1] ?? 0) - (imgB.data[idxB + 1] ?? 0));
      const db = Math.abs((imgA.data[idxA + 2] ?? 0) - (imgB.data[idxB + 2] ?? 0));

      const maxChannelDelta = Math.max(dr, dg, db);
      totalAbsDelta += (dr + dg + db) / 3;
      if (maxChannelDelta >= channelThreshold) {
        diffPixels += 1;
      }
    }
  }

  return {
    diffPixels,
    totalPixels,
    diffRatio: diffPixels / totalPixels,
    meanAbsDelta: totalAbsDelta / totalPixels,
  };
}

/** Computes fraction `[0, 1]` of pixels changed between two PNG captures within `region`. */
export function computeImageDiffRatio(
  pngA: Buffer,
  pngB: Buffer,
  opts?: { region?: CropRegion; channelThreshold?: number },
): number {
  const region = opts?.region ?? CENTER_VIEWPORT_CROP;
  const threshold = opts?.channelThreshold ?? 10;
  const croppedA = cropRgba(decodePng(pngA), region);
  const croppedB = cropRgba(decodePng(pngB), region);
  return computeImageDiff(croppedA, croppedB, threshold).diffRatio;
}

/**
 * Measures Rec.709 luminance statistics, non-background coverage, RGB channel averages,
 * and warm red/blue ratio on a PNG capture crop.
 */
export function measureCanvasLuminance(
  pngBuffer: Buffer,
  opts?: {
    region?: CropRegion;
    bgRgb?: readonly [number, number, number];
    bgTolerance?: number;
  },
): LuminanceStats {
  const region = opts?.region ?? CENTER_VIEWPORT_CROP;
  const bg = opts?.bgRgb ?? [0, 0, 0];
  const bgTol = opts?.bgTolerance ?? 8;
  const cropped = cropRgba(decodePng(pngBuffer), region);
  const totalPixels = cropped.width * cropped.height;

  if (totalPixels === 0) {
    return {
      mean: 0,
      min: 0,
      max: 0,
      stdDev: 0,
      nonBackgroundRatio: 0,
      meanR: 0,
      meanG: 0,
      meanB: 0,
      warmRedBlueRatio: 1,
    };
  }

  let sumLum = 0;
  let sumLumSq = 0;
  let minLum = 255;
  let maxLum = 0;
  let nonBgCount = 0;
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;

  for (let i = 0; i < cropped.data.length; i += 4) {
    const r = cropped.data[i] ?? 0;
    const g = cropped.data[i + 1] ?? 0;
    const b = cropped.data[i + 2] ?? 0;

    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    sumLum += lum;
    sumLumSq += lum * lum;
    if (lum < minLum) minLum = lum;
    if (lum > maxLum) maxLum = lum;

    sumR += r;
    sumG += g;
    sumB += b;

    if (
      Math.abs(r - bg[0]) > bgTol ||
      Math.abs(g - bg[1]) > bgTol ||
      Math.abs(b - bg[2]) > bgTol
    ) {
      nonBgCount += 1;
    }
  }

  const mean = sumLum / totalPixels;
  const variance = Math.max(0, sumLumSq / totalPixels - mean * mean);
  const meanR = sumR / totalPixels;
  const meanG = sumG / totalPixels;
  const meanB = sumB / totalPixels;

  return {
    mean,
    min: minLum,
    max: maxLum,
    stdDev: Math.sqrt(variance),
    nonBackgroundRatio: nonBgCount / totalPixels,
    meanR,
    meanG,
    meanB,
    warmRedBlueRatio: meanR / Math.max(1, meanB),
  };
}

/**
 * Measures alternating horizontal row luminance contrast for verifying CRT scanline shaders.
 */
export function measureScanlineContrast(
  pngBuffer: Buffer,
  opts?: { region?: CropRegion },
): ScanlineContrastStats {
  const region = opts?.region ?? CENTER_VIEWPORT_CROP;
  const cropped = cropRgba(decodePng(pngBuffer), region);
  const { width, height, data } = cropped;

  if (width === 0 || height < 2) {
    return { evenRowMean: 0, oddRowMean: 0, rowPairDeltaMean: 0, contrastRatio: 0 };
  }

  const rowMeans = new Float64Array(height);
  for (let y = 0; y < height; y += 1) {
    let rowSum = 0;
    const rowOffset = y * width * 4;
    for (let x = 0; x < width; x += 1) {
      const idx = rowOffset + x * 4;
      const r = data[idx] ?? 0;
      const g = data[idx + 1] ?? 0;
      const b = data[idx + 2] ?? 0;
      rowSum += 0.2126 * r + 0.7152 * g + 0.0722 * b;
    }
    rowMeans[y] = rowSum / width;
  }

  let evenSum = 0;
  let evenCount = 0;
  let oddSum = 0;
  let oddCount = 0;
  let pairDeltaSum = 0;
  let pairCount = 0;

  for (let y = 0; y < height; y += 1) {
    const val = rowMeans[y] ?? 0;
    if (y % 2 === 0) {
      evenSum += val;
      evenCount += 1;
      if (y + 1 < height) {
        pairDeltaSum += Math.abs(val - (rowMeans[y + 1] ?? 0));
        pairCount += 1;
      }
    } else {
      oddSum += val;
      oddCount += 1;
    }
  }

  const evenRowMean = evenCount > 0 ? evenSum / evenCount : 0;
  const oddRowMean = oddCount > 0 ? oddSum / oddCount : 0;
  const rowPairDeltaMean = pairCount > 0 ? pairDeltaSum / pairCount : 0;
  const avg = (evenRowMean + oddRowMean) / 2;

  return {
    evenRowMean,
    oddRowMean,
    rowPairDeltaMean,
    contrastRatio: Math.abs(evenRowMean - oddRowMean) / Math.max(1, avg),
  };
}

/** Counts distinct RGB colors within a PNG crop (optionally quantized by bit shift). */
export function countUniqueColors(
  pngBuffer: Buffer,
  opts?: { region?: CropRegion; quantizeBits?: number },
): number {
  const region = opts?.region ?? CENTER_VIEWPORT_CROP;
  const shift = Math.max(0, Math.min(7, opts?.quantizeBits ?? 0));
  const cropped = cropRgba(decodePng(pngBuffer), region);
  const colors = new Set<number>();

  for (let i = 0; i < cropped.data.length; i += 4) {
    const r = (cropped.data[i] ?? 0) >> shift;
    const g = (cropped.data[i + 1] ?? 0) >> shift;
    const b = (cropped.data[i + 2] ?? 0) >> shift;
    colors.add((r << 16) | (g << 8) | b);
  }

  return colors.size;
}

/** Asserts that the composited canvas capture is non-blank with genuine visual detail. */
export function assertCanvasNonBlank(
  pngBuffer: Buffer,
  opts?: {
    region?: CropRegion;
    minStdDev?: number;
    minNonBgRatio?: number;
    minUniqueColors?: number;
  },
): LuminanceStats {
  const region = opts?.region ?? CENTER_VIEWPORT_CROP;
  const minStdDev = opts?.minStdDev ?? 2.0;
  const minNonBgRatio = opts?.minNonBgRatio ?? 0.05;
  const minUniqueColors = opts?.minUniqueColors ?? 4;

  const stats = measureCanvasLuminance(pngBuffer, { region });
  const uniqueColors = countUniqueColors(pngBuffer, { region });

  expect(
    stats.nonBackgroundRatio,
    `Expected canvas non-background ratio >= ${minNonBgRatio} (got ${stats.nonBackgroundRatio.toFixed(4)}, mean lum=${stats.mean.toFixed(2)})`,
  ).toBeGreaterThanOrEqual(minNonBgRatio);
  expect(
    stats.stdDev,
    `Expected canvas luminance stdDev >= ${minStdDev} (got ${stats.stdDev.toFixed(3)}, mean=${stats.mean.toFixed(2)})`,
  ).toBeGreaterThanOrEqual(minStdDev);
  expect(
    uniqueColors,
    `Expected canvas unique colors >= ${minUniqueColors} (got ${uniqueColors})`,
  ).toBeGreaterThanOrEqual(minUniqueColors);

  return stats;
}

/** Asserts that two canvas captures differ meaningfully within `region`. */
export function assertCanvasChanged(
  beforePng: Buffer,
  afterPng: Buffer,
  opts?: { region?: CropRegion; minDiffRatio?: number; channelThreshold?: number },
): ImageDiffResult {
  const region = opts?.region ?? CENTER_VIEWPORT_CROP;
  const minDiffRatio = opts?.minDiffRatio ?? 0.02;
  const threshold = opts?.channelThreshold ?? 10;

  const result = computeImageDiff(
    cropRgba(decodePng(beforePng), region),
    cropRgba(decodePng(afterPng), region),
    threshold,
  );

  expect(
    result.diffRatio,
    `Expected canvas diffRatio >= ${minDiffRatio} (got ${result.diffRatio.toFixed(4)}, meanAbsDelta=${result.meanAbsDelta.toFixed(2)})`,
  ).toBeGreaterThanOrEqual(minDiffRatio);

  return result;
}

/** Asserts that two canvas captures remain visually stable within `region`. */
export function assertCanvasStable(
  beforePng: Buffer,
  afterPng: Buffer,
  opts?: { region?: CropRegion; maxDiffRatio?: number; channelThreshold?: number },
): ImageDiffResult {
  const region = opts?.region ?? CENTER_VIEWPORT_CROP;
  const maxDiffRatio = opts?.maxDiffRatio ?? 0.015;
  const threshold = opts?.channelThreshold ?? 12;

  const result = computeImageDiff(
    cropRgba(decodePng(beforePng), region),
    cropRgba(decodePng(afterPng), region),
    threshold,
  );

  expect(
    result.diffRatio,
    `Expected canvas diffRatio <= ${maxDiffRatio} (got ${result.diffRatio.toFixed(4)}, meanAbsDelta=${result.meanAbsDelta.toFixed(2)})`,
  ).toBeLessThanOrEqual(maxDiffRatio);

  return result;
}
