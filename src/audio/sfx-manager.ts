/**
 * Digitized .VOC -> .WAV SFX & voice manager with AudioBuffer caching,
 * pure-TS RIFF/WAVE PCM decode fallback (for sub-8kHz 8-bit Sound Blaster clips),
 * positional distance/pan attenuation, strict FIFO polyphony voice cap, and
 * toggleable deterministic procedural cave reverb via ConvolverNode.
 */

import { DEFAULT_SETTINGS } from '../engine/types';
import type { SfxManifestEntry, SfxPlayOptions } from '../engine/types';

// ---------------------------------------------------------------------------
// Public Interfaces & Options
// ---------------------------------------------------------------------------

export interface CaveReverbIrOptions {
  /** Impulse response length in seconds (default 1.65, clamped [0.2, 6.0]). */
  durationSec?: number;
  /** Exponential decay rate (default 3.2, clamped [0.5, 12.0]). */
  decay?: number;
  /** Pre-delay in ms before early reflections (default 14, clamped [0, 80]). */
  preDelayMs?: number;
  /** One-pole low-pass HF absorption factor (default 0.55, clamped [0, 0.95]). */
  damping?: number;
  /** Deterministic PRNG seed (default 0x59454e44 = 'YEND'). */
  seed?: number;
}

export interface StereoImpulseResponse {
  readonly left: Float32Array;
  readonly right: Float32Array;
  readonly sampleRate: number;
  readonly length: number;
}

export interface DecodedWavPcm {
  readonly sampleRate: number;
  readonly channels: number;
  readonly bitsPerSample: number;
  readonly samples: Float32Array[];
  readonly durationSec: number;
}

export interface DistanceAttenuationOptions {
  referenceDistance?: number;
  maxDistance?: number;
  rolloffFactor?: number;
}

export interface SfxManagerOptions {
  /** Optional shared AudioContext (NOT closed by SfxManager.dispose()). */
  audioContext?: AudioContext;
  /** Base URL prefix for relative SfxManifestEntry.path values (default './assets/'). */
  baseUrl?: string;
  /** Maximum simultaneous active voices (default 16, min 1). */
  maxPolyphony?: number;
  /** Reference distance where attenuation starts (default 1.0). */
  referenceDistance?: number;
  /** Audible cutoff distance (default 24.0). */
  maxDistance?: number;
  /** Inverse-distance rolloff steepness (default 1.0). */
  rolloffFactor?: number;
  /** Wet gain when dungeon cave reverb is enabled (default 0.42, clamped [0, 1]). */
  reverbWetGain?: number;
  /** Dry gain when dungeon cave reverb is enabled (default 0.85, clamped [0, 1]). */
  reverbDryGain?: number;
  /** Optional IR tuning overrides for procedural cave reverb. */
  reverbIrOptions?: CaveReverbIrOptions;
  /** Initial master SFX volume [0, 1] (default 0.85, matching DEFAULT_SETTINGS.sfxVolume). */
  volume?: number;
  /** Initial mute state (default false). */
  muted?: boolean;
  /** Initial dungeon cave reverb state (default false). */
  dungeonReverb?: boolean;
  /** Custom fetch implementation for Vitest or offline loaders (default globalThis.fetch). */
  fetchFn?: typeof fetch;
  /** Max concurrent fetches during preload() (default 8). */
  preloadConcurrency?: number;
  /** Optional non-throwing error hook for missing/corrupt clips. */
  onError?: (sfxId: string, error: unknown) => void;
}

// ---------------------------------------------------------------------------
// Pure Deterministic Audio Helpers (Zero DOM / WebAudio Dependency)
// ---------------------------------------------------------------------------

function clamp(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(min, Math.min(max, value));
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

const EARLY_TAPS_LEFT_MS = Object.freeze([0, 9, 21, 35, 51, 68, 84] as const);
const EARLY_TAPS_RIGHT_MS = Object.freeze([3, 14, 27, 42, 58, 75, 91] as const);
const EARLY_TAP_GAINS = Object.freeze([0.58, -0.46, 0.38, -0.31, 0.25, -0.2, 0.16] as const);

/**
 * Generates a deterministic, decorrelated stereo stone-cave impulse response
 * with pre-delay, 7 asymmetric early reflections, and a progressively
 * high-frequency-damped diffuse exponential tail peak-normalized to <= 0.5.
 */
export function generateCaveReverbIR(
  sampleRate: number,
  options: CaveReverbIrOptions = {},
): StereoImpulseResponse {
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) {
    throw new RangeError(`Invalid sampleRate for cave reverb IR: ${sampleRate}`);
  }

  const durationSec = clamp(options.durationSec ?? 1.65, 0.2, 6.0, 1.65);
  const decay = clamp(options.decay ?? 3.2, 0.5, 12.0, 3.2);
  const preDelayMs = clamp(options.preDelayMs ?? 14, 0, 80, 14);
  const damping = clamp(options.damping ?? 0.55, 0, 0.95, 0.55);
  const seed = (options.seed ?? 0x59454e44) >>> 0;

  const length = Math.max(1, Math.round(sampleRate * durationSec));
  const left = new Float32Array(length);
  const right = new Float32Array(length);

  const preDelaySamples = Math.min(length - 1, Math.round((preDelayMs / 1000) * sampleRate));

  // 1. Early stone-wall reflections (asymmetric L/R timing & alternating polarity)
  for (let tap = 0; tap < EARLY_TAP_GAINS.length; tap++) {
    const gain = EARLY_TAP_GAINS[tap] ?? 0;
    const msL = preDelayMs + (EARLY_TAPS_LEFT_MS[tap] ?? 0);
    const msR = preDelayMs + (EARLY_TAPS_RIGHT_MS[tap] ?? 0);
    const idxL = Math.round((msL / 1000) * sampleRate);
    const idxR = Math.round((msR / 1000) * sampleRate);
    if (idxL >= 0 && idxL < length) {
      left[idxL] = (left[idxL] ?? 0) + gain;
    }
    if (idxR >= 0 && idxR < length) {
      right[idxR] = (right[idxR] ?? 0) + gain;
    }
  }

  // 2. Diffuse reverberant tail with progressive low-pass HF absorption
  const rngL = mulberry32(seed);
  const rngR = mulberry32((seed ^ 0x9e3779b9) >>> 0);
  const tailSpan = Math.max(1, length - preDelaySamples);
  const attackSamples = Math.max(1, Math.round(sampleRate * 0.008));

  let lpL = 0;
  let lpR = 0;
  for (let i = preDelaySamples; i < length; i++) {
    const rel = i - preDelaySamples;
    const t = rel / tailSpan;
    const attack = Math.min(1, rel / attackSamples);
    const env = Math.exp(-decay * t) * (1 - t) * attack;
    const alpha = Math.min(0.95, damping * (0.35 + 0.65 * t));

    const noiseL = rngL() * 2 - 1;
    const noiseR = rngR() * 2 - 1;
    lpL = (1 - alpha) * noiseL + alpha * lpL;
    lpR = (1 - alpha) * noiseR + alpha * lpR;

    left[i] = (left[i] ?? 0) + lpL * env * 0.45;
    right[i] = (right[i] ?? 0) + lpR * env * 0.45;
  }

  // 3. Peak normalization <= 0.5 for safe convolution headroom
  let peak = 0;
  for (let i = 0; i < length; i++) {
    const aL = Math.abs(left[i] ?? 0);
    const aR = Math.abs(right[i] ?? 0);
    if (aL > peak) peak = aL;
    if (aR > peak) peak = aR;
  }
  if (peak > 0.5) {
    const scale = 0.5 / peak;
    for (let i = 0; i < length; i++) {
      left[i] = (left[i] ?? 0) * scale;
      right[i] = (right[i] ?? 0) * scale;
    }
  }

  return { left, right, sampleRate, length };
}

/**
 * Computes smooth, strictly decreasing inverse-distance attenuation with a
 * zero taper at `maxDistance`. Returns 1 at distance <= 0 and 0 at >= maxDistance.
 */
export function computeDistanceAttenuation(
  distance?: number,
  opts: DistanceAttenuationOptions = {},
): number {
  if (distance === undefined || !Number.isFinite(distance) || distance <= 0) {
    return 1;
  }
  const referenceDistance =
    opts.referenceDistance !== undefined &&
    Number.isFinite(opts.referenceDistance) &&
    opts.referenceDistance > 0
      ? opts.referenceDistance
      : 1.0;
  const maxDistance =
    opts.maxDistance !== undefined && Number.isFinite(opts.maxDistance) && opts.maxDistance > 0
      ? opts.maxDistance
      : 24.0;
  const rolloffFactor =
    opts.rolloffFactor !== undefined &&
    Number.isFinite(opts.rolloffFactor) &&
    opts.rolloffFactor >= 0
      ? opts.rolloffFactor
      : 1.0;

  if (distance >= maxDistance) {
    return 0;
  }

  const inv = referenceDistance / (referenceDistance + rolloffFactor * distance);
  const window = 1 - distance / maxDistance;
  return Math.max(0, Math.min(1, inv * window));
}

/**
 * Pure TypeScript RIFF/WAVE PCM decoder supporting 8-bit unsigned and 16-bit
 * signed little-endian PCM (mono or multi-channel). Used both for Node/Vitest
 * verification and as a browser fallback if `decodeAudioData` rejects sub-8kHz
 * 8-bit WAVs.
 */
export function decodeWavPcm(data: ArrayBuffer | Uint8Array): DecodedWavPcm {
  const u8 = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (u8.byteLength < 44) {
    throw new Error(`WAV buffer too short (${u8.byteLength} bytes)`);
  }

  // Verify "RIFF" and "WAVE"
  if (
    u8[0] !== 0x52 ||
    u8[1] !== 0x49 ||
    u8[2] !== 0x46 ||
    u8[3] !== 0x46 ||
    u8[8] !== 0x57 ||
    u8[9] !== 0x41 ||
    u8[10] !== 0x56 ||
    u8[11] !== 0x45
  ) {
    throw new Error('Invalid RIFF/WAVE header');
  }

  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let pos = 12;

  let audioFormat = 0;
  let channels = 0;
  let sampleRate = 0;
  let bitsPerSample = 0;
  let hasFmt = false;

  let dataOffset = -1;
  let dataSize = 0;

  while (pos + 8 <= u8.byteLength) {
    const id0 = u8[pos] ?? 0;
    const id1 = u8[pos + 1] ?? 0;
    const id2 = u8[pos + 2] ?? 0;
    const id3 = u8[pos + 3] ?? 0;
    const chunkSize = dv.getUint32(pos + 4, true);
    const chunkStart = pos + 8;

    // "fmt "
    if (id0 === 0x66 && id1 === 0x6d && id2 === 0x74 && id3 === 0x20) {
      if (chunkSize < 16 || chunkStart + 16 > u8.byteLength) {
        throw new Error('Truncated WAV fmt chunk');
      }
      audioFormat = dv.getUint16(chunkStart, true);
      channels = dv.getUint16(chunkStart + 2, true);
      sampleRate = dv.getUint32(chunkStart + 4, true);
      bitsPerSample = dv.getUint16(chunkStart + 14, true);
      hasFmt = true;
    } else if (id0 === 0x64 && id1 === 0x61 && id2 === 0x74 && id3 === 0x61) {
      // "data"
      dataOffset = chunkStart;
      dataSize = Math.min(chunkSize, Math.max(0, u8.byteLength - chunkStart));
      if (hasFmt) {
        break;
      }
    }

    // Subchunks are word-aligned (padded to even byte boundary)
    pos = chunkStart + chunkSize + (chunkSize & 1);
  }

  if (!hasFmt) {
    throw new Error('WAV file missing fmt chunk');
  }
  if (dataOffset < 0) {
    throw new Error('WAV file missing data chunk');
  }
  if (audioFormat !== 1) {
    throw new Error(`Unsupported WAV audio format: ${audioFormat} (only PCM=1 supported)`);
  }
  if (channels <= 0 || sampleRate <= 0) {
    throw new Error(`Invalid WAV channel/rate metadata: channels=${channels}, rate=${sampleRate}`);
  }
  if (bitsPerSample !== 8 && bitsPerSample !== 16) {
    throw new Error(`Unsupported WAV bit depth: ${bitsPerSample} (expected 8 or 16)`);
  }

  const bytesPerSample = bitsPerSample >> 3;
  const frameStride = bytesPerSample * channels;
  const frameCount = Math.floor(dataSize / frameStride);

  const channelBuffers: Float32Array[] = [];
  for (let c = 0; c < channels; c++) {
    channelBuffers.push(new Float32Array(frameCount));
  }

  if (bitsPerSample === 8) {
    for (let i = 0; i < frameCount; i++) {
      const frameBase = dataOffset + i * frameStride;
      for (let c = 0; c < channels; c++) {
        const raw = u8[frameBase + c] ?? 128;
        const val = Math.max(-1, Math.min(1, (raw - 128) / 128));
        const chBuf = channelBuffers[c];
        if (chBuf) {
          chBuf[i] = val;
        }
      }
    }
  } else {
    for (let i = 0; i < frameCount; i++) {
      const frameBase = dataOffset + i * frameStride;
      for (let c = 0; c < channels; c++) {
        const raw = dv.getInt16(frameBase + c * 2, true);
        const val = Math.max(-1, Math.min(1, raw / 32768));
        const chBuf = channelBuffers[c];
        if (chBuf) {
          chBuf[i] = val;
        }
      }
    }
  }

  return {
    sampleRate,
    channels,
    bitsPerSample,
    samples: channelBuffers,
    durationSec: frameCount / sampleRate,
  };
}

function linearResampleChannel(
  input: Float32Array,
  srcRate: number,
  dstRate: number,
): Float32Array {
  if (srcRate === dstRate || input.length === 0) {
    return input;
  }
  const ratio = srcRate / dstRate;
  const dstLen = Math.max(1, Math.round(input.length / ratio));
  const output = new Float32Array(dstLen);
  const lastIdx = input.length - 1;
  for (let i = 0; i < dstLen; i++) {
    const srcPos = i * ratio;
    const idx0 = Math.min(lastIdx, Math.floor(srcPos));
    const idx1 = Math.min(lastIdx, idx0 + 1);
    const frac = srcPos - idx0;
    const s0 = input[idx0] ?? 0;
    const s1 = input[idx1] ?? 0;
    output[i] = s0 + (s1 - s0) * frac;
  }
  return output;
}

// ---------------------------------------------------------------------------
// Internal URL & Context Helpers
// ---------------------------------------------------------------------------

function normalizeBaseUrl(baseUrl: string): string {
  if (baseUrl.length === 0) {
    return './assets/';
  }
  return baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
}

function resolveAssetUrl(path: string, baseUrl: string): string {
  if (
    path.startsWith('/') ||
    path.startsWith('./') ||
    path.startsWith('../') ||
    path.startsWith('http://') ||
    path.startsWith('https://') ||
    path.startsWith('blob:') ||
    path.startsWith('data:')
  ) {
    return path;
  }
  return `${baseUrl}${path}`;
}

function getBrowserAudioContextCtor(): (new () => AudioContext) | null {
  const g = globalThis as unknown as {
    AudioContext?: new () => AudioContext;
    webkitAudioContext?: new () => AudioContext;
  };
  return g.AudioContext ?? g.webkitAudioContext ?? null;
}

interface ActiveVoice {
  readonly source: AudioBufferSourceNode;
  readonly gainNode: GainNode;
  readonly pannerNode: StereoPannerNode | null;
  cleanedUp: boolean;
}

// ---------------------------------------------------------------------------
// SfxManager Class
// ---------------------------------------------------------------------------

export class SfxManager {
  private readonly baseUrl: string;
  private readonly maxPolyphony: number;
  private readonly referenceDistance: number;
  private readonly maxDistance: number;
  private readonly rolloffFactor: number;
  private readonly reverbWetGainLevel: number;
  private readonly reverbDryGainLevel: number;
  private readonly reverbIrOptions?: CaveReverbIrOptions;
  private readonly fetchFn?: typeof fetch;
  private readonly preloadConcurrency: number;
  private readonly onError?: (sfxId: string, error: unknown) => void;

  private audioContext: AudioContext | null;
  private readonly ownsAudioContext: boolean;
  private sfxBus: GainNode | null = null;
  private dryGain: GainNode | null = null;
  private wetGain: GainNode | null = null;
  private masterGain: GainNode | null = null;
  private convolver: ConvolverNode | null = null;
  private convolverConnected = false;

  private readonly catalog = new Map<string, SfxManifestEntry>();
  private readonly bufferCache = new Map<string, AudioBuffer>();
  private readonly inFlightLoads = new Map<string, Promise<AudioBuffer | null>>();
  private readonly activeVoices: ActiveVoice[] = [];

  private volume: number;
  private muted: boolean;
  private reverbEnabled: boolean;
  private disposed = false;

  constructor(options: SfxManagerOptions = {}) {
    this.audioContext = options.audioContext ?? null;
    this.ownsAudioContext = !options.audioContext;
    this.baseUrl = normalizeBaseUrl(options.baseUrl ?? './assets/');
    this.maxPolyphony = Math.max(1, Math.trunc(options.maxPolyphony ?? 16));
    this.referenceDistance =
      options.referenceDistance !== undefined &&
      Number.isFinite(options.referenceDistance) &&
      options.referenceDistance > 0
        ? options.referenceDistance
        : 1.0;
    this.maxDistance =
      options.maxDistance !== undefined &&
      Number.isFinite(options.maxDistance) &&
      options.maxDistance > 0
        ? options.maxDistance
        : 24.0;
    this.rolloffFactor =
      options.rolloffFactor !== undefined &&
      Number.isFinite(options.rolloffFactor) &&
      options.rolloffFactor >= 0
        ? options.rolloffFactor
        : 1.0;
    this.reverbWetGainLevel = clamp(options.reverbWetGain ?? 0.42, 0, 1, 0.42);
    this.reverbDryGainLevel = clamp(options.reverbDryGain ?? 0.85, 0, 1, 0.85);
    this.reverbIrOptions = options.reverbIrOptions;
    this.volume = clamp(
      options.volume ?? DEFAULT_SETTINGS.sfxVolume,
      0,
      1,
      DEFAULT_SETTINGS.sfxVolume,
    );
    this.muted = Boolean(options.muted ?? DEFAULT_SETTINGS.muted);
    this.reverbEnabled = Boolean(options.dungeonReverb ?? false);
    this.fetchFn =
      options.fetchFn ??
      (typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : undefined);
    this.preloadConcurrency = Math.max(1, Math.trunc(options.preloadConcurrency ?? 8));
    this.onError = options.onError;
  }

  registerCatalog(entries: readonly SfxManifestEntry[]): void {
    if (this.disposed) return;
    for (const entry of entries) {
      this.catalog.set(entry.id, entry);
    }
  }

  async preload(entries: readonly SfxManifestEntry[]): Promise<void> {
    if (this.disposed || entries.length === 0) {
      return;
    }
    this.registerCatalog(entries);

    const queue = entries.filter((entry) => !this.bufferCache.has(entry.id));
    if (queue.length === 0) {
      return;
    }

    let cursor = 0;
    const workerCount = Math.min(this.preloadConcurrency, queue.length);
    const workers: Promise<void>[] = [];

    for (let w = 0; w < workerCount; w++) {
      workers.push(
        (async (): Promise<void> => {
          while (cursor < queue.length && !this.disposed) {
            const idx = cursor;
            cursor += 1;
            const entry = queue[idx];
            if (!entry) break;
            await this.loadEntry(entry);
          }
        })(),
      );
    }

    await Promise.all(workers);
  }

  setBuffer(sfxId: string, buffer: AudioBuffer): void {
    if (this.disposed) return;
    this.bufferCache.set(sfxId, buffer);
  }

  play(sfxId: string, opts: SfxPlayOptions = {}): boolean {
    if (this.disposed) {
      return false;
    }

    const atten = computeDistanceAttenuation(opts.distance, {
      referenceDistance: this.referenceDistance,
      maxDistance: this.maxDistance,
      rolloffFactor: this.rolloffFactor,
    });

    const userGain =
      opts.gain === undefined
        ? 1.0
        : Number.isFinite(opts.gain)
          ? Math.max(0, Math.min(2, opts.gain))
          : 1.0;

    const effectiveGain = atten * userGain;
    if (effectiveGain <= 0) {
      return false;
    }

    const pan =
      opts.pan !== undefined && Number.isFinite(opts.pan)
        ? Math.max(-1, Math.min(1, opts.pan))
        : 0;

    const cached = this.bufferCache.get(sfxId);
    if (cached) {
      const ctx = this.ensureAudioGraph();
      if (!ctx) {
        return false;
      }
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => undefined);
      }
      this.playDecodedBuffer(ctx, cached, effectiveGain, pan);
      return true;
    }

    const entry = this.catalog.get(sfxId);
    if (!entry) {
      return false;
    }

    // Lazy-load registered clip on demand without blocking or throwing
    void this.loadEntry(entry).then((decoded) => {
      if (!decoded || this.disposed) {
        return;
      }
      const ctx = this.ensureAudioGraph();
      if (!ctx) {
        return;
      }
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => undefined);
      }
      this.playDecodedBuffer(ctx, decoded, effectiveGain, pan);
    });
    return true;
  }

  setDungeonReverb(enabled: boolean): void {
    this.reverbEnabled = Boolean(enabled);
    if (this.disposed || this.muted) {
      return;
    }
    if (this.reverbEnabled) {
      this.ensureAudioGraph();
    }
    this.syncReverbRouting();
  }

  setVolume(v: number): void {
    if (!Number.isFinite(v)) {
      return;
    }
    this.volume = Math.max(0, Math.min(1, v));
    // Never emit gain events while muted.
    if (!this.muted) {
      if (!this.masterGain && this.audioContext) {
        this.ensureAudioGraph();
      }
      this.syncMasterGain();
    }
  }

  setMuted(m: boolean): void {
    this.muted = Boolean(m);
    this.syncMasterGain();
    if (!this.muted) {
      if (this.reverbEnabled) {
        this.ensureAudioGraph();
      }
      this.syncReverbRouting();
      if (this.audioContext && this.audioContext.state === 'suspended') {
        void this.audioContext.resume().catch(() => undefined);
      }
    }
  }

  stopAll(): void {
    while (this.activeVoices.length > 0) {
      const voice = this.activeVoices[0];
      if (!voice) break;
      this.releaseVoice(voice, true);
    }
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.stopAll();

    this.safeDisconnect(this.convolver);
    this.safeDisconnect(this.wetGain);
    this.safeDisconnect(this.dryGain);
    this.safeDisconnect(this.sfxBus);
    this.safeDisconnect(this.masterGain);

    this.convolver = null;
    this.convolverConnected = false;
    this.wetGain = null;
    this.dryGain = null;
    this.sfxBus = null;
    this.masterGain = null;

    this.bufferCache.clear();
    this.inFlightLoads.clear();
    this.catalog.clear();

    if (this.ownsAudioContext && this.audioContext) {
      const ctx = this.audioContext;
      this.audioContext = null;
      if (ctx.state !== 'closed') {
        void ctx.close().catch(() => undefined);
      }
    } else {
      this.audioContext = null;
    }
  }

  getVolume(): number {
    return this.volume;
  }

  isMuted(): boolean {
    return this.muted;
  }

  isDungeonReverbEnabled(): boolean {
    return this.reverbEnabled;
  }

  getActiveVoiceCount(): number {
    return this.activeVoices.length;
  }

  getCachedCount(): number {
    return this.bufferCache.size;
  }

  hasCached(sfxId: string): boolean {
    return this.bufferCache.has(sfxId);
  }

  isDisposed(): boolean {
    return this.disposed;
  }

  // -------------------------------------------------------------------------
  // Internal Graph, Reverb & Voice Management
  // -------------------------------------------------------------------------

  private ensureAudioGraph(): AudioContext | null {
    if (this.disposed) {
      return null;
    }
    if (!this.audioContext) {
      const Ctor = getBrowserAudioContextCtor();
      if (!Ctor) {
        return null;
      }
      this.audioContext = new Ctor();
    }
    if (this.audioContext.state === 'closed') {
      return null;
    }

    if (!this.sfxBus || !this.dryGain || !this.wetGain || !this.masterGain) {
      const ctx = this.audioContext;
      this.sfxBus = ctx.createGain();
      this.dryGain = ctx.createGain();
      this.wetGain = ctx.createGain();
      this.masterGain = ctx.createGain();

      this.applyGain(this.sfxBus, 1.0);
      this.applyGain(this.dryGain, this.reverbEnabled ? this.reverbDryGainLevel : 1.0);
      this.applyGain(this.wetGain, this.reverbEnabled ? this.reverbWetGainLevel : 0.0);
      this.applyGain(this.masterGain, this.muted ? 0 : this.volume);

      this.sfxBus.connect(this.dryGain);
      this.dryGain.connect(this.masterGain);
      this.wetGain.connect(this.masterGain);
      this.masterGain.connect(ctx.destination);

      if (this.reverbEnabled) {
        this.syncReverbRouting();
      }
    }

    return this.audioContext;
  }

  private ensureConvolver(ctx: AudioContext): ConvolverNode | null {
    if (this.convolver) {
      return this.convolver;
    }
    if (typeof ctx.createConvolver !== 'function' || typeof ctx.createBuffer !== 'function') {
      return null;
    }
    if (!this.sfxBus) {
      return null;
    }

    const convolver = ctx.createConvolver();
    const ir = generateCaveReverbIR(ctx.sampleRate || 44100, this.reverbIrOptions);
    const irBuffer = ctx.createBuffer(2, ir.length, ir.sampleRate);
    if (typeof irBuffer.copyToChannel === 'function') {
      irBuffer.copyToChannel(ir.left, 0);
      irBuffer.copyToChannel(ir.right, 1);
    } else {
      irBuffer.getChannelData(0).set(ir.left);
      irBuffer.getChannelData(1).set(ir.right);
    }

    // Assign buffer BEFORE connecting convolver to downstream wetGain.
    convolver.buffer = irBuffer;
    this.sfxBus.connect(convolver);
    this.convolver = convolver;
    return convolver;
  }

  private syncReverbRouting(): void {
    const ctx = this.audioContext;
    if (!ctx || !this.dryGain || !this.wetGain || !this.sfxBus) {
      return;
    }

    if (this.reverbEnabled) {
      const convolver = this.ensureConvolver(ctx);
      if (convolver && !this.convolverConnected) {
        convolver.connect(this.wetGain);
        this.convolverConnected = true;
      }
      this.applyGain(this.wetGain, this.reverbWetGainLevel);
      this.applyGain(this.dryGain, this.reverbDryGainLevel);
    } else {
      this.applyGain(this.wetGain, 0);
      this.applyGain(this.dryGain, 1.0);
      if (this.convolver && this.convolverConnected) {
        this.safeDisconnect(this.convolver);
        this.convolverConnected = false;
      }
    }
  }

  private syncMasterGain(): void {
    if (!this.masterGain) {
      return;
    }
    this.applyGain(this.masterGain, this.muted ? 0 : this.volume);
  }

  private applyGain(node: GainNode, value: number): void {
    const now = this.audioContext?.currentTime ?? 0;
    node.gain.setValueAtTime?.(value, now);
    node.gain.value = value;
  }

  private playDecodedBuffer(
    ctx: AudioContext,
    buffer: AudioBuffer,
    gainValue: number,
    panValue: number,
  ): void {
    if (!this.sfxBus) {
      return;
    }

    // Enforce strict FIFO polyphony cap by evicting oldest active voice(s).
    while (this.activeVoices.length >= this.maxPolyphony) {
      const oldest = this.activeVoices[0];
      if (!oldest) break;
      this.releaseVoice(oldest, true);
    }

    const source = ctx.createBufferSource();
    const gainNode = ctx.createGain();
    const pannerNode =
      typeof ctx.createStereoPanner === 'function' ? ctx.createStereoPanner() : null;

    this.applyGain(gainNode, gainValue);
    if (pannerNode) {
      pannerNode.pan.setValueAtTime?.(panValue, ctx.currentTime);
      pannerNode.pan.value = panValue;
    }

    // Assign buffer BEFORE calling start() for WebAudio spec & E2E spy compliance.
    source.buffer = buffer;

    source.connect(gainNode);
    if (pannerNode) {
      gainNode.connect(pannerNode);
      pannerNode.connect(this.sfxBus);
    } else {
      gainNode.connect(this.sfxBus);
    }

    const voice: ActiveVoice = {
      source,
      gainNode,
      pannerNode,
      cleanedUp: false,
    };
    this.activeVoices.push(voice);

    source.onended = (): void => {
      this.releaseVoice(voice, false);
    };

    try {
      source.start();
    } catch {
      this.releaseVoice(voice, false);
    }
  }

  private releaseVoice(voice: ActiveVoice, shouldStop: boolean): void {
    if (voice.cleanedUp) {
      return;
    }
    voice.cleanedUp = true;

    const idx = this.activeVoices.indexOf(voice);
    if (idx >= 0) {
      this.activeVoices.splice(idx, 1);
    }

    voice.source.onended = null;
    if (shouldStop) {
      try {
        voice.source.stop();
      } catch {
        // Already stopped
      }
    }

    this.safeDisconnect(voice.source);
    this.safeDisconnect(voice.gainNode);
    this.safeDisconnect(voice.pannerNode);
  }

  private safeDisconnect(node: AudioNode | null): void {
    if (!node) return;
    try {
      node.disconnect();
    } catch {
      // Already disconnected
    }
  }

  private async loadEntry(entry: SfxManifestEntry): Promise<AudioBuffer | null> {
    const cached = this.bufferCache.get(entry.id);
    if (cached) {
      return cached;
    }

    const inFlight = this.inFlightLoads.get(entry.id);
    if (inFlight) {
      return inFlight;
    }

    if (!this.fetchFn) {
      this.onError?.(entry.id, new Error('fetch is not available in this runtime'));
      return null;
    }

    const url = resolveAssetUrl(entry.path, this.baseUrl);
    const promise = (async (): Promise<AudioBuffer | null> => {
      try {
        const res = await this.fetchFn!(url);
        if (!res.ok) {
          this.onError?.(entry.id, new Error(`HTTP ${res.status} loading SFX ${url}`));
          return null;
        }
        const arrayBuffer = await res.arrayBuffer();
        if (this.disposed) {
          return null;
        }
        const ctx = this.ensureAudioGraph();
        if (!ctx) {
          return null;
        }
        const audioBuffer = await this.decodeWavToAudioBuffer(ctx, arrayBuffer);
        if (!this.disposed) {
          this.bufferCache.set(entry.id, audioBuffer);
        }
        return audioBuffer;
      } catch (err) {
        this.onError?.(entry.id, err);
        return null;
      } finally {
        this.inFlightLoads.delete(entry.id);
      }
    })();

    this.inFlightLoads.set(entry.id, promise);
    return promise;
  }

  private async decodeWavToAudioBuffer(
    ctx: AudioContext,
    arrayBuffer: ArrayBuffer,
  ): Promise<AudioBuffer> {
    if (typeof ctx.decodeAudioData === 'function') {
      try {
        // Always slice(0) so a failing decodeAudioData does not detach arrayBuffer.
        return await ctx.decodeAudioData(arrayBuffer.slice(0));
      } catch {
        // Fall through to pure-TS RIFF/WAVE PCM decoder below
      }
    }

    const decoded = decodeWavPcm(arrayBuffer);
    const targetSampleRate = decoded.sampleRate < 8000 ? 8000 : decoded.sampleRate;
    const resampledChannels = decoded.samples.map((ch) =>
      linearResampleChannel(ch, decoded.sampleRate, targetSampleRate),
    );
    const frameLength = Math.max(1, resampledChannels[0]?.length ?? 1);
    const audioBuffer = ctx.createBuffer(decoded.channels, frameLength, targetSampleRate);

    for (let c = 0; c < decoded.channels; c++) {
      const data = resampledChannels[c];
      if (!data) continue;
      if (typeof audioBuffer.copyToChannel === 'function') {
        audioBuffer.copyToChannel(data, c);
      } else {
        audioBuffer.getChannelData(c).set(data);
      }
    }

    return audioBuffer;
  }
}
