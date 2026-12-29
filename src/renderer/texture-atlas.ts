/**
 * M2 Texture Atlas Bridge & Procedural Pixel-Art Fallback Provider.
 *
 * Shared cleanly by both ChunkBuilder (#11) and BillboardSystem (#12) with zero
 * M5/UI/Node-fs coupling. Enforces NearestFilter + generateMipmaps = false +
 * SRGBColorSpace on every THREE.Texture and THREE.DataTexture.
 */

import * as THREE from 'three';
import type { AssetManifest, AtlasCategory, AtlasFrame, BookId } from '../engine/types';

export interface AtlasFramesDescriptor {
  atlasWidth: number;
  atlasHeight: number;
  count: number;
  tileWidth?: number;
  tileHeight?: number;
  sheetIndex?: number;
  frames: AtlasFrame[];
}

export interface UvRect {
  /** Left U in [0, 1] */
  readonly u0: number;
  /** Bottom V in [0, 1] (bottom edge of frame in Three.js UV space) */
  readonly v0: number;
  /** Right U in [0, 1] */
  readonly u1: number;
  /** Top V in [0, 1] (top edge of frame in Three.js UV space) */
  readonly v1: number;
  /** Source frame pixel width */
  readonly pixelWidth: number;
  /** Source frame pixel height */
  readonly pixelHeight: number;
}

/**
 * Semantic category OR direct atlas alias (e.g. 'wall', 'floor', 'ceiling', 'rail', 'vein',
 * 'prop', 'monster', 'monster_wide', 'projectile', 'cat2_monsters_narrow', 'custom_vga').
 */
export type TextureCategory = AtlasCategory | 'monster_wide' | (string & {});

export interface SpriteFrameSample {
  /** Shared atlas or standalone texture (NearestFilter, generateMipmaps = false). */
  readonly texture: THREE.Texture;
  /** Normalized UV sub-rect in OpenGL bottom-left V space. */
  readonly uvRect?: {
    readonly u0: number;
    readonly v0: number;
    readonly u1: number;
    readonly v1: number;
  };
  /** Source pixel aspect ratio (width / height) preserving narrow (140x155) & wide (190x110) sprites. */
  readonly aspectRatio?: number;
}

export interface BillboardTextureProvider {
  getSpriteFrame(spriteId: string, frameIndex: number): SpriteFrameSample | null;
}

export interface TextureProvider extends BillboardTextureProvider {
  /**
   * Resolves a UV rect for either a numeric frame index (modulo-wrapped safely) or a named
   * AtlasFrame.id string (e.g. 'vein_nuore', 'rail_broken', 'book1_wall_mine_rock').
   * Never throws and never returns NaN.
   */
  getUvRect(category: TextureCategory, texId: number | string): UvRect;

  /**
   * Returns a valid THREE.Texture configured with NearestFilter, generateMipmaps = false,
   * ClampToEdgeWrapping, and SRGBColorSpace.
   */
  getAtlasTexture(category: TextureCategory): THREE.Texture;

  /** Returns frame count for the specified category/atlas. */
  getFrameCount(category: TextureCategory): number;

  /** Returns true if a category/atlas is registered. */
  hasAtlas(category: TextureCategory): boolean;

  /** Returns true if a specific named frame ID exists in the given category's atlas. */
  hasFrame?(category: TextureCategory, frameId: string): boolean;

  /** Releases all GPU textures owned by this provider (idempotent). */
  dispose(): void;
}

/** Sub-texel inset applied inside packed atlas providers to prevent edge bleed on NPOT atlases. */
export const DEFAULT_ATLAS_UV_INSET_TEXELS = 0.125;

/**
 * Enforces crisp retro pixel-art filtering on any Three.js texture.
 */
export function configurePixelArtTexture(
  texture: THREE.Texture,
  options?: { colorSpace?: THREE.ColorSpace; flipY?: boolean },
): THREE.Texture {
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.colorSpace = options?.colorSpace ?? THREE.SRGBColorSpace;
  if (options?.flipY !== undefined) {
    texture.flipY = options.flipY;
  }
  texture.needsUpdate = true;
  return texture;
}

/**
 * Converts top-left pixel frame coordinates `(x, y, w, h)` to normalized OpenGL UV bounds
 * where `(u0, v0)` is bottom-left and `(u1, v1)` is top-right.
 */
export function computeAtlasUvRect(
  frame: Pick<AtlasFrame, 'x' | 'y' | 'w' | 'h'>,
  atlasWidth: number,
  atlasHeight: number,
  flipY = true,
  insetTexels = 0,
): UvRect {
  const safeW = Math.max(1, Number.isFinite(atlasWidth) ? atlasWidth : 1);
  const safeH = Math.max(1, Number.isFinite(atlasHeight) ? atlasHeight : 1);
  const safeFrameW = Math.max(1, Number.isFinite(frame.w) ? frame.w : 1);
  const safeFrameH = Math.max(1, Number.isFinite(frame.h) ? frame.h : 1);
  const safeFrameX = Number.isFinite(frame.x) ? frame.x : 0;
  const safeFrameY = Number.isFinite(frame.y) ? frame.y : 0;
  const safeInset = Number.isFinite(insetTexels) ? Math.max(0, insetTexels) : 0;

  const epsX = Math.min(safeInset, safeFrameW * 0.25);
  const epsY = Math.min(safeInset, safeFrameH * 0.25);

  const u0 = (safeFrameX + epsX) / safeW;
  const u1 = (safeFrameX + safeFrameW - epsX) / safeW;

  let v0: number;
  let v1: number;
  if (flipY) {
    // PNG y=0 is top (v=1), y=atlasHeight is bottom (v=0)
    v0 = 1 - (safeFrameY + safeFrameH - epsY) / safeH;
    v1 = 1 - (safeFrameY + epsY) / safeH;
  } else {
    // Unflipped buffer where y=0 is bottom (v=0)
    v0 = (safeFrameY + epsY) / safeH;
    v1 = (safeFrameY + safeFrameH - epsY) / safeH;
  }

  return {
    u0: Math.max(0, Math.min(1, u0)),
    v0: Math.max(0, Math.min(1, v0)),
    u1: Math.max(0, Math.min(1, u1)),
    v1: Math.max(0, Math.min(1, v1)),
    pixelWidth: safeFrameW,
    pixelHeight: safeFrameH,
  };
}

/**
 * Resolves a sequential frame ID by incrementing its trailing zero-padded digits.
 * Example: `resolveSequentialFrameId('book2_cat2_010', 6) === 'book2_cat2_016'`.
 */
export function resolveSequentialFrameId(spriteId: string, frameIndex: number): string {
  const offset = Number.isFinite(frameIndex) ? Math.max(0, Math.trunc(frameIndex)) : 0;
  if (offset === 0) {
    return spriteId;
  }
  const match = /^(.*?)(\d+)$/.exec(spriteId);
  if (!match) {
    return spriteId;
  }
  const prefix = match[1] ?? '';
  const digits = match[2] ?? '0';
  const nextNum = Number.parseInt(digits, 10) + offset;
  return `${prefix}${String(nextNum).padStart(digits.length, '0')}`;
}

// ---------------------------------------------------------------------------
// Deterministic 256x256 (4x4 x 64x64) Procedural VGA Fallback Texture Provider
// ---------------------------------------------------------------------------

const FALLBACK_ATLAS_SIZE = 256;
const FALLBACK_TILE_SIZE = 64;
const FALLBACK_GRID_COLS = 4;

type Rgba = readonly [number, number, number, number];

function hash2d(x: number, y: number, seed: number): number {
  let h = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
  h = ((h ^ (h >>> 13)) * 1274126177) | 0;
  return ((h ^ (h >>> 16)) >>> 0) & 0xff;
}

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

function setPixelTopDown(
  buf: Uint8Array,
  atlasWidth: number,
  atlasHeight: number,
  px: number,
  pyTopDown: number,
  rgba: Rgba,
): void {
  // Stored bottom-up in buffer when flipY = false, or top-down with flipY = true.
  // We keep flipY = true on DataTexture? NOTE: Three.js DataTexture ignores flipY=true
  // on upload unless handled or stored consistently; for DataTexture in Three.js r188,
  // DataTexture defaults to flipY = false, and if flipY = true WebGL unpackFlipY flips it.
  // Writing row 0 = top-of-image and setting flipY = true matches HTMLImageElement PNGs 1:1.
  if (px < 0 || pyTopDown < 0 || px >= atlasWidth || pyTopDown >= atlasHeight) {
    return;
  }
  const offset = (pyTopDown * atlasWidth + px) * 4;
  buf[offset] = rgba[0];
  buf[offset + 1] = rgba[1];
  buf[offset + 2] = rgba[2];
  buf[offset + 3] = rgba[3];
}

function synthesizeTilePixel(slotIndex: number, lx: number, ly: number): Rgba {
  const n = hash2d(lx, ly, slotIndex + 17);
  const jitter = ((n & 0x0f) - 8) * 1.5;

  switch (slotIndex) {
    case 0: {
      // Ashlar stone brick wall
      const row = Math.floor(ly / 16);
      const offsetX = (row % 2) * 16;
      const mortar = ly % 16 === 0 || (lx + offsetX) % 32 === 0;
      if (mortar) {
        return [64, 64, 72, 255];
      }
      const shade = 128 + jitter;
      return [clampByte(shade), clampByte(shade), clampByte(shade + 8), 255];
    }
    case 1: {
      // Half-timber plaster town wall
      const timber =
        lx < 5 || lx >= 59 || ly < 5 || ly >= 59 || Math.abs(lx - ly) < 3 || (ly >= 29 && ly <= 34);
      if (timber) {
        return [clampByte(104 + jitter), clampByte(70 + jitter), clampByte(42 + jitter), 255];
      }
      return [clampByte(218 + jitter), clampByte(206 + jitter), clampByte(180 + jitter), 255];
    }
    case 2: {
      // Rough dark cavern mine rock
      const strata = ((ly + (n & 3)) >> 3) % 3;
      const base = strata === 0 ? 72 : strata === 1 ? 86 : 64;
      return [clampByte(base + jitter), clampByte(base + 2 + jitter), clampByte(base + 10 + jitter), 255];
    }
    case 3: {
      // Craggy mountain cliff stone
      const ridge = ((lx ^ ly) & 7) === 0 ? 18 : 0;
      const base = 108 + ridge + jitter;
      return [clampByte(base), clampByte(base - 4), clampByte(base - 10), 255];
    }
    case 4: {
      // Dithered meadow grass turf
      const blade = (n & 7) === 0 ? 22 : (n & 3) === 0 ? -12 : 0;
      return [clampByte(54 + jitter), clampByte(132 + blade + jitter), clampByte(46 + jitter), 255];
    }
    case 5: {
      // Town cobblestone pavers
      const cobbleGap = ly % 12 === 0 || (lx + ((ly / 12) | 0) * 6) % 12 === 0;
      if (cobbleGap) {
        return [78, 72, 66, 255];
      }
      const v = 148 + jitter;
      return [clampByte(v + 4), clampByte(v), clampByte(v - 6), 255];
    }
    case 6: {
      // Packed dirt/gravel road
      const pebble = (n & 15) === 0 ? 24 : 0;
      return [clampByte(142 + pebble + jitter), clampByte(112 + pebble + jitter), clampByte(76 + jitter), 255];
    }
    case 7: {
      // Dark mine flagstone floor
      const seam = lx % 32 === 0 || ly % 32 === 0;
      const base = seam ? 48 : 74 + jitter;
      return [clampByte(base), clampByte(base + 2), clampByte(base + 6), 255];
    }
    case 8: {
      // Shimmering deep blue water waves
      const wave = ((lx + (ly >> 1)) & 15) < 4 ? 36 : 0;
      return [clampByte(24 + wave * 0.4), clampByte(96 + wave + jitter), clampByte(188 + wave * 0.7), 255];
    }
    case 9: {
      // Timber ceiling planks & beams
      const plankSeam = ly % 16 === 0;
      const beam = lx < 6 || lx >= 58;
      if (plankSeam || beam) {
        return [68, 46, 28, 255];
      }
      return [clampByte(112 + jitter), clampByte(80 + jitter), clampByte(50 + jitter), 255];
    }
    case 10: {
      // Iron-strapped oak door & planks
      const strap = (ly >= 14 && ly <= 20) || (ly >= 44 && ly <= 50);
      if (strap) {
        return [clampByte(88 + jitter), clampByte(92 + jitter), clampByte(98 + jitter), 255];
      }
      const grain = lx % 12 === 0 ? -18 : 0;
      return [clampByte(132 + grain + jitter), clampByte(86 + grain + jitter), clampByte(44 + jitter), 255];
    }
    case 11: {
      // Timber ties & iron minecart rails
      const rail = (lx >= 14 && lx <= 20) || (lx >= 44 && lx <= 50);
      if (rail) {
        return [clampByte(186 + jitter), clampByte(192 + jitter), clampByte(202 + jitter), 255];
      }
      const tie = ly % 16 >= 4 && ly % 16 <= 11 && lx >= 8 && lx <= 55;
      if (tie) {
        return [clampByte(118 + jitter), clampByte(78 + jitter), clampByte(44 + jitter), 255];
      }
      return [clampByte(68 + jitter), clampByte(66 + jitter), clampByte(70 + jitter), 255];
    }
    case 12: {
      // Metallic ore seam in dark rock
      const seam = Math.abs(lx + ly - 64) < 7 || Math.abs(lx - ly) < 5;
      if (seam && (n & 3) !== 0) {
        return [clampByte(218 + jitter), clampByte(186 + jitter), clampByte(92 + jitter), 255];
      }
      return [clampByte(68 + jitter), clampByte(70 + jitter), clampByte(76 + jitter), 255];
    }
    case 13: {
      // Luminescent cyan/violet Nuore crystal vein
      const crystal = Math.abs(lx - 32) + Math.abs(ly - 32) < 20 || (Math.abs(lx - ly) < 6 && (n & 1) === 0);
      if (crystal) {
        return [clampByte(96 + jitter), clampByte(234), clampByte(255), 255];
      }
      return [clampByte(54 + jitter), clampByte(58 + jitter), clampByte(82 + jitter), 255];
    }
    case 14: {
      // Scarred dark depleted vein rock
      const scar = Math.abs(lx - ly) < 4;
      const base = scar ? 44 : 62 + jitter;
      return [clampByte(base), clampByte(base - 2), clampByte(base), 255];
    }
    default: {
      // Slot 15: High-contrast pixel sprite/prop diamond with transparent border
      const dx = Math.abs(lx - 31.5);
      const dy = Math.abs(ly - 31.5);
      if (dx + dy > 24) {
        return [0, 0, 0, 0];
      }
      if (dx + dy > 20) {
        return [240, 200, 96, 255];
      }
      return [clampByte(168 + jitter), clampByte(92 + jitter), clampByte(216 + jitter), 255];
    }
  }
}

function buildFallbackAtlasTexture(): THREE.DataTexture {
  const data = new Uint8Array(FALLBACK_ATLAS_SIZE * FALLBACK_ATLAS_SIZE * 4);
  for (let slot = 0; slot < 16; slot++) {
    const col = slot % FALLBACK_GRID_COLS;
    const row = Math.floor(slot / FALLBACK_GRID_COLS);
    const ox = col * FALLBACK_TILE_SIZE;
    const oy = row * FALLBACK_TILE_SIZE;
    for (let ly = 0; ly < FALLBACK_TILE_SIZE; ly++) {
      for (let lx = 0; lx < FALLBACK_TILE_SIZE; lx++) {
        const rgba = synthesizeTilePixel(slot, lx, ly);
        setPixelTopDown(data, FALLBACK_ATLAS_SIZE, FALLBACK_ATLAS_SIZE, ox + lx, oy + ly, rgba);
      }
    }
  }
  const texture = new THREE.DataTexture(
    data,
    FALLBACK_ATLAS_SIZE,
    FALLBACK_ATLAS_SIZE,
    THREE.RGBAFormat,
    THREE.UnsignedByteType,
  );
  configurePixelArtTexture(texture, {
    colorSpace: THREE.SRGBColorSpace,
    flipY: true,
  });
  return texture;
}

const FALLBACK_CATEGORY_SLOTS: Readonly<Record<string, readonly number[]>> = {
  wall: [0, 1, 2, 3],
  floor: [4, 5, 6, 7],
  ceiling: [9],
  sky: [8],
  water: [8],
  rail: [11],
  vein: [12, 13, 14],
  prop: [10, 15],
  door: [10],
  chest: [10],
  monster: [15],
  monster_wide: [15],
  projectile: [15],
  portrait: [15],
  icon: [15],
  cutscene: [0],
  glyph: [15],
  paperdoll: [15],
};

const FALLBACK_NAMED_SLOTS: Readonly<Record<string, number>> = {
  wall_stone: 0,
  book1_wall_town_timber: 1,
  book1_wall_mine_rock: 2,
  book1_wall_mountain_cliff: 3,
  book1_floor_grass: 4,
  book1_floor_town_cobble: 5,
  book1_floor_road: 6,
  book1_floor_mine_stone: 7,
  book1_floor_water: 8,
  water: 8,
  vein_lead: 12,
  vein_iron: 12,
  vein_copper: 12,
  vein_nickel: 12,
  vein_silver: 12,
  vein_gold: 12,
  vein_platinum: 12,
  vein_nuore: 13,
  vein_depleted: 14,
  rail_straight_ns: 11,
  rail_straight_ew: 11,
  rail_curve_ne: 11,
  rail_curve_nw: 11,
  rail_curve_se: 11,
  rail_curve_sw: 11,
  rail_junction: 11,
  rail_end: 11,
  rail_broken: 11,
};

function positiveMod(value: number, modulus: number): number {
  const safeVal = Number.isFinite(value) ? Math.trunc(value) : 0;
  return ((safeVal % modulus) + modulus) % modulus;
}

/**
 * Deterministic Node-safe procedural VGA `TextureProvider` (zero DOM dependency).
 */
export class ProceduralFallbackTextureProvider implements TextureProvider {
  private readonly texture: THREE.DataTexture;
  private disposed = false;

  constructor() {
    this.texture = buildFallbackAtlasTexture();
  }

  private slotToUvRect(slotIndex: number): UvRect {
    const safeSlot = positiveMod(slotIndex, 16);
    const col = safeSlot % FALLBACK_GRID_COLS;
    const row = Math.floor(safeSlot / FALLBACK_GRID_COLS);
    return computeAtlasUvRect(
      {
        x: col * FALLBACK_TILE_SIZE,
        y: row * FALLBACK_TILE_SIZE,
        w: FALLBACK_TILE_SIZE,
        h: FALLBACK_TILE_SIZE,
      },
      FALLBACK_ATLAS_SIZE,
      FALLBACK_ATLAS_SIZE,
      true,
      DEFAULT_ATLAS_UV_INSET_TEXELS,
    );
  }

  getUvRect(category: TextureCategory, texId: number | string): UvRect {
    if (typeof texId === 'string') {
      const exactSlot = FALLBACK_NAMED_SLOTS[texId];
      if (exactSlot !== undefined) {
        return this.slotToUvRect(exactSlot);
      }
      if (texId.startsWith('rail_')) {
        return this.slotToUvRect(11);
      }
      if (texId.startsWith('vein_nuore')) {
        return this.slotToUvRect(13);
      }
      if (texId.startsWith('vein_depleted')) {
        return this.slotToUvRect(14);
      }
      if (texId.startsWith('vein_')) {
        return this.slotToUvRect(12);
      }
      if (texId.startsWith('sign_')) {
        return this.slotToUvRect(15);
      }
      const slots = FALLBACK_CATEGORY_SLOTS[category];
      const firstSlot = slots !== undefined ? slots[0] : undefined;
      return this.slotToUvRect(firstSlot ?? 0);
    }

    const slots = FALLBACK_CATEGORY_SLOTS[category];
    if (slots !== undefined && slots.length > 0) {
      const picked = slots[positiveMod(texId, slots.length)] ?? 0;
      return this.slotToUvRect(picked);
    }
    return this.slotToUvRect(positiveMod(texId, 16));
  }

  getAtlasTexture(_category: TextureCategory): THREE.Texture {
    return this.texture;
  }

  getFrameCount(category: TextureCategory): number {
    const slots = FALLBACK_CATEGORY_SLOTS[category];
    return slots !== undefined ? slots.length : 16;
  }

  hasAtlas(_category: TextureCategory): boolean {
    return true;
  }

  hasFrame(_category: TextureCategory, frameId: string): boolean {
    return frameId in FALLBACK_NAMED_SLOTS;
  }

  getSpriteFrame(spriteId: string, frameIndex: number): SpriteFrameSample {
    const resolvedId = resolveSequentialFrameId(spriteId, frameIndex);
    const uv = this.getUvRect('monster', resolvedId);
    return {
      texture: this.texture,
      uvRect: { u0: uv.u0, v0: uv.v0, u1: uv.u1, v1: uv.v1 },
      aspectRatio: 1,
    };
  }

  isDisposed(): boolean {
    return this.disposed;
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.texture.dispose();
  }
}

// ---------------------------------------------------------------------------
// Real M2 Asset Atlas Provider (`public/assets/` PNG + `.frames.json`)
// ---------------------------------------------------------------------------

interface LoadedAtlasEntry {
  readonly texture: THREE.Texture;
  readonly atlasWidth: number;
  readonly atlasHeight: number;
  readonly frames: readonly AtlasFrame[];
  readonly allFramesById: ReadonlyMap<string, AtlasFrame>;
  readonly flipY: boolean;
}

interface GlobalFrameRecord {
  readonly entry: LoadedAtlasEntry;
  readonly frame: AtlasFrame;
}

function joinAssetUrl(baseUrl: string, relativePath: string): string {
  const cleanBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  const cleanRel = relativePath.startsWith('/') ? relativePath.slice(1) : relativePath;
  return `${cleanBase}${cleanRel}`;
}

async function loadTextureFromUrl(url: string): Promise<THREE.Texture> {
  if (typeof fetch === 'function' && typeof createImageBitmap === 'function') {
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`Failed to fetch atlas image ${url}: HTTP ${response.status}`);
    }
    const blob = await response.blob();
    const bitmap = await createImageBitmap(blob, {
      imageOrientation: 'flipY',
      premultiplyAlpha: 'none',
      colorSpaceConversion: 'none',
    });
    const texture = new THREE.Texture(bitmap);
    // WebGL ignores UNPACK_FLIP_Y_WEBGL for ImageBitmap sources: the flip is baked in above,
    // yielding the same orientation as an HTMLImageElement uploaded with flipY = true.
    configurePixelArtTexture(texture, {
      colorSpace: THREE.SRGBColorSpace,
      flipY: false,
    });
    texture.userData['bakedFlipY'] = true;
    return texture;
  }

  if (typeof Image !== 'undefined') {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.crossOrigin = 'anonymous';
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error(`Failed to load atlas image ${url}`));
      el.src = url;
    });
    const texture = new THREE.Texture(img);
    configurePixelArtTexture(texture, {
      colorSpace: THREE.SRGBColorSpace,
      flipY: true,
    });
    return texture;
  }

  throw new Error(`Browser image loader unavailable for ${url}`);
}

async function loadFramesJsonFromUrl(url: string): Promise<AtlasFramesDescriptor> {
  if (typeof fetch !== 'function') {
    throw new Error(`fetch() unavailable for ${url}`);
  }
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to fetch atlas frames ${url}: HTTP ${response.status}`);
  }
  return (await response.json()) as AtlasFramesDescriptor;
}

/**
 * Full M2 atlas provider supporting synchronous test injection (`registerLoadedAtlas`),
 * asynchronous browser PNG/JSON loading (`loadAtlas` / `loadForBook`), mixed-category
 * frame filtering, sequential monster frame resolution, and deduplicated GPU disposal.
 */
export class AssetAtlasProvider implements TextureProvider {
  private readonly fallback = new ProceduralFallbackTextureProvider();
  private readonly entries = new Map<string, LoadedAtlasEntry>();
  private readonly globalFramesById = new Map<string, GlobalFrameRecord>();
  private readonly ownedTextures = new Set<THREE.Texture>();
  private disposed = false;

  /**
   * Synchronously registers a texture + `.frames.json` descriptor under `alias`.
   * Enforces NearestFilter, generateMipmaps = false, and SRGBColorSpace.
   */
  registerLoadedAtlas(
    alias: string,
    texture: THREE.Texture,
    descriptor: AtlasFramesDescriptor,
    filterCategory?: AtlasCategory,
  ): void {
    configurePixelArtTexture(texture, { colorSpace: THREE.SRGBColorSpace });
    this.ownedTextures.add(texture);

    const filtered =
      filterCategory !== undefined
        ? descriptor.frames.filter((f) => f.category === filterCategory)
        : descriptor.frames;
    const activeFrames = filtered.length > 0 ? filtered : descriptor.frames;

    // Per-category lookup only indexes the active (category-filtered) frames so that
    // `hasFrame(category, id)` never leaks frames belonging to another category.
    // `globalFramesById` (below) still indexes every frame for cross-atlas sprite lookup.
    const allFramesById = new Map<string, AtlasFrame>();
    for (const frame of activeFrames) {
      allFramesById.set(frame.id, frame);
    }

    const effectiveFlipY = Boolean(texture.flipY || texture.userData?.['bakedFlipY']);
    const entry: LoadedAtlasEntry = {
      texture,
      atlasWidth: descriptor.atlasWidth,
      atlasHeight: descriptor.atlasHeight,
      frames: activeFrames,
      allFramesById,
      flipY: effectiveFlipY,
    };

    this.entries.set(alias, entry);

    for (const frame of descriptor.frames) {
      this.globalFramesById.set(frame.id, { entry, frame });
    }
  }

  /**
   * Asynchronously loads a PNG + `.frames.json` pair and registers it under `alias`.
   */
  async loadAtlas(
    alias: string,
    imagePath: string,
    framesPath: string,
    options?: { filterCategory?: AtlasCategory; baseUrl?: string },
  ): Promise<void> {
    const baseUrl = options?.baseUrl ?? './assets/';
    const [texture, descriptor] = await Promise.all([
      loadTextureFromUrl(joinAssetUrl(baseUrl, imagePath)),
      loadFramesJsonFromUrl(joinAssetUrl(baseUrl, framesPath)),
    ]);
    this.registerLoadedAtlas(alias, texture, descriptor, options?.filterCategory);
  }

  /**
   * Loads and registers the canonical atlas set for the requested book with zero
   * duplicate PNG fetches for shared atlases (`terrain_vga`, `custom_vga`).
   */
  static async loadForBook(
    book: BookId,
    manifest: AssetManifest,
    baseUrl = './assets/',
  ): Promise<AssetAtlasProvider> {
    const provider = new AssetAtlasProvider();
    const bookManifest = manifest.books[book];
    const book1Manifest = manifest.books.book1;
    const book2Manifest = manifest.books.book2;

    interface AtlasLoadSpec {
      readonly imagePath: string;
      readonly framesPath: string;
      readonly registrations: ReadonlyArray<{
        readonly alias: string;
        readonly filterCategory?: AtlasCategory;
      }>;
    }

    const specs: AtlasLoadSpec[] = [];

    const pushRef = (
      ref: { imagePath: string; framesPath: string } | undefined,
      registrations: ReadonlyArray<{ readonly alias: string; readonly filterCategory?: AtlasCategory }>,
    ): void => {
      if (ref) {
        specs.push({ imagePath: ref.imagePath, framesPath: ref.framesPath, registrations });
      }
    };

    if (book === 'book1') {
      pushRef(book1Manifest.atlases['terrain_vga'], [
        { alias: 'terrain_vga' },
        { alias: 'wall', filterCategory: 'wall' },
        { alias: 'floor', filterCategory: 'floor' },
      ]);
      pushRef(book1Manifest.atlases['custom_vga'], [
        { alias: 'custom_vga' },
        { alias: 'rail', filterCategory: 'rail' },
        { alias: 'vein', filterCategory: 'vein' },
        { alias: 'prop', filterCategory: 'prop' },
      ]);
      pushRef(book2Manifest.atlases['cat5_ceilings'], [
        { alias: 'ceiling', filterCategory: 'ceiling' },
        { alias: 'cat5_ceilings' },
      ]);
      pushRef(book2Manifest.atlases['cat2_monsters_narrow'], [
        { alias: 'monster', filterCategory: 'monster' },
        { alias: 'cat2_monsters_narrow' },
      ]);
      pushRef(book2Manifest.atlases['cat3_monsters_wide'], [
        { alias: 'monster_wide', filterCategory: 'monster' },
        { alias: 'cat3_monsters_wide' },
      ]);
      pushRef(book2Manifest.atlases['cat1_walls'], [{ alias: 'book2_walls' }]);
    } else {
      pushRef(bookManifest.atlases['cat1_walls'], [
        { alias: 'wall', filterCategory: 'wall' },
        { alias: 'cat1_walls' },
      ]);
      pushRef(bookManifest.atlases['cat4_floors'], [
        { alias: 'floor', filterCategory: 'floor' },
        { alias: 'cat4_floors' },
      ]);
      pushRef(bookManifest.atlases['cat5_ceilings'], [
        { alias: 'ceiling', filterCategory: 'ceiling' },
        { alias: 'cat5_ceilings' },
      ]);
      pushRef(bookManifest.atlases['cat2_monsters_narrow'], [
        { alias: 'monster', filterCategory: 'monster' },
        { alias: 'cat2_monsters_narrow' },
      ]);
      pushRef(bookManifest.atlases['cat3_monsters_wide'], [
        { alias: 'monster_wide', filterCategory: 'monster' },
        { alias: 'cat3_monsters_wide' },
      ]);
      pushRef(book1Manifest.atlases['custom_vga'], [
        { alias: 'custom_vga' },
        { alias: 'rail', filterCategory: 'rail' },
        { alias: 'vein', filterCategory: 'vein' },
        { alias: 'prop', filterCategory: 'prop' },
      ]);
    }

    await Promise.allSettled(
      specs.map(async (spec) => {
        const [texture, descriptor] = await Promise.all([
          loadTextureFromUrl(joinAssetUrl(baseUrl, spec.imagePath)),
          loadFramesJsonFromUrl(joinAssetUrl(baseUrl, spec.framesPath)),
        ]);
        for (const reg of spec.registrations) {
          provider.registerLoadedAtlas(reg.alias, texture, descriptor, reg.filterCategory);
        }
      }),
    );

    return provider;
  }

  getUvRect(category: TextureCategory, texId: number | string): UvRect {
    const entry = this.entries.get(category);
    if (!entry) {
      return this.fallback.getUvRect(category, texId);
    }

    if (typeof texId === 'string') {
      const exact = entry.allFramesById.get(texId);
      if (exact) {
        return computeAtlasUvRect(
          exact,
          entry.atlasWidth,
          entry.atlasHeight,
          entry.flipY,
          DEFAULT_ATLAS_UV_INSET_TEXELS,
        );
      }
      const firstFrame = entry.frames[0];
      if (firstFrame) {
        return computeAtlasUvRect(
          firstFrame,
          entry.atlasWidth,
          entry.atlasHeight,
          entry.flipY,
          DEFAULT_ATLAS_UV_INSET_TEXELS,
        );
      }
      return this.fallback.getUvRect(category, texId);
    }

    if (entry.frames.length === 0) {
      return this.fallback.getUvRect(category, texId);
    }

    const idx = positiveMod(texId, entry.frames.length);
    const frame = entry.frames[idx];
    if (!frame) {
      return this.fallback.getUvRect(category, texId);
    }
    return computeAtlasUvRect(
      frame,
      entry.atlasWidth,
      entry.atlasHeight,
      entry.flipY,
      DEFAULT_ATLAS_UV_INSET_TEXELS,
    );
  }

  getAtlasTexture(category: TextureCategory): THREE.Texture {
    const entry = this.entries.get(category);
    return entry ? entry.texture : this.fallback.getAtlasTexture(category);
  }

  getFrameCount(category: TextureCategory): number {
    const entry = this.entries.get(category);
    return entry ? entry.frames.length : this.fallback.getFrameCount(category);
  }

  hasAtlas(category: TextureCategory): boolean {
    return this.entries.has(category);
  }

  hasFrame(category: TextureCategory, frameId: string): boolean {
    const entry = this.entries.get(category);
    return entry ? entry.allFramesById.has(frameId) : false;
  }

  /**
   * Resolves a billboard sprite frame sample in canonical order:
   * 1. `atlasAlias:baseFrameIndex` (e.g. `cat2_monsters_narrow:10` + frameIndex 6 -> frame 16)
   * 2. Sequential named frame ID (e.g. `book2_cat2_010` + frameIndex 6 -> `book2_cat2_016`)
   * 3. Graceful procedural fallback (`ProceduralFallbackTextureProvider`)
   */
  getSpriteFrame(spriteId: string, frameIndex: number): SpriteFrameSample {
    const safeOffset = Number.isFinite(frameIndex) ? Math.max(0, Math.trunc(frameIndex)) : 0;

    // 1. Check `atlasAlias:baseFrameIndex` format
    const colonIdx = spriteId.indexOf(':');
    if (colonIdx > 0) {
      const atlasAlias = spriteId.slice(0, colonIdx);
      const baseIndexStr = spriteId.slice(colonIdx + 1);
      const baseIndex = Number.parseInt(baseIndexStr, 10);
      const entry = this.entries.get(atlasAlias);
      if (entry && entry.frames.length > 0 && Number.isFinite(baseIndex)) {
        const clampedIdx = Math.max(0, Math.min(entry.frames.length - 1, baseIndex + safeOffset));
        const frame = entry.frames[clampedIdx];
        if (frame) {
          const uv = computeAtlasUvRect(
            frame,
            entry.atlasWidth,
            entry.atlasHeight,
            entry.flipY,
            DEFAULT_ATLAS_UV_INSET_TEXELS,
          );
          return {
            texture: entry.texture,
            uvRect: { u0: uv.u0, v0: uv.v0, u1: uv.u1, v1: uv.v1 },
            aspectRatio: frame.w / Math.max(1, frame.h),
          };
        }
      }
    }

    // 2. Check sequential named frame ID (e.g. book2_cat2_010 + 6 -> book2_cat2_016)
    const targetId = resolveSequentialFrameId(spriteId, safeOffset);
    let record = this.globalFramesById.get(targetId);
    if (!record && targetId !== spriteId) {
      record = this.globalFramesById.get(spriteId);
    }
    if (record) {
      const { entry, frame } = record;
      const uv = computeAtlasUvRect(
        frame,
        entry.atlasWidth,
        entry.atlasHeight,
        entry.flipY,
        DEFAULT_ATLAS_UV_INSET_TEXELS,
      );
      return {
        texture: entry.texture,
        uvRect: { u0: uv.u0, v0: uv.v0, u1: uv.u1, v1: uv.v1 },
        aspectRatio: frame.w / Math.max(1, frame.h),
      };
    }

    // 3. Procedural fallback
    return this.fallback.getSpriteFrame(spriteId, safeOffset);
  }

  /** Number of unique deduplicated atlas textures currently owned. */
  getOwnedTextureCount(): number {
    return this.ownedTextures.size;
  }

  isDisposed(): boolean {
    return this.disposed;
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    for (const tex of this.ownedTextures) {
      const image: unknown = tex.image;
      if (typeof ImageBitmap !== 'undefined' && image instanceof ImageBitmap) {
        image.close();
      }
      tex.dispose();
    }
    this.ownedTextures.clear();
    this.entries.clear();
    this.globalFramesById.clear();
    this.fallback.dispose();
  }
}
