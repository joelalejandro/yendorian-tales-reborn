/**
 * WebAudio AudioWorkletProcessor wrapping Opl2Synth and CmfSequencer for
 * glitch-free off-main-thread YM3812 FM music synthesis with internal
 * zero-allocation dual-deck overlap crossfading.
 *
 * Architectural boundary: Imports ONLY pure `./opl2-synth` and `./cmf-core`.
 * Zero DOM/fetch imports. Safe to import and instantiate in Node/Vitest.
 */

import { CmfSequencer, parseCmf } from './cmf-core';
import { Opl2Synth } from './opl2-synth';

export const OPL2_WORKLET_PROCESSOR_NAME = 'opl2-worklet-processor' as const;

export type Opl2WorkletCommand =
  | {
      readonly type: 'load';
      readonly cmfBytes: Uint8Array | ArrayBuffer;
      readonly loop?: boolean;
      readonly crossfadeMs?: number;
    }
  | { readonly type: 'stop' }
  | { readonly type: 'pause' }
  | { readonly type: 'resume' }
  | { readonly type: 'reset' };

export type Opl2WorkletStatusMessage =
  | { readonly type: 'loaded'; readonly durationSec: number }
  | { readonly type: 'stopped' }
  | { readonly type: 'error'; readonly message: string };

// ---------------------------------------------------------------------------
// Local Structural Interfaces for AudioWorkletGlobalScope (No DOM lib edits)
// ---------------------------------------------------------------------------

interface WorkletPortLike {
  onmessage: ((event: MessageEvent<unknown>) => void) | null;
  postMessage(message: unknown): void;
}

interface WorkletProcessorBase {
  readonly port: WorkletPortLike;
  process(
    inputs: Float32Array[][],
    outputs: Float32Array[][],
    parameters: Record<string, Float32Array>,
  ): boolean;
}

interface WorkletProcessorOptionsLike {
  readonly processorOptions?: {
    readonly sampleRate?: number;
  };
}

type WorkletProcessorCtor = new (options?: WorkletProcessorOptionsLike) => WorkletProcessorBase;

interface WorkletGlobalScopeLike {
  readonly AudioWorkletProcessor?: WorkletProcessorCtor;
  readonly registerProcessor?: (name: string, ctor: WorkletProcessorCtor) => void;
  readonly sampleRate?: number;
}

const workletScope = globalThis as unknown as WorkletGlobalScopeLike;

const BaseAudioWorkletProcessor: WorkletProcessorCtor =
  typeof workletScope.AudioWorkletProcessor === 'function'
    ? workletScope.AudioWorkletProcessor
    : (class NodeFallbackWorkletProcessor {
        readonly port: WorkletPortLike = {
          onmessage: null,
          postMessage: (): void => undefined,
        };

        process(): boolean {
          return true;
        }
      } as unknown as WorkletProcessorCtor);

interface WorkletDeck {
  readonly synth: Opl2Synth;
  readonly sequencer: CmfSequencer;
}

function isWorkletCommand(raw: unknown): raw is Opl2WorkletCommand {
  if (typeof raw !== 'object' || raw === null) {
    return false;
  }
  const type = (raw as { type?: unknown }).type;
  return (
    type === 'load' ||
    type === 'stop' ||
    type === 'pause' ||
    type === 'resume' ||
    type === 'reset'
  );
}

// ---------------------------------------------------------------------------
// Opl2WorkletProcessor
// ---------------------------------------------------------------------------

export class Opl2WorkletProcessor extends BaseAudioWorkletProcessor {
  private readonly procSampleRate: number;
  private activeDeck: WorkletDeck | null = null;
  private outgoingDeck: WorkletDeck | null = null;
  private mixA = new Float32Array(128);
  private mixB = new Float32Array(128);
  private crossfadePos = 0;
  private crossfadeTotal = 0;
  private playing = false;
  private paused = false;

  constructor(options?: WorkletProcessorOptionsLike) {
    super(options);
    const optRate = options?.processorOptions?.sampleRate;
    const globalRate = workletScope.sampleRate;
    const chosenRate =
      typeof optRate === 'number' && Number.isFinite(optRate) && optRate > 0
        ? optRate
        : typeof globalRate === 'number' && Number.isFinite(globalRate) && globalRate > 0
          ? globalRate
          : 44100;
    this.procSampleRate = chosenRate;

    this.port.onmessage = (event: MessageEvent<unknown>): void => {
      const data = event?.data;
      if (isWorkletCommand(data)) {
        this.handleCommand(data);
      }
    };
  }

  handleCommand(cmd: Opl2WorkletCommand): void {
    switch (cmd.type) {
      case 'load': {
        this.handleLoad(cmd.cmfBytes, cmd.loop ?? true, cmd.crossfadeMs ?? 0);
        break;
      }
      case 'stop': {
        if (this.activeDeck) {
          this.activeDeck.synth.reset();
        }
        if (this.outgoingDeck) {
          this.outgoingDeck.synth.reset();
        }
        this.activeDeck = null;
        this.outgoingDeck = null;
        this.crossfadePos = 0;
        this.crossfadeTotal = 0;
        this.playing = false;
        this.paused = false;
        this.postStatus({ type: 'stopped' });
        break;
      }
      case 'pause': {
        this.paused = true;
        break;
      }
      case 'resume': {
        this.paused = false;
        break;
      }
      case 'reset': {
        if (this.outgoingDeck) {
          this.outgoingDeck.synth.reset();
        }
        this.outgoingDeck = null;
        this.crossfadePos = 0;
        this.crossfadeTotal = 0;
        this.activeDeck?.sequencer.reset();
        break;
      }
    }
  }

  override process(
    _inputs: Float32Array[][],
    outputs: Float32Array[][],
    _parameters: Record<string, Float32Array>,
  ): boolean {
    const output = outputs[0];
    const ch0 = output?.[0];
    if (!output || !ch0) {
      return true;
    }

    const frameCount = ch0.length;
    if (frameCount === 0) {
      return true;
    }

    if (!this.playing || this.paused || !this.activeDeck) {
      for (let c = 0; c < output.length; c++) {
        output[c]?.fill(0);
      }
      return true;
    }

    if (this.outgoingDeck !== null && this.crossfadeTotal > 0) {
      if (this.mixA.length < frameCount) {
        this.mixA = new Float32Array(frameCount);
        this.mixB = new Float32Array(frameCount);
      }

      this.activeDeck.sequencer.render(this.mixA, 0, frameCount);
      this.outgoingDeck.sequencer.render(this.mixB, 0, frameCount);

      for (let i = 0; i < frameCount; i++) {
        const t = Math.min(1, this.crossfadePos / this.crossfadeTotal);
        const mixed = (this.mixA[i] ?? 0) * t + (this.mixB[i] ?? 0) * (1 - t);
        ch0[i] = Number.isFinite(mixed) ? Math.max(-1, Math.min(1, mixed)) : 0;
        this.crossfadePos += 1;
      }

      if (this.crossfadePos >= this.crossfadeTotal) {
        this.outgoingDeck.synth.reset();
        this.outgoingDeck = null;
        this.crossfadePos = 0;
        this.crossfadeTotal = 0;
      }
    } else {
      this.activeDeck.sequencer.render(ch0, 0, frameCount);
    }

    // Duplicate mono OPL2 mix to all additional stereo/multichannel outputs.
    for (let c = 1; c < output.length; c++) {
      output[c]?.set(ch0);
    }

    return true;
  }

  private handleLoad(cmfBytes: Uint8Array | ArrayBuffer, loop: boolean, crossfadeMs: number): void {
    try {
      const song = parseCmf(cmfBytes);
      const synth = new Opl2Synth(this.procSampleRate);
      const sequencer = new CmfSequencer(song, synth, { loop });
      const nextDeck: WorkletDeck = { synth, sequencer };

      const validCrossfadeMs = Number.isFinite(crossfadeMs) ? Math.max(0, crossfadeMs) : 0;

      if (validCrossfadeMs > 0 && this.playing && !this.paused && this.activeDeck !== null) {
        if (this.outgoingDeck) {
          this.outgoingDeck.synth.reset();
        }
        this.outgoingDeck = this.activeDeck;
        this.activeDeck = nextDeck;
        this.crossfadeTotal = Math.max(
          1,
          Math.round((validCrossfadeMs / 1000) * this.procSampleRate),
        );
        this.crossfadePos = 0;
      } else {
        if (this.outgoingDeck) {
          this.outgoingDeck.synth.reset();
        }
        this.outgoingDeck = null;
        this.activeDeck = nextDeck;
        this.crossfadePos = 0;
        this.crossfadeTotal = 0;
      }

      this.playing = true;
      this.paused = false;
      this.postStatus({ type: 'loaded', durationSec: song.durationSec });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.postStatus({ type: 'error', message });
    }
  }

  private postStatus(msg: Opl2WorkletStatusMessage): void {
    try {
      this.port.postMessage(msg);
    } catch {
      // Ignore port errors during teardown
    }
  }
}

if (typeof workletScope.registerProcessor === 'function') {
  workletScope.registerProcessor(OPL2_WORKLET_PROCESSOR_NAME, Opl2WorkletProcessor);
}
