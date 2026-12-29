/**
 * Streamed 32x32 ChunkBuilder with 1.5:1 wide corridor proportions (3.0m x 2.0m),
 * neighbor-face culling, walls/floors/ceilings/water/portal/furniture, recessed
 * animated 3D doors, hinged 3D chests, raised 3D minecart rails (all 8 RailShapes +
 * broken gaps), emissive Nuore crystal & metallic ore veins, frustum culling,
 * instant dirty-cell rebuild, and zero-leak GPU disposal (Subtask #11).
 */

import * as THREE from 'three';
import type {
  CellKind,
  Facing,
  OreType,
  RailShape,
  UnifiedCell,
  UnifiedWorldMap,
} from '../engine/types';
import { CELL_SIZE, CHUNK_SIZE, WALL_HEIGHT, gridCellToWorld } from './coords';
import {
  ProceduralFallbackTextureProvider,
  type TextureProvider,
  type UvRect,
} from './texture-atlas';
import {
  createVgaShimmerMaterial,
  syncVgaMaterialEnvironment,
  updateVgaMaterialTime,
  type VgaEnvironmentState,
  type VgaShaderMaterial,
} from './shaders/vga-material';

export { CELL_SIZE, CHUNK_SIZE, WALL_HEIGHT };

export const DEFAULT_STREAM_RADIUS_CHUNKS = 2 as const;

export const ORE_VISUAL_COLORS: Readonly<Record<OreType, readonly [number, number, number]>> =
  Object.freeze({
    lead: [0.44, 0.48, 0.56],
    iron: [0.64, 0.68, 0.74],
    copper: [0.86, 0.48, 0.24],
    nickel: [0.78, 0.76, 0.62],
    silver: [0.88, 0.92, 0.98],
    gold: [0.98, 0.8, 0.2],
    platinum: [0.88, 0.96, 1.0],
    nuore: [0.45, 0.92, 1.0],
  });

export interface ChunkCoords {
  readonly cx: number;
  readonly cy: number;
}

export interface ChunkDisposalStats {
  readonly chunksBuilt: number;
  readonly chunksRebuilt: number;
  readonly chunksDisposed: number;
  readonly geometriesCreated: number;
  readonly geometriesDisposed: number;
  readonly materialsCreated: number;
  readonly materialsDisposed: number;
  readonly activeChunkCount: number;
  readonly activeGeometryCount: number;
}

export interface DoorAnimInfo {
  readonly x: number;
  readonly y: number;
  readonly facing: Facing;
  readonly targetOpen: boolean;
  readonly openProgress: number;
}

// ---------------------------------------------------------------------------
// Internal Merged Geometry Accumulator
// ---------------------------------------------------------------------------

const FACE_N = 1 << 0;
const FACE_E = 1 << 1;
const FACE_S = 1 << 2;
const FACE_W = 1 << 3;
const FACE_TOP = 1 << 4;
const FACE_BOTTOM = 1 << 5;
const FACE_ALL = FACE_N | FACE_E | FACE_S | FACE_W | FACE_TOP | FACE_BOTTOM;

type Vec3Tuple = readonly [number, number, number];

class MeshBucketBuilder {
  readonly positions: number[] = [];
  readonly normals: number[] = [];
  readonly uvs: number[] = [];
  readonly colors: number[] = [];
  readonly indices: number[] = [];

  addQuad(
    p0: Vec3Tuple,
    p1: Vec3Tuple,
    p2: Vec3Tuple,
    p3: Vec3Tuple,
    normal: Vec3Tuple,
    uv: UvRect,
    rgb: Vec3Tuple = [1, 1, 1],
  ): void {
    const base = this.positions.length / 3;
    this.positions.push(
      p0[0], p0[1], p0[2],
      p1[0], p1[1], p1[2],
      p2[0], p2[1], p2[2],
      p3[0], p3[1], p3[2],
    );
    this.normals.push(
      normal[0], normal[1], normal[2],
      normal[0], normal[1], normal[2],
      normal[0], normal[1], normal[2],
      normal[0], normal[1], normal[2],
    );
    this.uvs.push(
      uv.u0, uv.v0,
      uv.u1, uv.v0,
      uv.u1, uv.v1,
      uv.u0, uv.v1,
    );
    this.colors.push(
      rgb[0], rgb[1], rgb[2],
      rgb[0], rgb[1], rgb[2],
      rgb[0], rgb[1], rgb[2],
      rgb[0], rgb[1], rgb[2],
    );
    this.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  addBox(
    minX: number,
    minY: number,
    minZ: number,
    maxX: number,
    maxY: number,
    maxZ: number,
    uv: UvRect,
    rgb: Vec3Tuple = [1, 1, 1],
    faceMask: number = FACE_ALL,
  ): void {
    const ewRgb: Vec3Tuple = [rgb[0] * 0.9, rgb[1] * 0.9, rgb[2] * 0.9];
    const botRgb: Vec3Tuple = [rgb[0] * 0.78, rgb[1] * 0.78, rgb[2] * 0.78];

    // North (-Z)
    if ((faceMask & FACE_N) !== 0) {
      this.addQuad(
        [maxX, minY, minZ],
        [minX, minY, minZ],
        [minX, maxY, minZ],
        [maxX, maxY, minZ],
        [0, 0, -1],
        uv,
        rgb,
      );
    }
    // South (+Z)
    if ((faceMask & FACE_S) !== 0) {
      this.addQuad(
        [minX, minY, maxZ],
        [maxX, minY, maxZ],
        [maxX, maxY, maxZ],
        [minX, maxY, maxZ],
        [0, 0, 1],
        uv,
        rgb,
      );
    }
    // East (+X)
    if ((faceMask & FACE_E) !== 0) {
      this.addQuad(
        [maxX, minY, maxZ],
        [maxX, minY, minZ],
        [maxX, maxY, minZ],
        [maxX, maxY, maxZ],
        [1, 0, 0],
        uv,
        ewRgb,
      );
    }
    // West (-X)
    if ((faceMask & FACE_W) !== 0) {
      this.addQuad(
        [minX, minY, minZ],
        [minX, minY, maxZ],
        [minX, maxY, maxZ],
        [minX, maxY, minZ],
        [-1, 0, 0],
        uv,
        ewRgb,
      );
    }
    // Top (+Y)
    if ((faceMask & FACE_TOP) !== 0) {
      this.addQuad(
        [minX, maxY, maxZ],
        [maxX, maxY, maxZ],
        [maxX, maxY, minZ],
        [minX, maxY, minZ],
        [0, 1, 0],
        uv,
        rgb,
      );
    }
    // Bottom (-Y)
    if ((faceMask & FACE_BOTTOM) !== 0) {
      this.addQuad(
        [minX, minY, minZ],
        [maxX, minY, minZ],
        [maxX, minY, maxZ],
        [minX, minY, maxZ],
        [0, -1, 0],
        uv,
        botRgb,
      );
    }
  }

  addOrientedBox(
    center: Vec3Tuple,
    halfExtents: Vec3Tuple,
    rotX: number,
    rotY: number,
    rotZ: number,
    uv: UvRect,
    rgb: Vec3Tuple = [1, 1, 1],
  ): void {
    const euler = new THREE.Euler(rotX, rotY, rotZ, 'YXZ');
    const quat = new THREE.Quaternion().setFromEuler(euler);
    const hx = halfExtents[0];
    const hy = halfExtents[1];
    const hz = halfExtents[2];

    const xform = (lx: number, ly: number, lz: number): Vec3Tuple => {
      const v = new THREE.Vector3(lx, ly, lz).applyQuaternion(quat);
      return [center[0] + v.x, center[1] + v.y, center[2] + v.z];
    };
    const xformNormal = (nx: number, ny: number, nz: number): Vec3Tuple => {
      const v = new THREE.Vector3(nx, ny, nz).applyQuaternion(quat).normalize();
      return [v.x, v.y, v.z];
    };

    const ewRgb: Vec3Tuple = [rgb[0] * 0.9, rgb[1] * 0.9, rgb[2] * 0.9];

    // North (-Z)
    this.addQuad(
      xform(hx, -hy, -hz),
      xform(-hx, -hy, -hz),
      xform(-hx, hy, -hz),
      xform(hx, hy, -hz),
      xformNormal(0, 0, -1),
      uv,
      rgb,
    );
    // South (+Z)
    this.addQuad(
      xform(-hx, -hy, hz),
      xform(hx, -hy, hz),
      xform(hx, hy, hz),
      xform(-hx, hy, hz),
      xformNormal(0, 0, 1),
      uv,
      rgb,
    );
    // East (+X)
    this.addQuad(
      xform(hx, -hy, hz),
      xform(hx, -hy, -hz),
      xform(hx, hy, -hz),
      xform(hx, hy, hz),
      xformNormal(1, 0, 0),
      uv,
      ewRgb,
    );
    // West (-X)
    this.addQuad(
      xform(-hx, -hy, -hz),
      xform(-hx, -hy, hz),
      xform(-hx, hy, hz),
      xform(-hx, hy, -hz),
      xformNormal(-1, 0, 0),
      uv,
      ewRgb,
    );
    // Top (+Y)
    this.addQuad(
      xform(-hx, hy, hz),
      xform(hx, hy, hz),
      xform(hx, hy, -hz),
      xform(-hx, hy, -hz),
      xformNormal(0, 1, 0),
      uv,
      rgb,
    );
    // Bottom (-Y)
    this.addQuad(
      xform(-hx, -hy, -hz),
      xform(hx, -hy, -hz),
      xform(hx, -hy, hz),
      xform(-hx, -hy, hz),
      xformNormal(0, -1, 0),
      uv,
      ewRgb,
    );
  }

  get isEmpty(): boolean {
    return this.indices.length === 0;
  }

  build(): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    geometry.setIndex(this.indices);
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    return geometry;
  }
}

// ---------------------------------------------------------------------------
// Internal Types & Helpers
// ---------------------------------------------------------------------------

type BucketKey =
  | 'wallOpaque'
  | 'floorOpaque'
  | 'ceilingOpaque'
  | 'waterShimmer'
  | 'portalShimmer'
  | 'railOpaque'
  | 'veinOpaque'
  | 'veinEmissive'
  | 'propOpaque';

interface SharedMaterialSet {
  readonly wallOpaque: THREE.MeshLambertMaterial;
  readonly floorOpaque: THREE.MeshLambertMaterial;
  readonly ceilingOpaque: THREE.MeshLambertMaterial;
  readonly waterShimmer: VgaShaderMaterial;
  readonly portalShimmer: VgaShaderMaterial;
  readonly railOpaque: THREE.MeshLambertMaterial;
  readonly veinOpaque: THREE.MeshLambertMaterial;
  readonly veinEmissive: THREE.MeshLambertMaterial;
  readonly propOpaque: THREE.MeshLambertMaterial;
}

interface DoorRig {
  readonly cellKey: string;
  readonly x: number;
  readonly y: number;
  readonly facing: Facing;
  readonly hingePivot: THREE.Group;
  targetOpen: boolean;
  openProgress: number;
}

interface BuiltChunk {
  readonly key: string;
  readonly cx: number;
  readonly cy: number;
  readonly group: THREE.Group;
  readonly geometries: THREE.BufferGeometry[];
  readonly ownedMaterials: THREE.Material[];
  readonly doorKeys: string[];
}

const FULL_HEIGHT_OCCLUDER_KINDS: ReadonlySet<CellKind> = new Set<CellKind>([
  'wall',
  'town_wall',
  'mine_wall',
  'mountain',
  'forest',
  'ore_vein',
  'nuore_vein',
]);

const SIGN_FRAME_IDS: readonly string[] = [
  'sign_shop',
  'sign_inn',
  'sign_tavern',
  'sign_temple',
  'sign_guild',
  'sign_mine',
];

function isFullHeightOccluder(cell: UnifiedCell | null): boolean {
  if (!cell) {
    return false;
  }
  return FULL_HEIGHT_OCCLUDER_KINDS.has(cell.kind) || cell.vein !== undefined;
}

function getCellSafe(map: UnifiedWorldMap, x: number, y: number): UnifiedCell | null {
  if (x < 0 || y < 0 || x >= map.width || y >= map.height) {
    return null;
  }
  return map.getCell(x, y);
}

function cellHash(x: number, y: number, salt: number): number {
  let h = (x * 73856093 ^ y * 19349663 ^ salt * 83492791) | 0;
  h = ((h ^ (h >>> 13)) * 1274126177) | 0;
  return ((h ^ (h >>> 16)) >>> 0) / 0xffffffff;
}

function inferDoorFacing(map: UnifiedWorldMap, x: number, y: number): Facing {
  const eastSolid = isFullHeightOccluder(getCellSafe(map, x + 1, y));
  const westSolid = isFullHeightOccluder(getCellSafe(map, x - 1, y));
  if (eastSolid && westSolid) {
    return 0; // corridor runs N-S, door spans E-W
  }
  const northSolid = isFullHeightOccluder(getCellSafe(map, x, y - 1));
  const southSolid = isFullHeightOccluder(getCellSafe(map, x, y + 1));
  if (northSolid && southSolid) {
    return 1; // corridor runs E-W, door spans N-S
  }
  return 0;
}

function doorFacingToRotY(facing: Facing): number {
  return facing === 1 || facing === 3 ? Math.PI / 2 : 0;
}

function chunkKey(cx: number, cy: number): string {
  return `${cx},${cy}`;
}

function cellKey(x: number, y: number): string {
  return `${x},${y}`;
}

function rotateLocalXZ(
  lx: number,
  lz: number,
  rotY: number,
): readonly [number, number] {
  const c = Math.cos(rotY);
  const s = Math.sin(rotY);
  return [lx * c + lz * s, -lx * s + lz * c];
}

// ---------------------------------------------------------------------------
// ChunkBuilder Implementation
// ---------------------------------------------------------------------------

export class ChunkBuilder {
  private readonly rootGroup = new THREE.Group();
  private readonly loadedChunks = new Map<string, BuiltChunk>();
  private readonly doorsByCellKey = new Map<string, DoorRig>();
  private readonly doorOpenOverrides = new Map<string, boolean>();

  private map: UnifiedWorldMap | null = null;
  private textureProvider: TextureProvider | null = null;
  private ownedFallbackProvider: ProceduralFallbackTextureProvider | null = null;
  private sharedMaterials: SharedMaterialSet | null = null;
  private lastEnv: VgaEnvironmentState | null = null;

  private lastCenterCx: number | null = null;
  private lastCenterCy: number | null = null;
  private lastRadius: number | null = null;

  private elapsedSec = 0;

  // Disposal & telemetry counters
  private chunksBuilt = 0;
  private chunksRebuilt = 0;
  private chunksDisposed = 0;
  private geometriesCreated = 0;
  private geometriesDisposed = 0;
  private materialsCreated = 0;
  private materialsDisposed = 0;

  constructor() {
    this.rootGroup.name = 'ChunkBuilderRoot';
  }

  /**
   * Binds a new UnifiedWorldMap and optional TextureProvider.
   * Disposes all prior chunks and shared materials cleanly.
   */
  loadMap(map: UnifiedWorldMap, textureProvider?: TextureProvider): void {
    this.unloadAllChunks();
    this.disposeSharedMaterials();
    this.doorOpenOverrides.clear();
    this.lastCenterCx = null;
    this.lastCenterCy = null;
    this.lastRadius = null;

    this.map = map;

    if (textureProvider) {
      if (this.ownedFallbackProvider) {
        this.ownedFallbackProvider.dispose();
        this.ownedFallbackProvider = null;
      }
      this.textureProvider = textureProvider;
    } else {
      if (!this.ownedFallbackProvider || this.ownedFallbackProvider.isDisposed()) {
        this.ownedFallbackProvider = new ProceduralFallbackTextureProvider();
      }
      this.textureProvider = this.ownedFallbackProvider;
    }

    this.sharedMaterials = this.createSharedMaterials(this.textureProvider);
    if (this.lastEnv) {
      this.syncEnvironment(this.lastEnv);
    }
  }

  /**
   * Streams 32x32 chunks within Chebyshev distance `radiusChunks` (default 2) around
   * `(gridX, gridY)`, strictly clamped to valid map bounds. Unloads & disposes out-of-range chunks.
   */
  updateCenter(
    gridX: number,
    gridY: number,
    radiusChunks: number = DEFAULT_STREAM_RADIUS_CHUNKS,
  ): void {
    if (!this.map || !this.sharedMaterials || !this.textureProvider) {
      return;
    }
    if (this.map.width <= 0 || this.map.height <= 0) {
      this.unloadAllChunks();
      return;
    }

    const maxChunkX = Math.max(0, Math.ceil(this.map.width / CHUNK_SIZE) - 1);
    const maxChunkY = Math.max(0, Math.ceil(this.map.height / CHUNK_SIZE) - 1);

    const safeX = Number.isFinite(gridX) ? gridX : 0;
    const safeY = Number.isFinite(gridY) ? gridY : 0;
    const r = Number.isFinite(radiusChunks)
      ? Math.max(0, Math.floor(radiusChunks))
      : DEFAULT_STREAM_RADIUS_CHUNKS;

    const rawCx = Math.floor(safeX / CHUNK_SIZE);
    const rawCy = Math.floor(safeY / CHUNK_SIZE);
    const centerCx = Math.max(0, Math.min(maxChunkX, rawCx));
    const centerCy = Math.max(0, Math.min(maxChunkY, rawCy));

    if (
      centerCx === this.lastCenterCx &&
      centerCy === this.lastCenterCy &&
      r === this.lastRadius
    ) {
      return;
    }
    this.lastCenterCx = centerCx;
    this.lastCenterCy = centerCy;
    this.lastRadius = r;

    const minCx = Math.max(0, centerCx - r);
    const maxCx = Math.min(maxChunkX, centerCx + r);
    const minCy = Math.max(0, centerCy - r);
    const maxCy = Math.min(maxChunkY, centerCy + r);

    const desiredKeys = new Set<string>();
    for (let cy = minCy; cy <= maxCy; cy++) {
      for (let cx = minCx; cx <= maxCx; cx++) {
        desiredKeys.add(chunkKey(cx, cy));
      }
    }

    // 1. Unload & dispose chunks outside desired window first
    for (const key of Array.from(this.loadedChunks.keys())) {
      if (!desiredKeys.has(key)) {
        this.unloadChunk(key);
      }
    }

    // 2. Build & attach missing chunks
    for (let cy = minCy; cy <= maxCy; cy++) {
      for (let cx = minCx; cx <= maxCx; cx++) {
        const key = chunkKey(cx, cy);
        if (!this.loadedChunks.has(key)) {
          const built = this.buildChunk(cx, cy);
          this.loadedChunks.set(key, built);
          this.rootGroup.add(built.group);
          this.chunksBuilt++;
        }
      }
    }
  }

  /**
   * Immediately rebuilds ONLY the loaded chunk containing `(x, y)` and disposes its
   * prior geometries. Safe no-op returning `false` if unloaded or out of bounds.
   */
  markCellDirty(x: number, y: number): boolean {
    if (!this.map || !this.sharedMaterials || !this.textureProvider) {
      return false;
    }
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      return false;
    }
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    if (ix < 0 || iy < 0 || ix >= this.map.width || iy >= this.map.height) {
      return false;
    }

    const cx = Math.floor(ix / CHUNK_SIZE);
    const cy = Math.floor(iy / CHUNK_SIZE);
    const lx = ix - cx * CHUNK_SIZE;
    const ly = iy - cy * CHUNK_SIZE;

    // The owning chunk plus any neighbour sharing the edited cell's border (faces between
    // adjacent cells may be emitted by either side, so both chunks must be regenerated).
    const targets: Array<[number, number]> = [[cx, cy]];
    if (lx === 0) targets.push([cx - 1, cy]);
    if (lx === CHUNK_SIZE - 1) targets.push([cx + 1, cy]);
    if (ly === 0) targets.push([cx, cy - 1]);
    if (ly === CHUNK_SIZE - 1) targets.push([cx, cy + 1]);

    let rebuiltAny = false;
    for (const [tx, ty] of targets) {
      const key = chunkKey(tx, ty);
      if (!this.loadedChunks.has(key)) {
        continue;
      }
      this.unloadChunk(key);
      const rebuilt = this.buildChunk(tx, ty);
      this.loadedChunks.set(key, rebuilt);
      this.rootGroup.add(rebuilt.group);
      this.chunksRebuilt++;
      rebuiltAny = true;
    }
    return rebuiltAny;
  }

  /**
   * Opens or closes the recessed 3D door at `(x, y)`. Persists across chunk stream unload/reload.
   */
  setDoorOpen(x: number, y: number, open: boolean, instant = false): void {
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      return;
    }
    const key = cellKey(Math.floor(x), Math.floor(y));
    this.doorOpenOverrides.set(key, open);

    const rig = this.doorsByCellKey.get(key);
    if (!rig) {
      return;
    }
    rig.targetOpen = open;
    if (instant) {
      rig.openProgress = open ? 1 : 0;
      rig.hingePivot.rotation.y = -rig.openProgress * (Math.PI * 0.48);
    }
  }

  /**
   * Advances animated door swings (~250ms full swing), Nuore crystal emissive pulse,
   * and water/portal VGA shimmer time uniforms.
   */
  update(dt: number): void {
    const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
    this.elapsedSec += safeDt;

    if (safeDt > 0) {
      for (const rig of this.doorsByCellKey.values()) {
        const target = rig.targetOpen ? 1 : 0;
        if (rig.openProgress !== target) {
          const step = 4.0 * safeDt; // 0 -> 1 in 0.25s
          if (rig.openProgress < target) {
            rig.openProgress = Math.min(target, rig.openProgress + step);
          } else {
            rig.openProgress = Math.max(target, rig.openProgress - step);
          }
          rig.hingePivot.rotation.y = -rig.openProgress * (Math.PI * 0.48);
        }
      }
    }

    if (this.sharedMaterials) {
      this.sharedMaterials.veinEmissive.emissiveIntensity =
        0.75 + 0.25 * Math.sin(this.elapsedSec * 3.0);
      updateVgaMaterialTime(this.sharedMaterials.waterShimmer, this.elapsedSec);
      updateVgaMaterialTime(this.sharedMaterials.portalShimmer, this.elapsedSec);
    }
  }

  /**
   * Returns active custom VGA shimmer shader materials (`waterShimmer`, `portalShimmer`).
   */
  getVgaMaterials(): readonly VgaShaderMaterial[] {
    if (!this.sharedMaterials) {
      return [];
    }
    return [this.sharedMaterials.waterShimmer, this.sharedMaterials.portalShimmer];
  }

  /**
   * Syncs SceneManager environment state onto ChunkBuilder's VGA shimmer shaders.
   */
  syncEnvironment(env: VgaEnvironmentState): void {
    this.lastEnv = env;
    this.elapsedSec = Number.isFinite(env.time) ? env.time : this.elapsedSec;
    if (!this.sharedMaterials) {
      return;
    }
    syncVgaMaterialEnvironment(this.sharedMaterials.waterShimmer, env);
    syncVgaMaterialEnvironment(this.sharedMaterials.portalShimmer, env);
  }

  getLoadedChunkCount(): number {
    return this.loadedChunks.size;
  }

  getLoadedChunkKeys(): string[] {
    return Array.from(this.loadedChunks.keys()).sort();
  }

  getChunkCoords(x: number, y: number): ChunkCoords {
    const safeX = Number.isFinite(x) ? x : 0;
    const safeY = Number.isFinite(y) ? y : 0;
    return {
      cx: Math.floor(safeX / CHUNK_SIZE),
      cy: Math.floor(safeY / CHUNK_SIZE),
    };
  }

  getDoorState(x: number, y: number): DoorAnimInfo | null {
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      return null;
    }
    const rig = this.doorsByCellKey.get(cellKey(Math.floor(x), Math.floor(y)));
    if (!rig) {
      return null;
    }
    return {
      x: rig.x,
      y: rig.y,
      facing: rig.facing,
      targetOpen: rig.targetOpen,
      openProgress: rig.openProgress,
    };
  }

  getGroup(): THREE.Group {
    return this.rootGroup;
  }

  getDisposalStats(): ChunkDisposalStats {
    return {
      chunksBuilt: this.chunksBuilt,
      chunksRebuilt: this.chunksRebuilt,
      chunksDisposed: this.chunksDisposed,
      geometriesCreated: this.geometriesCreated,
      geometriesDisposed: this.geometriesDisposed,
      materialsCreated: this.materialsCreated,
      materialsDisposed: this.materialsDisposed,
      activeChunkCount: this.loadedChunks.size,
      activeGeometryCount: this.geometriesCreated - this.geometriesDisposed,
    };
  }

  /**
   * Idempotent GPU cleanup of all loaded chunks, geometries, shared materials,
   * and owned fallback TextureProvider. Never disposes a caller-supplied TextureProvider.
   */
  dispose(): void {
    this.unloadAllChunks();
    this.disposeSharedMaterials();
    if (this.ownedFallbackProvider) {
      this.ownedFallbackProvider.dispose();
      this.ownedFallbackProvider = null;
    }
    this.map = null;
    this.textureProvider = null;
    this.doorOpenOverrides.clear();
    this.doorsByCellKey.clear();
    this.lastCenterCx = null;
    this.lastCenterCy = null;
    this.lastRadius = null;
  }

  // -------------------------------------------------------------------------
  // Material Lifecycle
  // -------------------------------------------------------------------------

  private createSharedMaterials(provider: TextureProvider): SharedMaterialSet {
    const floorTex = provider.getAtlasTexture('floor');
    const set: SharedMaterialSet = {
      wallOpaque: new THREE.MeshLambertMaterial({
        map: provider.getAtlasTexture('wall'),
        vertexColors: true,
        transparent: false,
        depthWrite: true,
      }),
      floorOpaque: new THREE.MeshLambertMaterial({
        map: floorTex,
        vertexColors: true,
      }),
      ceilingOpaque: new THREE.MeshLambertMaterial({
        map: provider.getAtlasTexture('ceiling'),
        vertexColors: true,
      }),
      waterShimmer: createVgaShimmerMaterial('water', floorTex, {
        vertexColors: true,
        uvRippleScale: 0,
      }),
      portalShimmer: createVgaShimmerMaterial('portal', floorTex, {
        vertexColors: true,
        uvRippleScale: 0,
      }),
      railOpaque: new THREE.MeshLambertMaterial({
        map: provider.getAtlasTexture('rail'),
        vertexColors: true,
        alphaTest: 0.5,
      }),
      veinOpaque: new THREE.MeshLambertMaterial({
        map: provider.getAtlasTexture('vein'),
        vertexColors: true,
      }),
      veinEmissive: new THREE.MeshLambertMaterial({
        map: provider.getAtlasTexture('vein'),
        vertexColors: true,
        emissive: new THREE.Color(0x3ad8ff),
        emissiveIntensity: 0.85,
      }),
      propOpaque: new THREE.MeshLambertMaterial({
        map: provider.getAtlasTexture('prop'),
        vertexColors: true,
      }),
    };
    this.materialsCreated += 9;
    return set;
  }

  private disposeSharedMaterials(): void {
    if (!this.sharedMaterials) {
      return;
    }
    const mats: THREE.Material[] = [
      this.sharedMaterials.wallOpaque,
      this.sharedMaterials.floorOpaque,
      this.sharedMaterials.ceilingOpaque,
      this.sharedMaterials.waterShimmer,
      this.sharedMaterials.portalShimmer,
      this.sharedMaterials.railOpaque,
      this.sharedMaterials.veinOpaque,
      this.sharedMaterials.veinEmissive,
      this.sharedMaterials.propOpaque,
    ];
    for (const mat of mats) {
      mat.dispose();
      this.materialsDisposed++;
    }
    this.sharedMaterials = null;
  }

  private unloadChunk(key: string): void {
    const chunk = this.loadedChunks.get(key);
    if (!chunk) {
      return;
    }
    this.rootGroup.remove(chunk.group);
    for (const geo of chunk.geometries) {
      geo.dispose();
      this.geometriesDisposed++;
    }
    for (const mat of chunk.ownedMaterials) {
      mat.dispose();
      this.materialsDisposed++;
    }
    for (const dKey of chunk.doorKeys) {
      this.doorsByCellKey.delete(dKey);
    }
    this.loadedChunks.delete(key);
    this.chunksDisposed++;
  }

  private unloadAllChunks(): void {
    for (const key of Array.from(this.loadedChunks.keys())) {
      this.unloadChunk(key);
    }
  }

  // -------------------------------------------------------------------------
  // Per-Chunk Geometry Construction
  // -------------------------------------------------------------------------

  private buildChunk(cx: number, cy: number): BuiltChunk {
    const map = this.map as UnifiedWorldMap;
    const provider = this.textureProvider as TextureProvider;
    const materials = this.sharedMaterials as SharedMaterialSet;

    const buckets: Record<BucketKey, MeshBucketBuilder> = {
      wallOpaque: new MeshBucketBuilder(),
      floorOpaque: new MeshBucketBuilder(),
      ceilingOpaque: new MeshBucketBuilder(),
      waterShimmer: new MeshBucketBuilder(),
      portalShimmer: new MeshBucketBuilder(),
      railOpaque: new MeshBucketBuilder(),
      veinOpaque: new MeshBucketBuilder(),
      veinEmissive: new MeshBucketBuilder(),
      propOpaque: new MeshBucketBuilder(),
    };

    const chunkGroup = new THREE.Group();
    chunkGroup.name = `chunk_${cx}_${cy}`;
    const geometries: THREE.BufferGeometry[] = [];
    const ownedMaterials: THREE.Material[] = [];
    const doorKeys: string[] = [];

    const startX = cx * CHUNK_SIZE;
    const endX = Math.min(map.width, startX + CHUNK_SIZE);
    const startY = cy * CHUNK_SIZE;
    const endY = Math.min(map.height, startY + CHUNK_SIZE);

    for (let y = startY; y < endY; y++) {
      for (let x = startX; x < endX; x++) {
        const cell = map.getCell(x, y);
        this.emitCellGeometry(
          map,
          provider,
          materials,
          buckets,
          chunkGroup,
          geometries,
          doorKeys,
          x,
          y,
          cell,
        );
      }
    }

    const bucketOrder: readonly BucketKey[] = [
      'wallOpaque',
      'floorOpaque',
      'ceilingOpaque',
      'waterShimmer',
      'portalShimmer',
      'railOpaque',
      'veinOpaque',
      'veinEmissive',
      'propOpaque',
    ];

    for (const bucketKey of bucketOrder) {
      const builder = buckets[bucketKey];
      if (builder.isEmpty) {
        continue;
      }
      const geometry = builder.build();
      geometries.push(geometry);
      this.geometriesCreated++;

      const mesh = new THREE.Mesh(geometry, materials[bucketKey]);
      mesh.name = `chunk_${cx}_${cy}_${bucketKey}`;
      mesh.frustumCulled = true;
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      chunkGroup.add(mesh);
    }

    return {
      key: chunkKey(cx, cy),
      cx,
      cy,
      group: chunkGroup,
      geometries,
      ownedMaterials,
      doorKeys,
    };
  }

  private resolveWallUv(
    map: UnifiedWorldMap,
    provider: TextureProvider,
    cell: UnifiedCell,
  ): UvRect {
    if (map.book === 'book1') {
      let preferred: string | null = null;
      if (cell.kind === 'mine_wall') preferred = 'book1_wall_mine_rock';
      else if (cell.kind === 'town_wall') preferred = 'book1_wall_town_timber';
      else if (cell.kind === 'mountain') preferred = 'book1_wall_mountain_cliff';
      if (preferred && provider.hasFrame?.('wall', preferred)) {
        return provider.getUvRect('wall', preferred);
      }
    }
    return provider.getUvRect('wall', cell.wallTexId);
  }

  private resolveFloorUv(
    map: UnifiedWorldMap,
    provider: TextureProvider,
    cell: UnifiedCell,
  ): UvRect {
    if (map.book === 'book1') {
      let preferred: string | null = null;
      if (cell.kind === 'grass') preferred = 'book1_floor_grass';
      else if (cell.kind === 'road') preferred = 'book1_floor_road';
      else if (cell.kind === 'water' || cell.water) preferred = 'book1_floor_water';
      else if (cell.kind === 'town_floor' || cell.kind === 'counter' || cell.kind === 'bed') {
        preferred = 'book1_floor_town_cobble';
      } else if (
        cell.kind === 'mine_floor' ||
        cell.kind === 'rail_track' ||
        cell.kind === 'rail_broken'
      ) {
        preferred = 'book1_floor_mine_stone';
      }
      if (preferred && provider.hasFrame?.('floor', preferred)) {
        return provider.getUvRect('floor', preferred);
      }
    }
    return provider.getUvRect('floor', cell.floorTexId);
  }

  private emitFloorQuad(
    bucket: MeshBucketBuilder,
    x0: number,
    x1: number,
    z0: number,
    z1: number,
    yLevel: number,
    uv: UvRect,
    rgb: Vec3Tuple = [1, 1, 1],
  ): void {
    bucket.addQuad(
      [x0, yLevel, z1],
      [x1, yLevel, z1],
      [x1, yLevel, z0],
      [x0, yLevel, z0],
      [0, 1, 0],
      uv,
      rgb,
    );
  }

  private emitCeilingQuad(
    bucket: MeshBucketBuilder,
    x0: number,
    x1: number,
    z0: number,
    z1: number,
    uv: UvRect,
    rgb: Vec3Tuple = [0.92, 0.92, 0.94],
  ): void {
    bucket.addQuad(
      [x0, WALL_HEIGHT, z0],
      [x1, WALL_HEIGHT, z0],
      [x1, WALL_HEIGHT, z1],
      [x0, WALL_HEIGHT, z1],
      [0, -1, 0],
      uv,
      rgb,
    );
  }

  private emitCellGeometry(
    map: UnifiedWorldMap,
    provider: TextureProvider,
    materials: SharedMaterialSet,
    buckets: Record<BucketKey, MeshBucketBuilder>,
    chunkGroup: THREE.Group,
    geometries: THREE.BufferGeometry[],
    doorKeys: string[],
    x: number,
    y: number,
    cell: UnifiedCell,
  ): void {
    if (cell.kind === 'void') {
      return;
    }

    // Resolution #1: Canonical cell center from coords.ts -> ((x + 0.5) * 3.0, 0, (y + 0.5) * 3.0)
    const center = gridCellToWorld(x, y, 0, CELL_SIZE);
    const cx = center.x;
    const cz = center.z;
    const half = CELL_SIZE * 0.5; // 1.5
    const x0 = cx - half; // x * 3.0
    const x1 = cx + half; // (x + 1) * 3.0
    const z0 = cz - half; // y * 3.0
    const z1 = cz + half; // (y + 1) * 3.0

    // 1. Ore & Nuore Crystal Veins (full-height solid occluders with protruding 3D ore/crystals)
    if (cell.kind === 'ore_vein' || cell.kind === 'nuore_vein' || cell.vein !== undefined) {
      this.emitVeinCell(map, provider, buckets, x, y, cx, cz, x0, x1, z0, z1, cell);
      return;
    }

    // 2. Full-Height Solid Walls / Mountains / Forest Hedgerows
    if (
      cell.kind === 'wall' ||
      cell.kind === 'town_wall' ||
      cell.kind === 'mine_wall' ||
      cell.kind === 'mountain' ||
      cell.kind === 'forest'
    ) {
      this.emitSolidWallCell(map, provider, buckets.wallOpaque, x, y, x0, x1, z0, z1, cell);
      return;
    }

    // 3. Open/Walkable & Interactive Feature Cells — emit floor + optional ceiling first
    const floorUv = this.resolveFloorUv(map, provider, cell);

    if (cell.kind === 'portal' || cell.shimmer === 'portal') {
      this.emitFloorQuad(buckets.portalShimmer, x0, x1, z0, z1, 0.01, floorUv, [1, 1, 1]);
    } else if (cell.kind === 'water' || cell.water || cell.shimmer === 'water') {
      this.emitFloorQuad(buckets.waterShimmer, x0, x1, z0, z1, -0.05, floorUv, [0.95, 0.98, 1.0]);
    } else if (cell.kind === 'bridge') {
      // Water plane beneath bridge deck
      const waterUv = provider.hasFrame?.('floor', 'book1_floor_water')
        ? provider.getUvRect('floor', 'book1_floor_water')
        : floorUv;
      this.emitFloorQuad(buckets.waterShimmer, x0, x1, z0, z1, -0.06, waterUv, [0.95, 0.98, 1.0]);
      this.emitBridgeProps(map, provider, buckets.propOpaque, x, y, cx, cz, x0, x1, z0, z1);
    } else {
      const floorRgb: Vec3Tuple =
        cell.kind === 'mine_floor' || cell.kind === 'rail_track' || cell.kind === 'rail_broken'
          ? [0.85, 0.85, 0.88]
          : [1, 1, 1];
      this.emitFloorQuad(buckets.floorOpaque, x0, x1, z0, z1, 0, floorUv, floorRgb);
    }

    if (cell.ceiling) {
      const ceilUv = provider.getUvRect('ceiling', cell.ceilingTexId);
      this.emitCeilingQuad(buckets.ceilingOpaque, x0, x1, z0, z1, ceilUv);
    }

    // 4. Special 3D Features atop floor
    if (cell.door !== undefined || cell.kind === 'door') {
      this.emitDoorCell(
        map,
        provider,
        materials,
        buckets.propOpaque,
        chunkGroup,
        geometries,
        doorKeys,
        x,
        y,
        cx,
        cz,
        cell,
      );
    }

    if (cell.chest !== undefined || cell.kind === 'chest') {
      this.emitChestCell(provider, buckets.propOpaque, cx, cz, cell);
    }

    if (cell.rail !== undefined || cell.kind === 'rail_track' || cell.kind === 'rail_broken') {
      this.emitRailCell(provider, buckets.railOpaque, cx, cz, cell);
    }

    if (cell.kind === 'counter') {
      this.emitCounterProp(map, provider, buckets.propOpaque, x, y, cx, cz);
    } else if (cell.kind === 'bed') {
      this.emitBedProp(provider, buckets.propOpaque, cx, cz);
    } else if (cell.kind === 'sign') {
      this.emitSignProp(provider, buckets.propOpaque, x, y, cx, cz);
    } else if (cell.kind === 'stairs') {
      this.emitStairsProp(provider, buckets.propOpaque, cx, cz);
    }
  }

  private emitSolidWallCell(
    map: UnifiedWorldMap,
    provider: TextureProvider,
    bucket: MeshBucketBuilder,
    x: number,
    y: number,
    x0: number,
    x1: number,
    z0: number,
    z1: number,
    cell: UnifiedCell,
  ): void {
    const uv = this.resolveWallUv(map, provider, cell);

    let tint: Vec3Tuple = [1.0, 1.0, 1.0];
    if (cell.kind === 'town_wall') tint = [1.0, 0.96, 0.9];
    else if (cell.kind === 'mine_wall') tint = [0.86, 0.88, 0.92];
    else if (cell.kind === 'mountain') tint = [0.78, 0.76, 0.74];
    else if (cell.kind === 'forest') tint = [0.42, 0.78, 0.42];

    const nTint: Vec3Tuple = [tint[0] * 0.86, tint[1] * 0.90, tint[2] * 0.98];
    const sTint: Vec3Tuple = [tint[0] * 1.18, tint[1] * 1.12, tint[2] * 1.02];
    const eTint: Vec3Tuple = [tint[0] * 0.72, tint[1] * 0.70, tint[2] * 0.76];
    const wTint: Vec3Tuple = [tint[0] * 0.60, tint[1] * 0.62, tint[2] * 0.70];
    const flippedUv: UvRect = { ...uv, u0: uv.u1, u1: uv.u0 };

    // North (-Z): neighbor (x, y - 1)
    const nNeighbor = getCellSafe(map, x, y - 1);
    if (nNeighbor !== null && !isFullHeightOccluder(nNeighbor)) {
      bucket.addQuad(
        [x1, 0, z0],
        [x0, 0, z0],
        [x0, WALL_HEIGHT, z0],
        [x1, WALL_HEIGHT, z0],
        [0, 0, -1],
        uv,
        nTint,
      );
    }

    // South (+Z): neighbor (x, y + 1)
    const sNeighbor = getCellSafe(map, x, y + 1);
    if (sNeighbor !== null && !isFullHeightOccluder(sNeighbor)) {
      bucket.addQuad(
        [x0, 0, z1],
        [x1, 0, z1],
        [x1, WALL_HEIGHT, z1],
        [x0, WALL_HEIGHT, z1],
        [0, 0, 1],
        uv,
        sTint,
      );
    }

    // East (+X): neighbor (x + 1, y)
    const eNeighbor = getCellSafe(map, x + 1, y);
    if (eNeighbor !== null && !isFullHeightOccluder(eNeighbor)) {
      bucket.addQuad(
        [x1, 0, z1],
        [x1, 0, z0],
        [x1, WALL_HEIGHT, z0],
        [x1, WALL_HEIGHT, z1],
        [1, 0, 0],
        flippedUv,
        eTint,
      );
    }

    // West (-X): neighbor (x - 1, y)
    const wNeighbor = getCellSafe(map, x - 1, y);
    if (wNeighbor !== null && !isFullHeightOccluder(wNeighbor)) {
      bucket.addQuad(
        [x0, 0, z0],
        [x0, 0, z1],
        [x0, WALL_HEIGHT, z1],
        [x0, WALL_HEIGHT, z0],
        [-1, 0, 0],
        flippedUv,
        wTint,
      );
    }

    // Outdoor forest foliage top cap
    if (cell.kind === 'forest' && !cell.ceiling) {
      bucket.addQuad(
        [x0, WALL_HEIGHT, z1],
        [x1, WALL_HEIGHT, z1],
        [x1, WALL_HEIGHT, z0],
        [x0, WALL_HEIGHT, z0],
        [0, 1, 0],
        uv,
        [tint[0] * 0.92, tint[1] * 0.96, tint[2] * 0.92],
      );
    }
  }

  // -------------------------------------------------------------------------
  // Recessed Animated 3D Doors
  // -------------------------------------------------------------------------

  private emitDoorCell(
    map: UnifiedWorldMap,
    provider: TextureProvider,
    materials: SharedMaterialSet,
    propBucket: MeshBucketBuilder,
    chunkGroup: THREE.Group,
    geometries: THREE.BufferGeometry[],
    doorKeys: string[],
    x: number,
    y: number,
    cx: number,
    cz: number,
    cell: UnifiedCell,
  ): void {
    const facing: Facing = cell.door?.facing ?? inferDoorFacing(map, x, y);
    const rotY = doorFacingToRotY(facing);
    const propUv = provider.getUvRect('prop', cell.door?.texId ?? 0);
    const frameTint: Vec3Tuple = [0.68, 0.5, 0.34];

    // Static recessed doorframe merged into chunk's propOpaque bucket
    const addLocalFrameBox = (
      lx: number,
      ly: number,
      lz: number,
      hx: number,
      hy: number,
      hz: number,
    ): void => {
      const [wxOff, wzOff] = rotateLocalXZ(lx, lz, rotY);
      propBucket.addOrientedBox(
        [cx + wxOff, ly, cz + wzOff],
        [hx, hy, hz],
        0,
        rotY,
        0,
        propUv,
        frameTint,
      );
    };

    // Left jamb (0.38 x 2.0 x 0.48 at x = -1.31)
    addLocalFrameBox(-1.31, 1.0, 0, 0.19, 1.0, 0.24);
    // Right jamb (0.38 x 2.0 x 0.48 at x = +1.31)
    addLocalFrameBox(1.31, 1.0, 0, 0.19, 1.0, 0.24);
    // Top lintel beam (3.00 x 0.28 x 0.48 at y = 1.86)
    addLocalFrameBox(0, 1.86, 0, 1.5, 0.14, 0.24);

    // Animated 3D door leaf (2.24 wide x 1.72 tall x 0.14 thick, hinged on left jamb at -1.12)
    const leafBuilder = new MeshBucketBuilder();
    const woodTint: Vec3Tuple = [0.84, 0.64, 0.42];
    const bandTint: Vec3Tuple = [0.42, 0.44, 0.48];
    leafBuilder.addBox(0, 0, -0.07, 2.24, 1.72, 0.07, propUv, woodTint);
    // Horizontal iron crossbands
    leafBuilder.addBox(0.04, 0.34, -0.085, 2.2, 0.44, 0.085, propUv, bandTint);
    leafBuilder.addBox(0.04, 1.28, -0.085, 2.2, 1.38, 0.085, propUv, bandTint);
    // Lock plate when locked
    if (cell.door?.locked) {
      const brassTint: Vec3Tuple = [0.94, 0.78, 0.28];
      leafBuilder.addBox(1.88, 0.76, -0.095, 2.06, 0.98, 0.095, propUv, brassTint);
    }

    const leafGeo = leafBuilder.build();
    geometries.push(leafGeo);
    this.geometriesCreated++;

    const leafMesh = new THREE.Mesh(leafGeo, materials.propOpaque);
    leafMesh.name = `door_leaf_${x}_${y}`;
    leafMesh.frustumCulled = true;

    const frameAnchor = new THREE.Group();
    frameAnchor.name = `door_anchor_${x}_${y}`;
    frameAnchor.position.set(cx, 0, cz);
    frameAnchor.rotation.y = rotY;

    const hingePivot = new THREE.Group();
    hingePivot.name = `door_hinge_${x}_${y}`;
    hingePivot.position.set(-1.12, 0, 0);
    hingePivot.add(leafMesh);
    frameAnchor.add(hingePivot);
    chunkGroup.add(frameAnchor);

    const key = cellKey(x, y);
    const initialOpen = this.doorOpenOverrides.get(key) ?? cell.door?.open ?? false;
    const openProgress = initialOpen ? 1 : 0;
    hingePivot.rotation.y = -openProgress * (Math.PI * 0.48);

    const rig: DoorRig = {
      cellKey: key,
      x,
      y,
      facing,
      hingePivot,
      targetOpen: initialOpen,
      openProgress,
    };
    this.doorsByCellKey.set(key, rig);
    doorKeys.push(key);
  }

  // -------------------------------------------------------------------------
  // 3D Treasure Chests (Closed vs Hinged Open Lid)
  // -------------------------------------------------------------------------

  private emitChestCell(
    provider: TextureProvider,
    propBucket: MeshBucketBuilder,
    cx: number,
    cz: number,
    cell: UnifiedCell,
  ): void {
    const uv = provider.getUvRect('prop', 'chest');
    const woodTint: Vec3Tuple = [0.72, 0.48, 0.26];
    const ironTint: Vec3Tuple = [0.42, 0.45, 0.5];
    const brassTint: Vec3Tuple = [0.95, 0.78, 0.28];

    // Base: 1.10 x 0.54 x 0.72
    propBucket.addBox(cx - 0.55, 0, cz - 0.36, cx + 0.55, 0.54, cz + 0.36, uv, woodTint);
    // 2 vertical iron straps
    propBucket.addBox(cx - 0.41, 0, cz - 0.38, cx - 0.31, 0.56, cz + 0.38, uv, ironTint);
    propBucket.addBox(cx + 0.31, 0, cz - 0.38, cx + 0.41, 0.56, cz + 0.38, uv, ironTint);
    // Front lock clasp
    propBucket.addBox(cx - 0.09, 0.38, cz + 0.34, cx + 0.09, 0.58, cz + 0.42, uv, brassTint);

    const opened = cell.chest?.opened === true;
    if (!opened) {
      // Closed lid sitting flat on top: 1.14 x 0.22 x 0.76 (y in [0.54, 0.76])
      propBucket.addBox(cx - 0.57, 0.54, cz - 0.38, cx + 0.57, 0.76, cz + 0.38, uv, woodTint);
    } else {
      // Dark interior recess revealed when opened
      propBucket.addQuad(
        [cx - 0.48, 0.545, cz + 0.29],
        [cx + 0.48, 0.545, cz + 0.29],
        [cx + 0.48, 0.545, cz - 0.29],
        [cx - 0.48, 0.545, cz - 0.29],
        [0, 1, 0],
        uv,
        [0.12, 0.09, 0.07],
      );
      // Hinged lid rotated backward by -1.25 rad around back hinge (cx, 0.54, cz - 0.36)
      const angle = -1.25;
      const localCenterY = 0.11;
      const localCenterZ = 0.36;
      const cosA = Math.cos(angle);
      const sinA = Math.sin(angle);
      // Rotate local offset (0, localCenterY, localCenterZ) around X axis
      const rotOffY = localCenterY * cosA - localCenterZ * sinA;
      const rotOffZ = localCenterY * sinA + localCenterZ * cosA;
      propBucket.addOrientedBox(
        [cx, 0.54 + rotOffY, cz - 0.36 + rotOffZ],
        [0.57, 0.11, 0.38],
        angle,
        0,
        0,
        uv,
        woodTint,
      );
    }
  }

  // -------------------------------------------------------------------------
  // Raised 3D Minecart Rails (All 8 RailShapes + Broken Track Gaps)
  // -------------------------------------------------------------------------

  private emitRailCell(
    provider: TextureProvider,
    railBucket: MeshBucketBuilder,
    cx: number,
    cz: number,
    cell: UnifiedCell,
  ): void {
    const shape: RailShape = cell.rail?.shape ?? 'straight_ns';
    const broken: boolean = cell.rail?.broken ?? cell.kind === 'rail_broken';
    const uv = provider.getUvRect('rail', broken ? 'rail_broken' : `rail_${shape}`);

    const tieTint: Vec3Tuple = [0.48, 0.32, 0.18];
    const ironTint: Vec3Tuple = [0.78, 0.82, 0.88];
    const brokenWoodTint: Vec3Tuple = [0.36, 0.24, 0.14];
    const gauge = 0.48; // half-gauge (total 0.96m)

    if (broken) {
      // Split into two shortened stub ends with unmistakable 1.10m central gap ([-0.55, +0.55])
      const isEW = shape === 'straight_ew';
      if (isEW) {
        for (const dx of [-1.2, -0.78, 0.78, 1.2]) {
          railBucket.addBox(cx + dx - 0.09, 0, cz - 0.68, cx + dx + 0.09, 0.06, cz + 0.68, uv, tieTint);
        }
        for (const dz of [-gauge, gauge]) {
          railBucket.addBox(cx - 1.5, 0.06, cz + dz - 0.045, cx - 0.55, 0.15, cz + dz + 0.045, uv, ironTint);
          railBucket.addBox(cx + 0.55, 0.06, cz + dz - 0.045, cx + 1.5, 0.15, cz + dz + 0.045, uv, ironTint);
          // Upturned twisted severed rail ends
          railBucket.addOrientedBox([cx - 0.42, 0.14, cz + dz], [0.16, 0.045, 0.045], 0, 0.14, 0.24, uv, ironTint);
          railBucket.addOrientedBox([cx + 0.42, 0.14, cz + dz], [0.16, 0.045, 0.045], 0, -0.14, -0.24, uv, ironTint);
        }
      } else {
        for (const dz of [-1.2, -0.78, 0.78, 1.2]) {
          railBucket.addBox(cx - 0.68, 0, cz + dz - 0.09, cx + 0.68, 0.06, cz + dz + 0.09, uv, tieTint);
        }
        for (const dx of [-gauge, gauge]) {
          railBucket.addBox(cx + dx - 0.045, 0.06, cz - 1.5, cx + dx + 0.045, 0.15, cz - 0.55, uv, ironTint);
          railBucket.addBox(cx + dx - 0.045, 0.06, cz + 0.55, cx + dx + 0.045, 0.15, cz + 1.5, uv, ironTint);
          // Upturned twisted severed rail ends
          railBucket.addOrientedBox([cx + dx, 0.14, cz - 0.42], [0.045, 0.045, 0.16], -0.24, 0.14, 0, uv, ironTint);
          railBucket.addOrientedBox([cx + dx, 0.14, cz + 0.42], [0.045, 0.045, 0.16], 0.24, -0.14, 0, uv, ironTint);
        }
      }
      // 2 splintered diagonal wooden tie fragments beside the gap + low warning barricade
      railBucket.addOrientedBox([cx - 0.34, 0.03, cz - 0.08], [0.36, 0.03, 0.08], 0, 0.42, 0, uv, brokenWoodTint);
      railBucket.addOrientedBox([cx + 0.32, 0.03, cz + 0.12], [0.34, 0.03, 0.08], 0, -0.58, 0, uv, brokenWoodTint);
      const warnTint: Vec3Tuple = [0.76, 0.44, 0.18];
      railBucket.addBox(cx - 0.62, 0, cz - 0.08, cx - 0.50, 0.62, cz + 0.08, uv, brokenWoodTint);
      railBucket.addBox(cx + 0.50, 0, cz - 0.08, cx + 0.62, 0.62, cz + 0.08, uv, brokenWoodTint);
      railBucket.addBox(cx - 0.68, 0.42, cz - 0.06, cx + 0.68, 0.58, cz + 0.06, uv, warnTint);
      return;
    }

    const emitStraightNS = (): void => {
      for (const dz of [-1.2, -0.6, 0, 0.6, 1.2]) {
        railBucket.addBox(cx - 0.68, 0, cz + dz - 0.09, cx + 0.68, 0.06, cz + dz + 0.09, uv, tieTint);
      }
      for (const dx of [-gauge, gauge]) {
        railBucket.addBox(cx + dx - 0.045, 0.06, cz - 1.5, cx + dx + 0.045, 0.15, cz + 1.5, uv, ironTint);
      }
    };

    const emitStraightEW = (): void => {
      for (const dx of [-1.2, -0.6, 0, 0.6, 1.2]) {
        railBucket.addBox(cx + dx - 0.09, 0, cz - 0.68, cx + dx + 0.09, 0.06, cz + 0.68, uv, tieTint);
      }
      for (const dz of [-gauge, gauge]) {
        railBucket.addBox(cx - 1.5, 0.06, cz + dz - 0.045, cx + 1.5, 0.15, cz + dz + 0.045, uv, ironTint);
      }
    };

    const emitCurve = (pivotDx: number, pivotDz: number, startAngle: number, endAngle: number): void => {
      const px = cx + pivotDx;
      const pz = cz + pivotDz;
      const rCenter = 1.5;
      const rInner = rCenter - gauge; // 1.02
      const rOuter = rCenter + gauge; // 1.98
      const segments = 4;

      // 5 radial timber ties
      for (let i = 0; i <= segments; i++) {
        const theta = startAngle + ((endAngle - startAngle) * i) / segments;
        const tx = px + Math.cos(theta) * rCenter;
        const tz = pz + Math.sin(theta) * rCenter;
        // Tie runs radially along angle theta
        const rotY = -theta;
        railBucket.addOrientedBox([tx, 0.03, tz], [0.68, 0.03, 0.09], 0, rotY, 0, uv, tieTint);
      }

      // 4 inner + 4 outer angled iron rail segments
      for (let i = 0; i < segments; i++) {
        const a0 = startAngle + ((endAngle - startAngle) * i) / segments;
        const a1 = startAngle + ((endAngle - startAngle) * (i + 1)) / segments;
        for (const radius of [rInner, rOuter]) {
          const x0 = px + Math.cos(a0) * radius;
          const z0 = pz + Math.sin(a0) * radius;
          const x1 = px + Math.cos(a1) * radius;
          const z1 = pz + Math.sin(a1) * radius;
          const mx = (x0 + x1) * 0.5;
          const mz = (z0 + z1) * 0.5;
          const segLen = Math.hypot(x1 - x0, z1 - z0);
          const heading = Math.atan2(x1 - x0, z1 - z0);
          railBucket.addOrientedBox(
            [mx, 0.105, mz],
            [0.045, 0.045, segLen * 0.52],
            0,
            heading,
            0,
            uv,
            ironTint,
          );
        }
      }
    };

    switch (shape) {
      case 'straight_ns':
        emitStraightNS();
        break;
      case 'straight_ew':
        emitStraightEW();
        break;
      case 'curve_ne':
        // Pivot at (+1.5, -1.5), connects North (0, -1.5) [angle PI] to East (+1.5, 0) [angle PI/2]
        emitCurve(1.5, -1.5, Math.PI, Math.PI * 0.5);
        break;
      case 'curve_nw':
        // Pivot at (-1.5, -1.5), connects North (0, -1.5) [angle 0] to West (-1.5, 0) [angle PI/2]
        emitCurve(-1.5, -1.5, 0, Math.PI * 0.5);
        break;
      case 'curve_se':
        // Pivot at (+1.5, +1.5), connects East (+1.5, 0) [angle -PI/2] to South (0, +1.5) [angle PI]
        emitCurve(1.5, 1.5, -Math.PI * 0.5, -Math.PI);
        break;
      case 'curve_sw':
        // Pivot at (-1.5, +1.5), connects West (-1.5, 0) [angle -PI/2] to South (0, +1.5) [angle 0]
        emitCurve(-1.5, 1.5, -Math.PI * 0.5, 0);
        break;
      case 'junction':
        emitStraightNS();
        emitStraightEW();
        break;
      case 'end':
        // Half-length N-S track + raised timber/iron end-buffer bumper
        for (const dz of [0.1, 0.65, 1.2]) {
          railBucket.addBox(cx - 0.68, 0, cz + dz - 0.09, cx + 0.68, 0.06, cz + dz + 0.09, uv, tieTint);
        }
        for (const dx of [-gauge, gauge]) {
          railBucket.addBox(cx + dx - 0.045, 0.06, cz - 0.15, cx + dx + 0.045, 0.15, cz + 1.5, uv, ironTint);
        }
        // End-buffer bumper beam (1.25 x 0.50 x 0.24 at y in [0.06, 0.56], dz = -0.15)
        railBucket.addBox(cx - 0.625, 0.06, cz - 0.27, cx + 0.625, 0.56, cz - 0.03, uv, tieTint);
        // Iron bumper cap
        railBucket.addBox(cx - 0.625, 0.42, cz - 0.04, cx + 0.625, 0.52, cz + 0.04, uv, ironTint);
        // Diagonal timber braces
        railBucket.addOrientedBox([cx - 0.46, 0.28, cz - 0.38], [0.08, 0.3, 0.08], 0.55, 0, 0, uv, tieTint);
        railBucket.addOrientedBox([cx + 0.46, 0.28, cz - 0.38], [0.08, 0.3, 0.08], 0.55, 0, 0, uv, tieTint);
        break;
    }
  }

  // -------------------------------------------------------------------------
  // Emissive Nuore Crystal & Metallic Ore Veins
  // -------------------------------------------------------------------------

  private emitVeinCell(
    map: UnifiedWorldMap,
    provider: TextureProvider,
    buckets: Record<BucketKey, MeshBucketBuilder>,
    x: number,
    y: number,
    cx: number,
    cz: number,
    x0: number,
    x1: number,
    z0: number,
    z1: number,
    cell: UnifiedCell,
  ): void {
    const oreType: OreType =
      cell.vein?.oreType ?? (cell.kind === 'nuore_vein' ? 'nuore' : 'iron');
    const depleted = cell.vein?.depleted === true;
    const isActiveNuore = oreType === 'nuore' && !depleted;

    const uvId = depleted ? 'vein_depleted' : `vein_${oreType}`;
    const uv = provider.getUvRect('vein', uvId);
    const oreColor = ORE_VISUAL_COLORS[oreType];

    const wallTint: Vec3Tuple = depleted
      ? [0.42, 0.4, 0.42]
      : isActiveNuore
        ? [0.68, 0.84, 0.94]
        : [
            0.62 + oreColor[0] * 0.28,
            0.62 + oreColor[1] * 0.28,
            0.62 + oreColor[2] * 0.28,
          ];
    const ewWallTint: Vec3Tuple = [wallTint[0] * 0.88, wallTint[1] * 0.88, wallTint[2] * 0.88];

    interface ExposedFace {
      readonly dir: Facing;
      readonly nx: number;
      readonly nz: number;
    }

    const exposedFaces: ExposedFace[] = [];

    const nNeighbor = getCellSafe(map, x, y - 1);
    if (nNeighbor !== null && !isFullHeightOccluder(nNeighbor)) {
      buckets.veinOpaque.addQuad(
        [x1, 0, z0],
        [x0, 0, z0],
        [x0, WALL_HEIGHT, z0],
        [x1, WALL_HEIGHT, z0],
        [0, 0, -1],
        uv,
        wallTint,
      );
      exposedFaces.push({ dir: 0, nx: 0, nz: -1 });
    }

    const sNeighbor = getCellSafe(map, x, y + 1);
    if (sNeighbor !== null && !isFullHeightOccluder(sNeighbor)) {
      buckets.veinOpaque.addQuad(
        [x0, 0, z1],
        [x1, 0, z1],
        [x1, WALL_HEIGHT, z1],
        [x0, WALL_HEIGHT, z1],
        [0, 0, 1],
        uv,
        wallTint,
      );
      exposedFaces.push({ dir: 2, nx: 0, nz: 1 });
    }

    const eNeighbor = getCellSafe(map, x + 1, y);
    if (eNeighbor !== null && !isFullHeightOccluder(eNeighbor)) {
      buckets.veinOpaque.addQuad(
        [x1, 0, z1],
        [x1, 0, z0],
        [x1, WALL_HEIGHT, z0],
        [x1, WALL_HEIGHT, z1],
        [1, 0, 0],
        uv,
        ewWallTint,
      );
      exposedFaces.push({ dir: 1, nx: 1, nz: 0 });
    }

    const wNeighbor = getCellSafe(map, x - 1, y);
    if (wNeighbor !== null && !isFullHeightOccluder(wNeighbor)) {
      buckets.veinOpaque.addQuad(
        [x0, 0, z0],
        [x0, 0, z1],
        [x0, WALL_HEIGHT, z1],
        [x0, WALL_HEIGHT, z0],
        [-1, 0, 0],
        uv,
        ewWallTint,
      );
      exposedFaces.push({ dir: 3, nx: -1, nz: 0 });
    }

    // Depleted veins emit ZERO protruding ore nodules and ZERO veinEmissive geometry
    if (depleted) {
      return;
    }

    for (const face of exposedFaces) {
      const tangentX = face.nz !== 0 ? 1 : 0;
      const tangentZ = face.nx !== 0 ? 1 : 0;
      const faceCenterX = cx + face.nx * (CELL_SIZE * 0.5);
      const faceCenterZ = cz + face.nz * (CELL_SIZE * 0.5);

      if (isActiveNuore) {
        // 4 protruding glowing Nuore crystal shards + glowing crystal seam overlay
        for (let i = 0; i < 4; i++) {
          const h1 = cellHash(x, y, face.dir * 31 + i * 7 + 1);
          const h2 = cellHash(x, y, face.dir * 31 + i * 7 + 2);
          const h3 = cellHash(x, y, face.dir * 31 + i * 7 + 3);
          const along = (h1 - 0.5) * 1.9;
          const elev = 0.42 + h2 * 1.15;
          const protrude = 0.12 + h3 * 0.06;
          const px = faceCenterX + tangentX * along + face.nx * (protrude * 0.5);
          const pz = faceCenterZ + tangentZ * along + face.nz * (protrude * 0.5);
          const tiltA = (h1 - 0.5) * 0.7;
          const tiltB = (h2 - 0.5) * 0.6;
          buckets.veinEmissive.addOrientedBox(
            [px, elev, pz],
            [0.09, 0.22, 0.09],
            tiltA,
            h3 * Math.PI,
            tiltB,
            uv,
            oreColor,
          );
        }
        // Subtle glowing seam strip protruding 0.02m from wall
        buckets.veinEmissive.addOrientedBox(
          [faceCenterX + face.nx * 0.02, 1.0, faceCenterZ + face.nz * 0.02],
          [tangentX ? 0.85 : 0.02, 0.16, tangentZ ? 0.85 : 0.02],
          tangentZ ? 0.32 : 0,
          0,
          tangentZ ? 0 : 0.32,
          uv,
          oreColor,
        );
      } else {
        // 3 deterministic protruding faceted metallic ore nodules per exposed face
        for (let i = 0; i < 3; i++) {
          const h1 = cellHash(x, y, face.dir * 23 + i * 11 + 5);
          const h2 = cellHash(x, y, face.dir * 23 + i * 11 + 6);
          const h3 = cellHash(x, y, face.dir * 23 + i * 11 + 7);
          const along = (h1 - 0.5) * 2.0;
          const elev = 0.4 + h2 * 1.2;
          const protrude = 0.07 + h3 * 0.04;
          const px = faceCenterX + tangentX * along + face.nx * (protrude * 0.5);
          const pz = faceCenterZ + tangentZ * along + face.nz * (protrude * 0.5);
          buckets.veinOpaque.addOrientedBox(
            [px, elev, pz],
            [0.14, 0.12, 0.14],
            (h1 - 0.5) * 0.5,
            h2 * Math.PI,
            (h3 - 0.5) * 0.5,
            uv,
            oreColor,
          );
        }
      }
    }
  }

  // -------------------------------------------------------------------------
  // Interior Furniture & Low Props (counter, bed, sign, bridge, stairs)
  // -------------------------------------------------------------------------

  private emitCounterProp(
    map: UnifiedWorldMap,
    provider: TextureProvider,
    propBucket: MeshBucketBuilder,
    x: number,
    y: number,
    cx: number,
    cz: number,
  ): void {
    const uv = provider.getUvRect('prop', 0);
    const baseTint: Vec3Tuple = [0.68, 0.5, 0.32];
    const topTint: Vec3Tuple = [0.82, 0.64, 0.44];

    const nCounter = getCellSafe(map, x, y - 1)?.kind === 'counter';
    const sCounter = getCellSafe(map, x, y + 1)?.kind === 'counter';
    const eCounter = getCellSafe(map, x + 1, y)?.kind === 'counter';
    const wCounter = getCellSafe(map, x - 1, y)?.kind === 'counter';

    const minX = cx - (wCounter ? 1.5 : 1.35);
    const maxX = cx + (eCounter ? 1.5 : 1.35);
    const minZ = cz - (nCounter ? 1.5 : 1.35);
    const maxZ = cz + (sCounter ? 1.5 : 1.35);

    let faceMask = FACE_TOP;
    if (!nCounter) faceMask |= FACE_N;
    if (!sCounter) faceMask |= FACE_S;
    if (!eCounter) faceMask |= FACE_E;
    if (!wCounter) faceMask |= FACE_W;

    propBucket.addBox(minX, 0, minZ, maxX, 0.9, maxZ, uv, baseTint, faceMask);
    propBucket.addBox(minX - 0.03, 0.88, minZ - 0.03, maxX + 0.03, 0.96, maxZ + 0.03, uv, topTint);
  }

  private emitBedProp(
    provider: TextureProvider,
    propBucket: MeshBucketBuilder,
    cx: number,
    cz: number,
  ): void {
    const uv = provider.getUvRect('prop', 0);
    // Oak frame: 2.2 x 0.42 x 1.5
    propBucket.addBox(cx - 1.1, 0, cz - 0.75, cx + 1.1, 0.42, cz + 0.75, uv, [0.65, 0.45, 0.28]);
    // Headboard at north edge
    propBucket.addBox(cx - 1.1, 0, cz - 0.83, cx + 1.1, 0.95, cz - 0.67, uv, [0.58, 0.39, 0.24]);
    // Mattress/blanket
    propBucket.addBox(cx - 1.025, 0.42, cz - 0.69, cx + 1.025, 0.58, cz + 0.69, uv, [0.76, 0.28, 0.28]);
    // Pillow
    propBucket.addBox(cx - 0.55, 0.58, cz - 0.62, cx + 0.55, 0.72, cz - 0.07, uv, [0.95, 0.93, 0.86]);
  }

  private emitSignProp(
    provider: TextureProvider,
    propBucket: MeshBucketBuilder,
    x: number,
    y: number,
    cx: number,
    cz: number,
  ): void {
    const signId = SIGN_FRAME_IDS[((x + y) % SIGN_FRAME_IDS.length + SIGN_FRAME_IDS.length) % SIGN_FRAME_IDS.length] ?? 'sign_shop';
    const uv = provider.getUvRect('prop', signId);
    // Wooden post (0.20 x 1.70 x 0.20)
    propBucket.addBox(cx - 0.1, 0, cz - 0.1, cx + 0.1, 1.7, cz + 0.1, uv, [0.55, 0.38, 0.22]);
    // Double-sided signboard (1.25 x 0.75 x 0.12 at y in [1.05, 1.80])
    propBucket.addBox(cx - 0.625, 1.05, cz - 0.06, cx + 0.625, 1.8, cz + 0.06, uv, [1, 1, 1]);
  }

  private emitBridgeProps(
    map: UnifiedWorldMap,
    provider: TextureProvider,
    propBucket: MeshBucketBuilder,
    x: number,
    y: number,
    cx: number,
    cz: number,
    x0: number,
    x1: number,
    z0: number,
    z1: number,
  ): void {
    const uv = provider.getUvRect('prop', 0);
    const deckTint: Vec3Tuple = [0.74, 0.54, 0.34];
    const railTint: Vec3Tuple = [0.58, 0.4, 0.24];

    // Raised timber plank deck
    propBucket.addBox(x0, 0.02, z0 + 0.1, x1, 0.12, z1 - 0.1, uv, deckTint);

    // Guardrails on non-bridge edges touching water
    const nWater = getCellSafe(map, x, y - 1)?.kind === 'water';
    const sWater = getCellSafe(map, x, y + 1)?.kind === 'water';
    const eWater = getCellSafe(map, x + 1, y)?.kind === 'water';
    const wWater = getCellSafe(map, x - 1, y)?.kind === 'water';

    if (nWater) {
      propBucket.addBox(x0, 0.12, z0 + 0.06, x1, 0.46, z0 + 0.18, uv, railTint);
    }
    if (sWater) {
      propBucket.addBox(x0, 0.12, z1 - 0.18, x1, 0.46, z1 - 0.06, uv, railTint);
    }
    if (eWater) {
      propBucket.addBox(x1 - 0.18, 0.12, z0, x1 - 0.06, 0.46, z1, uv, railTint);
    }
    if (wWater) {
      propBucket.addBox(x0 + 0.06, 0.12, z0, x0 + 0.18, 0.46, z1, uv, railTint);
    }
    // If surrounded by non-water (isolated bridge test cell), add N/S guardrails by default
    if (!nWater && !sWater && !eWater && !wWater) {
      propBucket.addBox(cx - 1.5, 0.12, cz - 1.44, cx + 1.5, 0.46, cz - 1.32, uv, railTint);
      propBucket.addBox(cx - 1.5, 0.12, cz + 1.32, cx + 1.5, 0.46, cz + 1.44, uv, railTint);
    }
  }

  private emitStairsProp(
    provider: TextureProvider,
    propBucket: MeshBucketBuilder,
    cx: number,
    cz: number,
  ): void {
    const uv = provider.getUvRect('prop', 0);
    const stoneTint: Vec3Tuple = [0.76, 0.76, 0.8];
    // 4 ascending stone steps (0.25, 0.50, 0.75, 1.00; each 0.75 deep x 2.8 wide)
    for (let i = 0; i < 4; i++) {
      const stepH = (i + 1) * 0.25;
      const sz0 = cz - 1.5 + i * 0.75;
      const sz1 = sz0 + 0.75;
      propBucket.addBox(cx - 1.4, 0, sz0, cx + 1.4, stepH, sz1, uv, stoneTint);
    }
  }
}
