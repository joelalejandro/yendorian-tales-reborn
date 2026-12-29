/**
 * WebGL2 (GLSL ES 3.00) VGA palette shimmer, radial torch falloff, exponential fog,
 * and uniform-toggled CRT scanline ShaderMaterial factories (Subtask #12).
 *
 * Compatible with Three.js r188 `glslVersion: THREE.GLSL3`:
 * - Does NOT prepend `#version 300 es` or redeclare built-in attributes/matrices
 *   (Three.js r188 WebGLProgram prepends those automatically for GLSL3).
 * - Uses native GLSL ES 3.00 `in` / `out` / `texture(...)` and `out vec4 fragColor`.
 */

import * as THREE from 'three';
import type { Vec3Like } from '../../engine/types';

export const VGA_SHIMMER_MODES = Object.freeze([
  'none',
  'water',
  'portal',
  'enchanted',
] as const);
export type VgaShimmerMode = (typeof VGA_SHIMMER_MODES)[number];

export const VGA_SHIMMER_MODE_INDEX: Readonly<Record<VgaShimmerMode, number>> = Object.freeze({
  none: 0,
  water: 1,
  portal: 2,
  enchanted: 3,
});

export const DEFAULT_CRT_STRENGTH = 0.18 as const;
export const MAX_ENCHANT_LEVEL = 5 as const;

export interface VgaMaterialUniforms {
  [uniform: string]: THREE.IUniform<unknown>;
  readonly uMap: THREE.IUniform<THREE.Texture>;
  readonly uTime: THREE.IUniform<number>;
  readonly uShimmerMode: THREE.IUniform<number>;
  readonly uEnchantLevel: THREE.IUniform<number>;
  readonly uTorchPos: THREE.IUniform<THREE.Vector3>;
  readonly uTorchColor: THREE.IUniform<THREE.Color>;
  readonly uTorchIntensity: THREE.IUniform<number>;
  readonly uTorchRadius: THREE.IUniform<number>;
  readonly uAmbientColor: THREE.IUniform<THREE.Color>;
  readonly uFogColor: THREE.IUniform<THREE.Color>;
  readonly uFogDensity: THREE.IUniform<number>;
  readonly uCrtEnabled: THREE.IUniform<number>;
  readonly uCrtStrength: THREE.IUniform<number>;
  readonly uOpacity: THREE.IUniform<number>;
  readonly uAlphaTest: THREE.IUniform<number>;
  readonly uUvBounds: THREE.IUniform<THREE.Vector4>;
  readonly uUvRippleScale: THREE.IUniform<number>;
}

export type VgaShaderMaterial = THREE.ShaderMaterial & {
  readonly uniforms: VgaMaterialUniforms;
};

export interface VgaMaterialOptions {
  map?: THREE.Texture;
  shimmerMode?: VgaShimmerMode;
  enchantedLevel?: number;
  vertexColors?: boolean;
  transparent?: boolean;
  opacity?: number;
  alphaTest?: number;
  depthWrite?: boolean;
  side?: THREE.Side;
  crtEnabled?: boolean;
  crtStrength?: number;
  torchPos?: Vec3Like;
  torchColor?: number;
  torchIntensity?: number;
  torchRadius?: number;
  ambientColor?: number;
  fogColor?: number;
  fogDensity?: number;
  uvBounds?: readonly [number, number, number, number];
  uvRippleScale?: number;
}

export interface VgaEnvironmentState {
  readonly time: number;
  readonly torchPos: Vec3Like;
  readonly torchColor: number;
  readonly torchIntensity: number;
  readonly torchRadius: number;
  readonly ambientColor: number;
  readonly fogColor: number;
  readonly fogDensity: number;
  readonly crtEnabled: boolean;
  readonly crtStrength?: number;
}

/**
 * GLSL ES 3.00 Vertex Shader (Three.js r188 injects #version 300 es, matrices & attributes).
 */
export const VGA_VERTEX_SHADER = /* glsl */ `
out vec2 vUv;
out vec3 vWorldPos;
out vec3 vWorldNormal;
out vec3 vColor;
out float vFogDepth;

void main() {
  vUv = uv;
  vec4 worldPosition = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPosition.xyz;
  vWorldNormal = mat3(modelMatrix) * normal;

  #if defined(USE_COLOR_ALPHA)
    vColor = color.rgb;
  #elif defined(USE_COLOR)
    vColor = color;
  #else
    vColor = vec3(1.0);
  #endif

  vec4 mvPosition = viewMatrix * worldPosition;
  vFogDepth = -mvPosition.z;
  gl_Position = projectionMatrix * mvPosition;
}
`.trim();

/**
 * GLSL ES 3.00 Fragment Shader supporting:
 * - Mode 0: Crisp VGA pixel art + 6-bit DAC quantization
 * - Mode 1: Water VGA sapphire/cyan palette ripple shimmer
 * - Mode 2: Portal swirling arcane violet/cyan/magenta palette cycling
 * - Mode 3: +1..+5 Enchanted gear sweeping quantized glint
 * - Dynamic radial torch falloff with stepped retro shading
 * - Exponential distance fog matching THREE.FogExp2
 * - Uniform-toggled CRT scanlines (zero shader recompilation)
 */
export const VGA_FRAGMENT_SHADER = /* glsl */ `
uniform sampler2D uMap;
uniform float uTime;
uniform int uShimmerMode;
uniform float uEnchantLevel;
uniform vec3 uTorchPos;
uniform vec3 uTorchColor;
uniform float uTorchIntensity;
uniform float uTorchRadius;
uniform vec3 uAmbientColor;
uniform vec3 uFogColor;
uniform float uFogDensity;
uniform float uCrtEnabled;
uniform float uCrtStrength;
uniform float uOpacity;
uniform float uAlphaTest;
uniform vec4 uUvBounds;
uniform float uUvRippleScale;

in vec2 vUv;
in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec3 vColor;
in float vFogDepth;

out vec4 fragColor;

vec3 quantizeVga6Bit(vec3 c) {
  return floor(clamp(c, 0.0, 1.0) * 63.0 + 0.5) / 63.0;
}

vec3 linearToSrgb(vec3 linearRgb) {
  vec3 lo = linearRgb * 12.92;
  vec3 hi = 1.055 * pow(max(linearRgb, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055;
  return mix(lo, hi, step(vec3(0.0031308), linearRgb));
}

void main() {
  vec2 sampleUv = vUv;

  // Optional gentle UV wave distortion (clamped strictly inside tile bounds; 0.0 on packed chunk atlases to prevent bleed)
  if (uShimmerMode == 1 && uUvRippleScale > 0.0) {
    float waveX = sin(vWorldPos.z * 3.5 + uTime * 2.4) * uUvRippleScale;
    float waveY = cos(vWorldPos.x * 3.5 - uTime * 2.0) * uUvRippleScale;
    sampleUv = clamp(vUv + vec2(waveX, waveY), uUvBounds.xy, uUvBounds.zw);
  } else if (uShimmerMode == 2 && uUvRippleScale > 0.0) {
    vec2 center = 0.5 * (uUvBounds.xy + uUvBounds.zw);
    vec2 rel = vUv - center;
    float ang = sin(uTime * 1.8) * uUvRippleScale * 6.0;
    float s = sin(ang);
    float c = cos(ang);
    vec2 spun = vec2(rel.x * c - rel.y * s, rel.x * s + rel.y * c);
    sampleUv = clamp(spun + center, uUvBounds.xy, uUvBounds.zw);
  }

  vec4 texel = texture(uMap, sampleUv);
  float alpha = texel.a * uOpacity;
  if (uAlphaTest > 0.0 && alpha < uAlphaTest) {
    discard;
  }

  vec3 baseRgb = texel.rgb * vColor;

  // Mode 1: Water — quantized VGA sapphire/cyan palette ripple
  if (uShimmerMode == 1) {
    float w1 = sin(vWorldPos.x * 2.8 + vWorldPos.z * 1.9 + uTime * 2.6);
    float w2 = cos(vWorldPos.x * 1.7 - vWorldPos.z * 3.1 + uTime * 1.9);
    float ripple = floor((0.5 + 0.25 * (w1 + w2)) * 4.0) / 4.0;
    vec3 vgaDeepBlue = vec3(0.02, 0.14, 0.45);
    vec3 vgaCyanCrest = vec3(0.24, 0.68, 0.96);
    vec3 shimmerTint = mix(vgaDeepBlue, vgaCyanCrest, ripple);
    float crest = smoothstep(0.65, 0.95, ripple);
    baseRgb = mix(baseRgb, baseRgb * 0.72 + shimmerTint * 0.42, 0.55) + vec3(0.18, 0.34, 0.48) * crest;
  }
  // Mode 2: Portal — swirling arcane violet/cyan/magenta VGA palette cycling
  else if (uShimmerMode == 2) {
    vec2 localCell = fract(vWorldPos.xz / 3.0) - 0.5;
    float radius = length(localCell);
    float theta = atan(localCell.y, localCell.x);
    float swirl = fract(theta / 6.2831853 + radius * 2.2 - uTime * 0.65);
    float band = floor(swirl * 6.0) / 6.0;
    vec3 colViolet = vec3(0.42, 0.06, 0.68);
    vec3 colCyan = vec3(0.08, 0.72, 0.95);
    vec3 colMagenta = vec3(0.82, 0.18, 0.72);
    vec3 arcane = mix(colViolet, colCyan, smoothstep(0.0, 0.5, band));
    arcane = mix(arcane, colMagenta, smoothstep(0.5, 1.0, band));
    float pulse = 0.75 + 0.25 * sin(uTime * 4.2 - radius * 8.0);
    baseRgb = mix(baseRgb, arcane, 0.68) * pulse + arcane * 0.28;
  }
  // Mode 3: Enchanted (+1..+5) — sweeping quantized metallic/arcane glint band
  else if (uShimmerMode == 3 && uEnchantLevel > 0.0) {
    float levelNorm = clamp(uEnchantLevel, 0.0, 5.0) / 5.0;
    float sweepFreq = 1.2 + levelNorm * 2.4;
    float diag = (vUv.x * 1.4 + vUv.y * 0.9) - fract(uTime * sweepFreq * 0.35) * 2.6 + 0.3;
    float glintBand = smoothstep(0.24, 0.0, abs(diag));
    float steppedGlint = floor(glintBand * 4.0) / 4.0;
    vec3 lowTint = vec3(0.55, 0.82, 1.0);
    vec3 highTint = vec3(0.92, 0.78, 1.0);
    vec3 glintColor = mix(lowTint, highTint, levelNorm);
    float strength = (0.18 + 0.52 * levelNorm) * steppedGlint;
    baseRgb += glintColor * strength;
  }

  // Dynamic torch radial falloff with quantized retro shading steps
  vec3 lighting = uAmbientColor;
  if (uTorchIntensity > 0.001 && uTorchRadius > 0.001) {
    vec3 toTorch = uTorchPos - vWorldPos;
    float dist = length(toTorch);
    float normDist = clamp(dist / uTorchRadius, 0.0, 1.0);
    float atten = 1.0 - smoothstep(0.0, 1.0, normDist);
    atten = atten * atten;
    float nLen = length(vWorldNormal);
    vec3 n = nLen > 0.0001 ? (vWorldNormal / nLen) : vec3(0.0, 1.0, 0.0);
    vec3 lightDir = dist > 0.0001 ? (toTorch / dist) : vec3(0.0, 1.0, 0.0);
    float ndotl = 0.55 + 0.45 * abs(dot(n, lightDir));
    float steppedAtten = floor(atten * ndotl * 12.0 + 0.5) / 12.0;
    lighting += uTorchColor * (uTorchIntensity * 0.45 * steppedAtten);
  }

  float selfLit = (uShimmerMode == 2)
    ? 0.55
    : ((uShimmerMode == 3 && uEnchantLevel > 0.0) ? (0.08 * clamp(uEnchantLevel, 0.0, 5.0)) : 0.0);
  vec3 litRgb = baseRgb * max(lighting, vec3(selfLit));

  // Exponential distance fog matching THREE.FogExp2 seamlessly
  if (uFogDensity > 0.0) {
    float fogFactor = clamp(1.0 - exp(-uFogDensity * uFogDensity * vFogDepth * vFogDepth), 0.0, 1.0);
    litRgb = mix(litRgb, uFogColor, fogFactor);
  }

  vec3 outRgb = linearToSrgb(max(litRgb, vec3(0.0)));
  outRgb = quantizeVga6Bit(outRgb);

  // Optional CRT scanline darkening via uniform (zero shader recompilation)
  if (uCrtEnabled > 0.5) {
    float scanline = mod(floor(gl_FragCoord.y), 2.0);
    outRgb *= 1.0 - clamp(uCrtStrength, 0.0, 0.6) * scanline;
  }

  fragColor = vec4(outRgb, alpha);
}
`.trim();

/**
 * Full-viewport CRT scanline overlay vertex shader (for SceneManager post-pass).
 */
export const CRT_OVERLAY_VERTEX_SHADER = /* glsl */ `
out vec2 vUv;

void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`.trim();

/**
 * Full-viewport CRT scanline + subtle vignette fragment shader.
 */
export const CRT_OVERLAY_FRAGMENT_SHADER = /* glsl */ `
uniform float uCrtStrength;

in vec2 vUv;

out vec4 fragColor;

void main() {
  float scanline = mod(floor(gl_FragCoord.y), 2.0);
  vec2 centered = vUv * 2.0 - 1.0;
  float vignette = clamp(dot(centered, centered) * 0.14, 0.0, 0.25);
  float darkAlpha = clamp(scanline * uCrtStrength + vignette, 0.0, 0.65);
  fragColor = vec4(0.0, 0.0, 0.0, darkAlpha);
}
`.trim();

let sharedDefaultWhiteTexture: THREE.DataTexture | null = null;

function getDefaultWhiteTexture(): THREE.DataTexture {
  if (sharedDefaultWhiteTexture === null) {
    const tex = new THREE.DataTexture(
      new Uint8Array([255, 255, 255, 255]),
      1,
      1,
      THREE.RGBAFormat,
      THREE.UnsignedByteType,
    );
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    sharedDefaultWhiteTexture = tex;
  }
  return sharedDefaultWhiteTexture;
}

function clampEnchantLevel(level: number | undefined): number {
  if (level === undefined || !Number.isFinite(level)) {
    return 0;
  }
  return Math.max(0, Math.min(MAX_ENCHANT_LEVEL, level));
}

function clampUnit(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(0, Math.min(1, value));
}

function safeNonNegative(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(0, value);
}

/**
 * Creates a WebGL2 GLSL ES 3.00 `THREE.ShaderMaterial` with authentic VGA palette shimmer,
 * radial torch falloff, exponential fog, and uniform-toggled CRT scanlines.
 */
export function createVgaMaterial(options: VgaMaterialOptions = {}): VgaShaderMaterial {
  const enchantLevel = clampEnchantLevel(options.enchantedLevel);
  const resolvedMode: VgaShimmerMode =
    options.shimmerMode ?? (enchantLevel > 0 ? 'enchanted' : 'none');

  const mapTexture = options.map ?? getDefaultWhiteTexture();
  const bounds = options.uvBounds ?? [0, 0, 1, 1];
  const isFullBounds =
    bounds[0] === 0 && bounds[1] === 0 && bounds[2] === 1 && bounds[3] === 1;
  const rippleScale =
    options.uvRippleScale !== undefined
      ? safeNonNegative(options.uvRippleScale, 0)
      : isFullBounds
        ? 0.004
        : 0;

  const opacity = clampUnit(options.opacity, 1.0);
  const alphaTest = clampUnit(options.alphaTest, 0.0);
  const transparent = options.transparent ?? opacity < 1.0;
  const depthWrite = options.depthWrite ?? !transparent;
  const crtStrength = clampUnit(options.crtStrength, DEFAULT_CRT_STRENGTH);

  const torchPos = options.torchPos ?? { x: 0, y: 0, z: 0 };

  const uniforms: VgaMaterialUniforms = {
    uMap: { value: mapTexture },
    uTime: { value: 0 },
    uShimmerMode: { value: VGA_SHIMMER_MODE_INDEX[resolvedMode] },
    uEnchantLevel: { value: enchantLevel },
    uTorchPos: {
      value: new THREE.Vector3(
        Number.isFinite(torchPos.x) ? torchPos.x : 0,
        Number.isFinite(torchPos.y) ? torchPos.y : 0,
        Number.isFinite(torchPos.z) ? torchPos.z : 0,
      ),
    },
    uTorchColor: { value: new THREE.Color(options.torchColor ?? 0xffa448) },
    uTorchIntensity: { value: safeNonNegative(options.torchIntensity, 0) },
    uTorchRadius: { value: safeNonNegative(options.torchRadius, 16.0) },
    uAmbientColor: { value: new THREE.Color(options.ambientColor ?? 0xdde8f2) },
    uFogColor: { value: new THREE.Color(options.fogColor ?? 0x9ecfff) },
    uFogDensity: { value: safeNonNegative(options.fogDensity, 0) },
    uCrtEnabled: { value: options.crtEnabled ? 1.0 : 0.0 },
    uCrtStrength: { value: crtStrength },
    uOpacity: { value: opacity },
    uAlphaTest: { value: alphaTest },
    uUvBounds: { value: new THREE.Vector4(bounds[0], bounds[1], bounds[2], bounds[3]) },
    uUvRippleScale: { value: rippleScale },
  };

  const material = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: VGA_VERTEX_SHADER,
    fragmentShader: VGA_FRAGMENT_SHADER,
    uniforms,
    vertexColors: options.vertexColors ?? false,
    transparent,
    depthWrite,
    side: options.side ?? THREE.FrontSide,
  });

  material.opacity = opacity;
  material.alphaTest = alphaTest;
  material.userData['isVgaMaterial'] = true;

  return material as VgaShaderMaterial;
}

/**
 * Convenience factory for `'water'`, `'portal'`, `'enchanted'`, or `'none'` shimmer materials.
 */
export function createVgaShimmerMaterial(
  mode: VgaShimmerMode,
  map?: THREE.Texture,
  options: Omit<VgaMaterialOptions, 'shimmerMode' | 'map'> = {},
): VgaShaderMaterial {
  return createVgaMaterial({
    ...options,
    map,
    shimmerMode: mode,
  });
}

/**
 * Creates the full-viewport CRT scanline overlay `THREE.ShaderMaterial` rendered by `SceneManager`.
 */
export function createCrtOverlayMaterial(strength = 0.24): THREE.ShaderMaterial {
  const safeStrength = clampUnit(strength, 0.24);
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: CRT_OVERLAY_VERTEX_SHADER,
    fragmentShader: CRT_OVERLAY_FRAGMENT_SHADER,
    uniforms: {
      uCrtStrength: { value: safeStrength },
    },
    transparent: true,
    depthTest: false,
    depthWrite: false,
    blending: THREE.NormalBlending,
  });
}

/**
 * Type guard verifying a material was constructed by `createVgaMaterial` and exposes VGA uniforms.
 */
export function isVgaMaterial(material: unknown): material is VgaShaderMaterial {
  if (!(material instanceof THREE.ShaderMaterial)) {
    return false;
  }
  if (material.userData['isVgaMaterial'] === true) {
    return true;
  }
  const u = material.uniforms;
  return (
    typeof u === 'object' &&
    u !== null &&
    'uTime' in u &&
    'uShimmerMode' in u &&
    'uTorchPos' in u &&
    'uCrtEnabled' in u
  );
}

/**
 * Updates `uTime` uniform in seconds on a VGA shader material without triggering recompilation.
 */
export function updateVgaMaterialTime(material: THREE.Material, elapsedSec: number): void {
  if (!isVgaMaterial(material)) {
    return;
  }
  if (Number.isFinite(elapsedSec)) {
    material.uniforms.uTime.value = elapsedSec;
  }
}

/**
 * Updates enchantment shimmer level (`0..5`, clamped). Setting `> 0` activates enchanted shimmer mode.
 */
export function setVgaMaterialEnchantLevel(material: THREE.Material, level: number): void {
  if (!isVgaMaterial(material)) {
    return;
  }
  const clamped = clampEnchantLevel(level);
  material.uniforms.uEnchantLevel.value = clamped;
  if (clamped > 0) {
    material.uniforms.uShimmerMode.value = VGA_SHIMMER_MODE_INDEX.enchanted;
  } else if (material.uniforms.uShimmerMode.value === VGA_SHIMMER_MODE_INDEX.enchanted) {
    material.uniforms.uShimmerMode.value = VGA_SHIMMER_MODE_INDEX.none;
  }
}

/**
 * Toggles CRT scanlines strictly via uniform update (zero shader recompilation).
 */
export function setVgaMaterialCrt(
  material: THREE.Material,
  enabled: boolean,
  strength?: number,
): void {
  if (!isVgaMaterial(material)) {
    return;
  }
  material.uniforms.uCrtEnabled.value = enabled ? 1.0 : 0.0;
  if (strength !== undefined && Number.isFinite(strength)) {
    material.uniforms.uCrtStrength.value = clampUnit(strength, DEFAULT_CRT_STRENGTH);
  }
}

/**
 * Updates dynamic torch position, intensity, and optional color/radius uniforms.
 */
export function setVgaMaterialTorch(
  material: THREE.Material,
  pos: Vec3Like,
  intensity: number,
  color?: number,
  radius?: number,
): void {
  if (!isVgaMaterial(material)) {
    return;
  }
  material.uniforms.uTorchPos.value.set(
    Number.isFinite(pos.x) ? pos.x : 0,
    Number.isFinite(pos.y) ? pos.y : 0,
    Number.isFinite(pos.z) ? pos.z : 0,
  );
  material.uniforms.uTorchIntensity.value = safeNonNegative(intensity, 0);
  if (color !== undefined && Number.isFinite(color)) {
    material.uniforms.uTorchColor.value.setHex(color);
  }
  if (radius !== undefined && Number.isFinite(radius)) {
    material.uniforms.uTorchRadius.value = safeNonNegative(radius, 16.0);
  }
}

/**
 * Synchronizes transparency/alpha-test/depthWrite state and corresponding shader uniforms.
 */
export function setVgaMaterialTranslucency(
  material: THREE.Material,
  translucent: boolean,
  opacity: number,
  alphaTest: number,
  depthWrite: boolean,
): void {
  if (!isVgaMaterial(material)) {
    return;
  }
  const safeOpacity = clampUnit(opacity, 1.0);
  const safeAlphaTest = clampUnit(alphaTest, 0.0);
  material.transparent = translucent;
  material.opacity = safeOpacity;
  material.alphaTest = safeAlphaTest;
  material.depthWrite = depthWrite;
  material.uniforms.uOpacity.value = safeOpacity;
  material.uniforms.uAlphaTest.value = safeAlphaTest;
}

/**
 * Synchronizes all live environment uniforms (time, torch, ambient, fog, CRT) in one call.
 */
export function syncVgaMaterialEnvironment(
  material: THREE.Material,
  env: VgaEnvironmentState,
): void {
  if (!isVgaMaterial(material)) {
    return;
  }
  if (Number.isFinite(env.time)) {
    material.uniforms.uTime.value = env.time;
  }
  material.uniforms.uTorchPos.value.set(
    Number.isFinite(env.torchPos.x) ? env.torchPos.x : 0,
    Number.isFinite(env.torchPos.y) ? env.torchPos.y : 0,
    Number.isFinite(env.torchPos.z) ? env.torchPos.z : 0,
  );
  material.uniforms.uTorchColor.value.setHex(env.torchColor);
  material.uniforms.uTorchIntensity.value = safeNonNegative(env.torchIntensity, 0);
  material.uniforms.uTorchRadius.value = safeNonNegative(env.torchRadius, 16.0);
  material.uniforms.uAmbientColor.value.setHex(env.ambientColor);
  material.uniforms.uFogColor.value.setHex(env.fogColor);
  material.uniforms.uFogDensity.value = safeNonNegative(env.fogDensity, 0);
  material.uniforms.uCrtEnabled.value = env.crtEnabled ? 1.0 : 0.0;
  if (env.crtStrength !== undefined && Number.isFinite(env.crtStrength)) {
    material.uniforms.uCrtStrength.value = clampUnit(env.crtStrength, DEFAULT_CRT_STRENGTH);
  }
}
