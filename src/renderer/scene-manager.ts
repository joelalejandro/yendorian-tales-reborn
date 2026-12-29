/**
 * WebGL2 SceneManager: renderer lifecycle, Widescreen/4:3 framing, VGA skybox,
 * outdoor/town/mine/dungeon lighting & FogExp2, flickering torch, dynamic spell
 * PointLights, and full-viewport CRT scanline overlay (Subtask #10).
 */

import * as THREE from 'three';
import type { LightingProfile, Vec3Like, ViewportMode } from '../engine/types';
import {
  createCrtOverlayMaterial,
  DEFAULT_CRT_STRENGTH,
  setVgaMaterialCrt,
  syncVgaMaterialEnvironment,
  type VgaEnvironmentState,
} from './shaders/vga-material';

export const CLASSIC_43_ASPECT = 4 / 3;
export const DEFAULT_CAMERA_FOV = 65 as const;
export const DEFAULT_CAMERA_NEAR = 0.1 as const;
export const DEFAULT_CAMERA_FAR = 140 as const;

export const DEFAULT_TORCH_INTENSITY = 4.2 as const;
export const DEFAULT_TORCH_COLOR = 0xffa448 as const;
export const DEFAULT_TORCH_DISTANCE = 16.0 as const;
export const DEFAULT_MAX_DT_SEC = 5.0 as const;

export interface ViewportRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly aspect: number;
}

export interface LightingPreset {
  readonly backgroundHex: number;
  readonly fogHex: number;
  readonly fogDensity: number;
  readonly skyboxVisible: boolean;
  readonly skyboxTintHex: number;
  readonly hemiSkyHex: number;
  readonly hemiGroundHex: number;
  readonly hemiIntensity: number;
  readonly sunHex: number;
  readonly sunIntensity: number;
  readonly ambientHex: number;
  readonly ambientIntensity: number;
  readonly shaderAmbientHex: number;
}

export const LIGHTING_PRESETS: Readonly<Record<LightingProfile, LightingPreset>> = Object.freeze({
  outdoor: Object.freeze({
    backgroundHex: 0x49aaff,
    fogHex: 0x9ecfff,
    fogDensity: 0.008,
    skyboxVisible: true,
    skyboxTintHex: 0xffffff,
    hemiSkyHex: 0x8ac6ff,
    hemiGroundHex: 0x4e6640,
    hemiIntensity: 0.95,
    sunHex: 0xfff4d6,
    sunIntensity: 1.05,
    ambientHex: 0xd8e8ff,
    ambientIntensity: 0.55,
    shaderAmbientHex: 0xdde8f2,
  }),
  town: Object.freeze({
    backgroundHex: 0x7aa4c8,
    fogHex: 0x8899aa,
    fogDensity: 0.012,
    skyboxVisible: true,
    skyboxTintHex: 0xd8c4b0,
    hemiSkyHex: 0xffe4b8,
    hemiGroundHex: 0x68543e,
    hemiIntensity: 0.85,
    sunHex: 0xffdda8,
    sunIntensity: 0.75,
    ambientHex: 0xffe2be,
    ambientIntensity: 0.6,
    shaderAmbientHex: 0xd8c8b0,
  }),
  mine: Object.freeze({
    backgroundHex: 0x0a090d,
    fogHex: 0x0a090d,
    fogDensity: 0.095,
    skyboxVisible: false,
    skyboxTintHex: 0x181620,
    hemiSkyHex: 0x88809e,
    hemiGroundHex: 0x363042,
    hemiIntensity: 0.58,
    sunHex: 0x7c6e5c,
    sunIntensity: 0.26,
    ambientHex: 0x8a829c,
    ambientIntensity: 0.72,
    shaderAmbientHex: 0x4a4458,
  }),
  dungeon: Object.freeze({
    backgroundHex: 0x05070e,
    fogHex: 0x05070e,
    fogDensity: 0.165,
    skyboxVisible: false,
    skyboxTintHex: 0x111111,
    hemiSkyHex: 0x162034,
    hemiGroundHex: 0x080a12,
    hemiIntensity: 0.14,
    sunHex: 0x223048,
    sunIntensity: 0.06,
    ambientHex: 0x121828,
    ambientIntensity: 0.14,
    shaderAmbientHex: 0x141b2a,
  }),
});

export class WebGL2UnavailableError extends Error {
  readonly code = 'WEBGL2_UNAVAILABLE' as const;

  constructor(message = 'WebGL2 rendering context is unavailable on this device or browser.') {
    super(message);
    this.name = 'WebGL2UnavailableError';
  }
}

export type SceneManagerStatus = 'idle' | 'ready' | 'unavailable' | 'context-lost' | 'disposed';

export interface WebGL2CanvasLike {
  width?: number;
  height?: number;
  dataset?: Record<string, string | undefined>;
  getContext(
    contextId: 'webgl2',
    options?: WebGLContextAttributes,
  ): WebGL2RenderingContext | null;
  addEventListener?: (type: string, listener: EventListenerOrEventListenerObject) => void;
  removeEventListener?: (type: string, listener: EventListenerOrEventListenerObject) => void;
}

export interface SceneManagerOptions {
  fov?: number;
  near?: number;
  far?: number;
  initialProfile?: LightingProfile;
  maxDeltaSec?: number;
  maxPixelRatio?: number;
}

export interface MountOptions {
  /** If true, throws WebGL2UnavailableError when getContext('webgl2') returns null (default: false). */
  throwOnUnavailable?: boolean;
  /** Initial viewport mode applied on mount. */
  viewportMode?: ViewportMode;
}

export interface SpellLightOptions {
  intensity?: number;
  distance?: number;
}

/**
 * Computes pixel viewport rect & camera aspect ratio for Widescreen Full-Bleed or Classic 4:3 Framed mode.
 */
export function computeViewportRect(
  canvasWidth: number,
  canvasHeight: number,
  mode: ViewportMode,
): ViewportRect {
  const w = Math.max(1, Math.floor(Number.isFinite(canvasWidth) ? canvasWidth : 1));
  const h = Math.max(1, Math.floor(Number.isFinite(canvasHeight) ? canvasHeight : 1));

  if (mode === 'widescreen') {
    return { x: 0, y: 0, width: w, height: h, aspect: w / h };
  }

  const currentAspect = w / h;
  if (currentAspect > CLASSIC_43_ASPECT) {
    // Pillarboxed on widescreen (e.g. 1280x720 -> x=160, y=0, 960x720)
    const targetW = Math.max(1, Math.round(h * CLASSIC_43_ASPECT));
    return {
      x: Math.floor((w - targetW) / 2),
      y: 0,
      width: targetW,
      height: h,
      aspect: CLASSIC_43_ASPECT,
    };
  }
  if (currentAspect < CLASSIC_43_ASPECT) {
    // Letterboxed on portrait (e.g. 600x900 -> x=0, y=225, 600x450)
    const targetH = Math.max(1, Math.round(w / CLASSIC_43_ASPECT));
    return {
      x: 0,
      y: Math.floor((h - targetH) / 2),
      width: w,
      height: targetH,
      aspect: CLASSIC_43_ASPECT,
    };
  }
  return { x: 0, y: 0, width: w, height: h, aspect: CLASSIC_43_ASPECT };
}

/**
 * Deterministic multi-frequency torch flicker multiplier in ~[0.865, 1.135].
 */
export function computeTorchFlickerFactor(elapsedSec: number): number {
  const t = Number.isFinite(elapsedSec) ? elapsedSec : 0;
  const wave =
    Math.sin(t * 7.3) * 0.065 +
    Math.sin(t * 17.9 + 1.3) * 0.045 +
    Math.sin(t * 31.7 + 2.7) * 0.025;
  return 1.0 + wave;
}

const BAYER_4X4: readonly (readonly number[])[] = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
];

function lerpRgb(
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  t: number,
): readonly [number, number, number] {
  const c = Math.max(0, Math.min(1, t));
  return [
    Math.round(a[0] + (b[0] - a[0]) * c),
    Math.round(a[1] + (b[1] - a[1]) * c),
    Math.round(a[2] + (b[2] - a[2]) * c),
  ];
}

/**
 * Synthesizes a deterministic 64x64 pixel-art VGA skybox DataTexture using verified
 * daylight sky RGB stops from `public/assets/common/vga/vga-palette.json`.
 */
export function createVgaSkyboxTexture(): THREE.DataTexture {
  const width = 64;
  const height = 64;
  const data = new Uint8Array(width * height * 4);

  const zenithStart: readonly [number, number, number] = [16, 138, 255];
  const zenithEnd: readonly [number, number, number] = [49, 158, 255];
  const midStart: readonly [number, number, number] = [73, 170, 255];
  const midEnd: readonly [number, number, number] = [138, 198, 255];
  const horizonStart: readonly [number, number, number] = [178, 219, 255];
  const horizonEnd: readonly [number, number, number] = [239, 247, 255];
  const mistStart: readonly [number, number, number] = [154, 186, 154];
  const earthEnd: readonly [number, number, number] = [68, 84, 58];
  const cloudWhite: readonly [number, number, number] = [243, 249, 255];

  for (let row = 0; row < height; row++) {
    let baseColor: readonly [number, number, number];
    if (row <= 10) {
      baseColor = lerpRgb(zenithStart, zenithEnd, row / 10);
    } else if (row <= 22) {
      baseColor = lerpRgb(midStart, midEnd, (row - 11) / 11);
    } else if (row <= 31) {
      baseColor = lerpRgb(horizonStart, horizonEnd, (row - 23) / 8);
    } else {
      baseColor = lerpRgb(mistStart, earthEnd, (row - 32) / 31);
    }

    for (let col = 0; col < width; col++) {
      let rgb = baseColor;

      // Asymmetric 360-degree Bayer-dithered clouds + directional VGA horizon landmarks
      const angle = (col / width) * Math.PI * 2.0;
      if (row >= 14 && row <= 29) {
        const wave =
          Math.sin(angle * 1.0 + 0.4) * 0.45 +
          Math.cos(angle * 3.0 + row * 0.32) * 0.35 +
          Math.sin(angle * 5.0 - row * 0.18) * 0.2;
        const bandWeight = 1.0 - Math.abs(row - 21) / 8.5;
        const density = (wave * 0.5 + 0.5) * Math.max(0, bandWeight);
        const bayerRow = BAYER_4X4[row & 3];
        const threshold = ((bayerRow?.[col & 3] ?? 0) + 0.5) / 16.0;
        if (density > 0.44 && density > threshold) {
          rgb = lerpRgb(baseColor, cloudWhite, 0.78);
        }
      }

      // Warm VGA sun disc & golden halo in the eastern quadrant (col ~16)
      const sunDist = Math.hypot(col - 16, (row - 19) * 1.15);
      if (sunDist < 3.4) {
        rgb = [255, 246, 178];
      } else if (sunDist < 7.5 && row <= 31) {
        rgb = lerpRgb(rgb, [255, 220, 130], (1 - sunDist / 7.5) * 0.55);
      }

      // Distant mountain range silhouette along northern/western horizon (cols 28..58)
      if (row >= 24 && row <= 32 && col >= 26 && col <= 60) {
        const ridgeHeight =
          28.5 -
          Math.sin(((col - 26) / 34) * Math.PI) * 5.2 -
          Math.cos(col * 0.48) * 1.6;
        if (row >= ridgeHeight) {
          const mountainRgb: readonly [number, number, number] =
            col < 44 ? [66, 86, 128] : [92, 74, 114];
          rgb = lerpRgb(mountainRgb, baseColor, 0.22);
        }
      }

      const offset = (row * width + col) * 4;
      data[offset] = rgb[0];
      data[offset + 1] = rgb[1];
      data[offset + 2] = rgb[2];
      data[offset + 3] = 255;
    }
  }

  const texture = new THREE.DataTexture(
    data,
    width,
    height,
    THREE.RGBAFormat,
    THREE.UnsignedByteType,
  );
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.flipY = true;
  texture.needsUpdate = true;
  return texture;
}

interface ActiveSpellLight {
  readonly id: string;
  readonly light: THREE.PointLight;
  readonly baseIntensity: number;
  readonly durationSec: number;
  elapsedSec: number;
}

export class SceneManager {
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly ambientLight: THREE.AmbientLight;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly sunLight: THREE.DirectionalLight;
  private readonly torchLight: THREE.PointLight;

  private readonly skyboxGeometry: THREE.SphereGeometry;
  private readonly skyboxTexture: THREE.DataTexture;
  private readonly skyboxMaterial: THREE.MeshBasicMaterial;
  private readonly skyboxMesh: THREE.Mesh;

  private readonly crtOverlayScene: THREE.Scene;
  private readonly crtOverlayCamera: THREE.OrthographicCamera;
  private readonly crtOverlayGeometry: THREE.PlaneGeometry;
  private readonly crtOverlayMaterial: THREE.ShaderMaterial;

  private readonly vgaMaterials = new Set<THREE.ShaderMaterial>();
  private readonly spellLights = new Map<string, ActiveSpellLight>();
  private nextSpellLightId = 1;

  private renderer: THREE.WebGLRenderer | null = null;
  private mountedCanvas: (HTMLCanvasElement | WebGL2CanvasLike) | null = null;
  private readonly onContextLost = (event: Event): void => {
    event.preventDefault();
    if (this.status !== 'disposed') {
      this.status = 'context-lost';
    }
  };
  private readonly onContextRestored = (): void => {
    if (this.status === 'context-lost') {
      this.status = 'ready';
    }
  };

  private status: SceneManagerStatus = 'idle';
  private lastError: Error | null = null;
  private lightingProfile: LightingProfile;
  private viewportMode: ViewportMode = 'widescreen';
  private viewportRect: ViewportRect;
  private canvasWidth = 1280;
  private canvasHeight = 720;

  private torchEnabled = false;
  private torchBaseIntensity: number = DEFAULT_TORCH_INTENSITY;
  private crtEnabled = false;
  private elapsedSec = 0;

  private readonly maxDeltaSec: number;
  private readonly maxPixelRatio: number;

  constructor(options: SceneManagerOptions = {}) {
    const fov = Number.isFinite(options.fov) ? (options.fov as number) : DEFAULT_CAMERA_FOV;
    const near = Number.isFinite(options.near) ? (options.near as number) : DEFAULT_CAMERA_NEAR;
    const far = Number.isFinite(options.far) ? (options.far as number) : DEFAULT_CAMERA_FAR;
    this.maxDeltaSec =
      options.maxDeltaSec !== undefined && Number.isFinite(options.maxDeltaSec) && options.maxDeltaSec > 0
        ? options.maxDeltaSec
        : DEFAULT_MAX_DT_SEC;
    this.maxPixelRatio =
      options.maxPixelRatio !== undefined && Number.isFinite(options.maxPixelRatio) && options.maxPixelRatio > 0
        ? options.maxPixelRatio
        : 2;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(fov, 16 / 9, near, far);
    this.viewportRect = computeViewportRect(this.canvasWidth, this.canvasHeight, this.viewportMode);

    this.ambientLight = new THREE.AmbientLight(0xd8e8ff, 0.55);
    this.hemiLight = new THREE.HemisphereLight(0x8ac6ff, 0x4e6640, 0.95);
    this.sunLight = new THREE.DirectionalLight(0xfff4d6, 1.05);
    this.sunLight.position.set(24, 42, 18);

    this.torchLight = new THREE.PointLight(
      DEFAULT_TORCH_COLOR,
      0,
      DEFAULT_TORCH_DISTANCE,
      1.6,
    );
    this.torchLight.visible = false;

    this.scene.add(this.ambientLight);
    this.scene.add(this.hemiLight);
    this.scene.add(this.sunLight);
    this.scene.add(this.torchLight);

    // Procedural VGA Skybox dome
    this.skyboxGeometry = new THREE.SphereGeometry(100, 24, 16);
    this.skyboxTexture = createVgaSkyboxTexture();
    this.skyboxMaterial = new THREE.MeshBasicMaterial({
      map: this.skyboxTexture,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });
    this.skyboxMesh = new THREE.Mesh(this.skyboxGeometry, this.skyboxMaterial);
    this.skyboxMesh.name = 'VgaSkyboxDome';
    this.skyboxMesh.renderOrder = -100;
    this.skyboxMesh.frustumCulled = false;
    this.scene.add(this.skyboxMesh);

    // Full-viewport CRT overlay scene
    this.crtOverlayScene = new THREE.Scene();
    this.crtOverlayCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.crtOverlayGeometry = new THREE.PlaneGeometry(2, 2);
    this.crtOverlayMaterial = createCrtOverlayMaterial(0.24);
    const crtQuad = new THREE.Mesh(this.crtOverlayGeometry, this.crtOverlayMaterial);
    crtQuad.frustumCulled = false;
    this.crtOverlayScene.add(crtQuad);

    this.lightingProfile = options.initialProfile ?? 'outdoor';
    this.setLightingProfile(this.lightingProfile);
  }

  /**
   * Safely probes WebGL2 context availability in browser or Node test environments.
   */
  static isWebGL2Supported(canvas?: WebGL2CanvasLike): boolean {
    try {
      if (canvas) {
        return canvas.getContext('webgl2') !== null;
      }
      if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
        return false;
      }
      const probe = document.createElement('canvas');
      return probe.getContext('webgl2') !== null;
    } catch {
      return false;
    }
  }

  /**
   * Mounts Three.js WebGL2 renderer onto `canvas`. Handles WebGL2 unavailability cleanly
   * without uncaught errors unless `options.throwOnUnavailable === true`.
   */
  mount(canvas: HTMLCanvasElement | WebGL2CanvasLike, options?: MountOptions): boolean {
    if (this.status === 'disposed') {
      return false;
    }

    if (options?.viewportMode) {
      this.viewportMode = options.viewportMode;
    }

    let context: WebGL2RenderingContext | null = null;
    try {
      context = canvas.getContext('webgl2', {
        antialias: false,
        alpha: false,
        powerPreference: 'high-performance',
      });
    } catch {
      context = null;
    }

    if (!context) {
      const err = new WebGL2UnavailableError();
      this.status = 'unavailable';
      this.lastError = err;
      if (canvas.dataset) {
        canvas.dataset['webglReady'] = 'false';
      }
      if (options?.throwOnUnavailable === true) {
        throw err;
      }
      return false;
    }

    // Detach prior canvas listeners if remounting
    this.detachCanvasListeners();
    if (this.renderer) {
      this.renderer.dispose();
      this.renderer = null;
    }

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        canvas: canvas as HTMLCanvasElement,
        context,
        antialias: false,
        alpha: false,
        powerPreference: 'high-performance',
      });
    } catch (cause) {
      // Driver/blocklist failures can surface here even after getContext('webgl2') succeeded.
      const err = new WebGL2UnavailableError();
      this.status = 'unavailable';
      this.lastError = err;
      this.mountedCanvas = null;
      if (canvas.dataset) {
        canvas.dataset['webglReady'] = 'false';
      }
      if (options?.throwOnUnavailable === true) {
        throw cause instanceof Error ? cause : err;
      }
      return false;
    }
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NoToneMapping;

    const dpr =
      typeof window !== 'undefined' && Number.isFinite(window.devicePixelRatio)
        ? window.devicePixelRatio
        : 1;
    renderer.setPixelRatio(Math.min(Math.max(1, dpr), this.maxPixelRatio));

    this.renderer = renderer;
    this.mountedCanvas = canvas;
    this.status = 'ready';
    this.lastError = null;

    if (canvas.dataset) {
      canvas.dataset['webglReady'] = 'true';
      canvas.dataset['renderer'] = 'webgl2';
    }

    canvas.addEventListener?.('webglcontextlost', this.onContextLost);
    canvas.addEventListener?.('webglcontextrestored', this.onContextRestored);

    const initialW =
      typeof canvas.width === 'number' && canvas.width > 0 ? canvas.width : this.canvasWidth;
    const initialH =
      typeof canvas.height === 'number' && canvas.height > 0 ? canvas.height : this.canvasHeight;
    this.resize(initialW, initialH, this.viewportMode);

    return true;
  }

  /**
   * Updates viewport dimensions and camera aspect ratio for Widescreen Full-Bleed
   * or Classic 4:3 Framed mode.
   */
  resize(width: number, height: number, mode?: ViewportMode): ViewportRect {
    const safeW = Math.max(1, Math.floor(Number.isFinite(width) ? width : 1));
    const safeH = Math.max(1, Math.floor(Number.isFinite(height) ? height : 1));
    if (mode !== undefined) {
      this.viewportMode = mode;
    }
    this.canvasWidth = safeW;
    this.canvasHeight = safeH;
    this.viewportRect = computeViewportRect(safeW, safeH, this.viewportMode);

    this.camera.aspect = this.viewportRect.aspect;
    this.camera.updateProjectionMatrix();

    if (this.renderer) {
      this.renderer.setSize(safeW, safeH, false);
    }

    return this.viewportRect;
  }

  /**
   * Switches scene skybox, FogExp2, ambient/hemisphere/sun lights, and syncs registered VGA materials.
   */
  setLightingProfile(profile: LightingProfile): void {
    this.lightingProfile = profile;
    const preset = LIGHTING_PRESETS[profile];

    this.scene.background = new THREE.Color(preset.backgroundHex);
    this.scene.fog =
      preset.fogDensity > 0 ? new THREE.FogExp2(preset.fogHex, preset.fogDensity) : null;

    this.skyboxMesh.visible = preset.skyboxVisible;
    this.skyboxMaterial.color.setHex(preset.skyboxTintHex);

    this.hemiLight.color.setHex(preset.hemiSkyHex);
    this.hemiLight.groundColor.setHex(preset.hemiGroundHex);
    this.hemiLight.intensity = preset.hemiIntensity;

    this.sunLight.color.setHex(preset.sunHex);
    this.sunLight.intensity = preset.sunIntensity;

    this.ambientLight.color.setHex(preset.ambientHex);
    this.ambientLight.intensity = preset.ambientIntensity;

    this.syncRegisteredVgaMaterials();
  }

  /**
   * Toggles the warm flickering first-person dungeon torch light.
   */
  setTorchEnabled(enabled: boolean, intensity?: number): void {
    this.torchEnabled = enabled;
    if (intensity !== undefined && Number.isFinite(intensity) && intensity >= 0) {
      this.torchBaseIntensity = intensity;
    }

    if (this.torchEnabled) {
      this.torchLight.visible = true;
      this.torchLight.intensity =
        this.torchBaseIntensity * computeTorchFlickerFactor(this.elapsedSec);
    } else {
      this.torchLight.visible = false;
      this.torchLight.intensity = 0;
    }

    this.syncRegisteredVgaMaterials();
  }

  /**
   * Toggles CRT scanlines across both the full-viewport overlay pass and all registered VGA materials.
   */
  setCrtEnabled(enabled: boolean): void {
    this.crtEnabled = enabled;
    for (const mat of this.vgaMaterials) {
      setVgaMaterialCrt(mat, enabled);
    }
  }

  /**
   * Spawns a temporary colored spell PointLight at `pos` that decays quadratically over
   * `durationMs` and automatically removes & disposes itself on expiration.
   */
  spawnSpellLight(
    pos: Vec3Like,
    color: number,
    durationMs: number,
    options?: SpellLightOptions,
  ): string {
    if (this.status === 'disposed') {
      return '';
    }
    const id = `spell_light_${this.nextSpellLightId++}`;
    const baseIntensity =
      options?.intensity !== undefined && Number.isFinite(options.intensity) && options.intensity >= 0
        ? options.intensity
        : 4.5;
    const distance =
      options?.distance !== undefined && Number.isFinite(options.distance) && options.distance > 0
        ? options.distance
        : 12.0;
    const durationSec =
      Number.isFinite(durationMs) && durationMs > 0 ? durationMs / 1000 : 0.001;

    const light = new THREE.PointLight(color, baseIntensity, distance, 1.8);
    light.position.set(
      Number.isFinite(pos.x) ? pos.x : 0,
      Number.isFinite(pos.y) ? pos.y : 0,
      Number.isFinite(pos.z) ? pos.z : 0,
    );
    this.scene.add(light);

    this.spellLights.set(id, {
      id,
      light,
      baseIntensity,
      durationSec,
      elapsedSec: 0,
    });
    return id;
  }

  /**
   * Advances elapsed time, skybox/torch follow, torch flicker, spell light decay/disposal,
   * and uniform sync on all registered VGA shader materials.
   */
  update(dt: number): void {
    if (this.status === 'disposed') {
      return;
    }
    const safeDt =
      Number.isFinite(dt) && dt > 0 ? Math.min(dt, this.maxDeltaSec) : 0;

    this.elapsedSec += safeDt;

    // Keep skybox centered on camera so horizon never clips
    this.skyboxMesh.position.copy(this.camera.position);

    // Keep torch mounted slightly forward-up with player camera
    this.torchLight.position.copy(this.camera.position);
    if (this.torchEnabled) {
      this.torchLight.visible = true;
      this.torchLight.intensity =
        this.torchBaseIntensity * computeTorchFlickerFactor(this.elapsedSec);
    } else {
      this.torchLight.visible = false;
      this.torchLight.intensity = 0;
    }

    // Decay and auto-dispose expired dynamic spell lights
    const expiredIds: string[] = [];
    for (const entry of this.spellLights.values()) {
      entry.elapsedSec += safeDt;
      if (entry.elapsedSec >= entry.durationSec) {
        expiredIds.push(entry.id);
      } else {
        const remaining = 1 - entry.elapsedSec / entry.durationSec;
        entry.light.intensity = entry.baseIntensity * remaining * remaining;
      }
    }
    for (const id of expiredIds) {
      const entry = this.spellLights.get(id);
      if (entry) {
        this.scene.remove(entry.light);
        entry.light.dispose();
        this.spellLights.delete(id);
      }
    }

    this.syncRegisteredVgaMaterials();
  }

  /**
   * Renders the scene using the active viewport framing (`widescreen` or pillarboxed/letterboxed
   * `classic43`) and applies the optional CRT scanline overlay pass.
   */
  render(): void {
    if (!this.renderer || this.status !== 'ready') {
      return;
    }

    const r = this.renderer;
    const prevAutoClear = r.autoClear;

    if (this.viewportMode === 'classic43') {
      // Clear full canvas to black pillarbox/letterbox frame first
      r.setScissorTest(false);
      r.setViewport(0, 0, this.canvasWidth, this.canvasHeight);
      r.setClearColor(0x000000, 1);
      r.clear(true, true, true);

      const vp = this.viewportRect;
      r.setScissorTest(true);
      r.setScissor(vp.x, vp.y, vp.width, vp.height);
      r.setViewport(vp.x, vp.y, vp.width, vp.height);
    } else {
      r.setScissorTest(false);
      r.setViewport(0, 0, this.canvasWidth, this.canvasHeight);
    }

    r.autoClear = true;
    r.render(this.scene, this.camera);

    if (this.crtEnabled) {
      r.autoClear = false;
      r.render(this.crtOverlayScene, this.crtOverlayCamera);
    }

    r.autoClear = prevAutoClear;
  }

  registerVgaMaterial(material: THREE.ShaderMaterial): void {
    if (this.status === 'disposed') {
      return;
    }
    this.vgaMaterials.add(material);
    syncVgaMaterialEnvironment(material, this.getEnvironmentState());
  }

  unregisterVgaMaterial(material: THREE.ShaderMaterial): void {
    this.vgaMaterials.delete(material);
  }

  /**
   * Snapshot of live scene environment state for syncing ChunkBuilder & BillboardSystem shaders.
   */
  getEnvironmentState(): VgaEnvironmentState {
    const preset = LIGHTING_PRESETS[this.lightingProfile];
    return {
      time: this.elapsedSec,
      torchPos: {
        x: this.torchLight.position.x,
        y: this.torchLight.position.y,
        z: this.torchLight.position.z,
      },
      torchColor: DEFAULT_TORCH_COLOR,
      torchIntensity: this.torchEnabled ? this.torchLight.intensity : 0,
      torchRadius: DEFAULT_TORCH_DISTANCE,
      ambientColor: preset.shaderAmbientHex,
      fogColor: preset.fogHex,
      fogDensity: preset.fogDensity,
      crtEnabled: this.crtEnabled,
      crtStrength: DEFAULT_CRT_STRENGTH,
    };
  }

  getCamera(): THREE.PerspectiveCamera {
    return this.camera;
  }

  getScene(): THREE.Scene {
    return this.scene;
  }

  getLightingProfile(): LightingProfile {
    return this.lightingProfile;
  }

  getViewportMode(): ViewportMode {
    return this.viewportMode;
  }

  getViewportRect(): ViewportRect {
    return this.viewportRect;
  }

  isMounted(): boolean {
    return this.renderer !== null && this.status === 'ready';
  }

  isWebGL2Available(): boolean {
    return this.status !== 'unavailable';
  }

  getStatus(): SceneManagerStatus {
    return this.status;
  }

  getLastError(): Error | null {
    return this.lastError;
  }

  isTorchEnabled(): boolean {
    return this.torchEnabled;
  }

  getTorchLight(): THREE.PointLight {
    return this.torchLight;
  }

  isCrtEnabled(): boolean {
    return this.crtEnabled;
  }

  getSkyboxMesh(): THREE.Mesh {
    return this.skyboxMesh;
  }

  getActiveSpellLightCount(): number {
    return this.spellLights.size;
  }

  /**
   * Idempotent full GPU cleanup of lights, skybox, CRT overlay, and WebGLRenderer.
   */
  dispose(): void {
    if (this.status === 'disposed') {
      return;
    }
    this.status = 'disposed';

    this.detachCanvasListeners();

    for (const entry of this.spellLights.values()) {
      this.scene.remove(entry.light);
      entry.light.dispose();
    }
    this.spellLights.clear();

    this.scene.remove(this.skyboxMesh);
    this.skyboxGeometry.dispose();
    this.skyboxMaterial.dispose();
    this.skyboxTexture.dispose();

    this.crtOverlayGeometry.dispose();
    this.crtOverlayMaterial.dispose();

    this.scene.remove(this.ambientLight);
    this.scene.remove(this.hemiLight);
    this.scene.remove(this.sunLight);
    this.scene.remove(this.torchLight);
    this.ambientLight.dispose();
    this.hemiLight.dispose();
    this.sunLight.dispose();
    this.torchLight.dispose();

    this.vgaMaterials.clear();

    if (this.renderer) {
      this.renderer.dispose();
      this.renderer = null;
    }
    this.mountedCanvas = null;
  }

  private detachCanvasListeners(): void {
    if (!this.mountedCanvas) {
      return;
    }
    this.mountedCanvas.removeEventListener?.('webglcontextlost', this.onContextLost);
    this.mountedCanvas.removeEventListener?.('webglcontextrestored', this.onContextRestored);
  }

  private syncRegisteredVgaMaterials(): void {
    if (this.vgaMaterials.size === 0) {
      return;
    }
    const env = this.getEnvironmentState();
    for (const mat of this.vgaMaterials) {
      syncVgaMaterialEnvironment(mat, env);
    }
  }
}
