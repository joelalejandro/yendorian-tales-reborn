/**
 * Deterministic 256-Color VGA Pixel-Art Synthesizer for Book I (1994 -> 3D VGA Remaster).
 *
 * Strictly quantizes every opaque pixel onto the authentic shared Mode 13h master palette
 * (`WORLD.DAT palette[0]`, indices `0..254`), reserving index `255` exclusively for alpha `0`.
 * Zero non-determinism: no `Math.random`, no `Date.now`, no `new Date`.
 *
 * Emits two power-of-two WebGL2-friendly atlases under `book1/vga/`:
 * - `custom-vga.png` (`512×256`, 31 frames): 9 minecart rail tiles, minecart prop + 1st-person HUD rim,
 *   8 `ORE_TYPES` metallic/Nuore veins + depleted vein, 6 town signs, Orb of Zamora, pedestal,
 *   and Paltivar sanctum props (banner, brazier, obsidian arch).
 * - `terrain-vga.png` (`512×64`, 8 frames): seamless 64×64 Book I wall & floor tiles.
 */

import path from 'node:path';
import { PNG } from 'pngjs';
import type { AtlasCategory, AtlasFrame, AtlasRef, OreType } from '../../src/engine/types.js';
import {
  encodeDeterministicPng,
  writeBinaryFile,
  writeCanonicalJson,
  type AtlasFramesDescriptor,
  type RgbTuple,
  type VgaPalette,
} from './io-utils.js';

export type { RgbTuple, VgaPalette };

export interface QuantizedColor {
  readonly index: number; // strictly 0..254
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

export interface SynthesizedAtlasOutput {
  readonly key: 'custom_vga' | 'terrain_vga';
  readonly imageRelPath: string;
  readonly framesRelPath: string;
  readonly width: number;
  readonly height: number;
  readonly pngBuffer: Buffer;
  readonly descriptor: AtlasFramesDescriptor;
  readonly frames: AtlasFrame[];
}

const BAYER_4X4: readonly (readonly number[])[] = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
];

/** Deterministic 2D integer hash returning 0..255. */
export function hash2d(x: number, y: number, seed: number): number {
  let h =
    (Math.imul(x | 0, 374761393) +
      Math.imul(y | 0, 668265263) +
      Math.imul(seed | 0, 2147483647)) |
    0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = h ^ (h >>> 16);
  return (h >>> 0) & 0xff;
}

/** Deterministic float noise in [0, 1). */
export function noise2d(x: number, y: number, seed: number): number {
  return hash2d(x, y, seed) / 256;
}

/** Seamless tileable 2D value noise wrapping at integer period `period`. */
export function tileableNoise2d(
  x: number,
  y: number,
  scale: number,
  period: number,
  seed: number,
): number {
  const fx = x / scale;
  const fy = y / scale;
  const p = Math.max(1, Math.round(period / scale));
  const ix = Math.floor(fx);
  const iy = Math.floor(fy);
  const tx = fx - ix;
  const ty = fy - iy;
  const x0 = ((ix % p) + p) % p;
  const y0 = ((iy % p) + p) % p;
  const x1 = (x0 + 1) % p;
  const y1 = (y0 + 1) % p;
  const a = noise2d(x0, y0, seed);
  const b = noise2d(x1, y0, seed);
  const c = noise2d(x0, y1, seed);
  const d = noise2d(x1, y1, seed);
  return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
}

/**
 * Quantizes any 24-bit RGB triple to the nearest opaque index in `palette[0..254]`.
 * Never returns index 255 (reserved strictly for transparent pixels).
 */
export function quantizeRgbToVga(r: number, g: number, b: number, palette: VgaPalette): QuantizedColor {
  const cr = Math.max(0, Math.min(255, Math.round(r)));
  const cg = Math.max(0, Math.min(255, Math.round(g)));
  const cb = Math.max(0, Math.min(255, Math.round(b)));
  let bestIdx = 0;
  let bestDist = Number.POSITIVE_INFINITY;
  const limit = Math.min(255, palette.length);
  for (let i = 0; i < limit; i++) {
    const entry = palette[i];
    if (!entry) continue;
    const dr = entry[0] - cr;
    const dg = entry[1] - cg;
    const db = entry[2] - cb;
    const dist = dr * dr + dg * dg + db * db;
    if (dist < bestDist) {
      bestDist = dist;
      bestIdx = i;
      if (dist === 0) break;
    }
  }
  const chosen = palette[bestIdx] ?? ([0, 0, 0] as const);
  return { index: bestIdx, r: chosen[0], g: chosen[1], b: chosen[2] };
}

class VgaSurface {
  readonly width: number;
  readonly height: number;
  readonly pixels: Uint8Array;
  private readonly palette: VgaPalette;
  private readonly rgbCache: Map<number, number>;

  constructor(width: number, height: number, palette: VgaPalette, fillIndex = 255) {
    this.width = width;
    this.height = height;
    this.palette = palette;
    this.pixels = new Uint8Array(width * height);
    this.pixels.fill(fillIndex);
    this.rgbCache = new Map<number, number>();
  }

  private quantizeCached(r: number, g: number, b: number): number {
    const cr = Math.max(0, Math.min(255, Math.round(r)));
    const cg = Math.max(0, Math.min(255, Math.round(g)));
    const cb = Math.max(0, Math.min(255, Math.round(b)));
    const key = (cr << 16) | (cg << 8) | cb;
    const hit = this.rgbCache.get(key);
    if (hit !== undefined) return hit;
    const idx = quantizeRgbToVga(cr, cg, cb, this.palette).index;
    this.rgbCache.set(key, idx);
    return idx;
  }

  setIdx(x: number, y: number, idx: number): void {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (ix < 0 || iy < 0 || ix >= this.width || iy >= this.height) return;
    this.pixels[iy * this.width + ix] = idx & 0xff;
  }

  getIdx(x: number, y: number): number {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return 255;
    return this.pixels[y * this.width + x] ?? 255;
  }

  setRgb(x: number, y: number, r: number, g: number, b: number): void {
    this.setIdx(x, y, this.quantizeCached(r, g, b));
  }

  setRgbDithered(x: number, y: number, r: number, g: number, b: number, spread = 12): void {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (ix < 0 || iy < 0 || ix >= this.width || iy >= this.height) return;
    const bayerRow = BAYER_4X4[iy & 3];
    const bayerVal = bayerRow ? (bayerRow[ix & 3] ?? 0) : 0;
    const delta = (bayerVal / 15 - 0.5) * spread;
    this.pixels[iy * this.width + ix] = this.quantizeCached(r + delta, g + delta, b + delta);
  }

  fillRect(x: number, y: number, w: number, h: number, idx: number): void {
    for (let dy = 0; dy < h; dy++) {
      for (let dx = 0; dx < w; dx++) {
        this.setIdx(x + dx, y + dy, idx);
      }
    }
  }

  fillRectRgb(x: number, y: number, w: number, h: number, r: number, g: number, b: number): void {
    const idx = this.quantizeCached(r, g, b);
    this.fillRect(x, y, w, h, idx);
  }

  strokeRect(x: number, y: number, w: number, h: number, idx: number): void {
    for (let dx = 0; dx < w; dx++) {
      this.setIdx(x + dx, y, idx);
      this.setIdx(x + dx, y + h - 1, idx);
    }
    for (let dy = 0; dy < h; dy++) {
      this.setIdx(x, y + dy, idx);
      this.setIdx(x + w - 1, y + dy, idx);
    }
  }

  drawLine(x0: number, y0: number, x1: number, y1: number, idx: number, thickness = 1): void {
    let ax = Math.round(x0);
    let ay = Math.round(y0);
    const bx = Math.round(x1);
    const by = Math.round(y1);
    const dx = Math.abs(bx - ax);
    const dy = Math.abs(by - ay);
    const sx = ax < bx ? 1 : -1;
    const sy = ay < by ? 1 : -1;
    let err = dx - dy;

    while (true) {
      if (thickness <= 1) {
        this.setIdx(ax, ay, idx);
      } else {
        const rad = Math.floor(thickness / 2);
        this.fillRect(ax - rad, ay - rad, thickness, thickness, idx);
      }
      if (ax === bx && ay === by) break;
      const e2 = err * 2;
      if (e2 > -dy) {
        err -= dy;
        ax += sx;
      }
      if (e2 < dx) {
        err += dx;
        ay += sy;
      }
    }
  }

  fillCircle(cx: number, cy: number, radius: number, idx: number): void {
    const r2 = radius * radius;
    const minX = Math.floor(cx - radius);
    const maxX = Math.ceil(cx + radius);
    const minY = Math.floor(cy - radius);
    const maxY = Math.ceil(cy + radius);
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const dx = x - cx;
        const dy = y - cy;
        if (dx * dx + dy * dy <= r2) {
          this.setIdx(x, y, idx);
        }
      }
    }
  }

  fillEllipse(cx: number, cy: number, rx: number, ry: number, idx: number): void {
    for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++) {
      for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
        const nx = (x - cx) / rx;
        const ny = (y - cy) / ry;
        if (nx * nx + ny * ny <= 1) {
          this.setIdx(x, y, idx);
        }
      }
    }
  }

  transpose(): VgaSurface {
    const out = new VgaSurface(this.height, this.width, this.palette, 255);
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        out.setIdx(y, x, this.getIdx(x, y));
      }
    }
    return out;
  }

  flipHorizontal(): VgaSurface {
    const out = new VgaSurface(this.width, this.height, this.palette, 255);
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        out.setIdx(this.width - 1 - x, y, this.getIdx(x, y));
      }
    }
    return out;
  }

  flipVertical(): VgaSurface {
    const out = new VgaSurface(this.width, this.height, this.palette, 255);
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        out.setIdx(x, this.height - 1 - y, this.getIdx(x, y));
      }
    }
    return out;
  }

  blitToPng(png: PNG, dstX: number, dstY: number): void {
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        const idx = this.pixels[y * this.width + x] ?? 255;
        const outOff = ((dstY + y) * png.width + (dstX + x)) * 4;
        if (idx === 255) {
          png.data[outOff] = 0;
          png.data[outOff + 1] = 0;
          png.data[outOff + 2] = 0;
          png.data[outOff + 3] = 0;
        } else {
          const rgb = this.palette[idx] ?? ([0, 0, 0] as const);
          png.data[outOff] = rgb[0];
          png.data[outOff + 1] = rgb[1];
          png.data[outOff + 2] = rgb[2];
          png.data[outOff + 3] = 255;
        }
      }
    }
  }
}

// ---------------------------------------------------------------------------
// 1. Minecart Rails (9 frames, 64×64, transparent bg)
// ---------------------------------------------------------------------------

function drawOakSleeperHorizontal(surf: VgaSurface, x0: number, x1: number, yTop: number, seed: number): void {
  for (let dy = 0; dy < 5; dy++) {
    const y = yTop + dy;
    for (let x = x0; x <= x1; x++) {
      const grain = hash2d(x >> 1, y, seed) % 4;
      let idx: number;
      if (dy === 0) {
        idx = 72 + (grain > 1 ? 1 : 0); // top oak highlight
      } else if (dy === 4) {
        idx = 64; // bottom shadow lip
      } else if (x === x0 || x === x1) {
        idx = 65; // end cap
      } else {
        idx = 67 + grain; // oak plank body
      }
      surf.setIdx(x, y, idx);
    }
  }
}

function drawVerticalSteelRail(surf: VgaSurface, xCenter: number, yStart: number, yEnd: number, seed: number): void {
  for (let y = yStart; y <= yEnd; y++) {
    surf.setIdx(xCenter - 2, y, 2); // drop shadow
    surf.setIdx(xCenter - 1, y, 5); // outer iron flange
    const glint = hash2d(xCenter, y, seed) % 13 === 0;
    surf.setIdx(xCenter, y, glint ? 191 : 11); // brushed steel crown
    surf.setIdx(xCenter + 1, y, glint ? 13 : 9); // inner crown
    surf.setIdx(xCenter + 2, y, 6); // inner bevel
  }
}

function drawRailSpikesAt(surf: VgaSurface, railX: number, sleeperY: number): void {
  // Left & right iron rail brackets + bright rivet dots
  surf.fillRect(railX - 4, sleeperY + 1, 2, 2, 4);
  surf.setIdx(railX - 4, sleeperY + 1, 12);
  surf.fillRect(railX + 3, sleeperY + 1, 2, 2, 4);
  surf.setIdx(railX + 3, sleeperY + 1, 12);
}

function drawRailStraightNS(pal: VgaPalette): VgaSurface {
  const surf = new VgaSurface(64, 64, pal, 255);
  const sleeperYs = [2, 10, 18, 26, 34, 42, 50, 58];
  for (let i = 0; i < sleeperYs.length; i++) {
    const sy = sleeperYs[i] ?? 0;
    drawOakSleeperHorizontal(surf, 10, 54, sy, 200 + i);
  }
  drawVerticalSteelRail(surf, 20, 0, 63, 220);
  drawVerticalSteelRail(surf, 44, 0, 63, 221);
  for (const sy of sleeperYs) {
    drawRailSpikesAt(surf, 20, sy);
    drawRailSpikesAt(surf, 44, sy);
  }
  return surf;
}

function drawRailCurveNE(pal: VgaPalette): VgaSurface {
  // Connects North edge (x=18..46, y=0) to East edge (x=63, y=18..46) around corner pivot (64, 0)
  const surf = new VgaSurface(64, 64, pal, 255);
  const pivotX = 64;
  const pivotY = 0;
  const anglesDeg = [7, 20, 34, 48, 62, 76, 85];

  // Radial wooden sleepers
  for (let aIdx = 0; aIdx < anglesDeg.length; aIdx++) {
    const deg = anglesDeg[aIdx] ?? 0;
    const rad = (deg * Math.PI) / 180;
    const cosA = Math.cos(rad);
    const sinA = Math.sin(rad);
    const tx = -sinA;
    const ty = cosA;
    for (let r = 10; r <= 54; r += 0.5) {
      for (let w = -2; w <= 2; w += 0.5) {
        const px = Math.round(pivotX - r * cosA + w * tx);
        const py = Math.round(pivotY + r * sinA + w * ty);
        const grain = hash2d(px, py, 240 + aIdx) % 4;
        const idx = w < -1 ? 72 : w > 1 ? 64 : 67 + grain;
        surf.setIdx(px, py, idx);
      }
    }
  }

  // Curved steel rails at r = 20 (inner) and r = 44 (outer)
  for (let y = 0; y < 64; y++) {
    for (let x = 0; x < 64; x++) {
      const dx = pivotX - x;
      const dy = y - pivotY;
      const dist = Math.hypot(dx, dy);
      for (const railR of [20, 44]) {
        const d = dist - railR;
        if (Math.abs(d) <= 2.6) {
          let idx: number;
          if (d < -1.6) idx = 2;
          else if (d < -0.7) idx = 5;
          else if (d < 0.7) idx = hash2d(x, y, 260) % 11 === 0 ? 191 : 11;
          else if (d < 1.6) idx = 9;
          else idx = 6;
          surf.setIdx(x, y, idx);
        }
      }
    }
  }
  return surf;
}

function drawRailJunction(pal: VgaPalette): VgaSurface {
  const ns = drawRailStraightNS(pal);
  const ew = ns.transpose();
  const surf = new VgaSurface(64, 64, pal, 255);
  // Layer EW then NS ties/rails
  for (let y = 0; y < 64; y++) {
    for (let x = 0; x < 64; x++) {
      const e = ew.getIdx(x, y);
      const n = ns.getIdx(x, y);
      if (e !== 255) surf.setIdx(x, y, e);
      if (n !== 255) surf.setIdx(x, y, n);
    }
  }
  // Central riveted iron diamond frog plate
  surf.fillRect(22, 22, 20, 20, 5);
  surf.strokeRect(22, 22, 20, 20, 3);
  surf.fillRect(24, 24, 16, 16, 7);
  surf.strokeRect(24, 24, 16, 16, 10);
  // Diagonal flangeway grooves
  surf.drawLine(23, 23, 40, 40, 1, 2);
  surf.drawLine(40, 23, 23, 40, 1, 2);
  // 4 bright corner bolts
  for (const [bx, by] of [
    [25, 25],
    [38, 25],
    [25, 38],
    [38, 38],
  ] as const) {
    surf.fillRect(bx, by, 2, 2, 13);
  }
  return surf;
}

function drawRailEnd(pal: VgaPalette): VgaSurface {
  const surf = new VgaSurface(64, 64, pal, 255);
  const sleeperYs = [22, 30, 38, 46, 54, 60];
  for (let i = 0; i < sleeperYs.length; i++) {
    drawOakSleeperHorizontal(surf, 10, 54, sleeperYs[i] ?? 22, 280 + i);
  }
  drawVerticalSteelRail(surf, 20, 20, 63, 290);
  drawVerticalSteelRail(surf, 44, 20, 63, 291);
  for (const sy of sleeperYs) {
    drawRailSpikesAt(surf, 20, sy);
    drawRailSpikesAt(surf, 44, sy);
  }
  // Heavy timber buffer stop with red warning stripe & iron braces
  surf.fillRect(10, 12, 44, 10, 66);
  surf.strokeRect(10, 12, 44, 10, 2);
  for (let y = 13; y <= 20; y++) {
    for (let x = 11; x <= 52; x++) {
      const diagStripe = ((x + y) >> 2) % 2 === 0;
      const idx = diagStripe ? 89 : 136;
      surf.setIdx(x, y, idx);
    }
  }
  // Iron end-caps and bolted braces
  surf.fillRect(10, 12, 5, 10, 6);
  surf.fillRect(49, 12, 5, 10, 6);
  surf.fillRect(18, 10, 5, 14, 8);
  surf.fillRect(41, 10, 5, 14, 8);
  surf.setIdx(20, 13, 13);
  surf.setIdx(20, 20, 13);
  surf.setIdx(43, 13, 13);
  surf.setIdx(43, 20, 13);
  return surf;
}

function drawRailBroken(pal: VgaPalette): VgaSurface {
  const surf = new VgaSurface(64, 64, pal, 255);
  // Intact upper & lower sleepers
  for (const sy of [2, 10, 18, 46, 54, 60]) {
    drawOakSleeperHorizontal(surf, 10, 54, sy, 310 + sy);
  }
  // Upper & lower intact rail segments terminating in jagged bent stubs
  drawVerticalSteelRail(surf, 20, 0, 21, 320);
  drawVerticalSteelRail(surf, 44, 0, 24, 321);
  drawVerticalSteelRail(surf, 20, 42, 63, 322);
  drawVerticalSteelRail(surf, 44, 40, 63, 323);

  // Twisted bent rail tips + bright sheared metal glint
  surf.drawLine(20, 21, 16, 28, 9, 3);
  surf.setIdx(16, 28, 191);
  surf.setIdx(15, 29, 14);
  surf.drawLine(44, 24, 48, 30, 9, 3);
  surf.setIdx(48, 30, 191);
  surf.drawLine(20, 42, 24, 36, 8, 3);
  surf.setIdx(24, 36, 14);
  surf.drawLine(44, 40, 40, 34, 8, 3);
  surf.setIdx(40, 34, 191);

  // Splintered angled oak sleeper shards in gap
  surf.drawLine(14, 28, 30, 34, 69, 3);
  surf.drawLine(14, 27, 29, 33, 73, 1);
  surf.drawLine(34, 38, 50, 32, 68, 3);
  surf.drawLine(34, 37, 49, 31, 72, 1);

  // Scattered cave rubble rocks inside gap
  for (const [rx, ry, rr, c] of [
    [28, 28, 4, 52],
    [36, 30, 3, 55],
    [22, 35, 3, 50],
    [32, 36, 4, 54],
    [45, 35, 3, 51],
  ] as const) {
    surf.fillCircle(rx, ry, rr, c);
    surf.fillCircle(rx - 1, ry - 1, Math.max(1, rr - 2), c + 4);
  }
  return surf;
}

// ---------------------------------------------------------------------------
// 2. Minecart Props (`minecart_prop` 64×64, `minecart_hud_rim` 128×64)
// ---------------------------------------------------------------------------

function drawMinecartProp(pal: VgaPalette): VgaSurface {
  const surf = new VgaSurface(64, 64, pal, 255);

  // Heap of mined rock + glinting gold & Nuore ore chunks peeking over top rim
  surf.fillEllipse(32, 22, 18, 9, 51);
  for (let y = 13; y <= 24; y++) {
    for (let x = 14; x <= 50; x++) {
      if (surf.getIdx(x, y) !== 255) {
        const n = hash2d(x, y, 401) % 6;
        surf.setIdx(x, y, 50 + n);
      }
    }
  }
  // Gold & Nuore glints in heap
  for (const [ox, oy, c] of [
    [23, 18, 138],
    [24, 17, 141],
    [31, 15, 232],
    [32, 16, 245],
    [38, 19, 137],
    [40, 18, 140],
    [28, 20, 28],
    [35, 16, 236],
  ] as const) {
    surf.fillRect(ox, oy, 2, 2, c);
  }

  // Tapered oak ore cart tub (y=22..46)
  for (let y = 22; y <= 46; y++) {
    const t = (y - 22) / 24;
    const halfW = Math.round(22 - t * 4);
    const left = 32 - halfW;
    const right = 32 + halfW;
    for (let x = left; x <= right; x++) {
      if (x === left || x === right || y === 46) {
        surf.setIdx(x, y, 2);
      } else if (y <= 24) {
        surf.setIdx(x, y, y === 22 ? 11 : 7); // steel top lip
      } else if ((y - 25) % 6 === 0) {
        surf.setIdx(x, y, 64); // horizontal plank seam
      } else {
        const shade = Math.round(68 + (hash2d(x >> 1, y, 405) % 4) - t * 2);
        surf.setIdx(x, y, Math.max(65, shade));
      }
    }
  }

  // 3 vertical riveted iron reinforcement straps
  for (const sx of [19, 31, 43]) {
    for (let y = 23; y <= 45; y++) {
      surf.setIdx(sx, y, 4);
      surf.setIdx(sx + 1, y, 9);
      surf.setIdx(sx + 2, y, 5);
    }
    for (const ry of [27, 34, 41]) {
      surf.setIdx(sx + 1, ry, 13);
    }
  }

  // Front-mounted brass lantern (x=51..59, y=26..39)
  surf.fillRect(51, 26, 8, 3, 134);
  surf.fillRect(51, 37, 8, 3, 133);
  surf.fillRect(52, 29, 6, 8, 122);
  surf.fillRect(53, 30, 4, 6, 140);
  surf.fillRect(54, 31, 2, 4, 253);
  surf.strokeRect(51, 26, 8, 14, 3);

  // Two cast-iron flanged spoked wheels
  for (const wx of [20, 44]) {
    surf.fillCircle(wx, 50, 9, 2);
    surf.fillCircle(wx, 50, 8, 7);
    surf.fillCircle(wx, 50, 6, 4);
    surf.drawLine(wx - 5, 50, wx + 5, 50, 9, 1);
    surf.drawLine(wx, 45, wx, 55, 9, 1);
    surf.drawLine(wx - 4, 46, wx + 4, 54, 8, 1);
    surf.drawLine(wx - 4, 54, wx + 4, 46, 8, 1);
    surf.fillCircle(wx, 50, 2, 12);
    surf.setIdx(wx - 1, 49, 15);
  }
  return surf;
}

function drawMinecartHudRim(pal: VgaPalette): VgaSurface {
  // 128×64: upper viewport transparent so player sees forward down mine corridor
  const surf = new VgaSurface(128, 64, pal, 255);

  // Wooden brake lever sticking up at left (x=18..24, y=28..46)
  surf.fillRect(19, 28, 5, 18, 67);
  surf.fillRect(20, 29, 2, 16, 72);
  surf.fillRect(17, 26, 9, 4, 88); // red grip knob
  surf.strokeRect(17, 26, 9, 4, 2);

  // Curved gunwale & front oak/iron rim (higher at edges, dipping across center)
  for (let x = 0; x < 128; x++) {
    let topY = 44;
    if (x < 18) {
      topY = 36 + Math.floor((x / 18) * 8);
    } else if (x > 109) {
      topY = 36 + Math.floor(((127 - x) / 18) * 8);
    }
    for (let y = topY; y < 64; y++) {
      if (y === topY) {
        surf.setIdx(x, y, 2);
      } else if (y <= topY + 3) {
        surf.setIdx(x, y, y === topY + 1 ? 11 : 7); // steel rim rail
      } else if ((y - topY) % 6 === 0) {
        surf.setIdx(x, y, 64);
      } else {
        const grain = hash2d(x >> 1, y, 440) % 4;
        // Warm amber glow cast from right-side lantern
        const distLantern = Math.hypot(x - 105, y - 34);
        if (distLantern < 26) {
          surf.setRgbDithered(x, y, 160 + (26 - distLantern) * 2.5, 100 + (26 - distLantern) * 1.8, 45, 14);
        } else {
          surf.setIdx(x, y, 66 + grain);
        }
      }
    }
  }

  // Vertical iron strap brackets with rivets
  for (const bx of [13, 41, 85, 113]) {
    for (let y = 41; y < 64; y++) {
      if (surf.getIdx(bx, y) === 255) continue;
      surf.setIdx(bx, y, 4);
      surf.setIdx(bx + 1, y, 10);
      surf.setIdx(bx + 2, y, 5);
    }
    for (const ry of [47, 54, 60]) {
      surf.setIdx(bx + 1, ry, 13);
    }
  }

  // Right-front mounted brass miner's lantern (x=96..114, y=18..46)
  surf.drawLine(101, 18, 109, 18, 134, 2); // bail handle
  surf.drawLine(100, 19, 100, 23, 132, 1);
  surf.drawLine(110, 19, 110, 23, 132, 1);
  surf.fillRect(98, 22, 15, 4, 135); // brass cap
  surf.strokeRect(98, 22, 15, 4, 3);
  surf.fillRect(97, 42, 17, 5, 133); // brass base
  surf.strokeRect(97, 42, 17, 5, 3);
  // Glass chamber + incandescent flame core
  for (let y = 26; y <= 41; y++) {
    for (let x = 99; x <= 111; x++) {
      const d = Math.hypot(x - 105, (y - 34) * 0.9);
      if (d < 3.0) surf.setIdx(x, y, 253);
      else if (d < 5.5) surf.setIdx(x, y, 141);
      else surf.setIdx(x, y, 122);
    }
  }
  // Iron cage bars
  for (const cx of [98, 102, 108, 112]) {
    surf.drawLine(cx, 26, cx, 42, 4, 1);
  }
  return surf;
}

// ---------------------------------------------------------------------------
// 3. Cave Rock Base & 9 Ore/Nuore/Depleted Veins (64×64, 100% opaque)
// ---------------------------------------------------------------------------

function drawCaveRockBase(pal: VgaPalette, seed: number, tintR = 0, tintG = 0, tintB = 0): VgaSurface {
  const surf = new VgaSurface(64, 64, pal, 48);
  for (let y = 0; y < 64; y++) {
    for (let x = 0; x < 64; x++) {
      const n1 = tileableNoise2d(x, y, 8, 64, seed);
      const n2 = tileableNoise2d(x, y, 4, 64, seed + 17);
      const n3 = tileableNoise2d(x, y, 2, 64, seed + 31);
      const strata = Math.sin(((y + n1 * 6) / 64) * Math.PI * 6) * 0.14;
      let val = 0.24 + n1 * 0.34 + n2 * 0.2 + n3 * 0.12 + strata;
      // Mortar/fissure dark lines
      if (Math.abs(n1 - 0.5) < 0.028 && n2 < 0.55) {
        val *= 0.45;
      }
      const r = val * 116 + tintR;
      const g = val * 110 + tintG;
      const b = val * 104 + tintB;
      surf.setRgbDithered(x, y, r, g, b, 10);
    }
  }
  return surf;
}

interface OreRampSpec {
  seed: number;
  dark: RgbTuple;
  mid: RgbTuple;
  bright: RgbTuple;
  glint: RgbTuple;
  accent?: RgbTuple;
  chunky?: boolean;
}

const ORE_RAMP_SPECS: Readonly<Record<Exclude<OreType, 'nuore'>, OreRampSpec>> = {
  lead: {
    seed: 101,
    dark: [48, 54, 64],
    mid: [96, 106, 118],
    bright: [148, 158, 170],
    glint: [188, 196, 206],
    chunky: true,
  },
  iron: {
    seed: 102,
    dark: [78, 44, 32],
    mid: [146, 94, 72],
    bright: [192, 144, 114],
    glint: [224, 186, 158],
  },
  copper: {
    seed: 103,
    dark: [112, 50, 16],
    mid: [210, 106, 38],
    bright: [255, 174, 104],
    glint: [255, 224, 170],
    accent: [64, 136, 130], // verdigris flecks
  },
  nickel: {
    seed: 104,
    dark: [72, 92, 78],
    mid: [148, 174, 152],
    bright: [204, 222, 206],
    glint: [236, 246, 238],
  },
  silver: {
    seed: 105,
    dark: [112, 124, 138],
    mid: [184, 198, 212],
    bright: [232, 242, 250],
    glint: [255, 255, 255],
  },
  gold: {
    seed: 106,
    dark: [134, 92, 0],
    mid: [226, 180, 22],
    bright: [255, 240, 104],
    glint: [255, 255, 210],
    chunky: true,
  },
  platinum: {
    seed: 107,
    dark: [142, 168, 196],
    mid: [208, 230, 248],
    bright: [244, 250, 255],
    glint: [255, 255, 255],
  },
};

function drawMetallicOreVein(pal: VgaPalette, ore: Exclude<OreType, 'nuore'>): VgaSurface {
  const spec = ORE_RAMP_SPECS[ore];
  const surf = drawCaveRockBase(pal, spec.seed);
  const darkIdx = quantizeRgbToVga(spec.dark[0], spec.dark[1], spec.dark[2], pal).index;
  const midIdx = quantizeRgbToVga(spec.mid[0], spec.mid[1], spec.mid[2], pal).index;
  const brightIdx = quantizeRgbToVga(spec.bright[0], spec.bright[1], spec.bright[2], pal).index;
  const glintIdx = quantizeRgbToVga(spec.glint[0], spec.glint[1], spec.glint[2], pal).index;
  const accentIdx = spec.accent
    ? quantizeRgbToVga(spec.accent[0], spec.accent[1], spec.accent[2], pal).index
    : null;

  // Deterministic branching diagonal mineral veins
  const branches = 5;
  for (let b = 0; b < branches; b++) {
    const startX = 6 + ((hash2d(b, 1, spec.seed) * 52) >> 8);
    const startY = 6 + ((hash2d(b, 2, spec.seed) * 52) >> 8);
    let cx = startX;
    let cy = startY;
    const steps = 18;
    for (let s = 0; s < steps; s++) {
      const dx = ((hash2d(b * 31 + s, 3, spec.seed) % 5) - 2) * 0.9;
      const dy = ((hash2d(b * 31 + s, 4, spec.seed) % 5) - 2) * 0.9;
      const nx = Math.max(4, Math.min(59, cx + dx + (b % 2 === 0 ? 1.4 : -1.2)));
      const ny = Math.max(4, Math.min(59, cy + dy + 0.9));

      // Dark rock crevice border around seam
      surf.drawLine(cx, cy + 1, nx, ny + 1, 2, 4);
      surf.drawLine(cx, cy, nx, ny, darkIdx, spec.chunky ? 4 : 3);
      surf.drawLine(cx, cy, nx, ny, midIdx, 2);
      if (s % 2 === 0) {
        surf.setIdx(Math.round(cx), Math.round(cy), brightIdx);
      }
      if (s % 5 === 1) {
        // Specular glint cross
        const gx = Math.round(cx);
        const gy = Math.round(cy);
        surf.setIdx(gx, gy, glintIdx);
        surf.setIdx(gx - 1, gy, brightIdx);
        surf.setIdx(gx + 1, gy, brightIdx);
        surf.setIdx(gx, gy - 1, brightIdx);
        surf.setIdx(gx, gy + 1, brightIdx);
      }
      if (accentIdx !== null && s % 6 === 3) {
        surf.fillRect(Math.round(cx) + 1, Math.round(cy) + 1, 2, 2, accentIdx);
      }
      cx = nx;
      cy = ny;
    }
  }

  // Chunky mineral nuggets for lead/gold
  if (spec.chunky) {
    for (let k = 0; k < 6; k++) {
      const nx = 10 + (hash2d(k, 11, spec.seed) % 44);
      const ny = 10 + (hash2d(k, 12, spec.seed) % 44);
      surf.fillRect(nx - 2, ny - 2, 5, 5, darkIdx);
      surf.fillRect(nx - 1, ny - 1, 3, 3, midIdx);
      surf.setIdx(nx - 1, ny - 1, brightIdx);
      surf.setIdx(nx, ny - 1, glintIdx);
    }
  }

  return surf;
}

function drawNuoreCrystalVein(pal: VgaPalette): VgaSurface {
  const surf = drawCaveRockBase(pal, 108, -6, -4, 10);

  // Soft arcane luminescence aura cast on rock behind crystal clusters
  const clusters: ReadonlyArray<readonly [number, number, number, number]> = [
    [22, 26, -5, -14],
    [34, 34, 4, -18],
    [42, 42, 10, -12],
    [18, 46, -8, -10],
    [46, 22, 7, -11],
  ];
  for (const [cx, cy] of clusters) {
    for (let y = cy - 16; y <= cy + 12; y++) {
      for (let x = cx - 16; x <= cx + 16; x++) {
        const d = Math.hypot(x - cx, y - cy);
        if (d < 14 && x >= 0 && y >= 0 && x < 64 && y < 64) {
          const boost = (1 - d / 14) * 58;
          const cur = pal[surf.getIdx(x, y)] ?? ([40, 40, 50] as const);
          surf.setRgbDithered(x, y, cur[0] + boost * 0.4, cur[1] + boost * 0.7, cur[2] + boost * 1.1, 10);
        }
      }
    }
  }

  // Multi-faceted cyan/violet hexagonal crystal spires erupting from dark basalt crevices
  for (const [bx, by, dx, dy] of clusters) {
    const tipX = bx + dx;
    const tipY = by + dy;
    surf.fillEllipse(bx, by + 2, 7, 3, 1); // dark crevice socket
    // Outer violet spire silhouette
    surf.drawLine(bx - 4, by, tipX, tipY, 22, 3);
    surf.drawLine(bx + 4, by, tipX, tipY, 27, 3);
    // Mid sapphire/cyan faceted core
    surf.drawLine(bx - 2, by, tipX, tipY, 200, 3);
    surf.drawLine(bx + 1, by, tipX, tipY, 228, 3);
    // Luminous cyan-ice inner spine & sharp specular tip
    surf.drawLine(bx, by - 1, tipX, tipY + 1, 242, 2);
    surf.setIdx(tipX, tipY, 254);
    surf.setIdx(tipX - 1, tipY + 1, 248);
    surf.setIdx(tipX + 1, tipY + 1, 232);
  }
  return surf;
}

function drawDepletedVein(pal: VgaPalette): VgaSurface {
  const surf = drawCaveRockBase(pal, 109, -4, -4, -4);
  // Recessed dark emptied mineral pockets + diagonal pickaxe chisel gouge marks
  for (const [cx, cy, rx, ry] of [
    [18, 22, 6, 4],
    [38, 26, 7, 5],
    [28, 44, 8, 4],
    [48, 46, 5, 4],
  ] as const) {
    surf.fillEllipse(cx, cy, rx, ry, 2);
    surf.fillEllipse(cx + 1, cy + 1, rx - 2, ry - 1, 0);
    // Chisel scratch marks around pocket rim
    surf.drawLine(cx - rx - 2, cy - 3, cx - rx + 3, cy + 2, 59, 1);
    surf.drawLine(cx + rx - 2, cy - 2, cx + rx + 3, cy + 3, 58, 1);
  }
  return surf;
}

// ---------------------------------------------------------------------------
// 4. Town Signs (`sign_shop`, `sign_inn`, `sign_tavern`, `sign_temple`, `sign_guild`, `sign_mine`)
// ---------------------------------------------------------------------------

function drawSignBoardBase(pal: VgaPalette, seed: number): VgaSurface {
  const surf = new VgaSurface(64, 64, pal, 255);
  // Wrought-iron top mounting bracket bar + curled scroll finial
  surf.fillRect(6, 6, 52, 4, 4);
  surf.fillRect(6, 6, 52, 1, 9);
  surf.fillCircle(57, 9, 3, 4);
  surf.setIdx(57, 8, 9);
  // Twin iron chains
  for (const cx of [18, 46]) {
    for (let y = 10; y <= 15; y++) {
      surf.setIdx(cx, y, y % 2 === 0 ? 10 : 4);
      surf.setIdx(cx + 1, y, y % 2 === 0 ? 5 : 9);
    }
  }
  // Weathered oak signboard (x=10..54, y=16..54)
  for (let y = 16; y <= 54; y++) {
    for (let x = 10; x <= 54; x++) {
      const grain = hash2d(x >> 1, y, seed) % 4;
      surf.setIdx(x, y, 67 + grain);
    }
  }
  surf.strokeRect(10, 16, 45, 39, 3);
  surf.strokeRect(11, 17, 43, 37, 73);
  // Iron corner brackets
  for (const [bx, by] of [
    [10, 16],
    [50, 16],
    [10, 50],
    [50, 50],
  ] as const) {
    surf.fillRect(bx, by, 5, 5, 5);
    surf.setIdx(bx + 2, by + 2, 12);
  }
  // Dark recessed emblem panel
  surf.fillRect(15, 21, 35, 29, 49);
  surf.strokeRect(15, 21, 35, 29, 64);
  return surf;
}

function drawSignShop(pal: VgaPalette): VgaSurface {
  const surf = drawSignBoardBase(pal, 501);
  // Golden balance scales + coin stack
  surf.drawLine(32, 24, 32, 46, 136, 2);
  surf.fillRect(26, 45, 13, 3, 134);
  surf.drawLine(21, 28, 43, 28, 138, 2);
  surf.fillCircle(32, 25, 2, 141);
  // Left & right scale pans
  surf.drawLine(22, 28, 19, 36, 134, 1);
  surf.drawLine(22, 28, 25, 36, 134, 1);
  surf.fillEllipse(22, 37, 5, 2, 139);
  surf.drawLine(42, 28, 39, 36, 134, 1);
  surf.drawLine(42, 28, 45, 36, 134, 1);
  surf.fillEllipse(42, 37, 5, 2, 139);
  // Stacked gold coins
  for (let i = 0; i < 3; i++) {
    surf.fillEllipse(22, 35 - i * 2, 3, 1, 141);
  }
  return surf;
}

function drawSignInn(pal: VgaPalette): VgaSurface {
  const surf = drawSignBoardBase(pal, 502);
  // Glowing brass lantern + crescent moon & stars
  surf.fillCircle(23, 29, 5, 140);
  surf.fillCircle(25, 28, 4, 49); // crescent cutout
  surf.setIdx(19, 25, 250);
  surf.setIdx(27, 24, 248);
  // Lantern
  surf.fillRect(34, 26, 10, 3, 134);
  surf.fillRect(34, 42, 10, 3, 133);
  surf.fillRect(35, 29, 8, 13, 122);
  surf.fillRect(37, 31, 4, 9, 141);
  surf.fillRect(38, 33, 2, 5, 253);
  surf.strokeRect(34, 26, 10, 19, 3);
  return surf;
}

function drawSignTavern(pal: VgaPalette): VgaSurface {
  const surf = drawSignBoardBase(pal, 503);
  // Foaming oak & brass banded ale tankard
  surf.fillRect(24, 29, 14, 17, 70);
  surf.strokeRect(24, 29, 14, 17, 2);
  surf.fillRect(24, 33, 14, 2, 137); // brass hoops
  surf.fillRect(24, 41, 14, 2, 137);
  // Handle
  surf.strokeRect(38, 32, 6, 10, 72);
  surf.strokeRect(39, 33, 4, 8, 49);
  // Overflowing white foam
  surf.fillEllipse(31, 28, 8, 4, 253);
  surf.fillCircle(26, 29, 3, 250);
  surf.fillCircle(35, 29, 3, 252);
  surf.fillRect(27, 30, 2, 5, 254); // foam drip
  return surf;
}

function drawSignTemple(pal: VgaPalette): VgaSurface {
  const surf = drawSignBoardBase(pal, 504);
  // Radiant sun-ankh / golden chalice halo
  surf.fillCircle(32, 33, 11, 228);
  surf.fillCircle(32, 33, 9, 49);
  // Sun rays
  for (let a = 0; a < 8; a++) {
    const rad = (a * Math.PI) / 4;
    surf.drawLine(
      32 + Math.cos(rad) * 8,
      33 + Math.sin(rad) * 8,
      32 + Math.cos(rad) * 12,
      33 + Math.sin(rad) * 12,
      141,
      1,
    );
  }
  // Golden ankh / chalice
  surf.fillCircle(32, 29, 4, 139);
  surf.fillCircle(32, 29, 2, 49);
  surf.drawLine(32, 33, 32, 45, 139, 2);
  surf.drawLine(26, 37, 38, 37, 139, 2);
  surf.fillRect(28, 44, 9, 2, 141);
  return surf;
}

function drawSignGuild(pal: VgaPalette): VgaSurface {
  const surf = drawSignBoardBase(pal, 505);
  // Crossed steel broadsword & ruby-gemmed arcane wizard staff
  // Wizard staff (top-right to bottom-left)
  surf.drawLine(43, 25, 21, 46, 72, 2);
  surf.fillCircle(44, 25, 3, 137);
  surf.fillCircle(44, 25, 2, 89); // ruby gem
  surf.setIdx(43, 24, 253);
  // Steel broadsword (top-left to bottom-right)
  surf.drawLine(21, 25, 42, 45, 12, 3);
  surf.drawLine(21, 25, 41, 44, 15, 1);
  // Sword crossguard & pommel
  surf.drawLine(34, 44, 43, 35, 138, 2);
  surf.fillCircle(43, 46, 2, 136);
  // Arcane cyan spark at intersection
  surf.setIdx(32, 35, 236);
  return surf;
}

function drawSignMine(pal: VgaPalette): VgaSurface {
  const surf = drawSignBoardBase(pal, 506);
  // Crossed miner's pickaxes behind glinting gold/cyan ore chunk
  surf.drawLine(21, 45, 42, 26, 71, 2);
  surf.drawLine(43, 45, 22, 26, 71, 2);
  // Curved steel pick heads
  surf.drawLine(36, 24, 45, 32, 11, 2);
  surf.drawLine(28, 24, 19, 32, 11, 2);
  surf.setIdx(45, 32, 15);
  surf.setIdx(19, 32, 15);
  // Ore nugget in lower center
  surf.fillEllipse(32, 41, 6, 4, 53);
  surf.fillRect(30, 39, 3, 2, 140);
  surf.fillRect(34, 40, 2, 2, 234);
  return surf;
}

// ---------------------------------------------------------------------------
// 5. Quest & Sanctum Props (`orb_*`, `paltivar_*`, 5 frames, 64×64)
// ---------------------------------------------------------------------------

function drawOrbOfZamora(pal: VgaPalette): VgaSurface {
  const surf = new VgaSurface(64, 64, pal, 255);

  // Golden filigree meridian & equatorial gyroscope ring (r = 21)
  for (let y = 8; y <= 56; y++) {
    for (let x = 8; x <= 56; x++) {
      const d = Math.hypot(x - 32, y - 32);
      if (Math.abs(d - 21) <= 1.6) {
        const idx = y < 32 ? 140 : 134;
        surf.setIdx(x, y, idx);
      }
      // Tilted inner elliptical ring
      const rx = (x - 32) * 0.85 + (y - 32) * 0.52;
      const ry = -(x - 32) * 0.52 + (y - 32) * 0.85;
      const ed = Math.hypot(rx / 22, ry / 9);
      if (Math.abs(ed - 1) <= 0.09 && y < 32) {
        surf.setIdx(x, y, 138);
      }
    }
  }

  // Central r = 16 faceted luminous arcane sphere
  for (let y = 16; y <= 48; y++) {
    for (let x = 16; x <= 48; x++) {
      const dx = x - 32;
      const dy = y - 32;
      const d = Math.hypot(dx, dy);
      if (d <= 16) {
        const angle = Math.atan2(dy, dx);
        const swirl = Math.sin(angle * 3 + d * 0.45);
        const spec = Math.hypot(dx + 6, dy + 6);
        if (spec < 3.5) {
          surf.setIdx(x, y, 254);
        } else if (spec < 6.5) {
          surf.setIdx(x, y, 244);
        } else if (d > 14) {
          surf.setIdx(x, y, 195); // deep sapphire rim
        } else if (swirl > 0.25) {
          surf.setIdx(x, y, 232 + Math.floor((1 - d / 16) * 14)); // cyan core swirl
        } else if (swirl < -0.3) {
          surf.setIdx(x, y, 23 + Math.floor((1 - d / 16) * 6)); // violet facet
        } else {
          surf.setIdx(x, y, 200 + Math.floor((1 - d / 16) * 6));
        }
      }
    }
  }

  // Front half of tilted golden gyroscope ring crossing over sphere
  for (let y = 30; y <= 52; y++) {
    for (let x = 10; x <= 54; x++) {
      const rx = (x - 32) * 0.85 + (y - 32) * 0.52;
      const ry = -(x - 32) * 0.52 + (y - 32) * 0.85;
      const ed = Math.hypot(rx / 22, ry / 9);
      if (Math.abs(ed - 1) <= 0.09) {
        surf.setIdx(x, y, 141);
      }
    }
  }

  // 6 pixel-art cross-star sparkles around perimeter
  for (const [sx, sy] of [
    [10, 14],
    [54, 16],
    [8, 42],
    [55, 44],
    [32, 6],
    [32, 58],
  ] as const) {
    surf.setIdx(sx, sy, 254);
    surf.setIdx(sx - 1, sy, 240);
    surf.setIdx(sx + 1, sy, 240);
    surf.setIdx(sx, sy - 1, 240);
    surf.setIdx(sx, sy + 1, 240);
  }
  return surf;
}

function drawOrbPedestal(pal: VgaPalette): VgaSurface {
  const surf = new VgaSurface(64, 64, pal, 255);
  // Stepped gothic carved stone plinth base
  surf.fillRect(8, 56, 48, 6, 52);
  surf.strokeRect(8, 56, 48, 6, 48);
  surf.fillRect(12, 51, 40, 6, 55);
  surf.strokeRect(12, 51, 40, 6, 49);

  // Fluted central stone column (x=18..46, y=24..51)
  for (let y = 24; y <= 51; y++) {
    for (let x = 18; x <= 46; x++) {
      const flute = ((x - 18) % 6 === 0) ? -3 : ((x - 18) % 6 === 2 ? 2 : 0);
      const light = x < 32 ? 2 : -1;
      surf.setIdx(x, y, Math.max(48, Math.min(62, 55 + flute + light)));
    }
  }
  surf.strokeRect(18, 24, 29, 28, 48);

  // Inlaid cyan-gold arcane rune sigil on column center
  surf.drawLine(32, 29, 32, 46, 232, 2);
  surf.drawLine(25, 35, 39, 35, 232, 1);
  surf.drawLine(27, 32, 37, 42, 138, 1);
  surf.drawLine(37, 32, 27, 42, 138, 1);
  surf.fillCircle(32, 35, 2, 248);

  // Chamfered altar capital (x=12..52, y=14..24) with dark cradle bowl at top
  surf.fillRect(12, 14, 40, 10, 58);
  surf.strokeRect(12, 14, 40, 10, 48);
  surf.fillRect(13, 15, 38, 2, 62);
  surf.fillEllipse(32, 14, 11, 3, 2); // cradle depression for Orb
  return surf;
}

function drawPaltivarBanner(pal: VgaPalette): VgaSurface {
  const surf = new VgaSurface(64, 64, pal, 255);
  // Gilded crossbar + spear-tip finials
  surf.fillRect(10, 7, 44, 4, 136);
  surf.fillRect(10, 7, 44, 1, 141);
  for (let i = 0; i < 5; i++) {
    surf.drawLine(6 + i, 9 - Math.floor(i / 2), 6 + i, 9 + Math.floor(i / 2), 139, 1);
    surf.drawLine(58 - i, 9 - Math.floor(i / 2), 58 - i, 9 + Math.floor(i / 2), 139, 1);
  }
  // Tapered swallow-tail crimson & royal-violet tapestry
  for (let y = 11; y <= 58; y++) {
    const halfW = y < 44 ? 16 : 16 - Math.floor(((y - 44) / 14) * 3);
    const notch = y > 46 ? Math.floor(((y - 46) / 12) * 10) : 0;
    for (let x = 32 - halfW; x <= 32 + halfW; x++) {
      if (notch > 0 && Math.abs(x - 32) < notch) continue;
      const isBorder =
        Math.abs(x - 32) >= halfW - 2 ||
        y <= 13 ||
        (notch > 0 && Math.abs(Math.abs(x - 32) - notch) <= 1) ||
        y >= 56;
      if (isBorder) {
        surf.setIdx(x, y, 138); // braided gold border
      } else {
        const fold = Math.sin((x - 16) * 0.45) > 0.3 ? 1 : 0;
        const purpleBand = Math.abs(x - 32) < 5;
        surf.setIdx(x, y, purpleBand ? 22 + fold * 4 : 84 + fold * 5);
      }
    }
  }
  // Golden arcane eye / lightning crest at (32, 30)
  surf.fillEllipse(32, 30, 8, 5, 140);
  surf.fillEllipse(32, 30, 6, 3, 21);
  surf.fillCircle(32, 30, 2, 238);
  surf.drawLine(32, 20, 32, 25, 141, 1);
  surf.drawLine(32, 35, 32, 42, 141, 1);
  return surf;
}

function drawPaltivarBrazier(pal: VgaPalette): VgaSurface {
  const surf = new VgaSurface(64, 64, pal, 255);
  // Wrought-iron tripod legs
  surf.drawLine(22, 42, 14, 61, 4, 3);
  surf.drawLine(42, 42, 50, 61, 4, 3);
  surf.drawLine(32, 43, 32, 60, 6, 3);
  surf.drawLine(17, 53, 47, 53, 5, 2); // cross ring

  // Wide flanged iron fire-bowl studded with bronze rivets
  for (let y = 32; y <= 44; y++) {
    const halfW = Math.round(18 - ((y - 32) / 12) * 6);
    for (let x = 32 - halfW; x <= 32 + halfW; x++) {
      const shade = x < 30 ? 8 : x > 38 ? 3 : 6;
      surf.setIdx(x, y, shade);
    }
  }
  surf.fillRect(13, 32, 38, 3, 9);
  for (let rx = 18; rx <= 46; rx += 7) {
    surf.fillRect(rx, 36, 2, 2, 120);
  }

  // Heaped glowing coals
  surf.fillEllipse(32, 31, 14, 3, 88);
  for (let x = 20; x <= 44; x += 3) {
    surf.fillCircle(x, 31, 2, x % 2 === 0 ? 120 : 91);
  }

  // Tall layered flickering pixel flames
  for (let y = 7; y <= 31; y++) {
    const t = (31 - y) / 24;
    const maxW = Math.round((1 - t * 0.78) * 13);
    const sway = Math.round(Math.sin(y * 0.45) * 2.5);
    for (let x = 32 - maxW + sway; x <= 32 + maxW + sway; x++) {
      const dist = Math.abs(x - (32 + sway)) / Math.max(1, maxW);
      const tongue = noise2d(x, y, 610) * 0.35;
      if (dist + tongue > 1.05) continue;
      if (dist < 0.28 && t < 0.55) {
        surf.setIdx(x, y, 253); // white-hot core
      } else if (dist < 0.58 && t < 0.78) {
        surf.setIdx(x, y, 140); // gold mid-flame
      } else if (dist < 0.85) {
        surf.setIdx(x, y, 121); // flame orange
      } else {
        surf.setIdx(x, y, 89); // outer crimson tip
      }
    }
  }
  return surf;
}

function drawPaltivarArch(pal: VgaPalette): VgaSurface {
  const surf = new VgaSurface(64, 64, pal, 255);
  // Monumental gothic obsidian/dark-stone archway with transparent center opening (x=19..45, y=26..63)
  for (let y = 2; y < 64; y++) {
    for (let x = 4; x < 60; x++) {
      // Pointed gothic opening test
      const inLowerOpening = y >= 26 && x >= 19 && x <= 45;
      const archHalfW = y >= 14 && y < 26 ? Math.round(((y - 14) / 12) * 13) : 0;
      const inUpperOpening = y >= 15 && y < 26 && Math.abs(x - 32) < archHalfW;
      if (inLowerOpening || inUpperOpening) continue;

      // Outer pointed silhouette trim
      const outerHalfW = y < 14 ? Math.round(14 + (y / 14) * 14) : 28;
      if (Math.abs(x - 32) > outerHalfW) continue;

      // Check inner glowing arcane rim
      const nearLowerEdge = y >= 25 && (x === 18 || x === 46);
      const nearUpperEdge = y >= 14 && y < 26 && Math.abs(Math.abs(x - 32) - archHalfW) <= 1;
      if (nearLowerEdge || nearUpperEdge) {
        surf.setIdx(x, y, (x + y) % 3 === 0 ? 234 : 26); // violet/cyan energy rim
      } else {
        const flute = (x % 4 === 0) ? -2 : 0;
        const n = hash2d(x >> 1, y >> 1, 640) % 4;
        const base = y % 8 === 0 ? 3 : 5 + n + flute;
        surf.setIdx(x, y, Math.max(2, Math.min(10, base)));
      }
    }
  }
  // Carved violet-gold keystone rune at (32, 9)
  surf.fillRect(28, 5, 9, 9, 24);
  surf.strokeRect(28, 5, 9, 9, 138);
  surf.fillRect(31, 7, 3, 5, 236);
  surf.setIdx(32, 9, 253);
  return surf;
}

// ---------------------------------------------------------------------------
// 6. Seamless Book I Terrain VGA Tiles (`terrain-vga.png`, 8 × 64×64, opaque)
// ---------------------------------------------------------------------------

function drawTerrainWallMineRock(pal: VgaPalette): VgaSurface {
  const surf = drawCaveRockBase(pal, 701, -4, -2, 0);
  // Subtle horizontal masonry/basalt ledges
  for (let y = 0; y < 64; y++) {
    if (y % 16 === 0) {
      for (let x = 0; x < 64; x++) {
        surf.setIdx(x, y, 33);
        surf.setIdx(x, (y + 1) & 63, 56);
      }
    }
  }
  return surf;
}

function drawTerrainFloorMineStone(pal: VgaPalette): VgaSurface {
  const surf = new VgaSurface(64, 64, pal, 48);
  for (let y = 0; y < 64; y++) {
    for (let x = 0; x < 64; x++) {
      const n = tileableNoise2d(x, y, 4, 64, 702);
      const cellX = (x + ((y >> 4) & 1) * 8) & 15;
      const cellY = y & 15;
      const mortar = cellX === 0 || cellY === 0;
      const base = mortar ? 0.16 : 0.32 + n * 0.26;
      const puddle = n > 0.78 && !mortar;
      if (puddle) {
        surf.setRgbDithered(x, y, 52, 82, 94, 8);
      } else {
        surf.setRgbDithered(x, y, base * 112, base * 112, base * 108, 10);
      }
    }
  }
  return surf;
}

function drawTerrainWallTownTimber(pal: VgaPalette): VgaSurface {
  const surf = new VgaSurface(64, 64, pal, 58);
  for (let y = 0; y < 64; y++) {
    for (let x = 0; x < 64; x++) {
      const n = tileableNoise2d(x, y, 4, 64, 703);
      if (y >= 46) {
        // Stone wainscot base
        const bx = (x + ((y >> 3) & 1) * 8) & 15;
        const by = (y - 46) & 7;
        const mortar = bx === 0 || by === 0;
        const v = mortar ? 49 : 54 + Math.floor(n * 6);
        surf.setIdx(x, y, v);
      } else {
        // Plaster field
        const p = 182 + n * 34;
        surf.setRgbDithered(x, y, p, p - 8, p - 24, 10);
      }
    }
  }
  // Oak half-timber beams (horizontal top/mid/wainscot + vertical posts + diagonal braces)
  for (const hy of [0, 1, 2, 3, 21, 22, 23, 43, 44, 45]) {
    for (let x = 0; x < 64; x++) {
      surf.setIdx(x, hy, 66 + (hash2d(x, hy, 704) % 4));
    }
  }
  for (const vx of [0, 1, 2, 30, 31, 32, 33, 61, 62, 63]) {
    for (let y = 0; y < 46; y++) {
      surf.setIdx(vx, y, 66 + (hash2d(vx, y, 705) % 4));
    }
  }
  surf.drawLine(3, 24, 29, 43, 68, 3);
  surf.drawLine(60, 24, 34, 43, 68, 3);
  return surf;
}

function drawTerrainFloorTownCobble(pal: VgaPalette): VgaSurface {
  const surf = new VgaSurface(64, 64, pal, 50);
  for (let y = 0; y < 64; y++) {
    for (let x = 0; x < 64; x++) {
      const row = y >> 3;
      const sx = (x + (row & 1) * 6) % 12;
      const sy = y & 7;
      const distEdge = Math.min(sx, 11 - sx, sy, 7 - sy);
      const stoneVar = hash2d(Math.floor((x + (row & 1) * 6) / 12), row, 706) % 5;
      if (distEdge === 0) {
        surf.setIdx(x, y, 3); // shadowed mortar crevice
      } else if (sy === 1 && sx > 1 && sx < 10) {
        surf.setIdx(x, y, 58 + (stoneVar >> 1)); // upper cobble highlight
      } else {
        surf.setIdx(x, y, 52 + stoneVar);
      }
    }
  }
  return surf;
}

function drawTerrainWallMountainCliff(pal: VgaPalette): VgaSurface {
  const surf = new VgaSurface(64, 64, pal, 52);
  for (let y = 0; y < 64; y++) {
    for (let x = 0; x < 64; x++) {
      const n1 = tileableNoise2d(x, y, 8, 64, 707);
      const n2 = tileableNoise2d(x, y, 4, 64, 708);
      const ledge = Math.sin(((y + n1 * 10) / 64) * Math.PI * 8);
      const lit = ledge > 0.25 ? 1.25 : ledge < -0.35 ? 0.65 : 0.95;
      const base = (0.35 + n1 * 0.3 + n2 * 0.18) * lit;
      surf.setRgbDithered(x, y, base * 158, base * 144, base * 128, 12);
    }
  }
  return surf;
}

function drawTerrainFloorGrass(pal: VgaPalette): VgaSurface {
  const surf = new VgaSurface(64, 64, pal, 162);
  for (let y = 0; y < 64; y++) {
    for (let x = 0; x < 64; x++) {
      const n1 = tileableNoise2d(x, y, 8, 64, 709);
      const n2 = tileableNoise2d(x, y, 2, 64, 710);
      const blade = (hash2d(x, y >> 1, 711) % 7 === 0) ? 0.16 : 0;
      const g = 74 + n1 * 56 + n2 * 28 + blade * 90;
      const r = 30 + n1 * 38 + blade * 50;
      const b = 18 + n1 * 18;
      surf.setRgbDithered(x, y, r, g, b, 10);
    }
  }
  // Tiny clover / wildflower specks
  for (let i = 0; i < 8; i++) {
    const fx = hash2d(i, 1, 712) % 64;
    const fy = hash2d(i, 2, 712) % 64;
    surf.setIdx(fx, fy, i % 3 === 0 ? 140 : 155);
  }
  return surf;
}

function drawTerrainFloorRoad(pal: VgaPalette): VgaSurface {
  const surf = new VgaSurface(64, 64, pal, 68);
  for (let y = 0; y < 64; y++) {
    for (let x = 0; x < 64; x++) {
      const n1 = tileableNoise2d(x, y, 8, 64, 713);
      const n2 = tileableNoise2d(x, y, 2, 64, 714);
      // Subtle wheel-rut shading along x=18 and x=46
      const rut =
        Math.exp(-Math.pow((x - 18) / 5, 2)) * 0.18 +
        Math.exp(-Math.pow((x - 46) / 5, 2)) * 0.18;
      const val = 0.56 + n1 * 0.22 + n2 * 0.12 - rut;
      surf.setRgbDithered(x, y, val * 185, val * 140, val * 96, 10);
    }
  }
  // Scattered pebbles
  for (let i = 0; i < 18; i++) {
    const px = hash2d(i, 3, 715) % 64;
    const py = hash2d(i, 4, 715) % 64;
    surf.setIdx(px, py, 56 + (i % 4));
  }
  return surf;
}

function drawTerrainFloorWater(pal: VgaPalette): VgaSurface {
  const surf = new VgaSurface(64, 64, pal, 180);
  for (let y = 0; y < 64; y++) {
    for (let x = 0; x < 64; x++) {
      const n = tileableNoise2d(x, y, 8, 64, 716);
      const wave =
        Math.sin(((x + y * 0.4 + n * 8) / 64) * Math.PI * 6) * 0.5 +
        Math.cos(((y * 2 - x * 0.3) / 64) * Math.PI * 4) * 0.5;
      if (wave > 0.78) {
        surf.setIdx(x, y, 238); // bright specular foam sparkle
      } else if (wave > 0.55) {
        surf.setIdx(x, y, 232); // shimmer highlight crest
      } else if (wave > 0.25) {
        surf.setIdx(x, y, 226); // sunlit wave slope
      } else if (wave > -0.1) {
        surf.setIdx(x, y, 184); // mid coastal teal
      } else if (wave > -0.45) {
        surf.setIdx(x, y, 180); // deep ocean blue
      } else if (wave > -0.72) {
        surf.setIdx(x, y, 178); // shadow trough
      } else {
        surf.setIdx(x, y, 176); // deepest wave crevice
      }
    }
  }
  return surf;
}

// ---------------------------------------------------------------------------
// 7. Public Pure In-Memory & Disk Synthesizer API
// ---------------------------------------------------------------------------

/** Pure in-memory deterministic Book I VGA atlas synthesizer (testable directly in Vitest). */
export function synthesizeBook1VgaBuffers(palette: VgaPalette): SynthesizedAtlasOutput[] {
  if (palette.length < 256) {
    throw new Error(`Expected 256-color VGA palette, got ${palette.length}`);
  }

  // --- Atlas 1: custom_vga (512×256, 31 frames) ---
  const customPng = new PNG({ width: 512, height: 256 });
  customPng.data.fill(0);

  const railNS = drawRailStraightNS(palette);
  const railEW = railNS.transpose();
  const railNE = drawRailCurveNE(palette);
  const railNW = railNE.flipHorizontal();
  const railSE = railNE.flipVertical();
  const railSW = railNW.flipVertical();

  const customSlots: Array<{
    id: string;
    x: number;
    y: number;
    category: AtlasCategory;
    transparentIndex?: number;
    surf: VgaSurface;
  }> = [
    // Row 0: 8 intact rail shapes
    { id: 'rail_straight_ns', x: 0, y: 0, category: 'rail', transparentIndex: 255, surf: railNS },
    { id: 'rail_straight_ew', x: 64, y: 0, category: 'rail', transparentIndex: 255, surf: railEW },
    { id: 'rail_curve_ne', x: 128, y: 0, category: 'rail', transparentIndex: 255, surf: railNE },
    { id: 'rail_curve_nw', x: 192, y: 0, category: 'rail', transparentIndex: 255, surf: railNW },
    { id: 'rail_curve_se', x: 256, y: 0, category: 'rail', transparentIndex: 255, surf: railSE },
    { id: 'rail_curve_sw', x: 320, y: 0, category: 'rail', transparentIndex: 255, surf: railSW },
    { id: 'rail_junction', x: 384, y: 0, category: 'rail', transparentIndex: 255, surf: drawRailJunction(palette) },
    { id: 'rail_end', x: 448, y: 0, category: 'rail', transparentIndex: 255, surf: drawRailEnd(palette) },
    // Row 1: broken rail, minecart prop, 128×64 minecart HUD rim, 4 town signs
    { id: 'rail_broken', x: 0, y: 64, category: 'rail', transparentIndex: 255, surf: drawRailBroken(palette) },
    { id: 'minecart_prop', x: 64, y: 64, category: 'prop', transparentIndex: 255, surf: drawMinecartProp(palette) },
    { id: 'minecart_hud_rim', x: 128, y: 64, category: 'prop', transparentIndex: 255, surf: drawMinecartHudRim(palette) },
    { id: 'sign_shop', x: 256, y: 64, category: 'prop', transparentIndex: 255, surf: drawSignShop(palette) },
    { id: 'sign_inn', x: 320, y: 64, category: 'prop', transparentIndex: 255, surf: drawSignInn(palette) },
    { id: 'sign_tavern', x: 384, y: 64, category: 'prop', transparentIndex: 255, surf: drawSignTavern(palette) },
    { id: 'sign_temple', x: 448, y: 64, category: 'prop', transparentIndex: 255, surf: drawSignTemple(palette) },
    // Row 2: 2 signs, 5 sanctum props, depleted vein
    { id: 'sign_guild', x: 0, y: 128, category: 'prop', transparentIndex: 255, surf: drawSignGuild(palette) },
    { id: 'sign_mine', x: 64, y: 128, category: 'prop', transparentIndex: 255, surf: drawSignMine(palette) },
    { id: 'orb_of_zamora', x: 128, y: 128, category: 'prop', transparentIndex: 255, surf: drawOrbOfZamora(palette) },
    { id: 'orb_pedestal', x: 192, y: 128, category: 'prop', transparentIndex: 255, surf: drawOrbPedestal(palette) },
    { id: 'paltivar_banner', x: 256, y: 128, category: 'prop', transparentIndex: 255, surf: drawPaltivarBanner(palette) },
    { id: 'paltivar_brazier', x: 320, y: 128, category: 'prop', transparentIndex: 255, surf: drawPaltivarBrazier(palette) },
    { id: 'paltivar_arch', x: 384, y: 128, category: 'prop', transparentIndex: 255, surf: drawPaltivarArch(palette) },
    { id: 'vein_depleted', x: 448, y: 128, category: 'vein', surf: drawDepletedVein(palette) },
    // Row 3: all 8 ORE_TYPES veins (100% opaque)
    { id: 'vein_lead', x: 0, y: 192, category: 'vein', surf: drawMetallicOreVein(palette, 'lead') },
    { id: 'vein_iron', x: 64, y: 192, category: 'vein', surf: drawMetallicOreVein(palette, 'iron') },
    { id: 'vein_copper', x: 128, y: 192, category: 'vein', surf: drawMetallicOreVein(palette, 'copper') },
    { id: 'vein_nickel', x: 192, y: 192, category: 'vein', surf: drawMetallicOreVein(palette, 'nickel') },
    { id: 'vein_silver', x: 256, y: 192, category: 'vein', surf: drawMetallicOreVein(palette, 'silver') },
    { id: 'vein_gold', x: 320, y: 192, category: 'vein', surf: drawMetallicOreVein(palette, 'gold') },
    { id: 'vein_platinum', x: 384, y: 192, category: 'vein', surf: drawMetallicOreVein(palette, 'platinum') },
    { id: 'vein_nuore', x: 448, y: 192, category: 'vein', surf: drawNuoreCrystalVein(palette) },
  ];

  const customFrames: AtlasFrame[] = [];
  for (const slot of customSlots) {
    slot.surf.blitToPng(customPng, slot.x, slot.y);
    customFrames.push({
      id: slot.id,
      x: slot.x,
      y: slot.y,
      w: slot.surf.width,
      h: slot.surf.height,
      category: slot.category,
      ...(slot.transparentIndex !== undefined ? { transparentIndex: slot.transparentIndex } : {}),
    });
  }

  const customDescriptor: AtlasFramesDescriptor = {
    atlasWidth: 512,
    atlasHeight: 256,
    count: customFrames.length,
    frames: customFrames,
  };

  // --- Atlas 2: terrain_vga (512×64, 8 seamless 64×64 opaque tiles) ---
  const terrainPng = new PNG({ width: 512, height: 64 });
  terrainPng.data.fill(0);

  const terrainSlots: Array<{ id: string; category: AtlasCategory; surf: VgaSurface }> = [
    { id: 'book1_wall_mine_rock', category: 'wall', surf: drawTerrainWallMineRock(palette) },
    { id: 'book1_floor_mine_stone', category: 'floor', surf: drawTerrainFloorMineStone(palette) },
    { id: 'book1_wall_town_timber', category: 'wall', surf: drawTerrainWallTownTimber(palette) },
    { id: 'book1_floor_town_cobble', category: 'floor', surf: drawTerrainFloorTownCobble(palette) },
    { id: 'book1_wall_mountain_cliff', category: 'wall', surf: drawTerrainWallMountainCliff(palette) },
    { id: 'book1_floor_grass', category: 'floor', surf: drawTerrainFloorGrass(palette) },
    { id: 'book1_floor_road', category: 'floor', surf: drawTerrainFloorRoad(palette) },
    { id: 'book1_floor_water', category: 'floor', surf: drawTerrainFloorWater(palette) },
  ];

  const terrainFrames: AtlasFrame[] = [];
  for (let i = 0; i < terrainSlots.length; i++) {
    const slot = terrainSlots[i];
    if (!slot) continue;
    const x = i * 64;
    slot.surf.blitToPng(terrainPng, x, 0);
    terrainFrames.push({
      id: slot.id,
      x,
      y: 0,
      w: 64,
      h: 64,
      category: slot.category,
    });
  }

  const terrainDescriptor: AtlasFramesDescriptor = {
    atlasWidth: 512,
    atlasHeight: 64,
    count: terrainFrames.length,
    tileWidth: 64,
    tileHeight: 64,
    frames: terrainFrames,
  };

  return [
    {
      key: 'custom_vga',
      imageRelPath: 'book1/vga/custom-vga.png',
      framesRelPath: 'book1/vga/custom-vga.frames.json',
      width: 512,
      height: 256,
      pngBuffer: encodeDeterministicPng(customPng),
      descriptor: customDescriptor,
      frames: customFrames,
    },
    {
      key: 'terrain_vga',
      imageRelPath: 'book1/vga/terrain-vga.png',
      framesRelPath: 'book1/vga/terrain-vga.frames.json',
      width: 512,
      height: 64,
      pngBuffer: encodeDeterministicPng(terrainPng),
      descriptor: terrainDescriptor,
      frames: terrainFrames,
    },
  ];
}

/** Synthesizes and writes Book I VGA atlases under `<outDir>/book1/vga/`, returning `AtlasRef`s. */
export function writeBook1VgaAssets(
  palette: VgaPalette,
  outDir: string,
): Record<'custom_vga' | 'terrain_vga', AtlasRef> {
  const outputs = synthesizeBook1VgaBuffers(palette);
  const refs = {} as Record<'custom_vga' | 'terrain_vga', AtlasRef>;

  for (const out of outputs) {
    writeBinaryFile(path.join(outDir, out.imageRelPath), out.pngBuffer);
    writeCanonicalJson(path.join(outDir, out.framesRelPath), out.descriptor);
    refs[out.key] = {
      imagePath: out.imageRelPath,
      framesPath: out.framesRelPath,
    };
  }

  return refs;
}
