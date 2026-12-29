/**
 * Creative Music File (.CMF) browser runtime player and pure Node-testable
 * CMF re-exports.
 *
 * Pure exports (`parseCmf`, `CmfSequencer`, `renderCmfPcm`, `midiNoteToOplFreq`)
 * are implemented in `./cmf-core` and re-exported here with zero browser
 * runtime requirement.
 *
 * Runtime `CmfPlayer` manages a single persistent `AudioWorkletNode`
 * (`opl2-worklet-processor`) feeding a single `GainNode` (`outputGain`) with
 * zero node leaks across rapid track/mood switches, zero non-zero gain events
 * while muted, race-safe async loading, and an `AudioBufferSourceNode` fallback
 * when `AudioWorklet` is unavailable.
 */

import { DEFAULT_SETTINGS } from '../engine/types';
import type { BookId, CmfManifestEntry, MusicMood } from '../engine/types';
import {
  CmfSequencer,
  midiNoteToOplFreq,
  parseCmf,
  renderCmfPcm,
} from './cmf-core';
import type {
  CmfEvent,
  CmfSequencerOptions,
  CmfSong,
  Opl2RegisterSink,
  SbiInstrument,
} from './cmf-core';
import { OPL2_WORKLET_PROCESSOR_NAME } from './opl2-worklet';
import type { Opl2WorkletCommand } from './opl2-worklet';
import defaultWorkletUrl from './opl2-worklet?worker&url';

export { CmfSequencer, midiNoteToOplFreq, parseCmf, renderCmfPcm };
export type { CmfEvent, CmfSequencerOptions, CmfSong, Opl2RegisterSink, SbiInstrument };

// ---------------------------------------------------------------------------
// Public Types & Options
// ---------------------------------------------------------------------------

export type WorkletNodeFactory = (
  ctx: AudioContext,
  processorName: string,
) => AudioWorkletNode;

export interface CmfPlayerOptions {
  /** Optional external AudioContext (NOT closed by CmfPlayer.dispose()). */
  audioContext?: AudioContext;
  /** Base URL prefix for relative CmfManifestEntry.path values (default './assets/'). */
  baseUrl?: string;
  /** Custom fetch implementation for Vitest or offline loaders (default globalThis.fetch). */
  fetchFn?: typeof fetch;
  /** Initial music volume [0, 1] (default 0.7, matching DEFAULT_SETTINGS.musicVolume). */
  volume?: number;
  /** Initial mute state (default false). */
  muted?: boolean;
  /** Default crossfade duration in ms for mood switches (default 350). */
  defaultCrossfadeMs?: number;
  /** Optional override URL for AudioWorklet module (default Vite ?worker&url bundle). */
  workletModuleUrl?: string;
  /** Optional factory for creating AudioWorkletNode (simplifies Vitest mocking). */
  workletFactory?: WorkletNodeFactory;
  /** Optional non-throwing error callback for missing/corrupt CMF files or worklet errors. */
  onError?: (songId: string, error: unknown) => void;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function clampUnit(value: number, fallback: number): number {
  if (!Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(0, Math.min(1, value));
}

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

// ---------------------------------------------------------------------------
// CmfPlayer Runtime
// ---------------------------------------------------------------------------

export class CmfPlayer {
  private readonly baseUrl: string;
  private readonly fetchFn?: typeof fetch;
  private readonly defaultCrossfadeMs: number;
  private readonly workletModuleUrl: string;
  private readonly workletFactory?: WorkletNodeFactory;
  private readonly onError?: (songId: string, error: unknown) => void;

  private audioContext: AudioContext | null;
  private readonly ownsAudioContext: boolean;
  private outputGain: GainNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private workletInitPromise: Promise<boolean> | null = null;
  private workletUnavailable = false;
  private fallbackSource: AudioBufferSourceNode | null = null;

  private catalog: CmfManifestEntry[] = [];
  private readonly catalogById = new Map<string, CmfManifestEntry>();
  private readonly cmfBytesCache = new Map<string, Uint8Array>();
  private readonly parsedSongCache = new Map<string, CmfSong>();
  private readonly inFlightFetches = new Map<string, Promise<Uint8Array | null>>();

  private volume: number;
  private muted: boolean;
  private currentSongId: string | null = null;
  private currentMood: MusicMood | null = null;
  private playRequestSeq = 0;
  private disposed = false;

  constructor(options: CmfPlayerOptions = {}) {
    this.audioContext = options.audioContext ?? null;
    this.ownsAudioContext = !options.audioContext;
    this.baseUrl = normalizeBaseUrl(options.baseUrl ?? './assets/');
    this.fetchFn =
      options.fetchFn ??
      (typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : undefined);
    this.volume = clampUnit(options.volume ?? DEFAULT_SETTINGS.musicVolume, DEFAULT_SETTINGS.musicVolume);
    this.muted = Boolean(options.muted ?? DEFAULT_SETTINGS.muted);
    this.defaultCrossfadeMs =
      typeof options.defaultCrossfadeMs === 'number' && Number.isFinite(options.defaultCrossfadeMs)
        ? Math.max(0, options.defaultCrossfadeMs)
        : 350;
    this.workletModuleUrl = options.workletModuleUrl ?? defaultWorkletUrl;
    this.workletFactory = options.workletFactory;
    this.onError = options.onError;
  }

  loadCatalog(entries: readonly CmfManifestEntry[]): void {
    this.catalog = [...entries];
    this.catalogById.clear();
    for (const entry of entries) {
      this.catalogById.set(entry.id, entry);
    }
  }

  /**
   * Deterministically selects a catalog entry for a given MusicMood and optional BookId.
   * Guarantees that whenever any catalog entry matches `mood`, the returned entry has
   * `entry.mood === mood`, and differentiates book1/book2/book3 picks when distinct
   * tracks are available.
   */
  selectTrackForMood(mood: MusicMood, book?: BookId): CmfManifestEntry | null {
    const moodMatches = this.catalog.filter((e) => e.mood === mood);
    if (moodMatches.length === 0) {
      return this.catalog[0] ?? null;
    }

    if (book === undefined) {
      return moodMatches[0] ?? null;
    }

    const b2 = moodMatches.filter((e) => e.book === 'book2');

    if (book === 'book3') {
      const b3 = moodMatches.filter((e) => e.book === 'book3');
      if (b3.length === 0) {
        return moodMatches[0] ?? null;
      }
      const b2PrimarySha = b2[0]?.sha256;
      if (b2PrimarySha) {
        const distinct = b3.find((e) => e.sha256 !== b2PrimarySha);
        if (distinct) {
          return distinct;
        }
      }
      return b3[0] ?? moodMatches[0] ?? null;
    }

    if (book === 'book2') {
      if (b2.length >= 2) {
        for (let i = 1; i < b2.length; i++) {
          const candidate = b2[i];
          if (candidate && candidate.bytes >= 1000) {
            return candidate;
          }
        }
      }
      return b2[0] ?? moodMatches[0] ?? null;
    }

    // book1 reuses Chapter 2 primary tracks
    return b2[0] ?? moodMatches[0] ?? null;
  }

  async play(songId: string, crossfadeMs?: number): Promise<boolean> {
    if (this.disposed) {
      return false;
    }

    const entry = this.catalogById.get(songId);
    if (!entry) {
      this.onError?.(songId, new Error(`Unknown CMF song ID: ${songId}`));
      return false;
    }

    const reqId = ++this.playRequestSeq;
    const loaded = await this.loadAndValidateSong(entry);
    if (!loaded || reqId !== this.playRequestSeq || this.disposed) {
      return false;
    }

    const ctx = this.ensureAudioGraph();
    if (!ctx || reqId !== this.playRequestSeq || this.disposed) {
      return false;
    }

    const workletReady = await this.ensureWorkletReady(ctx);
    if (reqId !== this.playRequestSeq || this.disposed) {
      return false;
    }

    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => undefined);
    }

    const fadeMs =
      typeof crossfadeMs === 'number' && Number.isFinite(crossfadeMs)
        ? Math.max(0, crossfadeMs)
        : 0;
    const hadPreviousSong = this.currentSongId !== null;

    if (workletReady && this.workletNode) {
      this.stopFallbackSource();
      const cmd: Opl2WorkletCommand = {
        type: 'load',
        cmfBytes: loaded.bytes.slice(),
        loop: true,
        crossfadeMs: fadeMs,
      };
      this.postWorkletCommand(cmd);
      this.applyPlaybackGain(ctx, hadPreviousSong, fadeMs);
      this.currentSongId = songId;
      return true;
    }

    // Graceful fallback when AudioWorklet is unavailable
    const startedFallback = this.startFallbackPlayback(ctx, loaded.song);
    if (startedFallback) {
      this.applyPlaybackGain(ctx, hadPreviousSong, fadeMs);
      this.currentSongId = songId;
      return true;
    }

    return false;
  }

  async setMood(mood: MusicMood, book?: BookId, crossfadeMs?: number): Promise<boolean> {
    if (this.disposed) {
      return false;
    }
    const prevMood = this.currentMood;
    this.currentMood = mood;

    const entry = this.selectTrackForMood(mood, book);
    if (!entry) {
      return false;
    }
    if (this.currentSongId === entry.id && prevMood === mood) {
      if (this.audioContext && this.audioContext.state === 'suspended') {
        void this.audioContext.resume().catch(() => undefined);
      }
      return true;
    }
    return this.play(entry.id, crossfadeMs ?? this.defaultCrossfadeMs);
  }

  setVolume(v: number): void {
    if (!Number.isFinite(v)) {
      return;
    }
    this.volume = Math.max(0, Math.min(1, v));
    // Never emit non-zero gain events while muted.
    if (!this.muted) {
      this.applyOutputGain();
    }
  }

  setMuted(m: boolean): void {
    this.muted = Boolean(m);
    this.applyOutputGain();
    if (!this.muted && this.audioContext && this.audioContext.state === 'suspended') {
      void this.audioContext.resume().catch(() => undefined);
    }
  }

  stop(): void {
    this.playRequestSeq += 1;
    this.currentSongId = null;
    if (this.workletNode) {
      this.postWorkletCommand({ type: 'stop' });
    }
    this.stopFallbackSource();
  }

  async unlock(): Promise<void> {
    if (this.disposed) {
      return;
    }
    const ctx = this.audioContext ?? this.ensureAudioGraph();
    if (!ctx || ctx.state === 'closed') {
      return;
    }
    if (ctx.state === 'suspended') {
      await ctx.resume().catch(() => undefined);
    }
  }

  getCurrentSongId(): string | null {
    return this.currentSongId;
  }

  getCurrentMood(): MusicMood | null {
    return this.currentMood;
  }

  getVolume(): number {
    return this.volume;
  }

  isMuted(): boolean {
    return this.muted;
  }

  isDisposed(): boolean {
    return this.disposed;
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.playRequestSeq += 1;
    this.currentSongId = null;
    this.currentMood = null;

    if (this.workletNode) {
      this.postWorkletCommand({ type: 'stop' });
      try {
        this.workletNode.disconnect();
      } catch {
        // Already disconnected
      }
      this.workletNode = null;
    }

    this.stopFallbackSource();

    if (this.outputGain) {
      try {
        this.outputGain.disconnect();
      } catch {
        // Already disconnected
      }
      this.outputGain = null;
    }

    this.workletInitPromise = null;
    this.cmfBytesCache.clear();
    this.parsedSongCache.clear();
    this.inFlightFetches.clear();
    this.catalog = [];
    this.catalogById.clear();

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

  // -------------------------------------------------------------------------
  // Internal Audio Graph & Fetching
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
    if (!this.outputGain) {
      this.outputGain = this.audioContext.createGain();
      this.applyOutputGain();
      this.outputGain.connect(this.audioContext.destination);
    }
    return this.audioContext;
  }

  private async ensureWorkletReady(ctx: AudioContext): Promise<boolean> {
    if (this.workletNode) {
      return true;
    }
    if (this.workletUnavailable) {
      return false;
    }
    if (this.workletInitPromise) {
      return this.workletInitPromise;
    }

    this.workletInitPromise = (async (): Promise<boolean> => {
      try {
        const audioWorklet = ctx.audioWorklet;
        if (!audioWorklet || typeof audioWorklet.addModule !== 'function') {
          this.workletUnavailable = true;
          return false;
        }
        await audioWorklet.addModule(this.workletModuleUrl);
        if (this.disposed || !this.outputGain) {
          return false;
        }
        const node = this.createWorkletNode(ctx);
        if (!node) {
          this.workletUnavailable = true;
          return false;
        }
        node.connect(this.outputGain);
        this.workletNode = node;
        return true;
      } catch (err) {
        this.workletUnavailable = true;
        this.onError?.('__worklet__', err);
        return false;
      }
    })();

    return this.workletInitPromise;
  }

  private createWorkletNode(ctx: AudioContext): AudioWorkletNode | null {
    if (this.workletFactory) {
      return this.workletFactory(ctx, OPL2_WORKLET_PROCESSOR_NAME);
    }
    const WorkletNodeCtor = (globalThis as unknown as { AudioWorkletNode?: typeof AudioWorkletNode })
      .AudioWorkletNode;
    if (typeof WorkletNodeCtor !== 'function') {
      return null;
    }
    return new WorkletNodeCtor(ctx, OPL2_WORKLET_PROCESSOR_NAME, {
      numberOfInputs: 0,
      numberOfOutputs: 1,
      outputChannelCount: [2],
    });
  }

  private postWorkletCommand(cmd: Opl2WorkletCommand): void {
    try {
      this.workletNode?.port.postMessage(cmd);
    } catch {
      // Ignore postMessage failures during teardown
    }
  }

  private applyOutputGain(): void {
    if (!this.outputGain || !this.audioContext) {
      return;
    }
    const target = this.muted ? 0 : this.volume;
    const now = this.audioContext.currentTime;
    const gainParam = this.outputGain.gain;
    gainParam.cancelScheduledValues?.(now);
    gainParam.setValueAtTime?.(target, now);
    gainParam.value = target;
  }

  private applyPlaybackGain(ctx: AudioContext, hadPreviousSong: boolean, fadeMs: number): void {
    if (!this.outputGain) {
      return;
    }
    // Strictly zero non-zero gain events while muted.
    if (this.muted) {
      return;
    }
    const target = this.volume;
    if (hadPreviousSong && fadeMs > 0 && target > 0) {
      const now = ctx.currentTime;
      const gainParam = this.outputGain.gain;
      const dip = target * 0.85;
      const rampSec = Math.min(fadeMs, 1000) / 1000;
      gainParam.cancelScheduledValues?.(now);
      gainParam.setValueAtTime?.(dip, now);
      gainParam.linearRampToValueAtTime?.(target, now + rampSec);
      if (ctx.state !== 'running') {
        gainParam.value = target;
      }
      return;
    }
    this.applyOutputGain();
  }

  private async loadAndValidateSong(
    entry: CmfManifestEntry,
  ): Promise<{ bytes: Uint8Array; song: CmfSong } | null> {
    const cachedBytes = this.cmfBytesCache.get(entry.id);
    const cachedSong = this.parsedSongCache.get(entry.id);
    if (cachedBytes && cachedSong) {
      return { bytes: cachedBytes, song: cachedSong };
    }

    const bytes = await this.fetchCmfBytes(entry);
    if (!bytes) {
      return null;
    }

    try {
      const song = parseCmf(bytes);
      this.cmfBytesCache.set(entry.id, bytes);
      this.parsedSongCache.set(entry.id, song);
      return { bytes, song };
    } catch (err) {
      this.onError?.(entry.id, err);
      return null;
    }
  }

  private async fetchCmfBytes(entry: CmfManifestEntry): Promise<Uint8Array | null> {
    const existing = this.cmfBytesCache.get(entry.id);
    if (existing) {
      return existing;
    }

    const inFlight = this.inFlightFetches.get(entry.id);
    if (inFlight) {
      return inFlight;
    }

    if (!this.fetchFn) {
      this.onError?.(entry.id, new Error('fetch is not available in this runtime'));
      return null;
    }

    const url = resolveAssetUrl(entry.path, this.baseUrl);
    const promise = (async (): Promise<Uint8Array | null> => {
      try {
        const res = await this.fetchFn!(url);
        if (!res.ok) {
          this.onError?.(entry.id, new Error(`HTTP ${res.status} loading CMF ${url}`));
          return null;
        }
        const ab = await res.arrayBuffer();
        return new Uint8Array(ab);
      } catch (err) {
        this.onError?.(entry.id, err);
        return null;
      } finally {
        this.inFlightFetches.delete(entry.id);
      }
    })();

    this.inFlightFetches.set(entry.id, promise);
    return promise;
  }

  private startFallbackPlayback(ctx: AudioContext, song: CmfSong): boolean {
    if (
      !this.outputGain ||
      typeof ctx.createBuffer !== 'function' ||
      typeof ctx.createBufferSource !== 'function'
    ) {
      return false;
    }
    this.stopFallbackSource();

    try {
      const renderRate = Math.min(ctx.sampleRate || 22050, 22050);
      const renderSec = Math.min(Math.max(song.durationSec, 2), 20);
      const pcm = renderCmfPcm(song, renderRate, renderSec);
      if (pcm.length === 0) {
        return false;
      }
      const audioBuffer = ctx.createBuffer(1, pcm.length, renderRate);
      if (typeof audioBuffer.copyToChannel === 'function') {
        audioBuffer.copyToChannel(pcm, 0);
      } else {
        audioBuffer.getChannelData(0).set(pcm);
      }
      const src = ctx.createBufferSource();
      src.buffer = audioBuffer;
      src.loop = true;
      src.connect(this.outputGain);
      src.start();
      this.fallbackSource = src;
      return true;
    } catch (err) {
      this.onError?.('__fallback__', err);
      return false;
    }
  }

  private stopFallbackSource(): void {
    if (!this.fallbackSource) {
      return;
    }
    const src = this.fallbackSource;
    this.fallbackSource = null;
    try {
      src.stop();
    } catch {
      // Already stopped
    }
    try {
      src.disconnect();
    } catch {
      // Already disconnected
    }
  }
}
