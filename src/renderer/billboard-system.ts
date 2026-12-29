/**
 * Y-Locked Cylindrical BillboardSystem: 10-frame DOS monster animation state machine
 * (6 idle static/pingPong/loop, 3 attack, 1 pain), 0x80 50% ghost translucency,
 * 2D town NPCs/props, enchanted shimmer integration, and projectiles with dynamic
 * colored THREE.PointLight + automatic arrival disposal (Subtask #12).
 */

import * as THREE from 'three';
import type {
  EntityBillboardSpec,
  MonsterAnimationState,
  MonsterIdleMode,
  Vec3Like,
} from '../engine/types';
import { CELL_SIZE, gridCellToWorld } from './coords';
import {
  configurePixelArtTexture,
  type BillboardTextureProvider,
  type SpriteFrameSample,
} from './texture-atlas';
import {
  createVgaMaterial,
  isVgaMaterial,
  setVgaMaterialEnchantLevel,
  setVgaMaterialTranslucency,
  syncVgaMaterialEnvironment,
  updateVgaMaterialTime,
  type VgaEnvironmentState,
} from './shaders/vga-material';

export const GHOST_TRANSLUCENCY_FLAG = 0x80 as const;
export const GHOST_OPACITY = 0.5 as const;

export const DEFAULT_MONSTER_FRAME_COUNT = 10 as const;
export const IDLE_FRAME_COUNT = 6 as const; // frames 0..5
export const ATTACK_START_FRAME = 6 as const; // frames 6..8
export const ATTACK_FRAME_COUNT = 3 as const;
export const PAIN_FRAME_INDEX = 9 as const; // frame 9

export const DEFAULT_IDLE_FPS = 6 as const;
export const DEFAULT_ATTACK_FPS = 10 as const;
export const DEFAULT_PAIN_DURATION_SEC = 0.25 as const;

export const DEFAULT_PROJECTILE_SPEED = 12.0 as const;
export const DEFAULT_PROJECTILE_LIGHT_INTENSITY = 3.5 as const;
export const DEFAULT_PROJECTILE_LIGHT_DISTANCE = 9.0 as const;

/** Accepts both canonical MonsterIdleMode ('pingPong') and lowercase ('pingpong'). */
export type BillboardIdleMode = MonsterIdleMode | 'pingpong';
export type BillboardEntityKind = 'monster' | 'npc' | 'prop';

export interface BillboardEntityInput {
  id: string;
  kind: BillboardEntityKind;
  /** Grid coordinates (converted via gridCellToWorld when x/z are omitted). */
  gridX?: number;
  gridY?: number;
  /** Optional explicit world coordinates overriding gridX/gridY. */
  x?: number;
  y?: number;
  z?: number;
  /** Sprite identifier (e.g. 'book2_cat2_010', 'sign_shop', or 'atlasAlias:baseIndex'). */
  spriteId: string;
  /** Total frame count (default: 10 for 'monster', 1 for 'npc'/'prop'). */
  frameCount?: number;
  /** Idle cycle mode for frames 0..5 (default: 'pingPong' for multi-frame monsters, 'static' otherwise). */
  idleMode?: BillboardIdleMode;
  /** Idle animation cadence in frames/sec (default: 6). */
  idleFps?: number;
  /** Raw DOS flags (bit 0x80 triggers 50% ghost translucency). */
  rawFlags?: number;
  /** Explicit translucency flag (OR'd with (rawFlags & 0x80) !== 0). */
  translucent?: boolean;
  /** Uniform scale multiplier (default: 1.0). */
  scale?: number;
  /** Unscaled world height (default: 1.65 monster, 1.55 npc, 1.1 prop). */
  height?: number;
  /** Optional width/height ratio override (else derived from texture aspect or kind default). */
  aspectRatio?: number;
  /** Enchantment shimmer level 0..5 (default: 0). */
  enchantedLevel?: number;
  /** Optional initial animation state (applied only on first creation; preserved across syncEntities). */
  initialState?: MonsterAnimationState;
  /** Optional 24-bit RGB hex point light color attached to entity (e.g., braziers/orbs). */
  lightColor?: number;
}

export type SyncableBillboardEntity = BillboardEntityInput | EntityBillboardSpec;

export interface BillboardEntitySnapshot {
  readonly id: string;
  readonly kind: BillboardEntityKind;
  readonly spriteId: string;
  readonly animState: MonsterAnimationState;
  readonly currentFrame: number;
  readonly frameCount: number;
  readonly idleMode: MonsterIdleMode;
  readonly idleFps: number;
  readonly translucent: boolean;
  readonly opacity: number;
  readonly depthWrite: boolean;
  readonly enchantedLevel: number;
  readonly worldPos: Vec3Like;
  readonly yawRad: number;
}

export interface ProjectileSnapshot {
  readonly id: string;
  readonly spriteId: string;
  readonly color: number;
  readonly speed: number;
  readonly progress: number;
  readonly worldPos: Vec3Like;
}

export interface BillboardSystemOptions {
  textureProvider?: BillboardTextureProvider | null;
  cellSize?: number;
  defaultIdleFps?: number;
  attackFps?: number;
  painDurationSec?: number;
}

/**
 * Pure helper computing the idle frame index in `[0, idleFrameCount - 1]` for DOS
 * `'static'`, `'pingPong'`, and `'loop'` modes.
 */
export function computeIdleFrame(
  mode: MonsterIdleMode,
  elapsedSec: number,
  fps: number,
  idleFrameCount: number,
): number {
  const count = Math.max(1, Math.min(IDLE_FRAME_COUNT, Math.floor(idleFrameCount)));
  if (
    mode === 'static' ||
    count <= 1 ||
    !Number.isFinite(fps) ||
    fps <= 0 ||
    !Number.isFinite(elapsedSec) ||
    elapsedSec <= 0
  ) {
    return 0;
  }

  const step = Math.floor(elapsedSec * fps);
  if (mode === 'loop') {
    return step % count;
  }

  // 'pingPong': for count = 6 -> period = 10 -> 0,1,2,3,4,5,4,3,2,1,0
  const period = 2 * (count - 1);
  const phase = step % period;
  return phase < count ? phase : period - phase;
}

/**
 * Pure helper computing Y-locked cylindrical yaw from mesh `(meshX, meshZ)` toward
 * camera `(camX, camZ)` in right-handed Y-up space. Guards against degenerate zero distance.
 */
export function computeCylindricalYaw(
  meshX: number,
  meshZ: number,
  camX: number,
  camZ: number,
  fallbackYaw = 0,
): number {
  const dx = camX - meshX;
  const dz = camZ - meshZ;
  if (!Number.isFinite(dx) || !Number.isFinite(dz) || dx * dx + dz * dz <= 1e-10) {
    return Number.isFinite(fallbackYaw) ? fallbackYaw : 0;
  }
  return Math.atan2(dx, dz);
}

// ---------------------------------------------------------------------------
// Internal Helpers & Node-Safe Procedural Silhouette DataTextures
// ---------------------------------------------------------------------------

type FallbackSilhouetteKind = BillboardEntityKind | 'projectile';

function createSilhouetteFallbackTexture(kind: FallbackSilhouetteKind): THREE.DataTexture {
  const size = 16;
  const data = new Uint8Array(size * size * 4);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const offset = (y * size + x) * 4;
      const cx = x - 7.5;
      const cy = y - 7.5;
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;

      if (kind === 'projectile') {
        const dist = Math.hypot(cx, cy);
        if (dist <= 6.2) {
          const core = dist <= 2.8;
          r = 255;
          g = core ? 255 : 210;
          b = core ? 240 : 120;
          a = 255;
        }
      } else if (kind === 'monster') {
        // Symmetric creature silhouette (horns/head/shoulders/torso)
        const ax = Math.abs(cx);
        const inHead = y >= 2 && y <= 6 && ax <= 3.5;
        const inHorn = y >= 1 && y <= 3 && ax >= 2.5 && ax <= 4.5;
        const inBody = y >= 6 && y <= 13 && ax <= 5.5;
        const inLegs = y >= 13 && y <= 15 && ax >= 1.2 && ax <= 4.0;
        if (inHead || inHorn || inBody || inLegs) {
          const isEye = y === 4 && Math.abs(ax - 1.5) < 0.7;
          r = isEye ? 255 : 178;
          g = isEye ? 64 : 88;
          b = isEye ? 48 : 96;
          a = 255;
        }
      } else if (kind === 'npc') {
        // Humanoid townsfolk silhouette
        const ax = Math.abs(cx);
        const inHead = y >= 1 && y <= 4 && ax <= 2.2;
        const inTorso = y >= 5 && y <= 11 && ax <= 3.8;
        const inLegs = y >= 12 && y <= 15 && ax <= 2.8;
        if (inHead || inTorso || inLegs) {
          r = y <= 4 ? 232 : 76;
          g = y <= 4 ? 190 : 126;
          b = y <= 4 ? 148 : 194;
          a = 255;
        }
      } else {
        // Prop/pedestal silhouette
        const ax = Math.abs(cx);
        const inTop = y >= 3 && y <= 8 && ax <= 4.5;
        const inStem = y >= 9 && y <= 13 && ax <= 2.5;
        const inBase = y >= 14 && y <= 15 && ax <= 5.5;
        if (inTop || inStem || inBase) {
          r = 212;
          g = 178;
          b = 98;
          a = 255;
        }
      }

      data[offset] = r;
      data[offset + 1] = g;
      data[offset + 2] = b;
      data[offset + 3] = a;
    }
  }

  const texture = new THREE.DataTexture(
    data,
    size,
    size,
    THREE.RGBAFormat,
    THREE.UnsignedByteType,
  );
  configurePixelArtTexture(texture, {
    colorSpace: THREE.SRGBColorSpace,
    flipY: true,
  });
  return texture;
}

function applyUvRect(
  geometry: THREE.PlaneGeometry,
  rect?: SpriteFrameSample['uvRect'],
): void {
  const uv = geometry.getAttribute('uv');
  if (!(uv instanceof THREE.BufferAttribute)) {
    return;
  }
  const u0 = rect ? rect.u0 : 0;
  const v0 = rect ? rect.v0 : 0;
  const u1 = rect ? rect.u1 : 1;
  const v1 = rect ? rect.v1 : 1;
  // Verified Three.js r188 PlaneGeometry vertex order: TL(0), TR(1), BL(2), BR(3)
  uv.setXY(0, u0, v1);
  uv.setXY(1, u1, v1);
  uv.setXY(2, u0, v0);
  uv.setXY(3, u1, v0);
  uv.needsUpdate = true;
}

function clampFrame(index: number, frameCount: number): number {
  const maxIdx = Math.max(1, Math.trunc(frameCount)) - 1;
  return Math.max(0, Math.min(Math.trunc(index), maxIdx));
}

function normalizeIdleMode(
  mode: BillboardIdleMode | undefined,
  kind: BillboardEntityKind,
  frameCount: number,
): MonsterIdleMode {
  if (mode === 'pingPong' || mode === 'pingpong') {
    return 'pingPong';
  }
  if (mode === 'loop') {
    return 'loop';
  }
  if (mode === 'static') {
    return 'static';
  }
  return kind === 'monster' && frameCount >= 2 ? 'pingPong' : 'static';
}

function defaultHeightForKind(kind: BillboardEntityKind): number {
  if (kind === 'monster') return 1.65;
  if (kind === 'npc') return 1.55;
  return 1.1;
}

function defaultAspectForKind(kind: BillboardEntityKind): number {
  if (kind === 'monster') return 140 / 155;
  if (kind === 'npc') return 0.65;
  return 1.0;
}

function isEntityBillboardSpec(input: SyncableBillboardEntity): input is EntityBillboardSpec {
  return 'spriteAtlasId' in input && !('spriteId' in input);
}

interface NormalizedEntityInput {
  readonly id: string;
  readonly kind: BillboardEntityKind;
  readonly spriteId: string;
  readonly frameCount: number;
  readonly idleMode: MonsterIdleMode;
  readonly idleFps: number;
  readonly translucent: boolean;
  readonly scale: number;
  readonly height: number;
  readonly aspectRatioOverride?: number;
  readonly enchantedLevel: number;
  readonly initialState: MonsterAnimationState;
  readonly lightColor?: number;
  readonly worldX: number;
  readonly worldY: number;
  readonly worldZ: number;
}

interface EntityRecord {
  readonly id: string;
  kind: BillboardEntityKind;
  spriteId: string;
  frameCount: number;
  idleMode: MonsterIdleMode;
  idleFps: number;
  translucent: boolean;
  scale: number;
  height: number;
  aspectRatioOverride?: number;
  enchantedLevel: number;
  lightColor?: number;

  animState: MonsterAnimationState;
  currentFrame: number;
  idleElapsed: number;
  stateElapsed: number;
  lastAppliedFrame: number;
  lastAppliedSpriteId: string;
  dirtySample: boolean;

  readonly geometry: THREE.PlaneGeometry;
  material: THREE.MeshLambertMaterial | THREE.ShaderMaterial;
  readonly mesh: THREE.Mesh;
  light: THREE.PointLight | null;
}

interface ProjectileRecord {
  readonly id: string;
  readonly spriteId: string;
  readonly color: number;
  readonly speed: number;
  readonly from: Vec3Like;
  readonly to: Vec3Like;
  readonly totalDistance: number;
  traveled: number;
  readonly group: THREE.Group;
  readonly geometry: THREE.PlaneGeometry;
  readonly material: THREE.MeshBasicMaterial;
  readonly mesh: THREE.Mesh;
  readonly light: THREE.PointLight;
}

export class BillboardSystem {
  private readonly group = new THREE.Group();
  private readonly entities = new Map<string, EntityRecord>();
  private readonly projectiles = new Map<string, ProjectileRecord>();
  private readonly fallbackTextures = new Map<FallbackSilhouetteKind, THREE.DataTexture>();

  private readonly cellSize: number;
  private readonly defaultIdleFps: number;
  private readonly attackFps: number;
  private readonly painDurationSec: number;

  private textureProvider: BillboardTextureProvider | null;
  private latestEnv: VgaEnvironmentState | null = null;
  private elapsedSec = 0;
  private nextProjectileId = 1;
  private disposed = false;

  private readonly _camWorldPos = new THREE.Vector3();
  private readonly _meshWorldPos = new THREE.Vector3();

  constructor(options: BillboardSystemOptions = {}) {
    this.group.name = 'BillboardSystem';
    this.textureProvider = options.textureProvider ?? null;
    this.cellSize =
      options.cellSize !== undefined && Number.isFinite(options.cellSize) && options.cellSize > 0
        ? options.cellSize
        : CELL_SIZE;
    this.defaultIdleFps =
      options.defaultIdleFps !== undefined &&
      Number.isFinite(options.defaultIdleFps) &&
      options.defaultIdleFps > 0
        ? options.defaultIdleFps
        : DEFAULT_IDLE_FPS;
    this.attackFps =
      options.attackFps !== undefined && Number.isFinite(options.attackFps) && options.attackFps > 0
        ? options.attackFps
        : DEFAULT_ATTACK_FPS;
    this.painDurationSec =
      options.painDurationSec !== undefined &&
      Number.isFinite(options.painDurationSec) &&
      options.painDurationSec > 0
        ? options.painDurationSec
        : DEFAULT_PAIN_DURATION_SEC;
  }

  /**
   * Reconciles active billboard entities by `id`: adds new, updates changed fields in-place
   * (preserving active attack/pain timers & idleElapsed), and disposes removed entities.
   */
  syncEntities(entities: readonly SyncableBillboardEntity[]): void {
    if (this.disposed) {
      return;
    }

    // Deduplicate input list last-one-wins
    const desired = new Map<string, NormalizedEntityInput>();
    for (const raw of entities) {
      const normalized = this.normalizeEntityInput(raw);
      desired.set(normalized.id, normalized);
    }

    // Remove & dispose entities omitted from desired set
    for (const [id, record] of this.entities.entries()) {
      if (!desired.has(id)) {
        this.disposeEntityRecord(record);
        this.entities.delete(id);
      }
    }

    // Add or update desired entities
    for (const spec of desired.values()) {
      const existing = this.entities.get(spec.id);
      if (!existing) {
        const created = this.createEntityRecord(spec);
        this.entities.set(spec.id, created);
      } else {
        this.updateEntityRecord(existing, spec);
      }
    }
  }

  /**
   * Triggers `'idle'`, `'attack'` (frames 6..8 -> idle), or `'pain'` (frame 9 -> idle)
   * on entity `id`. Returns `true` if found, `false` otherwise.
   */
  triggerAnimation(id: string, state: MonsterAnimationState): boolean {
    const record = this.entities.get(id);
    if (!record) {
      return false;
    }
    record.animState = state;
    record.stateElapsed = 0;
    if (state === 'idle') {
      record.idleElapsed = 0;
      record.currentFrame = 0;
    } else if (state === 'attack') {
      record.currentFrame = clampFrame(ATTACK_START_FRAME, record.frameCount);
    } else {
      record.currentFrame = clampFrame(PAIN_FRAME_INDEX, record.frameCount);
    }
    this.refreshEntitySprite(record, true);
    return true;
  }

  /**
   * Spawns a self-lit projectile billboard with a dynamic colored THREE.PointLight traveling
   * from `from` to `to` at `speed` world units/sec. Automatically disposes upon arrival.
   */
  spawnProjectile(
    from: Vec3Like,
    to: Vec3Like,
    spriteId: string,
    color: number,
    speed: number,
  ): string {
    if (this.disposed) {
      return '';
    }
    const id = `proj_${this.nextProjectileId++}`;
    const safeFrom: Vec3Like = {
      x: Number.isFinite(from.x) ? from.x : 0,
      y: Number.isFinite(from.y) ? from.y : 0,
      z: Number.isFinite(from.z) ? from.z : 0,
    };
    const safeTo: Vec3Like = {
      x: Number.isFinite(to.x) ? to.x : safeFrom.x,
      y: Number.isFinite(to.y) ? to.y : safeFrom.y,
      z: Number.isFinite(to.z) ? to.z : safeFrom.z,
    };
    const safeSpeed =
      Number.isFinite(speed) && speed > 0 ? speed : DEFAULT_PROJECTILE_SPEED;

    const dx = safeTo.x - safeFrom.x;
    const dy = safeTo.y - safeFrom.y;
    const dz = safeTo.z - safeFrom.z;
    const totalDistance = Math.hypot(dx, dy, dz);

    const sample = this.resolveSpriteSample(spriteId, 0, 'projectile');
    const geometry = new THREE.PlaneGeometry(0.65, 0.65);
    applyUvRect(geometry, sample.uvRect);

    const material = new THREE.MeshBasicMaterial({
      map: sample.texture,
      color: 0xffffff,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 1.0,
      depthWrite: false,
      alphaTest: 0.05,
    });

    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = `projectile_mesh_${id}`;
    mesh.frustumCulled = true;
    mesh.renderOrder = 3;

    const light = new THREE.PointLight(
      color,
      DEFAULT_PROJECTILE_LIGHT_INTENSITY,
      DEFAULT_PROJECTILE_LIGHT_DISTANCE,
      2,
    );
    light.position.set(0, 0, 0);

    const projGroup = new THREE.Group();
    projGroup.name = `projectile_${id}`;
    projGroup.position.set(safeFrom.x, safeFrom.y, safeFrom.z);
    projGroup.add(mesh);
    projGroup.add(light);

    this.group.add(projGroup);

    this.projectiles.set(id, {
      id,
      spriteId,
      color,
      speed: safeSpeed,
      from: safeFrom,
      to: safeTo,
      totalDistance,
      traveled: 0,
      group: projGroup,
      geometry,
      material,
      mesh,
      light,
    });

    return id;
  }

  /**
   * Syncs SceneManager environment state (time, torch, fog, CRT) onto any enchanted VGA shaders.
   */
  syncEnvironment(env: VgaEnvironmentState): void {
    this.latestEnv = env;
    this.elapsedSec = Number.isFinite(env.time) ? env.time : this.elapsedSec;
    for (const record of this.entities.values()) {
      if (isVgaMaterial(record.material)) {
        syncVgaMaterialEnvironment(record.material, env);
      }
    }
  }

  /**
   * Advances monster animation state machines, projectiles, enchanted shader time,
   * and Y-locked cylindrical billboard orientation toward `camera`.
   */
  update(dt: number, camera: THREE.Camera): void {
    if (this.disposed) {
      return;
    }

    const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
    this.elapsedSec += safeDt;

    // Ensure accurate world matrices even in headless Node Vitest (no renderer.render() call)
    camera.updateWorldMatrix(true, false);
    this.group.updateWorldMatrix(true, false);
    camera.getWorldPosition(this._camWorldPos);

    // 1. Update entities
    for (const record of this.entities.values()) {
      if (safeDt > 0) {
        this.advanceEntityAnimation(record, safeDt);
      }

      this.refreshEntitySprite(record, false);

      if (isVgaMaterial(record.material)) {
        updateVgaMaterialTime(record.material, this.elapsedSec);
      }

      // Y-locked cylindrical billboarding
      record.mesh.updateWorldMatrix(true, false);
      record.mesh.getWorldPosition(this._meshWorldPos);
      const yaw = computeCylindricalYaw(
        this._meshWorldPos.x,
        this._meshWorldPos.z,
        this._camWorldPos.x,
        this._camWorldPos.z,
        record.mesh.rotation.y,
      );
      record.mesh.rotation.set(0, yaw, 0);
    }

    // 2. Update projectiles & dispose arrived ones
    const arrivedIds: string[] = [];
    for (const proj of this.projectiles.values()) {
      proj.traveled += proj.speed * safeDt;
      const progress =
        proj.totalDistance <= 1e-6 ? 1 : Math.min(1, proj.traveled / proj.totalDistance);

      proj.group.position.set(
        proj.from.x + (proj.to.x - proj.from.x) * progress,
        proj.from.y + (proj.to.y - proj.from.y) * progress,
        proj.from.z + (proj.to.z - proj.from.z) * progress,
      );

      if (progress >= 1) {
        arrivedIds.push(proj.id);
      } else {
        proj.group.updateWorldMatrix(true, false);
        proj.group.getWorldPosition(this._meshWorldPos);
        const yaw = computeCylindricalYaw(
          this._meshWorldPos.x,
          this._meshWorldPos.z,
          this._camWorldPos.x,
          this._camWorldPos.z,
          proj.mesh.rotation.y,
        );
        proj.mesh.rotation.set(0, yaw, 0);
      }
    }

    for (const id of arrivedIds) {
      const proj = this.projectiles.get(id);
      if (proj) {
        this.disposeProjectileRecord(proj);
        this.projectiles.delete(id);
      }
    }
  }

  /**
   * Swaps texture provider at runtime and refreshes all active entity/projectile textures & UVs.
   */
  setTextureProvider(provider: BillboardTextureProvider | null): void {
    this.textureProvider = provider;
    for (const record of this.entities.values()) {
      record.dirtySample = true;
      this.refreshEntitySprite(record, true);
    }
    for (const proj of this.projectiles.values()) {
      const sample = this.resolveSpriteSample(proj.spriteId, 0, 'projectile');
      proj.material.map = sample.texture;
      proj.material.needsUpdate = true;
      applyUvRect(proj.geometry, sample.uvRect);
    }
  }

  getGroup(): THREE.Group {
    return this.group;
  }

  getEntityCount(): number {
    return this.entities.size;
  }

  getActiveProjectileCount(): number {
    return this.projectiles.size;
  }

  getEntityMesh(id: string): THREE.Mesh | null {
    return this.entities.get(id)?.mesh ?? null;
  }

  getEntityState(id: string): BillboardEntitySnapshot | null {
    const record = this.entities.get(id);
    if (!record) {
      return null;
    }
    return {
      id: record.id,
      kind: record.kind,
      spriteId: record.spriteId,
      animState: record.animState,
      currentFrame: record.currentFrame,
      frameCount: record.frameCount,
      idleMode: record.idleMode,
      idleFps: record.idleFps,
      translucent: record.translucent,
      opacity: record.translucent ? GHOST_OPACITY : 1.0,
      depthWrite: !record.translucent,
      enchantedLevel: record.enchantedLevel,
      worldPos: {
        x: record.mesh.position.x,
        y: record.mesh.position.y,
        z: record.mesh.position.z,
      },
      yawRad: record.mesh.rotation.y,
    };
  }

  getProjectileStates(): readonly ProjectileSnapshot[] {
    const out: ProjectileSnapshot[] = [];
    for (const proj of this.projectiles.values()) {
      const progress =
        proj.totalDistance <= 1e-6 ? 1 : Math.min(1, proj.traveled / proj.totalDistance);
      out.push({
        id: proj.id,
        spriteId: proj.spriteId,
        color: proj.color,
        speed: proj.speed,
        progress,
        worldPos: {
          x: proj.group.position.x,
          y: proj.group.position.y,
          z: proj.group.position.z,
        },
      });
    }
    return out;
  }

  /**
   * Idempotent GPU cleanup of all entities, projectiles, lights, and owned fallback DataTextures.
   * Never disposes external textures owned by `BillboardTextureProvider`.
   */
  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;

    for (const record of this.entities.values()) {
      this.disposeEntityRecord(record);
    }
    this.entities.clear();

    for (const proj of this.projectiles.values()) {
      this.disposeProjectileRecord(proj);
    }
    this.projectiles.clear();

    for (const tex of this.fallbackTextures.values()) {
      tex.dispose();
    }
    this.fallbackTextures.clear();
  }

  // -------------------------------------------------------------------------
  // Internal Implementation Details
  // -------------------------------------------------------------------------

  private normalizeEntityInput(raw: SyncableBillboardEntity): NormalizedEntityInput {
    if (isEntityBillboardSpec(raw)) {
      const kind: BillboardEntityKind = raw.kind === 'projectile' ? 'prop' : raw.kind;
      const frameCount = Math.max(
        1,
        Math.trunc(
          Number.isFinite(raw.frameCount)
            ? raw.frameCount
            : kind === 'monster'
              ? DEFAULT_MONSTER_FRAME_COUNT
              : 1,
        ),
      );
      const scale =
        raw.scale !== undefined && Number.isFinite(raw.scale) && raw.scale > 0 ? raw.scale : 1.0;
      const height = defaultHeightForKind(kind);
      const world = gridCellToWorld(raw.gridX, raw.gridY, 0, this.cellSize);

      return {
        id: raw.id,
        kind,
        spriteId: `${raw.spriteAtlasId}:${raw.baseFrameIndex}`,
        frameCount,
        idleMode: normalizeIdleMode(raw.idleMode, kind, frameCount),
        idleFps: this.defaultIdleFps,
        translucent: raw.translucent === true,
        scale,
        height,
        enchantedLevel: 0,
        initialState: raw.animationState,
        lightColor: raw.lightColor,
        worldX: world.x,
        worldY: (height * scale) * 0.5,
        worldZ: world.z,
      };
    }

    const kind = raw.kind;
    const frameCount = Math.max(
      1,
      Math.trunc(
        raw.frameCount !== undefined && Number.isFinite(raw.frameCount)
          ? raw.frameCount
          : kind === 'monster'
            ? DEFAULT_MONSTER_FRAME_COUNT
            : 1,
      ),
    );
    const scale =
      raw.scale !== undefined && Number.isFinite(raw.scale) && raw.scale > 0 ? raw.scale : 1.0;
    const height =
      raw.height !== undefined && Number.isFinite(raw.height) && raw.height > 0
        ? raw.height
        : defaultHeightForKind(kind);

    let worldX: number;
    let worldZ: number;
    if (
      raw.x !== undefined &&
      raw.z !== undefined &&
      Number.isFinite(raw.x) &&
      Number.isFinite(raw.z)
    ) {
      worldX = raw.x;
      worldZ = raw.z;
    } else {
      const world = gridCellToWorld(raw.gridX ?? 0, raw.gridY ?? 0, 0, this.cellSize);
      worldX = world.x;
      worldZ = world.z;
    }
    const baseFloorY = raw.y !== undefined && Number.isFinite(raw.y) ? raw.y : 0;
    const worldY = baseFloorY + (height * scale) * 0.5;

    const rawFlags = raw.rawFlags ?? 0;
    const translucent =
      (rawFlags & GHOST_TRANSLUCENCY_FLAG) !== 0 || raw.translucent === true;
    const idleFps =
      raw.idleFps !== undefined && Number.isFinite(raw.idleFps) && raw.idleFps > 0
        ? raw.idleFps
        : this.defaultIdleFps;
    const enchantedLevel =
      raw.enchantedLevel !== undefined && Number.isFinite(raw.enchantedLevel)
        ? Math.max(0, Math.min(5, raw.enchantedLevel))
        : 0;

    return {
      id: raw.id,
      kind,
      spriteId: raw.spriteId,
      frameCount,
      idleMode: normalizeIdleMode(raw.idleMode, kind, frameCount),
      idleFps,
      translucent,
      scale,
      height,
      aspectRatioOverride: raw.aspectRatio,
      enchantedLevel,
      initialState: raw.initialState ?? 'idle',
      lightColor: raw.lightColor,
      worldX,
      worldY,
      worldZ,
    };
  }

  private getFallbackTexture(kind: FallbackSilhouetteKind): THREE.DataTexture {
    const existing = this.fallbackTextures.get(kind);
    if (existing) {
      return existing;
    }
    const created = createSilhouetteFallbackTexture(kind);
    this.fallbackTextures.set(kind, created);
    return created;
  }

  private resolveSpriteSample(
    spriteId: string,
    frameIndex: number,
    kind: FallbackSilhouetteKind,
  ): SpriteFrameSample {
    const provided = this.textureProvider?.getSpriteFrame(spriteId, frameIndex) ?? null;
    if (provided) {
      return provided;
    }
    return {
      texture: this.getFallbackTexture(kind),
      uvRect: { u0: 0, v0: 0, u1: 1, v1: 1 },
      aspectRatio: kind === 'projectile' ? 1 : defaultAspectForKind(kind),
    };
  }

  private createEntityMaterial(
    texture: THREE.Texture,
    translucent: boolean,
    enchantedLevel: number,
  ): THREE.MeshLambertMaterial | THREE.ShaderMaterial {
    const opacity = translucent ? GHOST_OPACITY : 1.0;
    const alphaTest = translucent ? 0.02 : 0.5;
    const depthWrite = !translucent;

    if (enchantedLevel > 0) {
      const mat = createVgaMaterial({
        map: texture,
        shimmerMode: 'enchanted',
        enchantedLevel,
        transparent: translucent,
        opacity,
        alphaTest,
        depthWrite,
        side: THREE.DoubleSide,
        uvRippleScale: 0,
      });
      if (this.latestEnv) {
        syncVgaMaterialEnvironment(mat, this.latestEnv);
      }
      return mat;
    }

    return new THREE.MeshLambertMaterial({
      map: texture,
      side: THREE.DoubleSide,
      transparent: translucent,
      opacity,
      depthWrite,
      alphaTest,
    });
  }

  private applyTranslucencyToMaterial(
    material: THREE.MeshLambertMaterial | THREE.ShaderMaterial,
    mesh: THREE.Mesh,
    translucent: boolean,
  ): void {
    const opacity = translucent ? GHOST_OPACITY : 1.0;
    const alphaTest = translucent ? 0.02 : 0.5;
    const depthWrite = !translucent;
    mesh.renderOrder = translucent ? 2 : 0;

    if (isVgaMaterial(material)) {
      setVgaMaterialTranslucency(material, translucent, opacity, alphaTest, depthWrite);
    } else {
      const changed =
        material.transparent !== translucent ||
        material.alphaTest !== alphaTest ||
        material.depthWrite !== depthWrite;
      material.transparent = translucent;
      material.opacity = opacity;
      material.alphaTest = alphaTest;
      material.depthWrite = depthWrite;
      if (changed) {
        material.needsUpdate = true;
      }
    }
  }

  private createEntityRecord(spec: NormalizedEntityInput): EntityRecord {
    const initialFrame =
      spec.initialState === 'attack'
        ? clampFrame(ATTACK_START_FRAME, spec.frameCount)
        : spec.initialState === 'pain'
          ? clampFrame(PAIN_FRAME_INDEX, spec.frameCount)
          : 0;

    const sample = this.resolveSpriteSample(spec.spriteId, initialFrame, spec.kind);
    const aspect =
      spec.aspectRatioOverride ?? sample.aspectRatio ?? defaultAspectForKind(spec.kind);

    const geometry = new THREE.PlaneGeometry(1, 1);
    applyUvRect(geometry, sample.uvRect);

    const material = this.createEntityMaterial(
      sample.texture,
      spec.translucent,
      spec.enchantedLevel,
    );

    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = `billboard_${spec.id}`;
    mesh.position.set(spec.worldX, spec.worldY, spec.worldZ);
    const worldHeight = spec.height * spec.scale;
    mesh.scale.set(worldHeight * aspect, worldHeight, 1);
    mesh.frustumCulled = true;
    mesh.renderOrder = spec.translucent ? 2 : 0;

    let light: THREE.PointLight | null = null;
    if (spec.lightColor !== undefined && Number.isFinite(spec.lightColor)) {
      light = new THREE.PointLight(spec.lightColor, 2.2, 7.5, 2);
      light.position.set(0, 0.15, 0);
      mesh.add(light);
    }

    this.group.add(mesh);

    return {
      id: spec.id,
      kind: spec.kind,
      spriteId: spec.spriteId,
      frameCount: spec.frameCount,
      idleMode: spec.idleMode,
      idleFps: spec.idleFps,
      translucent: spec.translucent,
      scale: spec.scale,
      height: spec.height,
      aspectRatioOverride: spec.aspectRatioOverride,
      enchantedLevel: spec.enchantedLevel,
      lightColor: spec.lightColor,
      animState: spec.initialState,
      currentFrame: initialFrame,
      idleElapsed: 0,
      stateElapsed: 0,
      lastAppliedFrame: initialFrame,
      lastAppliedSpriteId: spec.spriteId,
      dirtySample: false,
      geometry,
      material,
      mesh,
      light,
    };
  }

  private updateEntityRecord(record: EntityRecord, spec: NormalizedEntityInput): void {
    const spriteChanged =
      record.spriteId !== spec.spriteId ||
      record.kind !== spec.kind ||
      record.frameCount !== spec.frameCount;
    const dimensionsChanged =
      record.scale !== spec.scale ||
      record.height !== spec.height ||
      record.aspectRatioOverride !== spec.aspectRatioOverride;

    record.kind = spec.kind;
    record.spriteId = spec.spriteId;
    record.frameCount = spec.frameCount;
    record.idleMode = spec.idleMode;
    record.idleFps = spec.idleFps;
    record.scale = spec.scale;
    record.height = spec.height;
    record.aspectRatioOverride = spec.aspectRatioOverride;
    record.currentFrame = clampFrame(record.currentFrame, record.frameCount);

    record.mesh.position.set(spec.worldX, spec.worldY, spec.worldZ);

    // Handle enchanted material mode swap if needed
    const wantsEnchanted = spec.enchantedLevel > 0;
    const isEnchantedMat = isVgaMaterial(record.material);
    if (wantsEnchanted !== isEnchantedMat) {
      const sample = this.resolveSpriteSample(record.spriteId, record.currentFrame, record.kind);
      const nextMat = this.createEntityMaterial(
        sample.texture,
        spec.translucent,
        spec.enchantedLevel,
      );
      record.material.dispose();
      record.material = nextMat;
      record.mesh.material = nextMat;
      record.dirtySample = true;
    } else if (wantsEnchanted && isVgaMaterial(record.material)) {
      setVgaMaterialEnchantLevel(record.material, spec.enchantedLevel);
    }
    record.enchantedLevel = spec.enchantedLevel;

    // Update ghost translucency live
    if (record.translucent !== spec.translucent || wantsEnchanted !== isEnchantedMat) {
      record.translucent = spec.translucent;
      this.applyTranslucencyToMaterial(record.material, record.mesh, spec.translucent);
    }

    // Update optional attached point light
    if (spec.lightColor !== record.lightColor) {
      record.lightColor = spec.lightColor;
      if (spec.lightColor !== undefined && Number.isFinite(spec.lightColor)) {
        if (record.light) {
          record.light.color.setHex(spec.lightColor);
        } else {
          const light = new THREE.PointLight(spec.lightColor, 2.2, 7.5, 2);
          light.position.set(0, 0.15, 0);
          record.mesh.add(light);
          record.light = light;
        }
      } else if (record.light) {
        record.mesh.remove(record.light);
        record.light.dispose();
        record.light = null;
      }
    }

    if (spriteChanged || dimensionsChanged) {
      record.dirtySample = true;
    }
    this.refreshEntitySprite(record, record.dirtySample);
  }

  private advanceEntityAnimation(record: EntityRecord, dt: number): void {
    if (record.animState === 'idle') {
      record.idleElapsed += dt;
      const idleCount = Math.min(IDLE_FRAME_COUNT, record.frameCount);
      record.currentFrame = computeIdleFrame(
        record.idleMode,
        record.idleElapsed,
        record.idleFps,
        idleCount,
      );
      return;
    }

    if (record.animState === 'attack') {
      record.stateElapsed += dt;
      const step = Math.floor(record.stateElapsed * this.attackFps);
      if (step >= ATTACK_FRAME_COUNT) {
        record.animState = 'idle';
        record.stateElapsed = 0;
        record.idleElapsed = 0;
        record.currentFrame = 0;
      } else {
        record.currentFrame = clampFrame(ATTACK_START_FRAME + step, record.frameCount);
      }
      return;
    }

    // 'pain'
    record.stateElapsed += dt;
    if (record.stateElapsed >= this.painDurationSec) {
      record.animState = 'idle';
      record.stateElapsed = 0;
      record.idleElapsed = 0;
      record.currentFrame = 0;
    } else {
      record.currentFrame = clampFrame(PAIN_FRAME_INDEX, record.frameCount);
    }
  }

  private refreshEntitySprite(record: EntityRecord, force: boolean): void {
    if (
      !force &&
      !record.dirtySample &&
      record.currentFrame === record.lastAppliedFrame &&
      record.spriteId === record.lastAppliedSpriteId
    ) {
      return;
    }

    const sample = this.resolveSpriteSample(record.spriteId, record.currentFrame, record.kind);
    applyUvRect(record.geometry, sample.uvRect);

    if (isVgaMaterial(record.material)) {
      record.material.uniforms.uMap.value = sample.texture;
    } else if (
      record.material instanceof THREE.MeshLambertMaterial &&
      record.material.map !== sample.texture
    ) {
      record.material.map = sample.texture;
      record.material.needsUpdate = true;
    }

    const aspect =
      record.aspectRatioOverride ?? sample.aspectRatio ?? defaultAspectForKind(record.kind);
    const worldHeight = record.height * record.scale;
    record.mesh.scale.set(worldHeight * aspect, worldHeight, 1);

    record.lastAppliedFrame = record.currentFrame;
    record.lastAppliedSpriteId = record.spriteId;
    record.dirtySample = false;
  }

  private disposeEntityRecord(record: EntityRecord): void {
    if (record.light) {
      record.mesh.remove(record.light);
      record.light.dispose();
      record.light = null;
    }
    this.group.remove(record.mesh);
    record.geometry.dispose();
    record.material.dispose();
  }

  private disposeProjectileRecord(proj: ProjectileRecord): void {
    this.group.remove(proj.group);
    proj.geometry.dispose();
    proj.material.dispose();
    proj.light.dispose();
  }
}
