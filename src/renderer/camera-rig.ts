/**
 * First-Person GridCameraRig: cardinal grid stepping & 90-degree turns (N=0, E=1, S=2, W=3),
 * 150ms cubic-out tweening with horse (1.6x) and minecart (2.0x) speed multipliers,
 * subtle head-bob & rail banking roll, prefers-reduced-motion suppression,
 * "Classic 90s Step" 0ms instant snap toggle, and hold-RMB/right-stick freelook
 * clamped to ±65 deg yaw / ±35 deg pitch with smooth exponential spring-back (Subtask #13).
 */

import * as THREE from 'three';
import {
  FACING_VECTORS,
  type Facing,
  type GridPose,
  type Vec3Like,
} from '../engine/types';
import { CELL_SIZE, EYE_HEIGHT, WALL_HEIGHT, gridCellToWorld } from './coords';

export { CELL_SIZE, EYE_HEIGHT, WALL_HEIGHT, gridCellToWorld };

export const BASE_TWEEN_DURATION_SEC = 0.15 as const; // 150ms cubic-out
export const HORSE_SPEED_MULTIPLIER = 1.6 as const;
export const MINECART_SPEED_MULTIPLIER = 2.0 as const;

export const FREELOOK_MAX_YAW_DEG = 65 as const;
export const FREELOOK_MAX_PITCH_DEG = 35 as const;
export const FREELOOK_MAX_YAW_RAD = (FREELOOK_MAX_YAW_DEG * Math.PI) / 180;
export const FREELOOK_MAX_PITCH_RAD = (FREELOOK_MAX_PITCH_DEG * Math.PI) / 180;
export const FREELOOK_SPRING_RATE = 14.0 as const;
export const FREELOOK_SNAP_EPSILON = 1e-4 as const;

export const HEAD_BOB_AMPLITUDE = 0.045 as const;
export const RAIL_ROLL_MAX_RAD = 0.035 as const;

export interface FreelookOffsets {
  readonly active: boolean;
  readonly yawRad: number;
  readonly pitchRad: number;
  readonly yawDeg: number;
  readonly pitchDeg: number;
}

export interface CameraEulerSnapshot {
  readonly yawRad: number;
  readonly pitchRad: number;
  readonly rollRad: number;
  readonly order: 'YXZ';
}

export interface GridCameraRigOptions {
  cellSize?: number;
  eyeHeight?: number;
  baseTweenDurationSec?: number;
  classicStep?: boolean;
  headBobEnabled?: boolean;
  reducedMotion?: boolean;
  speedMultiplier?: number;
  railMode?: boolean;
}

/**
 * Returns the canonical Y-up yaw angle in radians for a cardinal facing (0=N, 1=E, 2=S, 3=W).
 */
export function facingToYaw(facing: Facing): number {
  return FACING_VECTORS[facing].yawRad;
}

/**
 * Normalizes any finite angle in radians into `(-PI, PI]`, converting `-0` to `0`.
 */
export function normalizeAngleRad(rad: number): number {
  if (!Number.isFinite(rad)) {
    return 0;
  }
  const twoPi = Math.PI * 2;
  let wrapped = ((rad + Math.PI) % twoPi + twoPi) % twoPi - Math.PI;
  if (wrapped <= -Math.PI) {
    wrapped += twoPi;
  }
  return wrapped === 0 ? 0 : wrapped;
}

/**
 * Computes the shortest signed angular delta from `fromRad` to `toRad` in `(-PI, PI]`.
 */
export function shortestAngleDelta(fromRad: number, toRad: number): number {
  if (!Number.isFinite(fromRad) || !Number.isFinite(toRad)) {
    return 0;
  }
  let delta = (toRad - fromRad) % (Math.PI * 2);
  if (delta > Math.PI) {
    delta -= Math.PI * 2;
  }
  if (delta <= -Math.PI) {
    delta += Math.PI * 2;
  }
  return delta === 0 ? 0 : delta;
}

/**
 * Standard cubic-out easing curve: `1 - (1 - t)^3`, clamped to `[0, 1]`.
 */
export function cubicOut(t: number): number {
  if (!Number.isFinite(t)) {
    return 0;
  }
  const c = Math.max(0, Math.min(1, t));
  const inv = 1 - c;
  return 1 - inv * inv * inv;
}

function clampRange(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export class GridCameraRig {
  private readonly cellSize: number;
  private readonly eyeHeight: number;
  private readonly baseTweenDurationSec: number;

  private pose: GridPose;
  private classicStep: boolean;
  private headBobEnabled: boolean;
  private reducedMotion: boolean;
  private speedMultiplier: number;
  private railMode: boolean;

  private worldX: number;
  private worldZ: number;
  private currentYawRad: number;

  private startX: number;
  private startZ: number;
  private startYawRad: number;
  private targetX: number;
  private targetZ: number;
  private targetYawRad: number;

  private tweening = false;
  private tweenElapsed = 0;
  private tweenDuration = 0;
  private hasTranslation = false;
  private turnDeltaYaw = 0;
  private stepParity: 1 | -1 = 1;

  private bobOffsetY = 0;
  private rollRad = 0;

  private freelookActive = false;
  private freelookYawRad = 0;
  private freelookPitchRad = 0;

  private attachedCamera: THREE.Camera | null = null;

  constructor(initialPose: GridPose = { x: 0, y: 0, facing: 0 }, options: GridCameraRigOptions = {}) {
    this.cellSize =
      options.cellSize !== undefined && Number.isFinite(options.cellSize) && options.cellSize > 0
        ? options.cellSize
        : CELL_SIZE;
    this.eyeHeight =
      options.eyeHeight !== undefined && Number.isFinite(options.eyeHeight)
        ? options.eyeHeight
        : EYE_HEIGHT;
    this.baseTweenDurationSec =
      options.baseTweenDurationSec !== undefined &&
      Number.isFinite(options.baseTweenDurationSec) &&
      options.baseTweenDurationSec > 0
        ? options.baseTweenDurationSec
        : BASE_TWEEN_DURATION_SEC;

    this.classicStep = options.classicStep ?? false;
    this.headBobEnabled = options.headBobEnabled ?? true;
    this.reducedMotion = options.reducedMotion ?? false;
    this.speedMultiplier =
      options.speedMultiplier !== undefined &&
      Number.isFinite(options.speedMultiplier) &&
      options.speedMultiplier > 0
        ? options.speedMultiplier
        : 1.0;
    this.railMode = options.railMode ?? false;

    const initX = Number.isFinite(initialPose.x) ? initialPose.x : 0;
    const initY = Number.isFinite(initialPose.y) ? initialPose.y : 0;
    this.pose = { x: initX, y: initY, facing: initialPose.facing };

    const initWorld = gridCellToWorld(initX, initY, this.eyeHeight, this.cellSize);
    const initYaw = facingToYaw(this.pose.facing);

    this.worldX = initWorld.x;
    this.worldZ = initWorld.z;
    this.currentYawRad = initYaw;

    this.startX = initWorld.x;
    this.startZ = initWorld.z;
    this.startYawRad = initYaw;
    this.targetX = initWorld.x;
    this.targetZ = initWorld.z;
    this.targetYawRad = initYaw;
  }

  /**
   * Attaches (or detaches) a Three.js camera; immediately syncs pose when non-null.
   */
  attachCamera(camera: THREE.Camera | null): void {
    this.attachedCamera = camera;
    if (camera) {
      this.applyToCamera(camera);
    }
  }

  /**
   * Moves or rotates the camera rig to logical grid pose `(x, y, facing)`.
   * Snaps instantly in 0ms when `instant === true` or `classicStep === true`;
   * otherwise runs a cubic-out tween from the current live interpolated pose.
   */
  setGridPose(x: number, y: number, facing: Facing, instant = false): void {
    const safeX = Number.isFinite(x) ? x : this.pose.x;
    const safeY = Number.isFinite(y) ? y : this.pose.y;

    const targetWorld = gridCellToWorld(safeX, safeY, this.eyeHeight, this.cellSize);
    const canonicalTargetYaw = facingToYaw(facing);

    // No-op guard: already resting at the exact target pose
    if (
      !this.tweening &&
      safeX === this.pose.x &&
      safeY === this.pose.y &&
      facing === this.pose.facing &&
      Math.abs(this.worldX - targetWorld.x) < 1e-6 &&
      Math.abs(this.worldZ - targetWorld.z) < 1e-6
    ) {
      return;
    }

    this.pose = { x: safeX, y: safeY, facing };

    if (instant || this.classicStep) {
      this.worldX = targetWorld.x;
      this.worldZ = targetWorld.z;
      this.currentYawRad = canonicalTargetYaw;
      this.startX = targetWorld.x;
      this.startZ = targetWorld.z;
      this.startYawRad = canonicalTargetYaw;
      this.targetX = targetWorld.x;
      this.targetZ = targetWorld.z;
      this.targetYawRad = canonicalTargetYaw;
      this.tweening = false;
      this.tweenElapsed = 0;
      this.tweenDuration = 0;
      this.hasTranslation = false;
      this.turnDeltaYaw = 0;
      this.bobOffsetY = 0;
      this.rollRad = 0;
      if (this.attachedCamera) {
        this.applyToCamera(this.attachedCamera);
      }
      return;
    }

    const deltaYaw = shortestAngleDelta(this.currentYawRad, canonicalTargetYaw);
    this.startX = this.worldX;
    this.startZ = this.worldZ;
    this.startYawRad = this.currentYawRad;
    this.targetX = targetWorld.x;
    this.targetZ = targetWorld.z;
    this.targetYawRad = this.currentYawRad + deltaYaw;

    this.hasTranslation =
      Math.hypot(this.targetX - this.startX, this.targetZ - this.startZ) > 1e-4;
    this.turnDeltaYaw = deltaYaw;
    if (this.hasTranslation) {
      this.stepParity = this.stepParity === 1 ? -1 : 1;
    }

    this.tweenDuration = this.baseTweenDurationSec / this.speedMultiplier;
    this.tweenElapsed = 0;
    this.tweening = true;
  }

  /**
   * Toggles `"Classic 90s Step"` 0ms instant snap mode.
   */
  setClassicStep(enabled: boolean): void {
    this.classicStep = enabled;
    if (enabled && this.tweening) {
      this.snapToTargetPose();
    }
  }

  /**
   * Sets movement/turn speed multiplier (1.0 foot, 1.6 horse, 2.0 minecart).
   */
  setSpeedMultiplier(mult: number): void {
    this.speedMultiplier = Number.isFinite(mult) && mult > 0 ? mult : 1.0;
  }

  /**
   * Toggles minecart rail mode (enables subtle banking roll and softens footstep bob).
   */
  setRailMode(onRail: boolean): void {
    this.railMode = onRail;
    if (!onRail) {
      this.rollRad = 0;
      if (this.attachedCamera) {
        this.applyToCamera(this.attachedCamera);
      }
    }
  }

  /**
   * Sets user head-bob preference (`settings.headBob`).
   */
  setHeadBobEnabled(enabled: boolean): void {
    this.headBobEnabled = enabled;
    if (!enabled) {
      this.bobOffsetY = 0;
      if (this.attachedCamera) {
        this.applyToCamera(this.attachedCamera);
      }
    }
  }

  /**
   * Sets OS `prefers-reduced-motion` override (suppresses head-bob and rail roll).
   */
  setReducedMotion(enabled: boolean): void {
    this.reducedMotion = enabled;
    if (enabled) {
      this.bobOffsetY = 0;
      this.rollRad = 0;
      if (this.attachedCamera) {
        this.applyToCamera(this.attachedCamera);
      }
    }
  }

  /**
   * Updates hold-RMB / right-stick freelook state. Clamps yaw to ±65 deg and pitch to ±35 deg.
   * Releasing (`active = false`) lets `update(dt)` spring back smoothly to `(0, 0)`.
   */
  setFreelook(active: boolean, deltaYawRad = 0, deltaPitchRad = 0): void {
    this.freelookActive = active;
    if (active) {
      const dy = Number.isFinite(deltaYawRad) ? deltaYawRad : 0;
      const dp = Number.isFinite(deltaPitchRad) ? deltaPitchRad : 0;
      this.freelookYawRad = clampRange(
        this.freelookYawRad + dy,
        -FREELOOK_MAX_YAW_RAD,
        FREELOOK_MAX_YAW_RAD,
      );
      this.freelookPitchRad = clampRange(
        this.freelookPitchRad + dp,
        -FREELOOK_MAX_PITCH_RAD,
        FREELOOK_MAX_PITCH_RAD,
      );
    }
    if (this.attachedCamera) {
      this.applyToCamera(this.attachedCamera);
    }
  }

  /**
   * Immediately zeroes freelook angles and deactivates freelook (useful on teleports).
   */
  resetFreelook(): void {
    this.freelookActive = false;
    this.freelookYawRad = 0;
    this.freelookPitchRad = 0;
    if (this.attachedCamera) {
      this.applyToCamera(this.attachedCamera);
    }
  }

  /**
   * Advances pose tween, head-bob, rail banking roll, and freelook spring-back by `dt` seconds.
   */
  update(dt: number): void {
    const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;

    if (this.tweening && safeDt > 0) {
      this.tweenElapsed += safeDt;
      if (this.tweenElapsed >= this.tweenDuration) {
        this.snapToTargetPose();
      } else {
        const t = this.tweenElapsed / this.tweenDuration;
        const eased = cubicOut(t);
        this.worldX = this.startX + (this.targetX - this.startX) * eased;
        this.worldZ = this.startZ + (this.targetZ - this.startZ) * eased;
        this.currentYawRad = this.startYawRad + (this.targetYawRad - this.startYawRad) * eased;

        if (this.reducedMotion || this.classicStep) {
          this.bobOffsetY = 0;
          this.rollRad = 0;
        } else if (this.railMode) {
          if (Math.abs(this.turnDeltaYaw) > 1e-4) {
            this.rollRad =
              -Math.sign(this.turnDeltaYaw) * Math.sin(t * Math.PI) * RAIL_ROLL_MAX_RAD;
          } else if (this.hasTranslation) {
            this.rollRad =
              this.stepParity * Math.sin(t * Math.PI) * (RAIL_ROLL_MAX_RAD * 0.45);
          } else {
            this.rollRad = 0;
          }
          this.bobOffsetY =
            this.headBobEnabled && this.hasTranslation
              ? Math.sin(t * Math.PI * 2) * (HEAD_BOB_AMPLITUDE * 0.25)
              : 0;
        } else {
          this.rollRad = 0;
          this.bobOffsetY =
            this.headBobEnabled && this.hasTranslation
              ? Math.sin(t * Math.PI) * HEAD_BOB_AMPLITUDE
              : 0;
        }
      }
    }

    // Exponential freelook spring-back when released
    if (!this.freelookActive && safeDt > 0) {
      if (this.freelookYawRad !== 0 || this.freelookPitchRad !== 0) {
        const decay = Math.exp(-FREELOOK_SPRING_RATE * safeDt);
        this.freelookYawRad *= decay;
        this.freelookPitchRad *= decay;
        if (Math.abs(this.freelookYawRad) < FREELOOK_SNAP_EPSILON) {
          this.freelookYawRad = 0;
        }
        if (Math.abs(this.freelookPitchRad) < FREELOOK_SNAP_EPSILON) {
          this.freelookPitchRad = 0;
        }
      }
    }

    if (this.attachedCamera) {
      this.applyToCamera(this.attachedCamera);
    }
  }

  /**
   * Writes current position and `'YXZ'` Euler orientation onto a Three.js camera.
   */
  applyToCamera(camera: THREE.Camera): void {
    camera.position.set(this.worldX, this.eyeHeight + this.bobOffsetY, this.worldZ);
    camera.rotation.order = 'YXZ';
    camera.rotation.set(
      this.freelookPitchRad,
      this.currentYawRad + this.freelookYawRad,
      this.rollRad,
      'YXZ',
    );
  }

  getPose(): GridPose {
    return { x: this.pose.x, y: this.pose.y, facing: this.pose.facing };
  }

  getWorldPosition(): Vec3Like {
    return {
      x: this.worldX,
      y: this.eyeHeight + this.bobOffsetY,
      z: this.worldZ,
    };
  }

  isTweening(): boolean {
    return this.tweening;
  }

  getFreelookOffsets(): FreelookOffsets {
    return {
      active: this.freelookActive,
      yawRad: this.freelookYawRad,
      pitchRad: this.freelookPitchRad,
      yawDeg: (this.freelookYawRad * 180) / Math.PI,
      pitchDeg: (this.freelookPitchRad * 180) / Math.PI,
    };
  }

  getCameraEuler(): CameraEulerSnapshot {
    return {
      yawRad: this.currentYawRad + this.freelookYawRad,
      pitchRad: this.freelookPitchRad,
      rollRad: this.rollRad,
      order: 'YXZ',
    };
  }

  isClassicStep(): boolean {
    return this.classicStep;
  }

  isRailMode(): boolean {
    return this.railMode;
  }

  isReducedMotion(): boolean {
    return this.reducedMotion;
  }

  isHeadBobEnabled(): boolean {
    return this.headBobEnabled;
  }

  isHeadBobEffective(): boolean {
    return this.headBobEnabled && !this.reducedMotion && !this.classicStep;
  }

  getSpeedMultiplier(): number {
    return this.speedMultiplier;
  }

  getEffectiveTweenDurationSec(): number {
    return this.classicStep ? 0 : this.baseTweenDurationSec / this.speedMultiplier;
  }

  private snapToTargetPose(): void {
    const canonicalYaw = facingToYaw(this.pose.facing);
    this.worldX = this.targetX;
    this.worldZ = this.targetZ;
    this.currentYawRad = canonicalYaw;
    this.startX = this.targetX;
    this.startZ = this.targetZ;
    this.startYawRad = canonicalYaw;
    this.targetYawRad = canonicalYaw;
    this.tweening = false;
    this.tweenElapsed = 0;
    this.tweenDuration = 0;
    this.hasTranslation = false;
    this.turnDeltaYaw = 0;
    this.bobOffsetY = 0;
    this.rollRad = 0;
    if (this.attachedCamera) {
      this.applyToCamera(this.attachedCamera);
    }
  }
}
