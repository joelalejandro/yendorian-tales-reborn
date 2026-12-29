import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import {
  CELL_WORLD_HEIGHT,
  CELL_WORLD_WIDTH,
  FACING_VECTORS,
  type EntityBillboardSpec,
  type Facing,
  type RailShape,
  type UnifiedCell,
  type UnifiedWorldMap,
} from '../src/engine/types';
import {
  AssetAtlasProvider,
  BASE_TWEEN_DURATION_SEC,
  BillboardSystem,
  CELL_SIZE,
  CHUNK_SIZE,
  CLASSIC_43_ASPECT,
  ChunkBuilder,
  CRT_OVERLAY_FRAGMENT_SHADER,
  CRT_OVERLAY_VERTEX_SHADER,
  EYE_HEIGHT,
  FREELOOK_MAX_PITCH_DEG,
  FREELOOK_MAX_PITCH_RAD,
  FREELOOK_MAX_YAW_DEG,
  FREELOOK_MAX_YAW_RAD,
  GHOST_OPACITY,
  GHOST_TRANSLUCENCY_FLAG,
  GridCameraRig,
  HEAD_BOB_AMPLITUDE,
  HORSE_SPEED_MULTIPLIER,
  LIGHTING_PRESETS,
  MINECART_SPEED_MULTIPLIER,
  ProceduralFallbackTextureProvider,
  SceneManager,
  VGA_FRAGMENT_SHADER,
  VGA_SHIMMER_MODE_INDEX,
  VGA_VERTEX_SHADER,
  WALL_HEIGHT,
  WebGL2UnavailableError,
  computeAtlasUvRect,
  computeCylindricalYaw,
  computeIdleFrame,
  computeViewportRect,
  createCrtOverlayMaterial,
  createVgaMaterial,
  createVgaShimmerMaterial,
  createVgaSkyboxTexture,
  cubicOut,
  facingToYaw,
  gridCellToWorld,
  isVgaMaterial,
  normalizeAngleRad,
  resolveSequentialFrameId,
  setVgaMaterialCrt,
  setVgaMaterialEnchantLevel,
  setVgaMaterialTorch,
  shortestAngleDelta,
  syncVgaMaterialEnvironment,
  updateVgaMaterialTime,
  worldToGridCell,
  type AtlasFramesDescriptor,
  type BillboardTextureProvider,
  type WebGL2CanvasLike,
} from '../src/renderer/index';

// ---------------------------------------------------------------------------
// Test Helpers
// ---------------------------------------------------------------------------

function makeCell(overrides: Partial<UnifiedCell> = {}): UnifiedCell {
  return {
    kind: 'mine_floor',
    passable: true,
    water: false,
    ceiling: true,
    wallTexId: 0,
    floorTexId: 0,
    ceilingTexId: 0,
    rawFlags: 0,
    ...overrides,
  };
}

function makeMockMap(
  width: number,
  height: number,
  cellFactory: (x: number, y: number) => UnifiedCell,
  book: UnifiedWorldMap['book'] = 'book1',
): { map: UnifiedWorldMap; cells: Map<string, UnifiedCell>; oobCalls: number } {
  const cells = new Map<string, UnifiedCell>();
  const state = { oobCalls: 0 };

  const map: UnifiedWorldMap = {
    book,
    mapId: `${book}:test_${width}x${height}`,
    width,
    height,
    defaultLighting: 'mine',
    getCell(x: number, y: number): UnifiedCell {
      if (x < 0 || y < 0 || x >= width || y >= height) {
        state.oobCalls++;
        throw new Error(`Out-of-bounds getCell(${x}, ${y}) for ${width}x${height}`);
      }
      const key = `${x},${y}`;
      const cached = cells.get(key);
      if (cached) {
        return cached;
      }
      const built = cellFactory(x, y);
      cells.set(key, built);
      return built;
    },
  };

  return {
    map,
    cells,
    get oobCalls(): number {
      return state.oobCalls;
    },
  };
}

function collectMeshes(root: THREE.Object3D): THREE.Mesh[] {
  const meshes: THREE.Mesh[] = [];
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      meshes.push(obj);
    }
  });
  return meshes;
}

// ===========================================================================
// Suite 1: GridCameraRig (src/renderer/camera-rig.ts)
// ===========================================================================

describe('Suite 1: GridCameraRig', () => {
  it('1. initializes at canonical gridCellToWorld(0, 0, EYE_HEIGHT) with exact worldToGridCell inverse', () => {
    const rig = new GridCameraRig();
    expect(rig.getPose()).toEqual({ x: 0, y: 0, facing: 0 });
    expect(rig.isTweening()).toBe(false);

    const pos = rig.getWorldPosition();
    expect(pos.x).toBeCloseTo(1.5, 6);
    expect(pos.y).toBeCloseTo(EYE_HEIGHT, 6);
    expect(pos.z).toBeCloseTo(1.5, 6);
    expect(rig.getCameraEuler().yawRad).toBeCloseTo(0, 6);

    expect(worldToGridCell(pos.x, pos.z)).toEqual({ x: 0, y: 0 });
    expect(worldToGridCell(gridCellToWorld(7, 13, 0).x, gridCellToWorld(7, 13, 0).z)).toEqual({
      x: 7,
      y: 13,
    });
  });

  it('2. aligns all 4 cardinal facings (0=N, 1=E, 2=S, 3=W) with FACING_VECTORS yaw & forward vector', () => {
    const facings: readonly Facing[] = [0, 1, 2, 3];
    for (const facing of facings) {
      const vec = FACING_VECTORS[facing];
      const yaw = facingToYaw(facing);
      expect(yaw).toBeCloseTo(vec.yawRad, 6);
      // Forward vector of Three.js Y-up camera looking down -Z rotated by yaw around Y is (-sin(yaw), 0, -cos(yaw))
      expect(-Math.sin(yaw)).toBeCloseTo(vec.dx, 6);
      expect(-Math.cos(yaw)).toBeCloseTo(vec.dz, 6);
    }
  });

  it('3. steps along all 4 cardinal directions by exact CELL_SIZE (3.0 world units)', () => {
    const rig = new GridCameraRig({ x: 5, y: 5, facing: 0 });
    const start = rig.getWorldPosition();

    rig.setGridPose(5, 4, 0, true); // North (-Z)
    expect(rig.getWorldPosition().z - start.z).toBeCloseTo(-CELL_SIZE, 6);

    rig.setGridPose(6, 4, 1, true); // East (+X)
    expect(rig.getWorldPosition().x - start.x).toBeCloseTo(CELL_SIZE, 6);

    rig.setGridPose(6, 5, 2, true); // South (+Z)
    expect(rig.getWorldPosition().z - start.z).toBeCloseTo(0, 6);

    rig.setGridPose(5, 5, 3, true); // West (-X)
    expect(rig.getWorldPosition().x - start.x).toBeCloseTo(0, 6);
  });

  it('4. executes 150ms cubic-out tween accurately (0.875 progress at 75ms, exact target at 150ms)', () => {
    const rig = new GridCameraRig({ x: 0, y: 0, facing: 1 });
    const x0 = rig.getWorldPosition().x;
    rig.setGridPose(1, 0, 1);

    expect(rig.isTweening()).toBe(true);
    expect(rig.getEffectiveTweenDurationSec()).toBeCloseTo(BASE_TWEEN_DURATION_SEC, 6);

    rig.update(0.075);
    expect(rig.isTweening()).toBe(true);
    const midProgress = (rig.getWorldPosition().x - x0) / CELL_SIZE;
    expect(midProgress).toBeCloseTo(cubicOut(0.5), 6);
    expect(midProgress).toBeCloseTo(0.875, 6);

    rig.update(0.075);
    expect(rig.isTweening()).toBe(false);
    expect(rig.getWorldPosition().x).toBeCloseTo(x0 + CELL_SIZE, 6);
  });

  it('5. wraps shortest angular delta cleanly across +/-PI without long-way spin or yaw drift', () => {
    expect(shortestAngleDelta(Math.PI, -Math.PI / 2)).toBeCloseTo(Math.PI / 2, 6);
    expect(shortestAngleDelta(-Math.PI / 2, Math.PI)).toBeCloseTo(-Math.PI / 2, 6);
    expect(shortestAngleDelta(Math.PI, Math.PI / 2)).toBeCloseTo(-Math.PI / 2, 6);
    expect(shortestAngleDelta(Math.PI / 2, Math.PI)).toBeCloseTo(Math.PI / 2, 6);
    expect(normalizeAngleRad(Math.PI * 3)).toBeCloseTo(Math.PI, 6);

    // S (2, PI) -> E (1, -PI/2) interpolates via +PI/2
    const rig = new GridCameraRig({ x: 2, y: 2, facing: 2 });
    rig.setGridPose(2, 2, 1);
    rig.update(0.075);
    expect(rig.getCameraEuler().yawRad).toBeCloseTo(Math.PI + 0.875 * (Math.PI / 2), 5);
    rig.update(0.075);
    expect(rig.getCameraEuler().yawRad).toBeCloseTo(-Math.PI / 2, 6);

    // E (1, -PI/2) -> S (2, PI) interpolates via -PI/2
    rig.setGridPose(2, 2, 2);
    rig.update(0.075);
    expect(rig.getCameraEuler().yawRad).toBeCloseTo(-Math.PI / 2 - 0.875 * (Math.PI / 2), 5);
    rig.update(0.075);
    expect(rig.getCameraEuler().yawRad).toBeCloseTo(Math.PI, 6);

    // Zero accumulated yaw drift across 100 full 360-degree cycles
    let f: Facing = 0;
    rig.setGridPose(2, 2, 0, true);
    for (let i = 0; i < 400; i++) {
      f = ((f + 1) % 4) as Facing;
      rig.setGridPose(2, 2, f);
      rig.update(0.2);
    }
    expect(rig.getPose().facing).toBe(0);
    expect(rig.getCameraEuler().yawRad).toBeCloseTo(0, 10);
  });

  it('6. applies horse (1.6x) and minecart (2.0x) speed multipliers and guards invalid values', () => {
    const rig = new GridCameraRig({ x: 0, y: 0, facing: 1 });
    rig.setSpeedMultiplier(HORSE_SPEED_MULTIPLIER);
    expect(rig.getEffectiveTweenDurationSec()).toBeCloseTo(0.15 / 1.6, 6);

    const x0 = rig.getWorldPosition().x;
    rig.setGridPose(1, 0, 1);
    rig.update(0.046875); // exact halfway for 1.6x
    expect((rig.getWorldPosition().x - x0) / CELL_SIZE).toBeCloseTo(0.875, 5);
    rig.update(0.046875);
    expect(rig.isTweening()).toBe(false);

    rig.setSpeedMultiplier(MINECART_SPEED_MULTIPLIER);
    expect(rig.getEffectiveTweenDurationSec()).toBeCloseTo(0.075, 6);
    rig.setGridPose(2, 0, 1);
    rig.update(0.075);
    expect(rig.isTweening()).toBe(false);
    expect(rig.getWorldPosition().x).toBeCloseTo(gridCellToWorld(2, 0, 0).x, 6);

    rig.setSpeedMultiplier(0);
    expect(rig.getSpeedMultiplier()).toBe(1.0);
    rig.setSpeedMultiplier(-5);
    expect(rig.getSpeedMultiplier()).toBe(1.0);
    rig.setSpeedMultiplier(Number.NaN);
    expect(rig.getSpeedMultiplier()).toBe(1.0);
  });

  it('7. supports Classic 90s Step 0ms instant snap toggle including snapping mid-tween', () => {
    const rig = new GridCameraRig({ x: 0, y: 0, facing: 0 });
    rig.setClassicStep(true);
    expect(rig.isClassicStep()).toBe(true);
    expect(rig.getEffectiveTweenDurationSec()).toBe(0);

    rig.setGridPose(0, 1, 2);
    expect(rig.isTweening()).toBe(false);
    expect(rig.getWorldPosition()).toEqual(gridCellToWorld(0, 1, EYE_HEIGHT));
    expect(rig.getCameraEuler().yawRad).toBeCloseTo(Math.PI, 6);
    expect(rig.getCameraEuler().rollRad).toBe(0);

    // Mid-tween enable immediately snaps
    rig.setClassicStep(false);
    rig.setGridPose(1, 1, 1);
    rig.update(0.05);
    expect(rig.isTweening()).toBe(true);
    rig.setClassicStep(true);
    expect(rig.isTweening()).toBe(false);
    expect(rig.getWorldPosition()).toEqual(gridCellToWorld(1, 1, EYE_HEIGHT));
  });

  it('8. respects explicit instant = true override even when classicStep is disabled', () => {
    const rig = new GridCameraRig({ x: 0, y: 0, facing: 0 }, { classicStep: false });
    rig.setGridPose(10, 20, 3, true);
    expect(rig.isTweening()).toBe(false);
    expect(rig.getWorldPosition()).toEqual(gridCellToWorld(10, 20, EYE_HEIGHT));
    expect(rig.getCameraEuler().yawRad).toBeCloseTo(Math.PI / 2, 6);
  });

  it('9. chains mid-tween steps seamlessly from live interpolated coordinates without jumping back', () => {
    const rig = new GridCameraRig({ x: 0, y: 0, facing: 1 });
    rig.setGridPose(1, 0, 1);
    rig.update(0.075);
    const liveX = rig.getWorldPosition().x;
    expect(liveX).toBeGreaterThan(gridCellToWorld(0, 0, 0).x + 2.0);

    rig.setGridPose(2, 0, 1);
    rig.update(0.01);
    expect(rig.getWorldPosition().x).toBeGreaterThan(liveX);

    rig.update(0.2);
    expect(rig.getWorldPosition().x).toBeCloseTo(gridCellToWorld(2, 0, 0).x, 6);
  });

  it('10. produces subtle head-bob on translation steps and keeps Y flat on pure 90-degree turns', () => {
    const rig = new GridCameraRig({ x: 1, y: 1, facing: 0 });
    rig.setGridPose(1, 0, 0);
    rig.update(0.075); // t = 0.5 -> sin(PI/2) = 1
    expect(rig.getWorldPosition().y).toBeCloseTo(EYE_HEIGHT + HEAD_BOB_AMPLITUDE, 6);

    rig.update(0.075); // completion
    expect(rig.getWorldPosition().y).toBeCloseTo(EYE_HEIGHT, 6);

    // Pure turn in place
    rig.setGridPose(1, 0, 1);
    rig.update(0.075);
    expect(rig.getWorldPosition().y).toBeCloseTo(EYE_HEIGHT, 6);
  });

  it('11. applies minecart rail banking roll during rail turns and straight glides, zeroing on completion', () => {
    const rig = new GridCameraRig({ x: 2, y: 2, facing: 0 });
    rig.setRailMode(true);
    expect(rig.isRailMode()).toBe(true);

    // Turn on rail
    rig.setGridPose(2, 2, 1);
    rig.update(0.075);
    expect(Math.abs(rig.getCameraEuler().rollRad)).toBeGreaterThan(0.01);
    rig.update(0.075);
    expect(rig.getCameraEuler().rollRad).toBe(0);

    // Straight rail glide
    rig.setGridPose(3, 2, 1);
    rig.update(0.075);
    expect(Math.abs(rig.getCameraEuler().rollRad)).toBeGreaterThan(0.005);
    rig.update(0.075);
    expect(rig.getCameraEuler().rollRad).toBe(0);
  });

  it('12. suppresses head-bob and rail roll under prefers-reduced-motion or headBobEnabled = false', () => {
    const rig = new GridCameraRig({ x: 0, y: 0, facing: 1 });
    rig.setRailMode(true);
    rig.setReducedMotion(true);
    expect(rig.isReducedMotion()).toBe(true);
    expect(rig.isHeadBobEffective()).toBe(false);

    rig.setGridPose(1, 0, 2);
    rig.update(0.075);
    expect(rig.getWorldPosition().y).toBeCloseTo(EYE_HEIGHT, 6);
    expect(rig.getCameraEuler().rollRad).toBe(0);

    rig.update(0.2);
    rig.setReducedMotion(false);
    rig.setRailMode(false);
    rig.setHeadBobEnabled(false);
    expect(rig.isHeadBobEffective()).toBe(false);

    rig.setGridPose(2, 0, 2);
    rig.update(0.075);
    expect(rig.getWorldPosition().y).toBeCloseTo(EYE_HEIGHT, 6);
  });

  it('13. clamps freelook strictly to +/-65 deg yaw and +/-35 deg pitch', () => {
    const rig = new GridCameraRig();
    rig.setFreelook(true, 5.0, 5.0);
    let fl = rig.getFreelookOffsets();
    expect(fl.active).toBe(true);
    expect(fl.yawRad).toBeCloseTo(FREELOOK_MAX_YAW_RAD, 6);
    expect(fl.pitchRad).toBeCloseTo(FREELOOK_MAX_PITCH_RAD, 6);
    expect(fl.yawDeg).toBeCloseTo(FREELOOK_MAX_YAW_DEG, 4);
    expect(fl.pitchDeg).toBeCloseTo(FREELOOK_MAX_PITCH_DEG, 4);

    rig.setFreelook(true, -12.0, -12.0);
    fl = rig.getFreelookOffsets();
    expect(fl.yawRad).toBeCloseTo(-FREELOOK_MAX_YAW_RAD, 6);
    expect(fl.pitchRad).toBeCloseTo(-FREELOOK_MAX_PITCH_RAD, 6);
  });

  it('14. springs freelook smoothly back to (0, 0) on release and resumes cleanly if re-engaged mid-spring', () => {
    const rig = new GridCameraRig();
    rig.setFreelook(true, 0.8, 0.4);
    rig.setFreelook(false);

    const prevYaw = rig.getFreelookOffsets().yawRad;
    rig.update(0.05);
    const midYaw = rig.getFreelookOffsets().yawRad;
    expect(midYaw).toBeGreaterThan(0);
    expect(midYaw).toBeLessThan(prevYaw);

    // Re-engage mid-spring
    rig.setFreelook(true, 0.1, 0);
    expect(rig.getFreelookOffsets().yawRad).toBeCloseTo(midYaw + 0.1, 6);

    // Release and finish spring-back
    rig.setFreelook(false);
    rig.update(1.0);
    expect(rig.getFreelookOffsets().yawRad).toBe(0);
    expect(rig.getFreelookOffsets().pitchRad).toBe(0);
  });

  it('15. attaches to THREE.PerspectiveCamera and applies YXZ Euler order accurately', () => {
    const cam = new THREE.PerspectiveCamera(65, 16 / 9, 0.1, 140);
    const rig = new GridCameraRig({ x: 3, y: 4, facing: 3 });
    rig.attachCamera(cam);
    rig.setFreelook(true, 0.25, -0.15);

    expect(cam.rotation.order).toBe('YXZ');
    expect(cam.position.x).toBeCloseTo(gridCellToWorld(3, 4, 0).x, 6);
    expect(cam.position.y).toBeCloseTo(EYE_HEIGHT, 6);
    expect(cam.position.z).toBeCloseTo(gridCellToWorld(3, 4, 0).z, 6);
    expect(cam.rotation.x).toBeCloseTo(-0.15, 6);
    expect(cam.rotation.y).toBeCloseTo(Math.PI / 2 + 0.25, 6);
    expect(cam.rotation.z).toBeCloseTo(0, 6);
  });

  it('16. guards against NaN/negative dt and no-op setGridPose calls', () => {
    const rig = new GridCameraRig({ x: 1, y: 2, facing: 0 });
    rig.setGridPose(1, 2, 0); // no-op
    expect(rig.isTweening()).toBe(false);

    rig.update(Number.NaN);
    rig.update(-0.5);
    const pos = rig.getWorldPosition();
    expect(Number.isFinite(pos.x)).toBe(true);
    expect(Number.isFinite(pos.y)).toBe(true);
    expect(Number.isFinite(pos.z)).toBe(true);
  });
});

// ===========================================================================
// Suite 2: BillboardSystem (src/renderer/billboard-system.ts)
// ===========================================================================

describe('Suite 2: BillboardSystem', () => {
  it('1. reconciles syncEntities lifecycle: creates, updates in-place, and disposes removed entities', () => {
    const sys = new BillboardSystem();
    sys.syncEntities([
      { id: 'goblin_1', kind: 'monster', gridX: 2, gridY: 3, spriteId: 'goblin' },
      { id: 'vendor_1', kind: 'npc', gridX: 4, gridY: 5, spriteId: 'vendor' },
    ]);
    expect(sys.getEntityCount()).toBe(2);

    const meshBefore = sys.getEntityMesh('goblin_1');
    expect(meshBefore).not.toBeNull();
    const vendorMesh = sys.getEntityMesh('vendor_1') as THREE.Mesh;
    const geoDisposeSpy = vi.spyOn(vendorMesh.geometry, 'dispose');
    const matDisposeSpy = vi.spyOn(vendorMesh.material as THREE.Material, 'dispose');

    // Update goblin_1 in-place, remove vendor_1
    sys.syncEntities([
      { id: 'goblin_1', kind: 'monster', gridX: 3, gridY: 3, spriteId: 'goblin' },
    ]);
    expect(sys.getEntityCount()).toBe(1);
    expect(sys.getEntityMesh('goblin_1')).toBe(meshBefore);
    expect(sys.getEntityMesh('vendor_1')).toBeNull();
    expect(geoDisposeSpy).toHaveBeenCalledTimes(1);
    expect(matDisposeSpy).toHaveBeenCalledTimes(1);

    sys.dispose();
  });

  it('2. applies Y-locked cylindrical billboarding across all 4 quadrants and guards zero-distance', () => {
    const sys = new BillboardSystem();
    sys.syncEntities([
      { id: 'm1', kind: 'monster', x: 5, y: 0, z: 5, spriteId: 'orc' },
    ]);
    const mesh = sys.getEntityMesh('m1') as THREE.Mesh;
    const cam = new THREE.PerspectiveCamera();

    const positions: readonly [number, number, number][] = [
      [5, 8, 12], // +Z
      [12, 8, 5], // +X
      [5, 8, -2], // -Z
      [-2, 8, 5], // -X
      [9, 10, 9], // diagonal
    ];

    for (const [cx, cy, cz] of positions) {
      cam.position.set(cx, cy, cz);
      cam.rotation.set(-0.7, 0.4, 0.3);
      sys.update(0, cam);
      expect(mesh.rotation.x).toBe(0);
      expect(mesh.rotation.z).toBe(0);
      expect(mesh.rotation.y).toBeCloseTo(computeCylindricalYaw(5, 5, cx, cz), 6);
    }

    // Degenerate camera directly over entity (dx=0, dz=0) must never produce NaN
    cam.position.set(5, 3, 5);
    sys.update(0, cam);
    expect(Number.isFinite(mesh.rotation.y)).toBe(true);

    sys.dispose();
  });

  it('3. advances 10-frame DOS idle modes accurately (static, pingPong/pingpong, loop)', () => {
    expect(computeIdleFrame('static', 5.0, 10, 6)).toBe(0);

    const sys = new BillboardSystem();
    const cam = new THREE.PerspectiveCamera();
    cam.position.set(0, 1, 10);

    sys.syncEntities([
      { id: 'e_static', kind: 'monster', gridX: 0, gridY: 0, spriteId: 's', idleMode: 'static', idleFps: 10 },
      { id: 'e_pp', kind: 'monster', gridX: 1, gridY: 0, spriteId: 'p', idleMode: 'pingpong', idleFps: 10 },
      { id: 'e_loop', kind: 'monster', gridX: 2, gridY: 0, spriteId: 'l', idleMode: 'loop', idleFps: 10 },
    ]);

    const ppSeq: number[] = [sys.getEntityState('e_pp')?.currentFrame ?? -1];
    const loopSeq: number[] = [sys.getEntityState('e_loop')?.currentFrame ?? -1];
    const staticSeq: number[] = [sys.getEntityState('e_static')?.currentFrame ?? -1];

    for (let step = 0; step < 10; step++) {
      sys.update(0.1001, cam);
      ppSeq.push(sys.getEntityState('e_pp')?.currentFrame ?? -1);
      loopSeq.push(sys.getEntityState('e_loop')?.currentFrame ?? -1);
      staticSeq.push(sys.getEntityState('e_static')?.currentFrame ?? -1);
    }

    expect(staticSeq).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(ppSeq).toEqual([0, 1, 2, 3, 4, 5, 4, 3, 2, 1, 0]);
    expect(loopSeq).toEqual([0, 1, 2, 3, 4, 5, 0, 1, 2, 3, 4]);
    expect(sys.getEntityState('e_pp')?.idleMode).toBe('pingPong');

    sys.dispose();
  });

  it('4. executes one-shot attack animation (frames 6 -> 7 -> 8 -> idle 0)', () => {
    const sys = new BillboardSystem({ attackFps: 10 });
    const cam = new THREE.PerspectiveCamera();
    sys.syncEntities([{ id: 'ogre', kind: 'monster', gridX: 0, gridY: 0, spriteId: 'ogre' }]);

    expect(sys.triggerAnimation('ogre', 'attack')).toBe(true);
    expect(sys.getEntityState('ogre')?.animState).toBe('attack');
    expect(sys.getEntityState('ogre')?.currentFrame).toBe(6);

    sys.update(0.105, cam);
    expect(sys.getEntityState('ogre')?.currentFrame).toBe(7);

    sys.update(0.1, cam);
    expect(sys.getEntityState('ogre')?.currentFrame).toBe(8);

    sys.update(0.1, cam);
    expect(sys.getEntityState('ogre')?.animState).toBe('idle');
    expect(sys.getEntityState('ogre')?.currentFrame).toBe(0);

    sys.dispose();
  });

  it('5. executes one-shot pain animation (frame 9 -> idle), interrupts attack, and returns false for unknown ID', () => {
    const sys = new BillboardSystem({ painDurationSec: 0.25 });
    const cam = new THREE.PerspectiveCamera();
    sys.syncEntities([{ id: 'troll', kind: 'monster', gridX: 0, gridY: 0, spriteId: 'troll' }]);

    expect(sys.triggerAnimation('unknown_id', 'pain')).toBe(false);

    sys.triggerAnimation('troll', 'attack');
    expect(sys.getEntityState('troll')?.currentFrame).toBe(6);

    // Interrupt attack with pain
    expect(sys.triggerAnimation('troll', 'pain')).toBe(true);
    expect(sys.getEntityState('troll')?.animState).toBe('pain');
    expect(sys.getEntityState('troll')?.currentFrame).toBe(9);

    sys.update(0.12, cam);
    expect(sys.getEntityState('troll')?.animState).toBe('pain');
    expect(sys.getEntityState('troll')?.currentFrame).toBe(9);

    sys.update(0.15, cam);
    expect(sys.getEntityState('troll')?.animState).toBe('idle');
    expect(sys.getEntityState('troll')?.currentFrame).toBe(0);

    sys.dispose();
  });

  it('6. preserves active attack animation state across syncEntities updates', () => {
    const sys = new BillboardSystem({ attackFps: 10 });
    const cam = new THREE.PerspectiveCamera();
    sys.syncEntities([{ id: 'm', kind: 'monster', gridX: 1, gridY: 1, spriteId: 'm' }]);

    sys.triggerAnimation('m', 'attack');
    sys.update(0.105, cam);
    expect(sys.getEntityState('m')?.currentFrame).toBe(7);

    sys.syncEntities([{ id: 'm', kind: 'monster', gridX: 2, gridY: 1, spriteId: 'm' }]);
    expect(sys.getEntityState('m')?.animState).toBe('attack');
    expect(sys.getEntityState('m')?.currentFrame).toBe(7);

    sys.dispose();
  });

  it('7. clamps frame indices safely for 1-frame NPCs and props', () => {
    const sys = new BillboardSystem();
    sys.syncEntities([{ id: 'npc1', kind: 'npc', gridX: 0, gridY: 0, spriteId: 'smith', frameCount: 1 }]);

    sys.triggerAnimation('npc1', 'attack');
    expect(sys.getEntityState('npc1')?.currentFrame).toBe(0);
    sys.triggerAnimation('npc1', 'pain');
    expect(sys.getEntityState('npc1')?.currentFrame).toBe(0);

    sys.dispose();
  });

  it('8. enforces 0x80 50% ghost translucency and live translucency toggling', () => {
    const sys = new BillboardSystem();
    sys.syncEntities([
      { id: 'ghost_flag', kind: 'monster', gridX: 0, gridY: 0, spriteId: 'ghost', rawFlags: GHOST_TRANSLUCENCY_FLAG },
      { id: 'ghost_bool', kind: 'monster', gridX: 1, gridY: 0, spriteId: 'spectre', rawFlags: 0, translucent: true },
      { id: 'solid_mob', kind: 'monster', gridX: 2, gridY: 0, spriteId: 'orc', rawFlags: 0x7f },
    ]);

    const flagMesh = sys.getEntityMesh('ghost_flag') as THREE.Mesh;
    const flagMat = flagMesh.material as THREE.MeshLambertMaterial;
    expect(sys.getEntityState('ghost_flag')?.translucent).toBe(true);
    expect(flagMat.transparent).toBe(true);
    expect(flagMat.opacity).toBeCloseTo(GHOST_OPACITY, 6);
    expect(flagMat.depthWrite).toBe(false);
    expect(flagMesh.renderOrder).toBeGreaterThan(0);

    const boolMesh = sys.getEntityMesh('ghost_bool') as THREE.Mesh;
    const boolMat = boolMesh.material as THREE.MeshLambertMaterial;
    expect(boolMat.transparent).toBe(true);
    expect(boolMat.opacity).toBeCloseTo(0.5, 6);
    expect(boolMat.depthWrite).toBe(false);

    const solidMesh = sys.getEntityMesh('solid_mob') as THREE.Mesh;
    const solidMat = solidMesh.material as THREE.MeshLambertMaterial;
    expect(sys.getEntityState('solid_mob')?.translucent).toBe(false);
    expect(solidMat.transparent).toBe(false);
    expect(solidMat.opacity).toBe(1.0);
    expect(solidMat.depthWrite).toBe(true);

    // Live toggle solid -> ghost
    sys.syncEntities([
      { id: 'solid_mob', kind: 'monster', gridX: 2, gridY: 0, spriteId: 'orc', rawFlags: 0x80 },
    ]);
    expect(sys.getEntityState('solid_mob')?.translucent).toBe(true);
    expect(solidMat.transparent).toBe(true);
    expect(solidMat.opacity).toBeCloseTo(0.5, 6);
    expect(solidMat.depthWrite).toBe(false);

    sys.dispose();
  });

  it('9. slices UV sub-rects into PlaneGeometry without mutating shared atlas texture offset/repeat', () => {
    const sharedTex = new THREE.DataTexture(new Uint8Array(16), 2, 2, THREE.RGBAFormat);
    sharedTex.magFilter = THREE.NearestFilter;
    sharedTex.minFilter = THREE.NearestFilter;
    sharedTex.generateMipmaps = false;

    const mockProvider: BillboardTextureProvider = {
      getSpriteFrame(_spriteId: string, frameIndex: number) {
        const u0 = frameIndex * 0.1;
        return {
          texture: sharedTex,
          uvRect: { u0, v0: 0.25, u1: u0 + 0.1, v1: 0.75 },
          aspectRatio: 140 / 155,
        };
      },
    };

    const sys = new BillboardSystem({ textureProvider: mockProvider });
    sys.syncEntities([{ id: 'm1', kind: 'monster', gridX: 0, gridY: 0, spriteId: 'skeleton' }]);
    const mesh = sys.getEntityMesh('m1') as THREE.Mesh;
    const uvAttr = mesh.geometry.getAttribute('uv') as THREE.BufferAttribute;

    expect(uvAttr.getX(0)).toBeCloseTo(0.0, 6);
    expect(uvAttr.getY(0)).toBeCloseTo(0.75, 6);
    expect(uvAttr.getX(3)).toBeCloseTo(0.1, 6);
    expect(uvAttr.getY(3)).toBeCloseTo(0.25, 6);

    sys.triggerAnimation('m1', 'attack'); // frame 6 -> u0 = 0.6, u1 = 0.7
    expect(uvAttr.getX(0)).toBeCloseTo(0.6, 6);
    expect(uvAttr.getX(1)).toBeCloseTo(0.7, 6);

    // Shared atlas texture offset/repeat must remain untouched
    expect(sharedTex.offset.x).toBe(0);
    expect(sharedTex.offset.y).toBe(0);
    expect(sharedTex.repeat.x).toBe(1);
    expect(sharedTex.repeat.y).toBe(1);

    sys.dispose();
    sharedTex.dispose();
  });

  it('10. accepts canonical EntityBillboardSpec inputs directly', () => {
    const spec: EntityBillboardSpec = {
      id: 'boss_1',
      kind: 'monster',
      gridX: 4,
      gridY: 6,
      spriteAtlasId: 'cat2_monsters_narrow',
      baseFrameIndex: 20,
      frameCount: 10,
      idleMode: 'pingPong',
      animationState: 'idle',
      translucent: true,
      scale: 1.25,
    };

    const sys = new BillboardSystem();
    sys.syncEntities([spec]);
    const snap = sys.getEntityState('boss_1');
    expect(snap).not.toBeNull();
    expect(snap?.spriteId).toBe('cat2_monsters_narrow:20');
    expect(snap?.translucent).toBe(true);
    expect(snap?.worldPos.x).toBeCloseTo(gridCellToWorld(4, 6, 0).x, 6);
    expect(snap?.worldPos.z).toBeCloseTo(gridCellToWorld(4, 6, 0).z, 6);

    sys.dispose();
  });

  it('11. spawns projectiles with colored PointLight, advances linearly, and auto-disposes on arrival', () => {
    const sys = new BillboardSystem();
    const cam = new THREE.PerspectiveCamera();
    cam.position.set(0, 2, 10);

    const id = sys.spawnProjectile(
      { x: 0, y: 1, z: 0 },
      { x: 10, y: 1, z: 0 },
      'fireball',
      0xff5500,
      10,
    );
    expect(id).toMatch(/^proj_/);
    expect(sys.getActiveProjectileCount()).toBe(1);

    // Inspect child PointLight color
    let foundLight: THREE.PointLight | null = null;
    sys.getGroup().traverse((obj) => {
      if (obj instanceof THREE.PointLight) {
        foundLight = obj;
      }
    });
    expect(foundLight).not.toBeNull();
    expect((foundLight as unknown as THREE.PointLight).color.getHex()).toBe(0xff5500);
    const lightDisposeSpy = vi.spyOn(foundLight as unknown as THREE.PointLight, 'dispose');

    // Halfway at dt = 0.5s (speed 10, dist 10)
    sys.update(0.5, cam);
    expect(sys.getActiveProjectileCount()).toBe(1);
    const projState = sys.getProjectileStates()[0];
    expect(projState?.worldPos.x).toBeCloseTo(5, 5);
    expect(projState?.progress).toBeCloseTo(0.5, 5);

    // Arrival at dt = 0.6s
    sys.update(0.6, cam);
    expect(sys.getActiveProjectileCount()).toBe(0);
    expect(lightDisposeSpy).toHaveBeenCalledTimes(1);

    sys.dispose();
  });

  it('12. disposes all resources idempotently without throwing on repeated calls', () => {
    const sys = new BillboardSystem();
    sys.syncEntities([{ id: 'e1', kind: 'monster', gridX: 0, gridY: 0, spriteId: 'e1', enchantedLevel: 3 }]);
    sys.spawnProjectile({ x: 0, y: 1, z: 0 }, { x: 5, y: 1, z: 0 }, 'bolt', 0x00ccff, 5);

    expect(() => {
      sys.dispose();
      sys.dispose();
    }).not.toThrow();
    expect(sys.getEntityCount()).toBe(0);
    expect(sys.getActiveProjectileCount()).toBe(0);
  });
});

// ===========================================================================
// Suite 3: ChunkBuilder (src/renderer/chunk-builder.ts)
// ===========================================================================

describe('Suite 3: ChunkBuilder', () => {
  it('1. builds 1.5:1 corridor proportions (3.0 x 2.0) aligned to coords.ts and culls internal wall faces', () => {
    expect(CELL_SIZE).toBe(CELL_WORLD_WIDTH);
    expect(WALL_HEIGHT).toBe(CELL_WORLD_HEIGHT);
    expect(CELL_SIZE / WALL_HEIGHT).toBeCloseTo(1.5, 6);

    // 3x3 map: solid walls around a single open floor cell at (1, 1)
    const { map } = makeMockMap(3, 3, (x, y) =>
      x === 1 && y === 1
        ? makeCell({ kind: 'mine_floor', ceiling: true })
        : makeCell({ kind: 'wall', passable: false }),
    );
    const builder = new ChunkBuilder();
    builder.loadMap(map);
    builder.updateCenter(1, 1, 1);

    const wallMesh = collectMeshes(builder.getGroup()).find((m) => m.name.endsWith('_wallOpaque'));
    expect(wallMesh).toBeDefined();
    const bbox = wallMesh!.geometry.boundingBox!;
    expect(bbox.min.y).toBeCloseTo(0, 6);
    expect(bbox.max.y).toBeCloseTo(WALL_HEIGHT, 6);
    // All 4 inward-facing corridor walls around cell (1,1) span X in [3.0, 6.0], Z in [3.0, 6.0]
    expect(bbox.min.x).toBeCloseTo(3.0, 6);
    expect(bbox.max.x).toBeCloseTo(6.0, 6);
    expect(bbox.min.z).toBeCloseTo(3.0, 6);
    expect(bbox.max.z).toBeCloseTo(6.0, 6);
    // Exactly 4 exposed corridor faces = 4 quads = 8 triangles = 24 indices (all internal faces culled!)
    expect(wallMesh!.geometry.getIndex()?.count).toBe(24);

    builder.dispose();
  });

  it('2. streams 32x32 chunks around camera for 256x256, 800x144, and 800x168 maps and disposes unloaded chunks', () => {
    const mock256 = makeMockMap(256, 256, () => makeCell({ kind: 'grass', ceiling: false }));
    const builder = new ChunkBuilder();
    builder.loadMap(mock256.map);

    builder.updateCenter(0, 0, 2);
    expect(builder.getLoadedChunkCount()).toBe(9);

    builder.updateCenter(128, 128, 2);
    expect(builder.getLoadedChunkCount()).toBe(25);
    expect(builder.getDisposalStats().chunksDisposed).toBeGreaterThan(0);
    expect(builder.getDisposalStats().geometriesDisposed).toBeGreaterThan(0);

    builder.updateCenter(255, 255, 2);
    expect(builder.getLoadedChunkCount()).toBe(9);
    expect(mock256.oobCalls).toBe(0);

    // Chapter 2 shape: 800x144 (bottom chunk row cy=4 has only 16 valid cell rows)
    const mockCh2 = makeMockMap(800, 144, () => makeCell({ kind: 'road', ceiling: false }), 'book2');
    builder.loadMap(mockCh2.map);
    builder.updateCenter(799, 143, 2);
    expect(builder.getLoadedChunkCount()).toBe(9);
    expect(mockCh2.oobCalls).toBe(0);

    // Tyrants shape: 800x168 (bottom chunk row cy=5 has only 8 valid cell rows)
    const mockY3 = makeMockMap(800, 168, () => makeCell({ kind: 'road', ceiling: false }), 'book3');
    builder.loadMap(mockY3.map);
    builder.updateCenter(799, 167, 2);
    expect(builder.getLoadedChunkCount()).toBe(9);
    expect(mockY3.oobCalls).toBe(0);

    builder.dispose();
  });

  it('3. clamps chunk coordinates cleanly at map borders and handles negative/OOB/NaN inputs safely', () => {
    const { map, oobCalls } = makeMockMap(256, 256, () => makeCell());
    const builder = new ChunkBuilder();
    builder.loadMap(map);

    builder.updateCenter(0, 0, 1);
    expect(builder.getLoadedChunkCount()).toBe(4);
    expect(builder.getLoadedChunkKeys()).toEqual(['0,0', '0,1', '1,0', '1,1']);

    builder.updateCenter(-500, -500, 1);
    expect(builder.getLoadedChunkKeys()).toEqual(['0,0', '0,1', '1,0', '1,1']);

    builder.updateCenter(99999, 99999, 1);
    expect(builder.getLoadedChunkKeys()).toEqual(['6,6', '6,7', '7,6', '7,7']);

    builder.updateCenter(Number.NaN, Number.NaN, 1);
    expect(builder.getLoadedChunkCount()).toBe(4);
    expect(oobCalls).toBe(0);

    builder.dispose();
  });

  it('4. rebuilds ONLY the affected chunk immediately via markCellDirty and disposes old geometry', () => {
    const mock = makeMockMap(64, 64, (x, y) => {
      if (x === 5 && y === 5) {
        return makeCell({ kind: 'rail_broken', rail: { shape: 'straight_ns', broken: true } });
      }
      return makeCell({ kind: 'mine_floor' });
    });

    const builder = new ChunkBuilder();
    builder.loadMap(mock.map);
    builder.updateCenter(5, 5, 1);
    expect(builder.getLoadedChunkCount()).toBe(4);

    const railBefore = collectMeshes(builder.getGroup()).find((m) => m.name === 'chunk_0_0_railOpaque');
    expect(railBefore).toBeDefined();
    const indexCountBefore = railBefore!.geometry.getIndex()?.count ?? 0;
    const statsBefore = builder.getDisposalStats();

    // Repair broken track -> intact track
    mock.cells.set('5,5', makeCell({ kind: 'rail_track', rail: { shape: 'straight_ns', broken: false } }));
    expect(builder.markCellDirty(5, 5)).toBe(true);

    const statsAfter = builder.getDisposalStats();
    expect(statsAfter.chunksRebuilt).toBe(statsBefore.chunksRebuilt + 1);
    expect(statsAfter.geometriesDisposed).toBeGreaterThan(statsBefore.geometriesDisposed);

    const railAfter = collectMeshes(builder.getGroup()).find((m) => m.name === 'chunk_0_0_railOpaque');
    expect(railAfter).toBeDefined();
    expect(railAfter!.geometry.getIndex()?.count).not.toBe(indexCountBefore);

    // Out-of-bounds or unloaded cell returns false
    expect(builder.markCellDirty(-1, 0)).toBe(false);
    expect(builder.markCellDirty(999, 999)).toBe(false);

    builder.dispose();
  });

  it('5. animates recessed 3D doors smoothly via setDoorOpen + update(dt) and persists state across reload', () => {
    const mock = makeMockMap(64, 64, (x, y) => {
      if (x === 2 && y === 2) {
        return makeCell({
          kind: 'door',
          door: { open: false, locked: true, facing: 0, texId: 0 },
        });
      }
      if ((x === 1 || x === 3) && y === 2) {
        return makeCell({ kind: 'town_wall', passable: false });
      }
      return makeCell({ kind: 'town_floor' });
    });

    const builder = new ChunkBuilder();
    builder.loadMap(mock.map);
    builder.updateCenter(2, 2, 0);

    expect(builder.getDoorState(2, 2)?.openProgress).toBe(0);
    builder.setDoorOpen(2, 2, true);
    builder.update(0.125); // halfway (4.0 * 0.125 = 0.5)
    expect(builder.getDoorState(2, 2)?.openProgress).toBeCloseTo(0.5, 5);

    builder.update(0.2); // fully open
    expect(builder.getDoorState(2, 2)?.openProgress).toBe(1);

    // Stream away to chunk (1,1) then return to (0,0) -> door remains open via persisted override
    builder.updateCenter(60, 60, 0);
    expect(builder.getDoorState(2, 2)).toBeNull();
    builder.updateCenter(2, 2, 0);
    expect(builder.getDoorState(2, 2)?.openProgress).toBe(1);

    // Instant close
    builder.setDoorOpen(2, 2, false, true);
    expect(builder.getDoorState(2, 2)?.openProgress).toBe(0);

    builder.dispose();
  });

  it('6. builds 3D chests (closed vs open lid geometry) and interior furniture props', () => {
    const mock = makeMockMap(8, 8, (x, y) => {
      if (x === 1 && y === 1) return makeCell({ kind: 'chest', chest: { id: 1, opened: false } });
      if (x === 2 && y === 1) return makeCell({ kind: 'counter' });
      if (x === 3 && y === 1) return makeCell({ kind: 'bed' });
      if (x === 4 && y === 1) return makeCell({ kind: 'sign' });
      if (x === 5 && y === 1) return makeCell({ kind: 'bridge' });
      if (x === 6 && y === 1) return makeCell({ kind: 'stairs' });
      return makeCell({ kind: 'town_floor' });
    });

    const builder = new ChunkBuilder();
    builder.loadMap(mock.map);
    builder.updateCenter(1, 1, 0);

    const propBefore = collectMeshes(builder.getGroup()).find((m) => m.name.endsWith('_propOpaque'));
    expect(propBefore).toBeDefined();
    const closedVerts = propBefore!.geometry.getAttribute('position').count;

    // Open chest -> adds dark interior quad + rotated lid
    mock.cells.set('1,1', makeCell({ kind: 'chest', chest: { id: 1, opened: true } }));
    builder.markCellDirty(1, 1);

    const propAfter = collectMeshes(builder.getGroup()).find((m) => m.name.endsWith('_propOpaque'));
    expect(propAfter!.geometry.getAttribute('position').count).toBeGreaterThan(closedVerts);

    builder.dispose();
  });

  it('7. constructs raised 3D minecart rails for all 8 RailShapes plus broken track gaps', () => {
    const shapes: readonly RailShape[] = [
      'straight_ns',
      'straight_ew',
      'curve_ne',
      'curve_nw',
      'curve_se',
      'curve_sw',
      'junction',
      'end',
    ];

    for (const shape of shapes) {
      const { map } = makeMockMap(4, 4, (x, y) =>
        x === 1 && y === 1
          ? makeCell({ kind: 'rail_track', rail: { shape, broken: false } })
          : makeCell({ kind: 'mine_floor' }),
      );
      const builder = new ChunkBuilder();
      builder.loadMap(map);
      builder.updateCenter(1, 1, 0);
      const railMesh = collectMeshes(builder.getGroup()).find((m) => m.name.endsWith('_railOpaque'));
      expect(railMesh, `missing rail mesh for ${shape}`).toBeDefined();
      expect(railMesh!.geometry.boundingBox!.max.y).toBeGreaterThanOrEqual(0.14);
      builder.dispose();
    }
  });

  it('8. emits emissive Nuore crystal geometry only when active and removes it when depleted', () => {
    const mock = makeMockMap(5, 5, (x, y) => {
      if (x === 2 && y === 2) {
        return makeCell({
          kind: 'nuore_vein',
          passable: false,
          vein: { oreType: 'nuore', depleted: false },
        });
      }
      if (x === 0 && y === 2) {
        return makeCell({
          kind: 'ore_vein',
          passable: false,
          vein: { oreType: 'gold', depleted: false },
        });
      }
      return makeCell({ kind: 'mine_floor' });
    });

    const builder = new ChunkBuilder();
    builder.loadMap(mock.map);
    builder.updateCenter(2, 2, 0);

    const emissiveBefore = collectMeshes(builder.getGroup()).find((m) => m.name.endsWith('_veinEmissive'));
    const opaqueBefore = collectMeshes(builder.getGroup()).find((m) => m.name.endsWith('_veinOpaque'));
    expect(emissiveBefore).toBeDefined();
    expect(opaqueBefore).toBeDefined();

    // Update pulses emissive intensity
    const mat = emissiveBefore!.material as THREE.MeshLambertMaterial;
    const intensity0 = mat.emissiveIntensity;
    builder.update(0.5);
    expect(mat.emissiveIntensity).not.toBeCloseTo(intensity0, 3);

    // Deplete Nuore vein -> veinEmissive disappears completely
    mock.cells.set(
      '2,2',
      makeCell({
        kind: 'nuore_vein',
        passable: false,
        vein: { oreType: 'nuore', depleted: true },
      }),
    );
    builder.markCellDirty(2, 2);
    const emissiveAfter = collectMeshes(builder.getGroup()).find((m) => m.name.endsWith('_veinEmissive'));
    expect(emissiveAfter).toBeUndefined();

    builder.dispose();
  });

  it('9. enables frustumCulled and computes non-empty bounding boxes & spheres on every chunk mesh', () => {
    const { map } = makeMockMap(16, 16, (x, y) => {
      if (x === 0 || y === 0) return makeCell({ kind: 'wall', passable: false });
      if (x === 2 && y === 2) return makeCell({ kind: 'water', water: true, shimmer: 'water' });
      if (x === 3 && y === 2) return makeCell({ kind: 'portal', shimmer: 'portal' });
      if (x === 4 && y === 2) return makeCell({ kind: 'door', door: { open: false, locked: false, facing: 0, texId: 0 } });
      return makeCell({ kind: 'mine_floor' });
    });
    const builder = new ChunkBuilder();
    builder.loadMap(map);
    builder.updateCenter(2, 2, 0);

    const meshes = collectMeshes(builder.getGroup());
    expect(meshes.length).toBeGreaterThanOrEqual(5);
    for (const mesh of meshes) {
      expect(mesh.frustumCulled).toBe(true);
      expect(mesh.geometry.boundingBox).not.toBeNull();
      expect(mesh.geometry.boundingSphere).not.toBeNull();
      expect(mesh.geometry.boundingSphere!.radius).toBeGreaterThan(0);
    }

    builder.dispose();
  });

  it('10. achieves exact zero-leak GPU disposal accounting and idempotent dispose()', () => {
    const { map } = makeMockMap(64, 64, (x, y) =>
      x === 1 && y === 1
        ? makeCell({ kind: 'door', door: { open: false, locked: false, facing: 0, texId: 0 } })
        : makeCell({ kind: 'mine_floor' }),
    );
    const builder = new ChunkBuilder();
    builder.loadMap(map);
    builder.updateCenter(1, 1, 1);
    expect(builder.getLoadedChunkCount()).toBe(4);

    builder.dispose();
    builder.dispose(); // idempotent

    const stats = builder.getDisposalStats();
    expect(stats.activeChunkCount).toBe(0);
    expect(stats.activeGeometryCount).toBe(0);
    expect(stats.geometriesCreated).toBe(stats.geometriesDisposed);
    expect(stats.materialsCreated).toBe(stats.materialsDisposed);
  });
});

// ===========================================================================
// Suite 4: vga-material.ts (src/renderer/shaders/vga-material.ts)
// ===========================================================================

describe('Suite 4: vga-material.ts (WebGL2 GLSL ES 3.00)', () => {
  it('1. defines valid GLSL ES 3.00 shaders without #version duplication and with all required uniforms', () => {
    expect(VGA_VERTEX_SHADER).not.toContain('#version');
    expect(VGA_FRAGMENT_SHADER).not.toContain('#version');
    expect(VGA_VERTEX_SHADER).toContain('void main()');
    expect(VGA_FRAGMENT_SHADER).toContain('void main()');
    expect(VGA_FRAGMENT_SHADER).toContain('out vec4 fragColor;');

    for (const uniform of [
      'uMap',
      'uTime',
      'uShimmerMode',
      'uEnchantLevel',
      'uTorchPos',
      'uTorchColor',
      'uTorchIntensity',
      'uTorchRadius',
      'uFogColor',
      'uFogDensity',
      'uCrtEnabled',
      'uCrtStrength',
    ]) {
      expect(VGA_FRAGMENT_SHADER).toContain(uniform);
    }

    expect(CRT_OVERLAY_VERTEX_SHADER).toContain('void main()');
    expect(CRT_OVERLAY_FRAGMENT_SHADER).toContain('out vec4 fragColor;');
    expect(CRT_OVERLAY_FRAGMENT_SHADER).toContain('uCrtStrength');

    // Verify balanced curly braces
    const countChar = (src: string, ch: string): number => src.split(ch).length - 1;
    expect(countChar(VGA_VERTEX_SHADER, '{')).toBe(countChar(VGA_VERTEX_SHADER, '}'));
    expect(countChar(VGA_FRAGMENT_SHADER, '{')).toBe(countChar(VGA_FRAGMENT_SHADER, '}'));
  });

  it('2. creates water and portal shimmer materials with distinct mode indices and advancing uTime', () => {
    const waterMat = createVgaShimmerMaterial('water');
    const portalMat = createVgaShimmerMaterial('portal');

    expect(waterMat.glslVersion).toBe(THREE.GLSL3);
    expect(portalMat.glslVersion).toBe(THREE.GLSL3);
    expect(isVgaMaterial(waterMat)).toBe(true);
    expect(waterMat.uniforms.uShimmerMode.value).toBe(VGA_SHIMMER_MODE_INDEX.water);
    expect(portalMat.uniforms.uShimmerMode.value).toBe(VGA_SHIMMER_MODE_INDEX.portal);
    expect(waterMat.uniforms.uShimmerMode.value).not.toBe(portalMat.uniforms.uShimmerMode.value);

    updateVgaMaterialTime(waterMat, 2.75);
    expect(waterMat.uniforms.uTime.value).toBeCloseTo(2.75, 6);

    waterMat.dispose();
    portalMat.dispose();
  });

  it('3. scales +1..+5 enchanted gear shimmer monotonically and clamps out-of-range values', () => {
    const mat = createVgaMaterial({ enchantedLevel: 0 });
    expect(mat.uniforms.uShimmerMode.value).toBe(VGA_SHIMMER_MODE_INDEX.none);
    expect(mat.uniforms.uEnchantLevel.value).toBe(0);

    for (let lvl = 1; lvl <= 5; lvl++) {
      setVgaMaterialEnchantLevel(mat, lvl);
      expect(mat.uniforms.uShimmerMode.value).toBe(VGA_SHIMMER_MODE_INDEX.enchanted);
      expect(mat.uniforms.uEnchantLevel.value).toBe(lvl);
    }

    setVgaMaterialEnchantLevel(mat, 99);
    expect(mat.uniforms.uEnchantLevel.value).toBe(5);

    setVgaMaterialEnchantLevel(mat, -3);
    expect(mat.uniforms.uEnchantLevel.value).toBe(0);
    expect(mat.uniforms.uShimmerMode.value).toBe(VGA_SHIMMER_MODE_INDEX.none);

    mat.dispose();
  });

  it('4. updates torch falloff, fog, and full environment uniforms accurately', () => {
    const mat = createVgaMaterial();
    setVgaMaterialTorch(mat, { x: 4, y: 1.05, z: 7 }, 3.8, 0xff9933, 14.0);
    expect(mat.uniforms.uTorchPos.value.x).toBeCloseTo(4, 6);
    expect(mat.uniforms.uTorchPos.value.y).toBeCloseTo(1.05, 6);
    expect(mat.uniforms.uTorchPos.value.z).toBeCloseTo(7, 6);
    expect(mat.uniforms.uTorchIntensity.value).toBeCloseTo(3.8, 6);
    expect(mat.uniforms.uTorchRadius.value).toBeCloseTo(14.0, 6);
    expect(mat.uniforms.uTorchColor.value.getHex()).toBe(0xff9933);

    syncVgaMaterialEnvironment(mat, {
      time: 9.5,
      torchPos: { x: 1, y: 1, z: 1 },
      torchColor: 0xffaa55,
      torchIntensity: 0,
      torchRadius: 16,
      ambientColor: 0x1a1720,
      fogColor: 0x08070a,
      fogDensity: 0.145,
      crtEnabled: true,
    });
    expect(mat.uniforms.uTime.value).toBeCloseTo(9.5, 6);
    expect(mat.uniforms.uTorchIntensity.value).toBe(0);
    expect(mat.uniforms.uFogDensity.value).toBeCloseTo(0.145, 6);
    expect(mat.uniforms.uCrtEnabled.value).toBe(1.0);

    mat.dispose();
  });

  it('5. toggles CRT scanlines strictly via uniform without triggering shader recompilation', () => {
    const mat = createVgaMaterial({ crtEnabled: false });
    const initialVersion = mat.version;
    expect(mat.uniforms.uCrtEnabled.value).toBe(0);

    setVgaMaterialCrt(mat, true, 0.22);
    expect(mat.uniforms.uCrtEnabled.value).toBe(1);
    expect(mat.uniforms.uCrtStrength.value).toBeCloseTo(0.22, 6);
    expect(mat.version).toBe(initialVersion);

    setVgaMaterialCrt(mat, false);
    expect(mat.uniforms.uCrtEnabled.value).toBe(0);
    expect(mat.version).toBe(initialVersion);

    mat.dispose();
  });

  it('6. disposes VGA material and CRT overlay material cleanly', () => {
    const vga = createVgaMaterial();
    const crt = createCrtOverlayMaterial();
    expect(crt.glslVersion).toBe(THREE.GLSL3);
    expect(() => {
      vga.dispose();
      crt.dispose();
    }).not.toThrow();
  });
});

// ===========================================================================
// Suite 5: texture-atlas.ts (src/renderer/texture-atlas.ts)
// ===========================================================================

describe('Suite 5: texture-atlas.ts', () => {
  const assetsRoot = path.resolve(process.cwd(), 'public/assets');

  it('1. parses real M2 .frames.json descriptors with mixed-category filtering and valid flipY UV bounds', () => {
    const terrainDesc = JSON.parse(
      fs.readFileSync(path.join(assetsRoot, 'book1/vga/terrain-vga.frames.json'), 'utf8'),
    ) as AtlasFramesDescriptor;
    const customDesc = JSON.parse(
      fs.readFileSync(path.join(assetsRoot, 'book1/vga/custom-vga.frames.json'), 'utf8'),
    ) as AtlasFramesDescriptor;

    const provider = new AssetAtlasProvider();
    const terrainTex = new THREE.DataTexture(new Uint8Array(4), 1, 1, THREE.RGBAFormat);
    terrainTex.flipY = true;
    const customTex = new THREE.DataTexture(new Uint8Array(4), 1, 1, THREE.RGBAFormat);
    customTex.flipY = true;

    provider.registerLoadedAtlas('wall', terrainTex, terrainDesc, 'wall');
    provider.registerLoadedAtlas('floor', terrainTex, terrainDesc, 'floor');
    provider.registerLoadedAtlas('rail', customTex, customDesc, 'rail');
    provider.registerLoadedAtlas('vein', customTex, customDesc, 'vein');
    provider.registerLoadedAtlas('prop', customTex, customDesc, 'prop');

    expect(provider.getFrameCount('wall')).toBe(3);
    expect(provider.getFrameCount('floor')).toBe(5);
    expect(provider.getFrameCount('rail')).toBe(9);
    expect(provider.getFrameCount('vein')).toBe(9);
    expect(provider.getFrameCount('prop')).toBe(13);

    const nuoreUv = provider.getUvRect('vein', 'vein_nuore');
    expect(nuoreUv.pixelWidth).toBe(64);
    expect(nuoreUv.pixelHeight).toBe(64);
    expect(nuoreUv.u0).toBeGreaterThanOrEqual(0);
    expect(nuoreUv.u1).toBeLessThanOrEqual(1);
    expect(nuoreUv.u0).toBeLessThan(nuoreUv.u1);
    expect(nuoreUv.v0).toBeLessThan(nuoreUv.v1);

    provider.dispose();
  });

  it('2. resolves real Book 2 10-frame monster strips sequentially with distinct non-overlapping UVs', () => {
    const cat2Desc = JSON.parse(
      fs.readFileSync(path.join(assetsRoot, 'book2/atlases/cat2_monsters_narrow.frames.json'), 'utf8'),
    ) as AtlasFramesDescriptor;

    expect(resolveSequentialFrameId('book2_cat2_010', 6)).toBe('book2_cat2_016');
    expect(resolveSequentialFrameId('book2_cat2_010', 0)).toBe('book2_cat2_010');

    const provider = new AssetAtlasProvider();
    const tex = new THREE.DataTexture(new Uint8Array(4), 1, 1, THREE.RGBAFormat);
    tex.flipY = true;
    provider.registerLoadedAtlas('cat2_monsters_narrow', tex, cat2Desc, 'monster');

    const f0 = provider.getSpriteFrame('book2_cat2_010', 0);
    const f6 = provider.getSpriteFrame('book2_cat2_010', 6);
    const f6Alias = provider.getSpriteFrame('cat2_monsters_narrow:10', 6);

    expect(f0.aspectRatio).toBeCloseTo(140 / 155, 6);
    expect(f6.aspectRatio).toBeCloseTo(140 / 155, 6);
    expect(f6.uvRect).toEqual(f6Alias.uvRect);
    expect(f0.uvRect).not.toEqual(f6.uvRect);

    provider.dispose();
  });

  it('3. enforces NearestFilter, generateMipmaps = false, and SRGBColorSpace on all textures', () => {
    const fallback = new ProceduralFallbackTextureProvider();
    const tex = fallback.getAtlasTexture('wall');
    expect(tex.magFilter).toBe(THREE.NearestFilter);
    expect(tex.minFilter).toBe(THREE.NearestFilter);
    expect(tex.generateMipmaps).toBe(false);
    expect(tex.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(tex.wrapS).toBe(THREE.ClampToEdgeWrapping);
    expect(tex.wrapT).toBe(THREE.ClampToEdgeWrapping);

    // AssetAtlasProvider overrides LinearFilter on registration
    const customTex = new THREE.DataTexture(new Uint8Array(4), 1, 1, THREE.RGBAFormat);
    customTex.magFilter = THREE.LinearFilter;
    customTex.minFilter = THREE.LinearMipmapLinearFilter;
    customTex.generateMipmaps = true;

    const atlas = new AssetAtlasProvider();
    atlas.registerLoadedAtlas('wall', customTex, {
      atlasWidth: 64,
      atlasHeight: 64,
      count: 1,
      frames: [{ id: 'w0', x: 0, y: 0, w: 64, h: 64, category: 'wall' }],
    });
    expect(customTex.magFilter).toBe(THREE.NearestFilter);
    expect(customTex.minFilter).toBe(THREE.NearestFilter);
    expect(customTex.generateMipmaps).toBe(false);
    expect(customTex.colorSpace).toBe(THREE.SRGBColorSpace);

    fallback.dispose();
    atlas.dispose();
  });

  it('4. returns crisp deterministic procedural fallback for missing categories/IDs and wraps negative/OOB/NaN texIds', () => {
    const provider = new AssetAtlasProvider();
    const missingTex = provider.getAtlasTexture('nonexistent_category');
    expect(missingTex).toBeInstanceOf(THREE.DataTexture);
    expect(missingTex.magFilter).toBe(THREE.NearestFilter);

    for (const badId of [-5, 99999, Number.NaN]) {
      const uv = provider.getUvRect('wall', badId);
      expect(Number.isFinite(uv.u0)).toBe(true);
      expect(Number.isFinite(uv.v0)).toBe(true);
      expect(uv.u0).toBeLessThan(uv.u1);
      expect(uv.v0).toBeLessThan(uv.v1);
    }

    const sprite = provider.getSpriteFrame('totally_unknown_sprite', 3);
    expect(sprite.texture).toBeInstanceOf(THREE.DataTexture);
    expect(sprite.uvRect).toBeDefined();

    provider.dispose();
  });

  it('5. computes exact rational UV coordinates in computeAtlasUvRect for flipY true vs false', () => {
    // Top-left 64x64 frame inside 512x256 PNG
    const flipped = computeAtlasUvRect({ x: 0, y: 0, w: 64, h: 64 }, 512, 256, true, 0);
    expect(flipped.u0).toBeCloseTo(0, 6);
    expect(flipped.u1).toBeCloseTo(0.125, 6);
    expect(flipped.v1).toBeCloseTo(1.0, 6);
    expect(flipped.v0).toBeCloseTo(0.75, 6);

    const unflipped = computeAtlasUvRect({ x: 0, y: 0, w: 64, h: 64 }, 512, 256, false, 0);
    expect(unflipped.v0).toBeCloseTo(0.0, 6);
    expect(unflipped.v1).toBeCloseTo(0.25, 6);
  });

  it('6. deduplicates GPU disposal when one PNG texture backs multiple aliases', () => {
    const sharedTex = new THREE.DataTexture(new Uint8Array(4), 1, 1, THREE.RGBAFormat);
    const disposeSpy = vi.spyOn(sharedTex, 'dispose');
    const desc: AtlasFramesDescriptor = {
      atlasWidth: 64,
      atlasHeight: 64,
      count: 2,
      frames: [
        { id: 'w0', x: 0, y: 0, w: 32, h: 32, category: 'wall' },
        { id: 'f0', x: 32, y: 0, w: 32, h: 32, category: 'floor' },
      ],
    };

    const provider = new AssetAtlasProvider();
    provider.registerLoadedAtlas('wall', sharedTex, desc, 'wall');
    provider.registerLoadedAtlas('floor', sharedTex, desc, 'floor');
    expect(provider.getOwnedTextureCount()).toBe(1);

    provider.dispose();
    provider.dispose(); // idempotent
    expect(disposeSpy).toHaveBeenCalledTimes(1);
    expect(provider.isDisposed()).toBe(true);
  });
});

// ===========================================================================
// Suite 6: SceneManager (src/renderer/scene-manager.ts)
// ===========================================================================

describe('Suite 6: SceneManager', () => {
  it('1. computes Widescreen Full-Bleed and Classic 4:3 Framed viewport rects and updates camera aspect', () => {
    const mgr = new SceneManager();

    const wide = mgr.resize(1280, 720, 'widescreen');
    expect(wide).toEqual({ x: 0, y: 0, width: 1280, height: 720, aspect: 1280 / 720 });
    expect(mgr.getCamera().aspect).toBeCloseTo(16 / 9, 6);

    // Pillarboxed 16:9 -> 4:3 (960x720 centered at x=160)
    const classic = mgr.resize(1280, 720, 'classic43');
    expect(classic.x).toBe(160);
    expect(classic.y).toBe(0);
    expect(classic.width).toBe(960);
    expect(classic.height).toBe(720);
    expect(classic.aspect).toBeCloseTo(CLASSIC_43_ASPECT, 6);
    expect(mgr.getCamera().aspect).toBeCloseTo(4 / 3, 6);

    // Letterboxed portrait 600x900 -> 600x450 centered at y=225
    const portrait = computeViewportRect(600, 900, 'classic43');
    expect(portrait.x).toBe(0);
    expect(portrait.y).toBe(225);
    expect(portrait.width).toBe(600);
    expect(portrait.height).toBe(450);
    expect(portrait.aspect).toBeCloseTo(4 / 3, 6);

    mgr.dispose();
  });

  it('2. switches lighting profiles (outdoor, town, mine, dungeon) with matching skybox & FogExp2 density', () => {
    const skyTex = createVgaSkyboxTexture();
    expect(skyTex.magFilter).toBe(THREE.NearestFilter);
    expect(skyTex.minFilter).toBe(THREE.NearestFilter);
    expect(skyTex.generateMipmaps).toBe(false);
    expect(skyTex.colorSpace).toBe(THREE.SRGBColorSpace);
    skyTex.dispose();

    const mgr = new SceneManager();

    mgr.setLightingProfile('outdoor');
    expect(mgr.getSkyboxMesh().visible).toBe(true);
    expect(mgr.getScene().fog).toBeInstanceOf(THREE.FogExp2);
    expect((mgr.getScene().fog as THREE.FogExp2).density).toBeCloseTo(LIGHTING_PRESETS.outdoor.fogDensity, 6);

    mgr.setLightingProfile('town');
    expect(mgr.getSkyboxMesh().visible).toBe(true);
    expect((mgr.getScene().fog as THREE.FogExp2).density).toBeCloseTo(LIGHTING_PRESETS.town.fogDensity, 6);

    mgr.setLightingProfile('mine');
    expect(mgr.getSkyboxMesh().visible).toBe(false);
    expect((mgr.getScene().fog as THREE.FogExp2).density).toBeCloseTo(LIGHTING_PRESETS.mine.fogDensity, 6);

    mgr.setLightingProfile('dungeon');
    expect(mgr.getSkyboxMesh().visible).toBe(false);
    expect((mgr.getScene().fog as THREE.FogExp2).density).toBeCloseTo(LIGHTING_PRESETS.dungeon.fogDensity, 6);
    expect((mgr.getScene().fog as THREE.FogExp2).density).toBeGreaterThan(LIGHTING_PRESETS.outdoor.fogDensity * 10);

    mgr.dispose();
  });

  it('3. toggles warm flickering torch PointLight and flickers smoothly across update(dt)', () => {
    const mgr = new SceneManager();
    expect(mgr.isTorchEnabled()).toBe(false);
    expect(mgr.getTorchLight().intensity).toBe(0);

    mgr.setTorchEnabled(true, 4.0);
    expect(mgr.isTorchEnabled()).toBe(true);
    expect(mgr.getTorchLight().visible).toBe(true);

    const samples: number[] = [];
    for (let i = 0; i < 6; i++) {
      mgr.update(0.11);
      samples.push(mgr.getTorchLight().intensity);
    }
    const min = Math.min(...samples);
    const max = Math.max(...samples);
    expect(min).toBeGreaterThan(3.0);
    expect(max).toBeLessThan(5.0);
    expect(max - min).toBeGreaterThan(0.1);

    mgr.setTorchEnabled(false);
    expect(mgr.getTorchLight().intensity).toBe(0);
    expect(mgr.getTorchLight().visible).toBe(false);

    mgr.dispose();
  });

  it('4. spawns decaying colored spell PointLights and auto-removes + disposes on expiration', () => {
    const mgr = new SceneManager();
    const id = mgr.spawnSpellLight({ x: 6, y: 1.2, z: 9 }, 0x33ccff, 400, { intensity: 4.0 });
    expect(id).toMatch(/^spell_light_/);
    expect(mgr.getActiveSpellLightCount()).toBe(1);

    // Find spawned light in scene
    const spellLight = mgr
      .getScene()
      .children.find(
        (obj): obj is THREE.PointLight =>
          obj instanceof THREE.PointLight && obj !== mgr.getTorchLight(),
      );
    expect(spellLight).toBeDefined();
    expect(spellLight!.color.getHex()).toBe(0x33ccff);
    expect(spellLight!.position.x).toBeCloseTo(6, 6);
    const disposeSpy = vi.spyOn(spellLight!, 'dispose');

    // Halfway (200ms of 400ms): quadratic decay -> 4.0 * 0.5^2 = 1.0
    mgr.update(0.2);
    expect(mgr.getActiveSpellLightCount()).toBe(1);
    expect(spellLight!.intensity).toBeCloseTo(1.0, 4);

    // Expired (past 400ms): removed & disposed
    mgr.update(0.25);
    expect(mgr.getActiveSpellLightCount()).toBe(0);
    expect(mgr.getScene().children).not.toContain(spellLight);
    expect(disposeSpy).toHaveBeenCalledTimes(1);

    mgr.dispose();
  });

  it('5. toggles CRT scanlines and syncs registered VGA shader materials automatically', () => {
    const mgr = new SceneManager();
    const vgaMat = createVgaMaterial();
    mgr.registerVgaMaterial(vgaMat);

    expect(mgr.isCrtEnabled()).toBe(false);
    expect(vgaMat.uniforms.uCrtEnabled.value).toBe(0);

    mgr.setCrtEnabled(true);
    expect(mgr.isCrtEnabled()).toBe(true);
    expect(vgaMat.uniforms.uCrtEnabled.value).toBe(1);
    expect(mgr.getEnvironmentState().crtEnabled).toBe(true);

    mgr.setLightingProfile('mine');
    expect(vgaMat.uniforms.uFogDensity.value).toBeCloseTo(LIGHTING_PRESETS.mine.fogDensity, 6);

    mgr.unregisterVgaMaterial(vgaMat);
    vgaMat.dispose();
    mgr.dispose();
  });

  it('6. handles WebGL2 unavailability gracefully without crashing and disposes idempotently', () => {
    const mockCanvas: WebGL2CanvasLike = {
      width: 1280,
      height: 720,
      dataset: {},
      getContext: () => null,
    };

    expect(SceneManager.isWebGL2Supported(mockCanvas)).toBe(false);

    const mgr = new SceneManager();
    const mounted = mgr.mount(mockCanvas);
    expect(mounted).toBe(false);
    expect(mgr.isMounted()).toBe(false);
    expect(mgr.isWebGL2Available()).toBe(false);
    expect(mgr.getStatus()).toBe('unavailable');
    expect(mgr.getLastError()).toBeInstanceOf(WebGL2UnavailableError);
    expect(mockCanvas.dataset?.['webglReady']).toBe('false');

    // Explicit throwOnUnavailable throws WebGL2UnavailableError
    const mgrThrow = new SceneManager();
    expect(() => mgrThrow.mount(mockCanvas, { throwOnUnavailable: true })).toThrow(
      WebGL2UnavailableError,
    );

    // Render is safe no-op when unmounted
    expect(() => mgr.render()).not.toThrow();

    // Idempotent dispose
    mgr.spawnSpellLight({ x: 0, y: 1, z: 0 }, 0xff0000, 1000);
    expect(() => {
      mgr.dispose();
      mgr.dispose();
      mgrThrow.dispose();
    }).not.toThrow();
    expect(mgr.getStatus()).toBe('disposed');
    expect(mgr.getActiveSpellLightCount()).toBe(0);
  });
});

// ===========================================================================
// Suite 6: Iteration-2 regression tests for verification-wave defects
// ===========================================================================

describe('Suite 6: renderer verification regressions', () => {
  it('D1. markCellDirty on a chunk border also rebuilds the adjacent loaded chunk', () => {
    const mock = makeMockMap(64, 64, () => makeCell({ kind: 'mine_floor' }));
    const builder = new ChunkBuilder();
    builder.loadMap(mock.map);
    builder.updateCenter(31, 31, 1);
    expect(builder.getLoadedChunkCount()).toBe(4);

    const before = builder.getDisposalStats().chunksRebuilt;
    // x = 31 is the east edge of chunk 0 -> chunk (1,0) must also rebuild.
    expect(builder.markCellDirty(31, 10)).toBe(true);
    expect(builder.getDisposalStats().chunksRebuilt).toBe(before + 2);

    // Corner cell (31,31) touches chunk (1,0) and (0,1).
    const mid = builder.getDisposalStats().chunksRebuilt;
    expect(builder.markCellDirty(31, 31)).toBe(true);
    expect(builder.getDisposalStats().chunksRebuilt).toBe(mid + 3);

    // Interior cell rebuilds only its own chunk.
    const last = builder.getDisposalStats().chunksRebuilt;
    expect(builder.markCellDirty(10, 10)).toBe(true);
    expect(builder.getDisposalStats().chunksRebuilt).toBe(last + 1);
    builder.dispose();
  });

  it('D3. hasFrame respects the per-category filter', () => {
    const provider = new AssetAtlasProvider();
    const tex = new THREE.DataTexture(new Uint8Array(4 * 4 * 4), 4, 4);
    const desc: AtlasFramesDescriptor = {
      atlasWidth: 4,
      atlasHeight: 4,
      frames: [
        { id: 'w0', category: 'wall', x: 0, y: 0, w: 2, h: 2 },
        { id: 'f0', category: 'floor', x: 2, y: 0, w: 2, h: 2 },
      ],
    } as unknown as AtlasFramesDescriptor;
    provider.registerLoadedAtlas('wall', tex, desc, 'wall');
    provider.registerLoadedAtlas('floor', tex, desc, 'floor');
    expect(provider.hasFrame('wall', 'w0')).toBe(true);
    expect(provider.hasFrame('wall', 'f0')).toBe(false);
    expect(provider.hasFrame('floor', 'f0')).toBe(true);
    expect(provider.hasFrame('floor', 'w0')).toBe(false);
    provider.dispose();
  });

  it('BillboardSystem updates mesh.scale when scale/height/aspectRatio change in place', () => {
    const sys = new BillboardSystem();
    sys.syncEntities([{ id: 'm', kind: 'monster', gridX: 1, gridY: 1, spriteId: 'x', height: 2, aspectRatio: 0.5 }]);
    const mesh = sys.getEntityMesh('m') as THREE.Mesh;
    expect(mesh.scale.y).toBeCloseTo(2, 6);
    expect(mesh.scale.x).toBeCloseTo(1, 6);
    sys.syncEntities([{ id: 'm', kind: 'monster', gridX: 1, gridY: 1, spriteId: 'x', height: 2, scale: 2, aspectRatio: 1.25 }]);
    expect(mesh.scale.y).toBeCloseTo(4, 6);
    expect(mesh.scale.x).toBeCloseTo(5, 6);
    sys.dispose();
  });

  it('BillboardSystem.spawnProjectile and SceneManager.spawnSpellLight are no-ops after dispose()', () => {
    const sys = new BillboardSystem();
    sys.dispose();
    expect(sys.spawnProjectile({ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, 'f', 0xffffff, 5)).toBe('');
    expect(sys.getActiveProjectileCount()).toBe(0);
    expect(sys.getGroup().children.length).toBe(0);

    const sm = new SceneManager();
    const childrenBefore = sm.getScene().children.length;
    sm.dispose();
    const childrenAfterDispose = sm.getScene().children.length;
    expect(sm.spawnSpellLight({ x: 0, y: 0, z: 0 }, 0xff0000, 500)).toBe('');
    expect(sm.getActiveSpellLightCount()).toBe(0);
    expect(sm.getScene().children.length).toBeLessThanOrEqual(Math.max(childrenBefore, childrenAfterDispose));
  });

  it('GridCameraRig.setRailMode(false) mid-tween zeroes roll immediately', () => {
    const rig = new GridCameraRig({ x: 0, y: 0, facing: 1 });
    rig.setRailMode(true);
    rig.setGridPose(1, 0, 1);
    rig.update(0.05);
    expect(rig.isTweening()).toBe(true);
    expect(Math.abs(rig.getCameraEuler().rollRad)).toBeGreaterThan(0);
    rig.setRailMode(false);
    expect(rig.getCameraEuler().rollRad).toBe(0);
  });

  it('SceneManager.mount handles a WebGLRenderer constructor throw gracefully', () => {
    const sm = new SceneManager();
    // A fake context object passes getContext() but makes THREE.WebGLRenderer throw.
    const fakeCtx = {} as unknown as WebGL2RenderingContext;
    const canvas: WebGL2CanvasLike = {
      width: 320,
      height: 200,
      dataset: {},
      getContext: () => fakeCtx,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    };
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(sm.mount(canvas)).toBe(false);
    expect(sm.getStatus()).toBe('unavailable');
    expect(sm.getLastError()).toBeInstanceOf(WebGL2UnavailableError);
    expect(canvas.dataset?.['webglReady']).toBe('false');
    errSpy.mockRestore();
    sm.dispose();
  });
});
