import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import {
  CmfPlayer,
  CmfSequencer,
  OPL2_CHANNEL_CAR_OFFSETS,
  OPL2_CHANNEL_MOD_OFFSETS,
  OPL2_REG_AR_DR_BASE,
  OPL2_REG_CHAR_BASE,
  OPL2_REG_FB_CONN_BASE,
  OPL2_REG_FNUM_LOW_BASE,
  OPL2_REG_KEYON_BLOCK_BASE,
  OPL2_REG_KSL_TL_BASE,
  OPL2_REG_RHYTHM,
  OPL2_REG_SL_RR_BASE,
  OPL2_REG_TEST_WAVE_SELECT,
  OPL2_REG_WAVE_BASE,
  OPL2_RHYTHM_AM_DEPTH,
  OPL2_RHYTHM_BD,
  OPL2_RHYTHM_ENABLE,
  OPL2_RHYTHM_HH,
  OPL2_RHYTHM_SD,
  OPL2_RHYTHM_TC,
  OPL2_RHYTHM_TOM,
  OPL2_RHYTHM_VIB_DEPTH,
  OPL2_WAVE_SELECT_ENABLE,
  OPL2_WORKLET_PROCESSOR_NAME,
  Opl2Synth,
  Opl2WorkletProcessor,
  SfxManager,
  computeDistanceAttenuation,
  decodeWavPcm,
  generateCaveReverbIR,
  midiNoteToOplFreq,
  parseCmf,
  renderCmfPcm,
} from '../src/audio/index';
import { MUSIC_MOODS } from '../src/engine/types';
import type { AssetManifest, CmfManifestEntry, SfxManifestEntry } from '../src/engine/types';

// ---------------------------------------------------------------------------
// Asset Helpers & Signal Analysis Utilities
// ---------------------------------------------------------------------------

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const ASSETS_DIR = resolve(REPO_ROOT, 'public/assets');

function readManifest(): AssetManifest {
  const raw = readFileSync(resolve(ASSETS_DIR, 'manifest.json'), 'utf8');
  return JSON.parse(raw) as AssetManifest;
}

function readAssetBytes(relPath: string): Uint8Array {
  const buf = readFileSync(resolve(ASSETS_DIR, relPath));
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}

function computeRms(buf: Float32Array, start = 0, end = buf.length): number {
  const s = Math.max(0, start);
  const e = Math.min(buf.length, end);
  if (e <= s) return 0;
  let sumSq = 0;
  for (let i = s; i < e; i++) {
    const v = buf[i] ?? 0;
    sumSq += v * v;
  }
  return Math.sqrt(sumSq / (e - s));
}

function computePeak(buf: Float32Array, start = 0, end = buf.length): number {
  const s = Math.max(0, start);
  const e = Math.min(buf.length, end);
  let peak = 0;
  for (let i = s; i < e; i++) {
    const a = Math.abs(buf[i] ?? 0);
    if (a > peak) peak = a;
  }
  return peak;
}

function computeRmsDiff(a: Float32Array, b: Float32Array): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < len; i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    sumSq += d * d;
  }
  return Math.sqrt(sumSq / len);
}

function computeHfEnergyRatio(buf: Float32Array, start = 0, end = buf.length): number {
  const s = Math.max(0, start);
  const e = Math.min(buf.length, end);
  if (e - s < 2) return 0;
  let diffSq = 0;
  let sigSq = 0;
  for (let i = s + 1; i < e; i++) {
    const cur = buf[i] ?? 0;
    const prev = buf[i - 1] ?? 0;
    const d = cur - prev;
    diffSq += d * d;
    sigSq += cur * cur;
  }
  return diffSq / (sigSq + 1e-12);
}

function assertAllFiniteAndBounded(buf: Float32Array, bound = 1.0): void {
  let nonFiniteCount = 0;
  let maxAbs = 0;
  for (let i = 0; i < buf.length; i++) {
    const v = buf[i] ?? Number.NaN;
    if (!Number.isFinite(v)) {
      nonFiniteCount += 1;
      continue;
    }
    const a = Math.abs(v);
    if (a > maxAbs) {
      maxAbs = a;
    }
  }
  expect(nonFiniteCount).toBe(0);
  expect(maxAbs).toBeLessThanOrEqual(bound);
}

/** Build a disk-backed fetchFn for public/assets/ with call tracking & optional failure injection. */
function createDiskFetchFn(opts?: { failUrls?: ReadonlySet<string> }): {
  fetchFn: typeof fetch;
  urlsFetched: string[];
} {
  const urlsFetched: string[] = [];
  const fetchFn = (async (input: RequestInfo | URL): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    urlsFetched.push(url);
    if (opts?.failUrls?.has(url)) {
      return {
        ok: false,
        status: 404,
        arrayBuffer: async () => new ArrayBuffer(0),
      } as unknown as Response;
    }
    const stripped = url.replace(/^\.\/assets\//, '').replace(/^\/assets\//, '');
    const fullPath = resolve(ASSETS_DIR, stripped);
    if (!existsSync(fullPath)) {
      return {
        ok: false,
        status: 404,
        arrayBuffer: async () => new ArrayBuffer(0),
      } as unknown as Response;
    }
    const bytes = readAssetBytes(stripped);
    const copy = bytes.slice().buffer;
    return {
      ok: true,
      status: 200,
      arrayBuffer: async () => copy,
    } as unknown as Response;
  }) as unknown as typeof fetch;

  return { fetchFn, urlsFetched };
}

// ---------------------------------------------------------------------------
// Lightweight Deterministic WebAudio Mock for Node/Vitest Runtime Tests
// ---------------------------------------------------------------------------

interface MockGainEvent {
  readonly kind: 'set' | 'setValueAtTime' | 'linearRamp';
  readonly value: number;
  readonly time: number;
}

interface MockGainNode {
  readonly gain: {
    value: number;
    setValueAtTime(v: number, t: number): void;
    linearRampToValueAtTime(v: number, t: number): void;
    cancelScheduledValues(t: number): void;
  };
  readonly events: MockGainEvent[];
  connected: boolean;
  disconnected: boolean;
  connect(dest: unknown): unknown;
  disconnect(): void;
}

interface MockPannerNode {
  readonly pan: {
    value: number;
    setValueAtTime(v: number, t: number): void;
  };
  connected: boolean;
  disconnected: boolean;
  connect(dest: unknown): unknown;
  disconnect(): void;
}

interface MockConvolverNode {
  buffer: AudioBuffer | null;
  connected: boolean;
  disconnected: boolean;
  bufferAssignedBeforeConnect: boolean;
  connect(dest: unknown): unknown;
  disconnect(): void;
}

interface MockBufferSourceNode {
  buffer: AudioBuffer | null;
  loop: boolean;
  onended: (() => void) | null;
  started: boolean;
  stopped: boolean;
  connected: boolean;
  disconnected: boolean;
  bufferAssignedBeforeStart: boolean;
  connect(dest: unknown): unknown;
  disconnect(): void;
  start(): void;
  stop(): void;
  triggerEnded(): void;
}

interface MockWorkletNode {
  readonly processorName: string;
  readonly messages: unknown[];
  readonly port: {
    onmessage: ((ev: MessageEvent<unknown>) => void) | null;
    postMessage(msg: unknown): void;
  };
  connected: boolean;
  disconnected: boolean;
  connect(dest: unknown): unknown;
  disconnect(): void;
}

interface MockAudioContextHarness {
  readonly ctx: AudioContext;
  readonly workletFactory: (ctx: AudioContext, name: string) => AudioWorkletNode;
  readonly gainNodes: MockGainNode[];
  readonly pannerNodes: MockPannerNode[];
  readonly convolverNodes: MockConvolverNode[];
  readonly sourceNodes: MockBufferSourceNode[];
  readonly workletNodes: MockWorkletNode[];
  readonly addModuleUrls: string[];
  getResumeCount(): number;
  getCloseCount(): number;
  getState(): AudioContextState;
}

function createMockAudioContext(opts?: {
  initialState?: AudioContextState;
  sampleRate?: number;
  rejectDecodeAudioData?: boolean;
  disableAudioWorklet?: boolean;
}): MockAudioContextHarness {
  let state: AudioContextState = opts?.initialState ?? 'suspended';
  const sampleRate = opts?.sampleRate ?? 44100;
  let resumeCount = 0;
  let closeCount = 0;

  const gainNodes: MockGainNode[] = [];
  const pannerNodes: MockPannerNode[] = [];
  const convolverNodes: MockConvolverNode[] = [];
  const sourceNodes: MockBufferSourceNode[] = [];
  const workletNodes: MockWorkletNode[] = [];
  const addModuleUrls: string[] = [];

  const createBuffer = (channels: number, length: number, sr: number): AudioBuffer => {
    const channelData: Float32Array[] = [];
    for (let c = 0; c < channels; c++) {
      channelData.push(new Float32Array(length));
    }
    return {
      numberOfChannels: channels,
      length,
      sampleRate: sr,
      duration: length / sr,
      getChannelData: (c: number) => channelData[c] ?? new Float32Array(length),
      copyToChannel: (src: Float32Array, c: number) => {
        const dst = channelData[c];
        if (dst) {
          dst.set(src.subarray(0, dst.length));
        }
      },
    } as unknown as AudioBuffer;
  };

  const ctxObj = {
    get state(): AudioContextState {
      return state;
    },
    sampleRate,
    currentTime: 0,
    destination: { kind: 'destination' },
    resume: async (): Promise<void> => {
      resumeCount += 1;
      if (state === 'suspended') {
        state = 'running';
      }
    },
    close: async (): Promise<void> => {
      closeCount += 1;
      state = 'closed';
    },
    createGain: (): GainNode => {
      let currentValue = 1;
      const events: MockGainEvent[] = [];
      const node: MockGainNode = {
        gain: {
          get value() {
            return currentValue;
          },
          set value(v: number) {
            currentValue = v;
            events.push({ kind: 'set', value: v, time: 0 });
          },
          setValueAtTime(v: number, t: number) {
            currentValue = v;
            events.push({ kind: 'setValueAtTime', value: v, time: t });
          },
          linearRampToValueAtTime(v: number, t: number) {
            currentValue = v;
            events.push({ kind: 'linearRamp', value: v, time: t });
          },
          cancelScheduledValues() {
            // no-op
          },
        },
        events,
        connected: false,
        disconnected: false,
        connect(dest: unknown) {
          this.connected = true;
          this.disconnected = false;
          return dest;
        },
        disconnect() {
          this.connected = false;
          this.disconnected = true;
        },
      };
      gainNodes.push(node);
      return node as unknown as GainNode;
    },
    createStereoPanner: (): StereoPannerNode => {
      let panVal = 0;
      const node: MockPannerNode = {
        pan: {
          get value() {
            return panVal;
          },
          set value(v: number) {
            panVal = v;
          },
          setValueAtTime(v: number) {
            panVal = v;
          },
        },
        connected: false,
        disconnected: false,
        connect(dest: unknown) {
          this.connected = true;
          this.disconnected = false;
          return dest;
        },
        disconnect() {
          this.connected = false;
          this.disconnected = true;
        },
      };
      pannerNodes.push(node);
      return node as unknown as StereoPannerNode;
    },
    createConvolver: (): ConvolverNode => {
      const node: MockConvolverNode = {
        buffer: null,
        connected: false,
        disconnected: false,
        bufferAssignedBeforeConnect: false,
        connect(dest: unknown) {
          if (this.buffer !== null && this.buffer.length > 0) {
            this.bufferAssignedBeforeConnect = true;
          }
          this.connected = true;
          this.disconnected = false;
          return dest;
        },
        disconnect() {
          this.connected = false;
          this.disconnected = true;
        },
      };
      convolverNodes.push(node);
      return node as unknown as ConvolverNode;
    },
    createBufferSource: (): AudioBufferSourceNode => {
      const node: MockBufferSourceNode = {
        buffer: null,
        loop: false,
        onended: null,
        started: false,
        stopped: false,
        connected: false,
        disconnected: false,
        bufferAssignedBeforeStart: false,
        connect(dest: unknown) {
          this.connected = true;
          this.disconnected = false;
          return dest;
        },
        disconnect() {
          this.connected = false;
          this.disconnected = true;
        },
        start() {
          this.bufferAssignedBeforeStart = this.buffer !== null && this.buffer.duration > 0;
          this.started = true;
        },
        stop() {
          this.stopped = true;
        },
        triggerEnded() {
          this.onended?.();
        },
      };
      sourceNodes.push(node);
      return node as unknown as AudioBufferSourceNode;
    },
    createBuffer,
    decodeAudioData: async (ab: ArrayBuffer): Promise<AudioBuffer> => {
      if (opts?.rejectDecodeAudioData) {
        throw new Error('Simulated decodeAudioData rejection');
      }
      const decoded = decodeWavPcm(ab);
      const len = decoded.samples[0]?.length ?? 1;
      const buf = createBuffer(decoded.channels, len, decoded.sampleRate);
      for (let c = 0; c < decoded.channels; c++) {
        const ch = decoded.samples[c];
        if (ch) buf.copyToChannel(ch, c);
      }
      return buf;
    },
    audioWorklet: opts?.disableAudioWorklet
      ? undefined
      : {
          addModule: async (url: string): Promise<void> => {
            addModuleUrls.push(url);
          },
        },
  };

  const workletFactory = (_ctx: AudioContext, processorName: string): AudioWorkletNode => {
    const messages: unknown[] = [];
    const node: MockWorkletNode = {
      processorName,
      messages,
      port: {
        onmessage: null,
        postMessage(msg: unknown) {
          messages.push(msg);
        },
      },
      connected: false,
      disconnected: false,
      connect(dest: unknown) {
        this.connected = true;
        this.disconnected = false;
        return dest;
      },
      disconnect() {
        this.connected = false;
        this.disconnected = true;
      },
    };
    workletNodes.push(node);
    return node as unknown as AudioWorkletNode;
  };

  return {
    ctx: ctxObj as unknown as AudioContext,
    workletFactory,
    gainNodes,
    pannerNodes,
    convolverNodes,
    sourceNodes,
    workletNodes,
    addModuleUrls,
    getResumeCount: () => resumeCount,
    getCloseCount: () => closeCount,
    getState: () => state,
  };
}

/**
 * Helper to synthesize a minimal valid CMF v1.1 binary buffer for targeted
 * running-status, Note-On vel-0, and rhythm-mode sequencer unit tests.
 */
function buildSyntheticCmf(opts: {
  instruments: Uint8Array[];
  midiBytes: number[];
  ticksPerQuarter?: number;
  ticksPerSecond?: number;
}): Uint8Array {
  const headerLen = 40;
  const instOffset = headerLen;
  const musicOffset = instOffset + opts.instruments.length * 16;
  const totalLen = musicOffset + opts.midiBytes.length;
  const out = new Uint8Array(totalLen);
  const dv = new DataView(out.buffer);

  // "CTMF" v1.1
  out[0] = 0x43;
  out[1] = 0x54;
  out[2] = 0x4d;
  out[3] = 0x46;
  out[4] = 1; // minor
  out[5] = 1; // major
  dv.setUint16(6, instOffset, true);
  dv.setUint16(8, musicOffset, true);
  dv.setUint16(10, opts.ticksPerQuarter ?? 48, true);
  dv.setUint16(12, opts.ticksPerSecond ?? 96, true);
  out[20] = 1; // ch 0 in use
  dv.setUint16(36, opts.instruments.length, true);
  dv.setUint16(38, 120, true);

  for (let i = 0; i < opts.instruments.length; i++) {
    const patch = opts.instruments[i];
    if (patch) {
      out.set(patch.subarray(0, 16), instOffset + i * 16);
    }
  }
  out.set(opts.midiBytes, musicOffset);
  return out;
}

// ---------------------------------------------------------------------------
// Suite 1: YM3812 OPL2 FM Synthesizer DSP (`src/audio/opl2-synth.ts`)
// ---------------------------------------------------------------------------

describe('Suite 1: YM3812 OPL2 FM Synthesizer DSP', () => {
  const SAMPLE_RATE = 44100;

  function configurePureCarrier(
    synth: Opl2Synth,
    ch: number,
    opts: {
      ws?: number;
      tl?: number;
      ksl?: number;
      ar?: number;
      dr?: number;
      sl?: number;
      rr?: number;
      egt?: boolean;
      ksr?: boolean;
      am?: boolean;
      vib?: boolean;
      mult?: number;
      fnum?: number;
      block?: number;
      waveSelectEnable?: boolean;
    } = {},
  ): void {
    const modOff = OPL2_CHANNEL_MOD_OFFSETS[ch] ?? 0;
    const carOff = OPL2_CHANNEL_CAR_OFFSETS[ch] ?? 3;
    synth.writeReg(
      OPL2_REG_TEST_WAVE_SELECT,
      opts.waveSelectEnable === false ? 0x00 : OPL2_WAVE_SELECT_ENABLE,
    );
    // Silence modulator completely (TL=63) in additive or FM carrier-only setup
    synth.writeReg(OPL2_REG_CHAR_BASE + modOff, 0x21);
    synth.writeReg(OPL2_REG_KSL_TL_BASE + modOff, 63);
    synth.writeReg(OPL2_REG_AR_DR_BASE + modOff, 0xf0);
    synth.writeReg(OPL2_REG_SL_RR_BASE + modOff, 0x0f);

    const charByte =
      (opts.am ? 0x80 : 0) |
      (opts.vib ? 0x40 : 0) |
      ((opts.egt ?? true) ? 0x20 : 0) |
      (opts.ksr ? 0x10 : 0) |
      ((opts.mult ?? 1) & 0x0f);
    const kslTlByte = (((opts.ksl ?? 0) & 0x03) << 6) | ((opts.tl ?? 0) & 0x3f);
    const arDrByte = (((opts.ar ?? 15) & 0x0f) << 4) | ((opts.dr ?? 0) & 0x0f);
    const slRrByte = (((opts.sl ?? 0) & 0x0f) << 4) | ((opts.rr ?? 8) & 0x0f);

    synth.writeReg(OPL2_REG_CHAR_BASE + carOff, charByte);
    synth.writeReg(OPL2_REG_KSL_TL_BASE + carOff, kslTlByte);
    synth.writeReg(OPL2_REG_AR_DR_BASE + carOff, arDrByte);
    synth.writeReg(OPL2_REG_SL_RR_BASE + carOff, slRrByte);
    synth.writeReg(OPL2_REG_WAVE_BASE + carOff, (opts.ws ?? 0) & 0x03);
    synth.writeReg(OPL2_REG_FB_CONN_BASE + ch, 0x00);

    const fnum = opts.fnum ?? 580; // A4 @ block 4
    const block = opts.block ?? 4;
    synth.writeReg(OPL2_REG_FNUM_LOW_BASE + ch, fnum & 0xff);
    synth.writeReg(
      OPL2_REG_KEYON_BLOCK_BASE + ch,
      0x20 | ((block & 0x07) << 2) | ((fnum >> 8) & 0x03),
    );
  }

  it('synthesizes all 4 OPL2 waveforms (WS 0..3) and gates them via 0x01 bit 5 without clobbering stored WS', () => {
    const waves: Float32Array[] = [];
    for (let ws = 0; ws < 4; ws++) {
      const synth = new Opl2Synth(SAMPLE_RATE);
      configurePureCarrier(synth, 0, { ws, tl: 0, waveSelectEnable: true });
      const buf = synth.renderBlock(new Float32Array(512));
      assertAllFiniteAndBounded(buf);
      waves.push(buf);
    }

    const [w0, w1, w2, w3] = waves;
    expect(w0 && w1 && w2 && w3).toBeTruthy();
    if (!w0 || !w1 || !w2 || !w3) return;

    // WS=0 (sine): both positive and negative peaks
    let max0 = -Infinity;
    let min0 = Infinity;
    for (let i = 0; i < w0.length; i++) {
      const v = w0[i] ?? 0;
      if (v > max0) max0 = v;
      if (v < min0) min0 = v;
    }
    expect(max0).toBeGreaterThan(0.05);
    expect(min0).toBeLessThan(-0.05);

    // WS=1 (half-sine): non-negative, > 30% exact zeros, positive peaks
    let zeros1 = 0;
    let min1 = Infinity;
    let max1 = 0;
    for (let i = 0; i < w1.length; i++) {
      const v = w1[i] ?? 0;
      if (v < min1) min1 = v;
      if (v === 0) zeros1 += 1;
      if (v > max1) max1 = v;
    }
    expect(min1).toBeGreaterThanOrEqual(-1e-6);
    expect(zeros1 / w1.length).toBeGreaterThan(0.3);
    expect(max1).toBeGreaterThan(0.05);

    // WS=2 (abs-sine): non-negative, < 15% zeros, distinct from WS=1
    let zeros2 = 0;
    let min2 = Infinity;
    for (let i = 0; i < w2.length; i++) {
      const v = w2[i] ?? 0;
      if (v < min2) min2 = v;
      if (Math.abs(v) < 1e-6) zeros2 += 1;
    }
    expect(min2).toBeGreaterThanOrEqual(-1e-6);
    expect(zeros2 / w2.length).toBeLessThan(0.15);
    expect(computeRmsDiff(w1, w2)).toBeGreaterThan(0.05);

    // WS=3 (pulse-sine): non-negative, > 40% zeros, distinct from WS=1 & WS=2
    let zeros3 = 0;
    let min3 = Infinity;
    for (let i = 0; i < w3.length; i++) {
      const v = w3[i] ?? 0;
      if (v < min3) min3 = v;
      if (v === 0) zeros3 += 1;
    }
    expect(min3).toBeGreaterThanOrEqual(-1e-6);
    expect(zeros3 / w3.length).toBeGreaterThan(0.4);
    expect(computeRmsDiff(w3, w1)).toBeGreaterThan(0.05);
    expect(computeRmsDiff(w3, w2)).toBeGreaterThan(0.05);

    // Gating via 0x01 bit 5 = 0 forces WS=0 without clobbering stored op.ws
    const gatedSynth = new Opl2Synth(SAMPLE_RATE);
    configurePureCarrier(gatedSynth, 0, { ws: 1, tl: 0, waveSelectEnable: false });
    const gatedBuf = gatedSynth.renderBlock(new Float32Array(512));
    expect(computeRmsDiff(gatedBuf, w0)).toBeLessThan(1e-6);

    // Re-enabling 0x01 bit 5 immediately restores stored WS=1 without rewriting 0xE3
    gatedSynth.writeReg(OPL2_REG_TEST_WAVE_SELECT, OPL2_WAVE_SELECT_ENABLE);
    const restoredBuf = gatedSynth.renderBlock(new Float32Array(512));
    let restoredMin = Infinity;
    for (let i = 0; i < restoredBuf.length; i++) {
      const v = restoredBuf[i] ?? 0;
      if (v < restoredMin) restoredMin = v;
    }
    expect(restoredMin).toBeGreaterThanOrEqual(-1e-6);
  });

  it('differentiates FM (CONN=0) vs Additive (CONN=1) synthesis', () => {
    const renderMode = (conn: number): Float32Array => {
      const synth = new Opl2Synth(SAMPLE_RATE);
      synth.writeReg(OPL2_REG_TEST_WAVE_SELECT, OPL2_WAVE_SELECT_ENABLE);
      synth.writeReg(OPL2_REG_CHAR_BASE + 0x00, 0x22); // EGT=1, MULT=2
      synth.writeReg(OPL2_REG_KSL_TL_BASE + 0x00, 12); // mod TL=12
      synth.writeReg(OPL2_REG_AR_DR_BASE + 0x00, 0xf0);
      synth.writeReg(OPL2_REG_SL_RR_BASE + 0x00, 0x0f);

      synth.writeReg(OPL2_REG_CHAR_BASE + 0x03, 0x21); // EGT=1, MULT=1
      synth.writeReg(OPL2_REG_KSL_TL_BASE + 0x03, 8); // car TL=8
      synth.writeReg(OPL2_REG_AR_DR_BASE + 0x03, 0xf0);
      synth.writeReg(OPL2_REG_SL_RR_BASE + 0x03, 0x0f);

      synth.writeReg(OPL2_REG_FB_CONN_BASE + 0, conn & 1);
      synth.writeReg(OPL2_REG_FNUM_LOW_BASE + 0, 580 & 0xff);
      synth.writeReg(OPL2_REG_KEYON_BLOCK_BASE + 0, 0x20 | (4 << 2) | (580 >> 8));
      return synth.renderBlock(new Float32Array(2048));
    };

    const fmBuf = renderMode(0);
    const addBuf = renderMode(1);
    assertAllFiniteAndBounded(fmBuf);
    assertAllFiniteAndBounded(addBuf);

    expect(computeRms(fmBuf)).toBeGreaterThan(0.05);
    expect(computeRms(addBuf)).toBeGreaterThan(0.05);
    expect(computeRmsDiff(fmBuf, addBuf)).toBeGreaterThan(0.05);
    expect(Math.abs(computeHfEnergyRatio(fmBuf) - computeHfEnergyRatio(addBuf))).toBeGreaterThan(
      0.005,
    );
  });

  it('applies modulator self-feedback (FB 0..7) with richer high-frequency harmonics and strict bounds', () => {
    const renderFb = (fb: number): Float32Array => {
      const synth = new Opl2Synth(SAMPLE_RATE);
      synth.writeReg(OPL2_REG_CHAR_BASE + 0x00, 0x21);
      synth.writeReg(OPL2_REG_KSL_TL_BASE + 0x00, 16);
      synth.writeReg(OPL2_REG_AR_DR_BASE + 0x00, 0xf0);
      synth.writeReg(OPL2_REG_SL_RR_BASE + 0x00, 0x0f);

      synth.writeReg(OPL2_REG_CHAR_BASE + 0x03, 0x21);
      synth.writeReg(OPL2_REG_KSL_TL_BASE + 0x03, 4);
      synth.writeReg(OPL2_REG_AR_DR_BASE + 0x03, 0xf0);
      synth.writeReg(OPL2_REG_SL_RR_BASE + 0x03, 0x0f);

      synth.writeReg(OPL2_REG_FB_CONN_BASE + 0, (fb & 0x07) << 1);
      synth.writeReg(OPL2_REG_FNUM_LOW_BASE + 0, 580 & 0xff);
      synth.writeReg(OPL2_REG_KEYON_BLOCK_BASE + 0, 0x20 | (4 << 2) | (580 >> 8));
      return synth.renderBlock(new Float32Array(2048));
    };

    const fb0 = renderFb(0);
    const fb7 = renderFb(7);
    assertAllFiniteAndBounded(fb0);
    assertAllFiniteAndBounded(fb7);

    expect(computeRmsDiff(fb0, fb7)).toBeGreaterThan(0.02);
    expect(computeHfEnergyRatio(fb7)).toBeGreaterThan(computeHfEnergyRatio(fb0));
  });

  it('implements ADSR envelope phases (Attack, Decay, Sustain, Release) for sustained (EGT=1) and percussive (EGT=0) modes', () => {
    // Sustained mode (EGT=1)
    const synth = new Opl2Synth(SAMPLE_RATE);
    configurePureCarrier(synth, 0, {
      tl: 0,
      ar: 8,
      dr: 8,
      sl: 8,
      rr: 8,
      egt: true,
    });

    const holdSamples = Math.round(SAMPLE_RATE * 0.45);
    const holdBuf = synth.renderBlock(new Float32Array(holdSamples));
    assertAllFiniteAndBounded(holdBuf);

    // Attack rises from near-zero in first 5 ms to peak around 25-60 ms
    const earlyAttackRms = computeRms(holdBuf, 0, Math.round(SAMPLE_RATE * 0.005));
    const attackPeakRms = computeRms(
      holdBuf,
      Math.round(SAMPLE_RATE * 0.025),
      Math.round(SAMPLE_RATE * 0.06),
    );
    expect(attackPeakRms).toBeGreaterThan(earlyAttackRms * 2);

    // Decay settles to non-zero sustain below peak
    const sustainRms = computeRms(
      holdBuf,
      Math.round(SAMPLE_RATE * 0.35),
      Math.round(SAMPLE_RATE * 0.45),
    );
    expect(sustainRms).toBeLessThan(attackPeakRms * 0.85);
    expect(sustainRms).toBeGreaterThan(0.01);

    // Key-off triggers release toward silence
    synth.writeReg(OPL2_REG_KEYON_BLOCK_BASE + 0, (4 << 2) | (580 >> 8));
    const releaseBuf = synth.renderBlock(new Float32Array(Math.round(SAMPLE_RATE * 0.45)));
    assertAllFiniteAndBounded(releaseBuf);
    const lateReleaseRms = computeRms(
      releaseBuf,
      Math.round(SAMPLE_RATE * 0.35),
      Math.round(SAMPLE_RATE * 0.45),
    );
    expect(lateReleaseRms).toBeLessThan(sustainRms * 0.25);

    // Percussive mode (EGT=0): continues releasing past sustain level while key held
    const percSynth = new Opl2Synth(SAMPLE_RATE);
    configurePureCarrier(percSynth, 0, {
      tl: 0,
      ar: 15,
      dr: 9,
      sl: 4,
      rr: 8,
      egt: false,
    });
    const percBuf = percSynth.renderBlock(new Float32Array(Math.round(SAMPLE_RATE * 0.5)));
    assertAllFiniteAndBounded(percBuf);
    const earlyHoldRms = computeRms(percBuf, 0, Math.round(SAMPLE_RATE * 0.05));
    const lateHoldRms = computeRms(
      percBuf,
      Math.round(SAMPLE_RATE * 0.4),
      Math.round(SAMPLE_RATE * 0.5),
    );
    expect(lateHoldRms).toBeLessThan(earlyHoldRms * 0.5);
  });

  it('scales output monotonically with Total Level (TL) and Key Scale Level (KSL=3)', () => {
    const tls = [0, 16, 32, 48, 63];
    const rmsList: number[] = [];
    for (const tl of tls) {
      const synth = new Opl2Synth(SAMPLE_RATE);
      configurePureCarrier(synth, 0, { tl });
      const buf = synth.renderBlock(new Float32Array(1024));
      rmsList.push(computeRms(buf));
    }

    expect(rmsList[0]!).toBeGreaterThan(rmsList[1]!);
    expect(rmsList[1]!).toBeGreaterThan(rmsList[2]!);
    expect(rmsList[2]!).toBeGreaterThan(rmsList[3]!);
    expect(rmsList[3]!).toBeGreaterThanOrEqual(rmsList[4]!);

    // KSL=3 (6 dB/oct): block 6 has significantly lower RMS than block 1
    const sLow = new Opl2Synth(SAMPLE_RATE);
    configurePureCarrier(sLow, 0, { tl: 4, ksl: 3, block: 1, fnum: 580 });
    const rmsBlock1 = computeRms(sLow.renderBlock(new Float32Array(2048)));

    const sHigh = new Opl2Synth(SAMPLE_RATE);
    configurePureCarrier(sHigh, 0, { tl: 4, ksl: 3, block: 6, fnum: 580 });
    const rmsBlock6 = computeRms(sHigh.renderBlock(new Float32Array(2048)));

    expect(rmsBlock6).toBeLessThan(rmsBlock1 * 0.85);

    // KSR=1 (Key Scale Rate): high-pitched note decays noticeably faster than KSR=0
    const sKsrOff = new Opl2Synth(SAMPLE_RATE);
    configurePureCarrier(sKsrOff, 0, {
      tl: 0,
      ar: 15,
      dr: 6,
      sl: 15,
      rr: 6,
      egt: false,
      ksr: false,
      block: 6,
      fnum: 768,
    });
    const ksrOffBuf = sKsrOff.renderBlock(new Float32Array(Math.round(SAMPLE_RATE * 0.25)));

    const sKsrOn = new Opl2Synth(SAMPLE_RATE);
    configurePureCarrier(sKsrOn, 0, {
      tl: 0,
      ar: 15,
      dr: 6,
      sl: 15,
      rr: 6,
      egt: false,
      ksr: true,
      block: 6,
      fnum: 768,
    });
    const ksrOnBuf = sKsrOn.renderBlock(new Float32Array(Math.round(SAMPLE_RATE * 0.25)));

    const lateStart = Math.round(SAMPLE_RATE * 0.12);
    expect(computeRms(ksrOnBuf, lateStart)).toBeLessThan(computeRms(ksrOffBuf, lateStart) * 0.7);
  });

  it('applies AM (~3.7 Hz tremolo) and VIB (~6.1 Hz vibrato) LFOs', () => {
    const measureAmRatio = (amEnabled: boolean): number => {
      const synth = new Opl2Synth(SAMPLE_RATE);
      synth.writeReg(OPL2_REG_RHYTHM, OPL2_RHYTHM_AM_DEPTH);
      configurePureCarrier(synth, 0, { tl: 4, am: amEnabled });
      const buf = synth.renderBlock(new Float32Array(Math.round(SAMPLE_RATE * 0.6)));
      const winSize = Math.round(SAMPLE_RATE * 0.05);
      let minRms = Infinity;
      let maxRms = 0;
      for (let off = 0; off + winSize <= buf.length; off += winSize) {
        const r = computeRms(buf, off, off + winSize);
        if (r < minRms) minRms = r;
        if (r > maxRms) maxRms = r;
      }
      return maxRms / Math.max(1e-9, minRms);
    };

    expect(measureAmRatio(true)).toBeGreaterThan(1.15);
    expect(measureAmRatio(false)).toBeLessThan(1.05);

    const renderVib = (vibEnabled: boolean): Float32Array => {
      const synth = new Opl2Synth(SAMPLE_RATE);
      synth.writeReg(OPL2_REG_RHYTHM, OPL2_RHYTHM_VIB_DEPTH);
      configurePureCarrier(synth, 0, { tl: 4, vib: vibEnabled });
      return synth.renderBlock(new Float32Array(Math.round(SAMPLE_RATE * 0.5)));
    };

    const vibOn = renderVib(true);
    const vibOff = renderVib(false);
    expect(computeRmsDiff(vibOn, vibOff)).toBeGreaterThan(0.02);
  });

  it('synthesizes all 5 OPL2 Rhythm Mode percussion voices (BD, SD, TOM, TC, HH) with LFSR noise', () => {
    const renderDrum = (drumBit: number): Float32Array => {
      const synth = new Opl2Synth(SAMPLE_RATE);
      synth.writeReg(OPL2_REG_TEST_WAVE_SELECT, OPL2_WAVE_SELECT_ENABLE);

      // Ch6: BD (mod 0x10, car 0x13)
      synth.writeReg(OPL2_REG_CHAR_BASE + 0x10, 0x01);
      synth.writeReg(OPL2_REG_KSL_TL_BASE + 0x10, 12);
      synth.writeReg(OPL2_REG_AR_DR_BASE + 0x10, 0xf6);
      synth.writeReg(OPL2_REG_SL_RR_BASE + 0x10, 0x37);
      synth.writeReg(OPL2_REG_CHAR_BASE + 0x13, 0x01);
      synth.writeReg(OPL2_REG_KSL_TL_BASE + 0x13, 0);
      synth.writeReg(OPL2_REG_AR_DR_BASE + 0x13, 0xf6);
      synth.writeReg(OPL2_REG_SL_RR_BASE + 0x13, 0x47);
      synth.writeReg(OPL2_REG_FB_CONN_BASE + 6, 0x00);
      synth.writeReg(OPL2_REG_FNUM_LOW_BASE + 6, 0x80);
      synth.writeReg(OPL2_REG_KEYON_BLOCK_BASE + 6, (1 << 2) | 0x01);

      // Ch7: HH (mod 0x11) + SD (car 0x14)
      synth.writeReg(OPL2_REG_CHAR_BASE + 0x11, 0x01);
      synth.writeReg(OPL2_REG_KSL_TL_BASE + 0x11, 0);
      synth.writeReg(OPL2_REG_AR_DR_BASE + 0x11, 0xf7);
      synth.writeReg(OPL2_REG_SL_RR_BASE + 0x11, 0x48);
      synth.writeReg(OPL2_REG_CHAR_BASE + 0x14, 0x01);
      synth.writeReg(OPL2_REG_KSL_TL_BASE + 0x14, 0);
      synth.writeReg(OPL2_REG_AR_DR_BASE + 0x14, 0xf6);
      synth.writeReg(OPL2_REG_SL_RR_BASE + 0x14, 0x47);
      synth.writeReg(OPL2_REG_FNUM_LOW_BASE + 7, 0x44);
      synth.writeReg(OPL2_REG_KEYON_BLOCK_BASE + 7, (4 << 2) | 0x02);

      // Ch8: TOM (mod 0x12) + TC (car 0x15)
      synth.writeReg(OPL2_REG_CHAR_BASE + 0x12, 0x01);
      synth.writeReg(OPL2_REG_KSL_TL_BASE + 0x12, 0);
      synth.writeReg(OPL2_REG_AR_DR_BASE + 0x12, 0xf6);
      synth.writeReg(OPL2_REG_SL_RR_BASE + 0x12, 0x47);
      synth.writeReg(OPL2_REG_CHAR_BASE + 0x15, 0x01);
      synth.writeReg(OPL2_REG_KSL_TL_BASE + 0x15, 0);
      synth.writeReg(OPL2_REG_AR_DR_BASE + 0x15, 0xf5);
      synth.writeReg(OPL2_REG_SL_RR_BASE + 0x15, 0x46);
      synth.writeReg(OPL2_REG_FNUM_LOW_BASE + 8, 0x00);
      synth.writeReg(OPL2_REG_KEYON_BLOCK_BASE + 8, (2 << 2) | 0x02);

      // Trigger the selected rhythm instrument
      synth.writeReg(OPL2_REG_RHYTHM, OPL2_RHYTHM_ENABLE | drumBit);
      return synth.renderBlock(new Float32Array(Math.round(SAMPLE_RATE * 0.12)));
    };

    const bd = renderDrum(OPL2_RHYTHM_BD);
    const sd = renderDrum(OPL2_RHYTHM_SD);
    const tom = renderDrum(OPL2_RHYTHM_TOM);
    const tc = renderDrum(OPL2_RHYTHM_TC);
    const hh = renderDrum(OPL2_RHYTHM_HH);

    for (const buf of [bd, sd, tom, tc, hh]) {
      assertAllFiniteAndBounded(buf);
      expect(computeRms(buf)).toBeGreaterThan(0.005);
    }

    const bdHf = computeHfEnergyRatio(bd);
    expect(computeHfEnergyRatio(sd)).toBeGreaterThan(bdHf);
    expect(computeHfEnergyRatio(hh)).toBeGreaterThan(bdHf);
    expect(computeHfEnergyRatio(tc)).toBeGreaterThan(bdHf);
  });

  it('handles 9-channel simultaneous polyphony cleanly and resets to exact 0.0 silence', () => {
    const synth = new Opl2Synth(SAMPLE_RATE);
    for (let ch = 0; ch < 9; ch++) {
      const { block, fnum } = midiNoteToOplFreq(48 + ch * 4);
      configurePureCarrier(synth, ch, { tl: 0, block, fnum });
    }
    const polyBuf = synth.renderBlock(new Float32Array(2048));
    assertAllFiniteAndBounded(polyBuf);
    expect(computeRms(polyBuf)).toBeGreaterThan(0.2);

    synth.reset();
    const silentBuf = synth.renderBlock(new Float32Array(512));
    expect(computePeak(silentBuf)).toBe(0);
    expect(synth.readReg(OPL2_REG_KEYON_BLOCK_BASE)).toBe(0);
    expect(synth.getSampleRate()).toBe(SAMPLE_RATE);
    expect(() => new Opl2Synth(0)).toThrow(RangeError);
    expect(() => new Opl2Synth(Number.NaN)).toThrow(RangeError);
  });
});

// ---------------------------------------------------------------------------
// Suite 2: Real `.CMF` v1.1 Binary Parsing (`parseCmf`)
// ---------------------------------------------------------------------------

describe('Suite 2: Real .CMF v1.1 Binary Parsing (parseCmf)', () => {
  const manifest = readManifest();

  it('parses all 45 real .cmf tracks from public/assets/audio/cmf/ cleanly with monotonic ticks', () => {
    expect(manifest.audio.cmf.length).toBe(45);

    for (const entry of manifest.audio.cmf) {
      const bytes = readAssetBytes(entry.path);
      const song = parseCmf(bytes);

      expect(song.header.versionMajor).toBe(1);
      expect(song.header.versionMinor).toBe(1);
      expect(song.header.ticksPerQuarter).toBeGreaterThan(0);
      expect(song.header.ticksPerSecond).toBeGreaterThan(0);
      expect(song.instruments.length).toBe(song.header.instrumentCount);
      expect(song.instruments.length).toBeGreaterThan(0);
      for (const patch of song.instruments) {
        expect(patch.raw.length).toBe(16);
      }

      let prevTick = 0;
      let outOfOrderTicks = 0;
      for (const ev of song.events) {
        if (ev.tick < prevTick) {
          outOfOrderTicks += 1;
        }
        prevTick = ev.tick;
      }
      expect(outOfOrderTicks).toBe(0);
      expect(song.totalTicks).toBeGreaterThan(0);
      expect(song.durationSec).toBeGreaterThan(0);
    }
  });

  it('returns identical CmfSong for Uint8Array and ArrayBuffer inputs and spot-checks representative tracks', () => {
    for (const relPath of ['audio/cmf/book2_track_00.cmf', 'audio/cmf/book3_track_01.cmf']) {
      const u8 = readAssetBytes(relPath);
      const ab = u8.slice().buffer;
      expect(parseCmf(u8)).toEqual(parseCmf(ab));
    }

    const spotTracks = [
      'audio/cmf/book2_track_00.cmf',
      'audio/cmf/book2_track_06.cmf',
      'audio/cmf/book2_track_18.cmf',
      'audio/cmf/book3_track_01.cmf',
      'audio/cmf/book3_track_23.cmf',
    ];
    for (const relPath of spotTracks) {
      const song = parseCmf(readAssetBytes(relPath));
      const noteOns = song.events.filter((e) => e.type === 'noteOn');
      expect(noteOns.length).toBeGreaterThan(0);
    }
  });

  it('supports MIDI running status and normalizes Note-On velocity 0 to Note-Off', () => {
    const patch = new Uint8Array([
      0x21, 0x21, 0x10, 0x08, 0xf2, 0xf2, 0x45, 0x45,
      0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    ]);
    const cmf = buildSyntheticCmf({
      instruments: [patch],
      midiBytes: [
        0x00, 0x90, 60, 100, // Note-On C4 vel 100
        0x10, 64, 90,        // Running status Note-On E4 vel 90
        0x10, 60, 0,         // Running status Note-On C4 vel 0 -> Note-Off
        0x10, 64, 0,         // Running status Note-On E4 vel 0 -> Note-Off
        0x00, 0xff, 0x2f, 0x00,
      ],
    });

    const song = parseCmf(cmf);
    expect(song.events[0]).toEqual({ tick: 0, type: 'noteOn', channel: 0, note: 60, velocity: 100 });
    expect(song.events[1]).toEqual({ tick: 16, type: 'noteOn', channel: 0, note: 64, velocity: 90 });
    expect(song.events[2]).toEqual({ tick: 32, type: 'noteOff', channel: 0, note: 60, velocity: 0 });
    expect(song.events[3]).toEqual({ tick: 48, type: 'noteOff', channel: 0, note: 64, velocity: 0 });
    expect(song.events[4]).toEqual({ tick: 48, type: 'endOfTrack' });
  });

  it('rejects malformed, empty, truncated, bad-magic, and out-of-bounds CMF buffers with Error', () => {
    expect(() => parseCmf(new Uint8Array(0))).toThrow(Error);
    expect(() => parseCmf(new Uint8Array(20))).toThrow(Error);

    const badMagic = new Uint8Array(64);
    badMagic.set([0x4d, 0x54, 0x68, 0x64]); // "MThd"
    expect(() => parseCmf(badMagic)).toThrow(/CTMF/i);

    const base = readAssetBytes('audio/cmf/book2_track_18.cmf');

    // Out-of-range instrumentOffset
    const badInstOff = base.slice();
    new DataView(badInstOff.buffer).setUint16(6, 9999, true);
    expect(() => parseCmf(badInstOff)).toThrow(Error);

    // Out-of-range musicOffset
    const badMusicOff = base.slice();
    new DataView(badMusicOff.buffer).setUint16(8, 9999, true);
    expect(() => parseCmf(badMusicOff)).toThrow(Error);

    // Truncated instrument table
    const truncInst = base.slice(0, 48);
    expect(() => parseCmf(truncInst)).toThrow(Error);
  });
});

// ---------------------------------------------------------------------------
// Suite 3: Pure Synchronous `renderCmfPcm` & CMF Rhythm Mode Sequencer
// ---------------------------------------------------------------------------

describe('Suite 3: Pure Synchronous renderCmfPcm & CMF Rhythm Mode', () => {
  const SAMPLE_RATE = 22050;

  it('renders 8 diverse real Ch.2 and Tyrants .cmf tracks into finite, bounded, non-silent PCM', () => {
    const tracks = [
      'audio/cmf/book2_track_00.cmf',
      'audio/cmf/book2_track_03.cmf',
      'audio/cmf/book2_track_06.cmf',
      'audio/cmf/book2_track_08.cmf',
      'audio/cmf/book3_track_01.cmf',
      'audio/cmf/book3_track_03.cmf',
      'audio/cmf/book3_track_10.cmf',
      'audio/cmf/book3_track_23.cmf',
    ];

    for (const relPath of tracks) {
      const song = parseCmf(readAssetBytes(relPath));
      const pcm = renderCmfPcm(song, SAMPLE_RATE, 2.0);
      expect(pcm.length).toBe(44100);
      assertAllFiniteAndBounded(pcm);
      expect(computeRms(pcm)).toBeGreaterThan(0.005);
      expect(computePeak(pcm)).toBeGreaterThan(0.02);
    }
  });

  it('renders ALL 45 real .cmf files in public/assets/audio/cmf/ into finite, non-clipping, non-silent PCM', () => {
    const manifest = readManifest();
    expect(manifest.audio.cmf.length).toBe(45);

    for (const entry of manifest.audio.cmf) {
      const song = parseCmf(readAssetBytes(entry.path));
      const pcm = renderCmfPcm(song, 11025, 2.0);
      expect(pcm.length).toBe(22050);
      assertAllFiniteAndBounded(pcm, 1.0);
      expect(computeRms(pcm)).toBeGreaterThan(0.001);
      expect(computePeak(pcm)).toBeGreaterThan(0.01);
    }
  });

  it('produces mutually distinct waveforms across tracks and bit-for-bit deterministic output on repeat renders', () => {
    const s1 = parseCmf(readAssetBytes('audio/cmf/book2_track_00.cmf'));
    const s2 = parseCmf(readAssetBytes('audio/cmf/book2_track_06.cmf'));
    const s3 = parseCmf(readAssetBytes('audio/cmf/book3_track_01.cmf'));

    const p1a = renderCmfPcm(s1, SAMPLE_RATE, 1.5);
    const p1b = renderCmfPcm(s1, SAMPLE_RATE, 1.5);
    const p2 = renderCmfPcm(s2, SAMPLE_RATE, 1.5);
    const p3 = renderCmfPcm(s3, SAMPLE_RATE, 1.5);

    expect(p1a).toEqual(p1b);
    expect(computeRmsDiff(p1a, p2)).toBeGreaterThan(0.01);
    expect(computeRmsDiff(p1a, p3)).toBeGreaterThan(0.01);
    expect(computeRmsDiff(p2, p3)).toBeGreaterThan(0.01);
  });

  it('handles boundary cases: maxSeconds=0, smallest real track (book2_track_18.cmf), and 0-tick tracks safely', () => {
    const tinySong = parseCmf(readAssetBytes('audio/cmf/book2_track_18.cmf'));
    expect(renderCmfPcm(tinySong, SAMPLE_RATE, 0).length).toBe(0);
    expect(renderCmfPcm(tinySong, SAMPLE_RATE, -1).length).toBe(0);

    const tinyPcm = renderCmfPcm(tinySong, SAMPLE_RATE, 2.0);
    expect(tinyPcm.length).toBe(44100);
    assertAllFiniteAndBounded(tinyPcm);
    expect(computePeak(tinyPcm)).toBeGreaterThan(0.01);

    // 0-tick track must never infinite-loop
    const patch = new Uint8Array(16);
    const zeroTickSong = parseCmf(
      buildSyntheticCmf({
        instruments: [patch],
        midiBytes: [0x00, 0xff, 0x2f, 0x00],
      }),
    );
    const zeroPcm = renderCmfPcm(zeroTickSong, SAMPLE_RATE, 0.1);
    expect(zeroPcm.length).toBe(Math.round(SAMPLE_RATE * 0.1));
    assertAllFiniteAndBounded(zeroPcm);
  });

  it('drives CMF rhythm mode (CC 0x67) across percussion channels 11..15 alongside melodic channels 0..5', () => {
    const drumPatch = new Uint8Array([
      0x01, 0x01, 0x0c, 0x00, 0xf6, 0xf6, 0x37, 0x47,
      0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    ]);
    const melodyPatch = new Uint8Array([
      0x21, 0x21, 0x10, 0x04, 0xf2, 0xf2, 0x25, 0x25,
      0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    ]);

    const cmf = buildSyntheticCmf({
      instruments: [drumPatch, melodyPatch],
      midiBytes: [
        0x00, 0xb0, 0x67, 0x01, // Enable CMF rhythm mode
        0x00, 0xc0, 0x01,       // Ch 0 melodic patch
        0x00, 0xc0 | 11, 0x00,  // BD patch
        0x00, 0xc0 | 12, 0x00,  // SD patch
        0x00, 0xc0 | 13, 0x00,  // TOM patch
        0x00, 0xc0 | 14, 0x00,  // TC patch
        0x00, 0xc0 | 15, 0x00,  // HH patch
        0x00, 0x90, 60, 110,    // Melodic C4 on Ch 0
        0x00, 0x90 | 11, 36, 127, // BD
        0x0c, 0x90 | 12, 60, 127, // SD
        0x0c, 0x90 | 13, 48, 127, // TOM
        0x0c, 0x90 | 14, 64, 127, // TC
        0x0c, 0x90 | 15, 67, 127, // HH
        0x18, 0x80, 60, 0,
        0x00, 0x80 | 11, 36, 0,
        0x00, 0x80 | 12, 60, 0,
        0x00, 0x80 | 13, 48, 0,
        0x00, 0x80 | 14, 64, 0,
        0x00, 0x80 | 15, 67, 0,
        0x08, 0xff, 0x2f, 0x00,
      ],
    });

    const song = parseCmf(cmf);
    const synth = new Opl2Synth(SAMPLE_RATE);
    const seq = new CmfSequencer(song, synth, { loop: false });
    const pcm = seq.render(new Float32Array(Math.round(SAMPLE_RATE * 0.8)));

    expect(seq.isRhythmMode()).toBe(true);
    assertAllFiniteAndBounded(pcm);
    expect(computeRms(pcm)).toBeGreaterThan(0.05);
    // Verify rhythm enable bit (0x20) was written to OPL2 register 0xBD
    expect((synth.readReg(OPL2_REG_RHYTHM) & OPL2_RHYTHM_ENABLE) !== 0).toBe(true);
  });

  it('handles CMF CCs 0x63 (AM/VIB depth), 0x66 (marker), 0x68 (pitch up), and 0x69 (pitch down)', () => {
    const patch = new Uint8Array([
      0x21, 0x21, 0x3f, 0x04, 0xf0, 0xf0, 0x0f, 0x0f,
      0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    ]);

    const buildTransposeSong = (cc: number | null, val: number): Uint8Array =>
      buildSyntheticCmf({
        instruments: [patch],
        midiBytes: [
          0x00, 0xb0, 0x63, 0x03, // Enable both AM (0x80) and VIB (0x40) depth
          0x00, 0xb0, 0x66, 0x2a, // Song marker value 42 at tick 0
          ...(cc !== null ? [0x00, 0xb0, cc, val] : []),
          0x00, 0x90, 60, 127,
          0x18, 0xb0, 0x66, 0x4b, // Second marker value 75 at tick 24
          0x18, 0x80, 60, 0,
          0x04, 0xff, 0x2f, 0x00,
        ],
      });

    const markers: Array<{ value: number; tick: number }> = [];
    const baseSong = parseCmf(buildTransposeSong(null, 0));
    const baseSynth = new Opl2Synth(SAMPLE_RATE);
    const baseSeq = new CmfSequencer(baseSong, baseSynth, {
      loop: false,
      onMarker: (value, tick) => markers.push({ value, tick }),
    });
    const basePcm = baseSeq.render(new Float32Array(Math.round(SAMPLE_RATE * 0.4)));

    // CC 0x63 set both AM & VIB depth bits in 0xBD
    expect(baseSynth.readReg(OPL2_REG_RHYTHM) & (OPL2_RHYTHM_AM_DEPTH | OPL2_RHYTHM_VIB_DEPTH)).toBe(
      OPL2_RHYTHM_AM_DEPTH | OPL2_RHYTHM_VIB_DEPTH,
    );
    // CC 0x66 invoked marker callback with exact values & ticks
    expect(markers).toEqual([
      { value: 0x2a, tick: 0 },
      { value: 0x4b, tick: 24 },
    ]);

    // CC 0x68 (pitch up) & CC 0x69 (pitch down) produce measurably distinct pitches from base
    const upPcm = renderCmfPcm(parseCmf(buildTransposeSong(0x68, 127)), SAMPLE_RATE, 0.4);
    const downPcm = renderCmfPcm(parseCmf(buildTransposeSong(0x69, 127)), SAMPLE_RATE, 0.4);
    assertAllFiniteAndBounded(basePcm);
    assertAllFiniteAndBounded(upPcm);
    assertAllFiniteAndBounded(downPcm);
    expect(computeRmsDiff(basePcm, upPcm)).toBeGreaterThan(0.05);
    expect(computeRmsDiff(basePcm, downPcm)).toBeGreaterThan(0.05);
    expect(computeRmsDiff(upPcm, downPcm)).toBeGreaterThan(0.05);
  });
});

// ---------------------------------------------------------------------------
// Suite 4: `Opl2WorkletProcessor` Direct Unit Tests
// ---------------------------------------------------------------------------

describe('Suite 4: Opl2WorkletProcessor Dual-Deck Crossfade & Lifecycle', () => {
  it('renders stereo audio, crossfades between two real .cmf tracks, handles pause/resume/stop/reset, and survives malformed CMF', () => {
    const proc = new Opl2WorkletProcessor({ processorOptions: { sampleRate: 22050 } });
    const statusMsgs: unknown[] = [];
    proc.port.postMessage = (msg: unknown) => {
      statusMsgs.push(msg);
    };

    const trackA = readAssetBytes('audio/cmf/book2_track_00.cmf');
    const trackB = readAssetBytes('audio/cmf/book2_track_06.cmf');

    const runQuanta = (count: number): { left: Float32Array; right: Float32Array } => {
      const left = new Float32Array(count * 128);
      const right = new Float32Array(count * 128);
      for (let q = 0; q < count; q++) {
        const chL = new Float32Array(128);
        const chR = new Float32Array(128);
        const alive = proc.process([], [[chL, chR]], {});
        expect(alive).toBe(true);
        left.set(chL, q * 128);
        right.set(chR, q * 128);
      }
      return { left, right };
    };

    // Silent before load
    const pre = runQuanta(4);
    expect(computePeak(pre.left)).toBe(0);
    expect(computePeak(pre.right)).toBe(0);

    // Load Track A via port.onmessage
    proc.port.onmessage?.({ data: { type: 'load', cmfBytes: trackA, loop: true } } as MessageEvent);
    const segA = runQuanta(60); // ~0.35 s
    assertAllFiniteAndBounded(segA.left);
    expect(computeRms(segA.left)).toBeGreaterThan(0.005);
    expect(segA.right).toEqual(segA.left); // Exact stereo duplication

    // Pause -> exact silence; Resume -> audio returns
    proc.handleCommand({ type: 'pause' });
    const paused = runQuanta(4);
    expect(computePeak(paused.left)).toBe(0);
    proc.handleCommand({ type: 'resume' });
    const resumed = runQuanta(20);
    expect(computeRms(resumed.left)).toBeGreaterThan(0.005);

    // Dual-deck overlap crossfade to Track B
    proc.handleCommand({ type: 'load', cmfBytes: trackB, loop: true, crossfadeMs: 120 });
    const xfade = runQuanta(40);
    assertAllFiniteAndBounded(xfade.left);
    expect(computeRms(xfade.left)).toBeGreaterThan(0.005);

    // Malformed CMF message posts error status without crashing or killing current playback
    proc.handleCommand({ type: 'load', cmfBytes: new Uint8Array([1, 2, 3, 4]) });
    expect(
      statusMsgs.some((m) => typeof m === 'object' && m !== null && (m as { type?: string }).type === 'error'),
    ).toBe(true);
    const afterBad = runQuanta(10);
    assertAllFiniteAndBounded(afterBad.left);
    expect(computeRms(afterBad.left)).toBeGreaterThan(0.005);

    // Reset & Stop
    proc.handleCommand({ type: 'reset' });
    const afterReset = runQuanta(30);
    expect(computeRms(afterReset.left)).toBeGreaterThan(0.005);

    proc.handleCommand({ type: 'stop' });
    const stopped = runQuanta(4);
    expect(computePeak(stopped.left)).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Suite 5: `CmfPlayer` Runtime Lifecycle, Mood Crossfading & Bounded Worklets
// ---------------------------------------------------------------------------

describe('Suite 5: CmfPlayer Runtime Lifecycle, Mood Crossfading & Bounded Worklets', () => {
  const manifest = readManifest();

  it('loads the 45-track catalog, plays a real .cmf via single persistent AudioWorkletNode, and resumes suspended AudioContext', async () => {
    const mock = createMockAudioContext({ initialState: 'suspended' });
    const { fetchFn } = createDiskFetchFn();
    const player = new CmfPlayer({
      audioContext: mock.ctx,
      fetchFn,
      workletFactory: mock.workletFactory,
    });

    player.loadCatalog(manifest.audio.cmf);
    const ok = await player.play('book2_track_00', 250);

    expect(ok).toBe(true);
    expect(mock.addModuleUrls).toHaveLength(1);
    expect(mock.workletNodes).toHaveLength(1);
    expect(mock.workletNodes[0]?.processorName).toBe(OPL2_WORKLET_PROCESSOR_NAME);
    expect(mock.workletNodes[0]?.connected).toBe(true);
    expect(mock.workletNodes[0]?.messages).toHaveLength(1);
    expect((mock.workletNodes[0]?.messages[0] as { type?: string })?.type).toBe('load');
    expect(player.getCurrentSongId()).toBe('book2_track_00');
    expect(mock.getResumeCount()).toBeGreaterThanOrEqual(1);

    player.dispose();
    // Injected AudioContext must NOT be closed by CmfPlayer.dispose()
    expect(mock.getCloseCount()).toBe(0);
  });

  it('maps all 7 MusicMoods deterministically and differentiates book1, book2, and book3 selections', async () => {
    const mock = createMockAudioContext({ initialState: 'running' });
    const { fetchFn } = createDiskFetchFn();
    const player = new CmfPlayer({
      audioContext: mock.ctx,
      fetchFn,
      workletFactory: mock.workletFactory,
    });
    player.loadCatalog(manifest.audio.cmf);

    const byId = new Map<string, CmfManifestEntry>(manifest.audio.cmf.map((e) => [e.id, e]));

    for (const mood of MUSIC_MOODS) {
      const ok = await player.setMood(mood);
      expect(ok).toBe(true);
      const id = player.getCurrentSongId();
      expect(id).not.toBeNull();
      const entry = id ? byId.get(id) : undefined;
      expect(entry?.mood).toBe(mood);
    }

    // 3-book differentiation on overworld
    const b1 = player.selectTrackForMood('overworld', 'book1');
    const b2 = player.selectTrackForMood('overworld', 'book2');
    const b3 = player.selectTrackForMood('overworld', 'book3');
    expect(b1?.mood).toBe('overworld');
    expect(b2?.mood).toBe('overworld');
    expect(b3?.mood).toBe('overworld');
    expect(new Set([b1?.id, b2?.id, b3?.id]).size).toBe(3);

    player.dispose();
  });

  it('reuses a strictly bounded AudioWorkletNode count (<= 1) across 18 rapid track & mood switches', async () => {
    const mock = createMockAudioContext({ initialState: 'running' });
    const { fetchFn } = createDiskFetchFn();
    const player = new CmfPlayer({
      audioContext: mock.ctx,
      fetchFn,
      workletFactory: mock.workletFactory,
    });
    player.loadCatalog(manifest.audio.cmf);

    for (let i = 0; i < 18; i++) {
      const mood = MUSIC_MOODS[i % MUSIC_MOODS.length] ?? 'title';
      if (i % 3 === 0) {
        await player.play(manifest.audio.cmf[i % manifest.audio.cmf.length]!.id, 150);
      } else {
        await player.setMood(mood, i % 2 === 0 ? 'book2' : 'book3', 150);
      }
    }

    expect(mock.addModuleUrls).toHaveLength(1);
    expect(mock.workletNodes.length).toBeLessThanOrEqual(2);
    expect(mock.workletNodes).toHaveLength(1);

    player.dispose();
  });

  it('enforces volume clamping, zero non-zero gain events while muted, stop, 404 resilience, fallback, and idempotent dispose', async () => {
    const mock = createMockAudioContext({ initialState: 'running' });
    const { fetchFn } = createDiskFetchFn();
    const errors: string[] = [];
    const player = new CmfPlayer({
      audioContext: mock.ctx,
      fetchFn,
      workletFactory: mock.workletFactory,
      onError: (id) => errors.push(id),
    });
    player.loadCatalog(manifest.audio.cmf);
    await player.play('book2_track_00');

    const outputGain = mock.gainNodes[0];
    expect(outputGain).toBeDefined();

    player.setVolume(0.4);
    expect(player.getVolume()).toBeCloseTo(0.4, 6);
    expect(outputGain?.gain.value).toBeCloseTo(0.4, 6);

    player.setVolume(-0.5);
    expect(player.getVolume()).toBe(0);
    player.setVolume(2.5);
    expect(player.getVolume()).toBe(1);
    player.setVolume(0.4);

    // Mute -> gain 0; while muted, setVolume & play MUST emit zero non-zero gain events
    player.setMuted(true);
    expect(player.isMuted()).toBe(true);
    expect(outputGain?.gain.value).toBe(0);
    const eventsAtMute = outputGain?.events.length ?? 0;

    player.setVolume(0.75);
    await player.play('book2_track_03', 200);
    const eventsDuringMute = outputGain?.events.slice(eventsAtMute) ?? [];
    for (const ev of eventsDuringMute) {
      expect(ev.value).toBe(0);
    }

    // Unmute restores stored 0.75
    player.setMuted(false);
    expect(outputGain?.gain.value).toBeCloseTo(0.75, 6);

    // Unknown ID fails cleanly without throwing
    expect(await player.play('nonexistent_track')).toBe(false);
    expect(errors).toContain('nonexistent_track');

    // Stop resets currentSongId and notifies worklet
    player.stop();
    expect(player.getCurrentSongId()).toBeNull();
    const msgs = mock.workletNodes[0]?.messages ?? [];
    expect((msgs[msgs.length - 1] as { type?: string })?.type).toBe('stop');

    // Dispose is idempotent
    player.dispose();
    player.dispose();
    expect(player.isDisposed()).toBe(true);
    expect(mock.workletNodes[0]?.disconnected).toBe(true);
    expect(outputGain?.disconnected).toBe(true);

    // Fallback path when AudioWorklet is unavailable
    const noWorkletMock = createMockAudioContext({
      initialState: 'running',
      disableAudioWorklet: true,
    });
    const fallbackPlayer = new CmfPlayer({
      audioContext: noWorkletMock.ctx,
      fetchFn,
    });
    fallbackPlayer.loadCatalog(manifest.audio.cmf);
    expect(await fallbackPlayer.play('book2_track_00')).toBe(true);
    expect(noWorkletMock.sourceNodes).toHaveLength(1);
    expect(noWorkletMock.sourceNodes[0]?.started).toBe(true);
    expect(noWorkletMock.sourceNodes[0]?.bufferAssignedBeforeStart).toBe(true);
    fallbackPlayer.dispose();
    expect(noWorkletMock.sourceNodes[0]?.stopped).toBe(true);
  });

  it('aborts stale concurrent play() requests cleanly and closes internally-owned AudioContext on dispose()', async () => {
    const mock = createMockAudioContext({ initialState: 'running' });
    const { fetchFn: baseFetch } = createDiskFetchFn();

    // Make the first song fetch resolve slower than the second song fetch
    const delayedFetch = (async (input: RequestInfo | URL): Promise<Response> => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('book2_track_00')) {
        await new Promise((r) => setTimeout(r, 30));
      }
      return baseFetch(input);
    }) as unknown as typeof fetch;

    const player = new CmfPlayer({
      audioContext: mock.ctx,
      fetchFn: delayedFetch,
      workletFactory: mock.workletFactory,
    });
    player.loadCatalog(manifest.audio.cmf);

    const p1 = player.play('book2_track_00');
    const p2 = player.play('book2_track_06');
    const [ok1, ok2] = await Promise.all([p1, p2]);

    expect(ok1).toBe(false);
    expect(ok2).toBe(true);
    expect(player.getCurrentSongId()).toBe('book2_track_06');
    expect(mock.workletNodes).toHaveLength(1);
    player.dispose();

    // Verify internally-owned AudioContext IS closed on dispose()
    const ownedMock = createMockAudioContext({ initialState: 'running' });
    const prevAudioCtx = (globalThis as Record<string, unknown>)['AudioContext'];
    (globalThis as Record<string, unknown>)['AudioContext'] = class {
      constructor() {
        return ownedMock.ctx;
      }
    };
    try {
      const ownedPlayer = new CmfPlayer({
        fetchFn: baseFetch,
        workletFactory: ownedMock.workletFactory,
      });
      ownedPlayer.loadCatalog(manifest.audio.cmf);
      expect(await ownedPlayer.play('book2_track_00')).toBe(true);
      ownedPlayer.dispose();
      expect(ownedMock.getCloseCount()).toBe(1);
    } finally {
      if (prevAudioCtx === undefined) {
        delete (globalThis as Record<string, unknown>)['AudioContext'];
      } else {
        (globalThis as Record<string, unknown>)['AudioContext'] = prevAudioCtx;
      }
    }
  });
});

// ---------------------------------------------------------------------------
// Suite 6: Real `.WAV` Sanity & `SfxManager` Runtime Tests
// ---------------------------------------------------------------------------

describe('Suite 6: Real .WAV Sanity & SfxManager Runtime', () => {
  const manifest = readManifest();
  const sfxById = new Map<string, SfxManifestEntry>(manifest.audio.sfx.map((e) => [e.id, e]));

  it('decodes representative real .wav clips across extreme sample rates (4000 Hz..22222 Hz) accurately', () => {
    expect(manifest.audio.sfx.length).toBe(221);
    const ids = [
      'book2_sfx_000', // 5000 Hz, 74 ms
      'book2_sfx_029', // 4000 Hz (lowest rate)
      'book2_sfx_015', // 6993 Hz, ~4.98 s (longest clip)
      'book3_sfx_000', // 12987 Hz
      'book3_sfx_011', // 22222 Hz (highest rate)
    ];

    for (const id of ids) {
      const entry = sfxById.get(id);
      expect(entry).toBeDefined();
      if (!entry) continue;

      const bytes = readAssetBytes(entry.path);
      const decoded = decodeWavPcm(bytes);
      expect(decoded.channels).toBe(1);
      expect(decoded.bitsPerSample).toBe(8);
      expect(decoded.sampleRate).toBe(entry.sampleRate);
      expect(decoded.samples).toHaveLength(1);
      const ch0 = decoded.samples[0]!;
      assertAllFiniteAndBounded(ch0);
      expect(computeRms(ch0)).toBeGreaterThan(0.005);
      expect(Math.abs(decoded.durationSec * 1000 - entry.durationMs)).toBeLessThanOrEqual(2);
    }
  });

  it('validates ALL 221 real .wav files in public/assets/audio/sfx/ against manifest metadata', () => {
    expect(manifest.audio.sfx.length).toBe(221);

    for (const entry of manifest.audio.sfx) {
      const decoded = decodeWavPcm(readAssetBytes(entry.path));
      expect(decoded.channels).toBe(1);
      expect(decoded.bitsPerSample).toBe(8);
      expect(decoded.sampleRate).toBe(entry.sampleRate);
      expect(decoded.samples).toHaveLength(1);
      const ch0 = decoded.samples[0]!;
      assertAllFiniteAndBounded(ch0, 1.0);
      expect(computeRms(ch0)).toBeGreaterThan(0.005);
      expect(Math.abs(decoded.durationSec * 1000 - entry.durationMs)).toBeLessThanOrEqual(2);
    }
  });

  it('preloads & deduplicates fetches, handles decodeAudioData fallback (4000 Hz), 404s, and lazy-loading', async () => {
    const subset = [
      sfxById.get('book2_sfx_000')!,
      sfxById.get('book2_sfx_029')!, // 4000 Hz
      sfxById.get('book3_sfx_000')!,
    ];
    const mock = createMockAudioContext({ initialState: 'suspended' });
    const { fetchFn, urlsFetched } = createDiskFetchFn();
    const sfx = new SfxManager({ audioContext: mock.ctx, fetchFn });

    // Concurrent duplicate preloads fetch each URL exactly once
    await Promise.all([sfx.preload(subset), sfx.preload(subset)]);
    expect(sfx.getCachedCount()).toBe(3);
    expect(sfx.hasCached('book2_sfx_029')).toBe(true);
    expect(urlsFetched).toHaveLength(3);

    // Unknown ID & 404 resilience (no throws / unhandled rejections)
    expect(sfx.play('missing_id')).toBe(false);
    const missingEntry: SfxManifestEntry = {
      id: 'missing_404',
      book: 'book2',
      index: 999,
      path: 'audio/sfx/does_not_exist.wav',
      sampleRate: 8000,
      durationMs: 100,
      sha256: '0',
    };
    await sfx.preload([missingEntry]);
    expect(sfx.hasCached('missing_404')).toBe(false);

    // Lazy-load registered uncached entry
    const lazyEntry = sfxById.get('book3_sfx_011')!;
    sfx.registerCatalog([lazyEntry]);
    expect(sfx.play(lazyEntry.id)).toBe(true);
    await new Promise((r) => setTimeout(r, 15));
    expect(sfx.hasCached(lazyEntry.id)).toBe(true);
    expect(mock.sourceNodes.some((s) => s.started && s.bufferAssignedBeforeStart)).toBe(true);
    sfx.dispose();

    // Pure-TS decodeWavPcm fallback when native decodeAudioData rejects sub-8kHz 8-bit WAV
    const fallbackMock = createMockAudioContext({
      initialState: 'running',
      rejectDecodeAudioData: true,
    });
    const fallbackSfx = new SfxManager({ audioContext: fallbackMock.ctx, fetchFn });
    await fallbackSfx.preload([sfxById.get('book2_sfx_029')!]);
    expect(fallbackSfx.hasCached('book2_sfx_029')).toBe(true);
    expect(fallbackSfx.play('book2_sfx_029')).toBe(true);
    const fallbackSrc = fallbackMock.sourceNodes[0];
    expect(fallbackSrc?.started).toBe(true);
    expect(fallbackSrc?.buffer?.sampleRate).toBeGreaterThanOrEqual(8000);
    fallbackSfx.dispose();
  });

  it('applies strictly monotonic distance attenuation, maxDistance cutoff, and pan/gain clamping', async () => {
    const mock = createMockAudioContext({ initialState: 'running' });
    const { fetchFn } = createDiskFetchFn();
    const sfx = new SfxManager({ audioContext: mock.ctx, fetchFn, maxPolyphony: 16 });
    await sfx.preload([sfxById.get('book3_sfx_000')!]);

    // Pure helper check
    expect(computeDistanceAttenuation(0)).toBe(1);
    expect(computeDistanceAttenuation(24)).toBe(0);
    expect(computeDistanceAttenuation(100)).toBe(0);

    // Record voiceGain nodes across distances [0, 1, 3, 6, 12]
    const distances = [0, 1, 3, 6, 12];
    const gains: number[] = [];
    for (const d of distances) {
      const before = mock.gainNodes.length;
      expect(sfx.play('book3_sfx_000', { distance: d })).toBe(true);
      const voiceGain = mock.gainNodes[before];
      gains.push(voiceGain?.gain.value ?? -1);
    }

    expect(gains[0]).toBeCloseTo(1, 6);
    expect(gains[0]!).toBeGreaterThan(gains[1]!);
    expect(gains[1]!).toBeGreaterThan(gains[2]!);
    expect(gains[2]!).toBeGreaterThan(gains[3]!);
    expect(gains[3]!).toBeGreaterThan(gains[4]!);
    expect(gains[4]!).toBeGreaterThan(0);

    // Distance >= maxDistance spawns no wasted voice
    const srcBeforeCutoff = mock.sourceNodes.length;
    expect(sfx.play('book3_sfx_000', { distance: 24 })).toBe(false);
    expect(sfx.play('book3_sfx_000', { distance: 100 })).toBe(false);
    expect(mock.sourceNodes.length).toBe(srcBeforeCutoff);

    // Pan clamping: -5 -> -1, -0.4 -> -0.4, 0 -> 0, 0.6 -> 0.6, 99 -> 1, NaN -> 0
    const panCases: Array<[number, number]> = [
      [-5, -1],
      [-0.4, -0.4],
      [0, 0],
      [0.6, 0.6],
      [99, 1],
      [Number.NaN, 0],
    ];
    for (const [inputPan, expectedPan] of panCases) {
      const before = mock.pannerNodes.length;
      sfx.play('book3_sfx_000', { pan: inputPan });
      expect(mock.pannerNodes[before]?.pan.value).toBeCloseTo(expectedPan, 6);
    }

    // Gain scaling & clamping
    const gHalfIdx = mock.gainNodes.length;
    sfx.play('book3_sfx_000', { gain: 0.5 });
    expect(mock.gainNodes[gHalfIdx]?.gain.value).toBeCloseTo(0.5, 6);

    expect(sfx.play('book3_sfx_000', { gain: -1 })).toBe(false);

    const gMaxIdx = mock.gainNodes.length;
    sfx.play('book3_sfx_000', { gain: 10 });
    expect(mock.gainNodes[gMaxIdx]?.gain.value).toBeCloseTo(2, 6);

    sfx.dispose();
  });

  it('enforces strict FIFO polyphony voice cap with zero leaked AudioNodes', async () => {
    const mock = createMockAudioContext({ initialState: 'running' });
    const { fetchFn } = createDiskFetchFn();
    const sfx = new SfxManager({ audioContext: mock.ctx, fetchFn, maxPolyphony: 4 });
    await sfx.preload([sfxById.get('book2_sfx_000')!]);

    for (let i = 0; i < 12; i++) {
      expect(sfx.play('book2_sfx_000')).toBe(true);
      expect(sfx.getActiveVoiceCount()).toBeLessThanOrEqual(4);
    }
    expect(sfx.getActiveVoiceCount()).toBe(4);
    expect(mock.sourceNodes).toHaveLength(12);

    // Oldest 8 voices were evicted (stopped & disconnected)
    for (let i = 0; i < 8; i++) {
      expect(mock.sourceNodes[i]?.stopped).toBe(true);
      expect(mock.sourceNodes[i]?.disconnected).toBe(true);
    }

    // Remaining 4 voices complete naturally via onended
    for (let i = 8; i < 12; i++) {
      mock.sourceNodes[i]?.triggerEnded();
    }
    expect(sfx.getActiveVoiceCount()).toBe(0);
    for (const src of mock.sourceNodes) {
      expect(src.disconnected).toBe(true);
    }
    for (const pan of mock.pannerNodes) {
      expect(pan.disconnected).toBe(true);
    }

    sfx.dispose();
  });

  it('generates deterministic, decorrelated, exponentially decaying, HF-damped procedural cave reverb IR', () => {
    const ir1 = generateCaveReverbIR(44100, { durationSec: 1.5, decay: 3.0, seed: 42 });
    const ir2 = generateCaveReverbIR(44100, { durationSec: 1.5, decay: 3.0, seed: 42 });
    const irDiff = generateCaveReverbIR(44100, { durationSec: 1.5, decay: 3.0, seed: 99 });

    // Bit-for-bit deterministic for identical inputs
    expect(ir1.left).toEqual(ir2.left);
    expect(ir1.right).toEqual(ir2.right);

    // Different seed -> distinct IR
    expect(computeRmsDiff(ir1.left, irDiff.left)).toBeGreaterThan(0.01);

    // Stereo decorrelation
    expect(computeRmsDiff(ir1.left, ir1.right)).toBeGreaterThan(0.01);

    // Bounded <= 0.5, finite, non-silent
    assertAllFiniteAndBounded(ir1.left, 0.500001);
    assertAllFiniteAndBounded(ir1.right, 0.500001);
    expect(computeRms(ir1.left)).toBeGreaterThan(0.005);

    // Pre-delay silence window (14 ms @ 44100 Hz = 617 samples -> [0..100] are exact 0)
    expect(computePeak(ir1.left, 0, 100)).toBe(0);
    expect(computePeak(ir1.right, 0, 100)).toBe(0);

    // Exponential decay: early 25% after pre-delay >> late 25%
    const preDelay = Math.round(44100 * 0.014);
    const tailLen = ir1.length - preDelay;
    const q = Math.floor(tailLen * 0.25);
    const earlyRms = computeRms(ir1.left, preDelay, preDelay + q);
    const lateRms = computeRms(ir1.left, ir1.length - q, ir1.length);
    expect(earlyRms).toBeGreaterThan(lateRms * 2.5);

    // Progressive HF absorption damping: late half has lower HF ratio than early half
    const mid = preDelay + Math.floor(tailLen * 0.5);
    expect(computeHfEnergyRatio(ir1.left, mid, ir1.length)).toBeLessThan(
      computeHfEnergyRatio(ir1.left, preDelay, mid),
    );

    // Invalid sample rates throw RangeError
    expect(() => generateCaveReverbIR(0)).toThrow(RangeError);
    expect(() => generateCaveReverbIR(-44100)).toThrow(RangeError);
    expect(() => generateCaveReverbIR(Number.NaN)).toThrow(RangeError);
  });

  it('toggles dungeon reverb via single reusable ConvolverNode and handles volume, mute, resume, and dispose', async () => {
    const mock = createMockAudioContext({ initialState: 'suspended' });
    const { fetchFn } = createDiskFetchFn();
    const sfx = new SfxManager({ audioContext: mock.ctx, fetchFn });
    await sfx.preload([sfxById.get('book2_sfx_000')!]);

    // Enable reverb -> creates exactly 1 ConvolverNode with stereo IR buffer assigned before connect
    sfx.setDungeonReverb(true);
    expect(sfx.isDungeonReverbEnabled()).toBe(true);
    expect(mock.convolverNodes).toHaveLength(1);
    const conv = mock.convolverNodes[0]!;
    expect(conv.buffer).not.toBeNull();
    expect(conv.buffer?.numberOfChannels).toBe(2);
    expect(conv.bufferAssignedBeforeConnect).toBe(true);
    expect(conv.connected).toBe(true);

    // wetGain is gainNodes[2], dryGain is gainNodes[1], masterGain is gainNodes[3]
    const dryGain = mock.gainNodes[1]!;
    const wetGain = mock.gainNodes[2]!;
    const masterGain = mock.gainNodes[3]!;
    expect(wetGain.gain.value).toBeGreaterThan(0);

    // Disable reverb -> wet=0, dry=1, convolver disconnected
    sfx.setDungeonReverb(false);
    expect(sfx.isDungeonReverbEnabled()).toBe(false);
    expect(wetGain.gain.value).toBe(0);
    expect(dryGain.gain.value).toBe(1);
    expect(conv.disconnected).toBe(true);

    // Repeated toggling reuses the single ConvolverNode (zero leaks)
    for (let i = 0; i < 6; i++) {
      sfx.setDungeonReverb(i % 2 === 0);
    }
    expect(mock.convolverNodes).toHaveLength(1);

    // Volume & mute controls
    sfx.setVolume(0.3);
    expect(sfx.getVolume()).toBeCloseTo(0.3, 6);
    expect(masterGain.gain.value).toBeCloseTo(0.3, 6);

    sfx.setVolume(-1);
    expect(sfx.getVolume()).toBe(0);
    sfx.setVolume(5);
    expect(sfx.getVolume()).toBe(1);
    sfx.setVolume(0.3);

    sfx.setMuted(true);
    expect(sfx.isMuted()).toBe(true);
    expect(masterGain.gain.value).toBe(0);

    sfx.setMuted(false);
    expect(sfx.isMuted()).toBe(false);
    expect(masterGain.gain.value).toBeCloseTo(0.3, 6);

    // Playing on suspended AudioContext calls resume()
    expect(sfx.play('book2_sfx_000')).toBe(true);
    expect(mock.getResumeCount()).toBeGreaterThanOrEqual(1);

    // Dispose cleans everything, never closes externally injected AudioContext
    sfx.dispose();
    expect(sfx.isDisposed()).toBe(true);
    expect(sfx.getCachedCount()).toBe(0);
    expect(sfx.getActiveVoiceCount()).toBe(0);
    expect(sfx.play('book2_sfx_000')).toBe(false);
    expect(mock.getCloseCount()).toBe(0);

    // Idempotent second dispose
    sfx.dispose();

    // Internally-owned AudioContext IS closed on SfxManager.dispose()
    const ownedMock = createMockAudioContext({ initialState: 'running' });
    const prevAudioCtx = (globalThis as Record<string, unknown>)['AudioContext'];
    (globalThis as Record<string, unknown>)['AudioContext'] = class {
      constructor() {
        return ownedMock.ctx;
      }
    };
    try {
      const ownedSfx = new SfxManager({ fetchFn });
      await ownedSfx.preload([sfxById.get('book2_sfx_000')!]);
      ownedSfx.dispose();
      expect(ownedMock.getCloseCount()).toBe(1);
    } finally {
      if (prevAudioCtx === undefined) {
        delete (globalThis as Record<string, unknown>)['AudioContext'];
      } else {
        (globalThis as Record<string, unknown>)['AudioContext'] = prevAudioCtx;
      }
    }
  });
});
