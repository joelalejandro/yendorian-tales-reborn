/**
 * Pure TypeScript Creative Music File (.CMF / CTMF v1.0 & v1.1) binary parser,
 * stateful YM3812 sequencer with dynamic 9-voice allocation & rhythm percussion,
 * and deterministic synchronous PCM renderer.
 *
 * Architectural boundary: Pure ES2022 TypeScript with zero DOM, WebAudio, or Node
 * dependencies. Imported by both `opl2-worklet.ts` (AudioWorklet thread) and
 * `cmf-player.ts` (browser runtime & Node/Vitest tests).
 */

import type { CmfHeader } from '../engine/types';
import {
  OPL2_CHANNEL_CAR_OFFSETS,
  OPL2_CHANNEL_MOD_OFFSETS,
  OPL2_NATIVE_SAMPLE_RATE,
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
  OPL2_WAVE_SELECT_ENABLE,
  Opl2Synth,
} from './opl2-synth';

// ---------------------------------------------------------------------------
// Public Types & Interfaces
// ---------------------------------------------------------------------------

/** Minimal hardware register sink implemented by Opl2Synth. */
export interface Opl2RegisterSink {
  readonly sampleRate: number;
  writeRegister(reg: number, value: number): void;
  reset(): void;
  renderSample(): number;
  renderBlock?(out: Float32Array, offset?: number, length?: number): Float32Array;
}

/** 16-byte Sound Blaster Instrument (SBI) OPL2 patch from a CMF instrument block. */
export interface SbiInstrument {
  /** Raw 16-byte SBI patch. */
  readonly raw: Uint8Array;
  readonly modChar: number; // byte 0 -> 0x20 + modOp (AM/VIB/EGT/KSR/MULT)
  readonly carChar: number; // byte 1 -> 0x20 + carOp
  readonly modKslTl: number; // byte 2 -> 0x40 + modOp (KSL/TL)
  readonly carKslTl: number; // byte 3 -> 0x40 + carOp
  readonly modArDr: number; // byte 4 -> 0x60 + modOp (AR/DR)
  readonly carArDr: number; // byte 5 -> 0x60 + carOp
  readonly modSlRr: number; // byte 6 -> 0x80 + modOp (SL/RR)
  readonly carSlRr: number; // byte 7 -> 0x80 + carOp
  readonly modWs: number; // byte 8 -> 0xE0 + modOp (WS & 3)
  readonly carWs: number; // byte 9 -> 0xE0 + carOp (WS & 3)
  readonly fbConn: number; // byte 10 -> 0xC0 + ch (FB[3:1] | CONN[0])
}

export type CmfEvent =
  | {
      readonly tick: number;
      readonly type: 'noteOff';
      readonly channel: number;
      readonly note: number;
      readonly velocity: number;
    }
  | {
      readonly tick: number;
      readonly type: 'noteOn';
      readonly channel: number;
      readonly note: number;
      readonly velocity: number;
    }
  | {
      readonly tick: number;
      readonly type: 'polyPressure';
      readonly channel: number;
      readonly note: number;
      readonly pressure: number;
    }
  | {
      readonly tick: number;
      readonly type: 'controlChange';
      readonly channel: number;
      readonly controller: number;
      readonly value: number;
    }
  | {
      readonly tick: number;
      readonly type: 'programChange';
      readonly channel: number;
      readonly program: number;
    }
  | {
      readonly tick: number;
      readonly type: 'channelPressure';
      readonly channel: number;
      readonly pressure: number;
    }
  | {
      readonly tick: number;
      readonly type: 'pitchBend';
      readonly channel: number;
      readonly value: number;
    }
  | {
      readonly tick: number;
      readonly type: 'tempo';
      readonly microsecondsPerQuarter: number;
    }
  | { readonly tick: number; readonly type: 'endOfTrack' };

export interface CmfSong {
  readonly header: CmfHeader;
  readonly title: string;
  readonly composer: string;
  readonly remarks: string;
  readonly channelInUse: Uint8Array;
  readonly instruments: readonly SbiInstrument[];
  readonly events: readonly CmfEvent[];
  readonly totalTicks: number;
  readonly durationSec: number;
}

export interface CmfSequencerOptions {
  /** Whether to seamlessly loop when reaching end-of-track (default true). */
  loop?: boolean;
  /** Optional callback for CMF song marker CC 0x66 events. */
  onMarker?: (value: number, tick: number) => void;
}

// ---------------------------------------------------------------------------
// CMF Binary Parser (`parseCmf`)
// ---------------------------------------------------------------------------

function readNullTerminatedLatin1(bytes: Uint8Array, offset: number): string {
  if (offset <= 0 || offset >= bytes.length) {
    return '';
  }
  let end = offset;
  while (end < bytes.length && bytes[end] !== 0) {
    end += 1;
  }
  let out = '';
  for (let i = offset; i < end; i++) {
    out += String.fromCharCode(bytes[i] ?? 0);
  }
  return out;
}

export function parseCmf(buffer: ArrayBuffer | Uint8Array): CmfSong {
  const u8 = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (u8.byteLength < 37) {
    throw new Error(`CMF data too short for CTMF header (${u8.byteLength} bytes, minimum 37)`);
  }

  // Verify ASCII magic "CTMF"
  if (u8[0] !== 0x43 || u8[1] !== 0x54 || u8[2] !== 0x4d || u8[3] !== 0x46) {
    throw new Error('Invalid CMF magic: expected "CTMF"');
  }

  const versionMinor = u8[4] ?? 0;
  const versionMajor = u8[5] ?? 0;
  if (versionMajor !== 1) {
    throw new Error(`Unsupported CMF major version: ${versionMajor}.${versionMinor}`);
  }

  const isV10 = versionMinor === 0;
  const minHeaderLen = isV10 ? 37 : 40;
  if (u8.byteLength < minHeaderLen) {
    throw new Error(
      `CMF v1.${versionMinor} header truncated (${u8.byteLength} bytes, expected >= ${minHeaderLen})`,
    );
  }

  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const instrumentOffset = dv.getUint16(6, true);
  const musicOffset = dv.getUint16(8, true);
  const ticksPerQuarter = dv.getUint16(10, true);
  const ticksPerSecond = dv.getUint16(12, true);
  const titleOffset = dv.getUint16(14, true);
  const composerOffset = dv.getUint16(16, true);
  const remarksOffset = dv.getUint16(18, true);
  const channelInUse = u8.slice(20, 36);
  const instrumentCount = isV10 ? (u8[36] ?? 0) : dv.getUint16(36, true);
  const basicTempo = isV10 ? undefined : dv.getUint16(38, true);

  if (ticksPerQuarter === 0 || ticksPerSecond === 0) {
    throw new Error(
      `Invalid CMF timing values: ticksPerQuarter=${ticksPerQuarter}, ticksPerSecond=${ticksPerSecond}`,
    );
  }

  if (instrumentOffset < minHeaderLen || instrumentOffset > u8.byteLength) {
    throw new Error(`CMF instrument offset out of range: ${instrumentOffset}`);
  }

  const instEnd = instrumentOffset + instrumentCount * 16;
  if (instEnd > u8.byteLength) {
    throw new Error(
      `CMF instrument table truncated: need ${instEnd} bytes, buffer has ${u8.byteLength}`,
    );
  }

  if (musicOffset < minHeaderLen || musicOffset >= u8.byteLength) {
    throw new Error(`CMF music offset out of range: ${musicOffset}`);
  }

  if (instrumentCount > 0 && instrumentOffset < musicOffset && instEnd > musicOffset) {
    throw new Error(
      `CMF instrument block (${instrumentOffset}..${instEnd}) overlaps music stream (${musicOffset})`,
    );
  }

  const title = readNullTerminatedLatin1(u8, titleOffset);
  const composer = readNullTerminatedLatin1(u8, composerOffset);
  const remarks = readNullTerminatedLatin1(u8, remarksOffset);

  // Parse 16-byte SBI instrument records
  const instruments: SbiInstrument[] = [];
  for (let i = 0; i < instrumentCount; i++) {
    const base = instrumentOffset + i * 16;
    const raw = u8.slice(base, base + 16);
    instruments.push({
      raw,
      modChar: raw[0] ?? 0,
      carChar: raw[1] ?? 0,
      modKslTl: raw[2] ?? 0,
      carKslTl: raw[3] ?? 0,
      modArDr: raw[4] ?? 0,
      carArDr: raw[5] ?? 0,
      modSlRr: raw[6] ?? 0,
      carSlRr: raw[7] ?? 0,
      modWs: (raw[8] ?? 0) & 0x03,
      carWs: (raw[9] ?? 0) & 0x03,
      fbConn: (raw[10] ?? 0) & 0x0f,
    });
  }

  // Decode standard MIDI event stream starting at musicOffset
  let pos = musicOffset;
  let tick = 0;
  let runningStatus = 0;
  const events: CmfEvent[] = [];

  const readByte = (context: string): number => {
    if (pos >= u8.byteLength) {
      throw new Error(`Unexpected EOF in CMF stream while reading ${context} at offset ${pos}`);
    }
    const b = u8[pos] ?? 0;
    pos += 1;
    return b;
  };

  const readVlq = (context: string): number => {
    let value = 0;
    for (let i = 0; i < 4; i++) {
      const b = readByte(context);
      value = (value << 7) | (b & 0x7f);
      if ((b & 0x80) === 0) {
        return value;
      }
    }
    throw new Error(`Invalid CMF VLQ (> 4 bytes) while reading ${context} at offset ${pos}`);
  };

  while (pos < u8.byteLength) {
    const delta = readVlq('delta-time');
    tick += delta;

    if (pos >= u8.byteLength) {
      throw new Error(`Unexpected EOF in CMF stream before status byte at offset ${pos}`);
    }

    const peek = u8[pos] ?? 0;
    let status: number;
    if (peek < 0x80) {
      if (runningStatus === 0) {
        throw new Error(`CMF stream uses running status before any status byte at offset ${pos}`);
      }
      status = runningStatus;
    } else {
      status = peek;
      pos += 1;
      if (status < 0xf0) {
        runningStatus = status;
      } else if (status === 0xf0 || status === 0xf7) {
        runningStatus = 0;
      }
    }

    if (status === 0xff) {
      const metaType = readByte('meta-type');
      const len = readVlq('meta-length');
      if (pos + len > u8.byteLength) {
        throw new Error(`Truncated CMF meta event 0x${metaType.toString(16)} at offset ${pos}`);
      }
      if (metaType === 0x2f) {
        events.push({ tick, type: 'endOfTrack' });
        pos += len;
        break;
      }
      if (metaType === 0x51 && len === 3) {
        const b0 = u8[pos] ?? 0;
        const b1 = u8[pos + 1] ?? 0;
        const b2 = u8[pos + 2] ?? 0;
        const usPerQuarter = (b0 << 16) | (b1 << 8) | b2;
        if (usPerQuarter > 0) {
          events.push({ tick, type: 'tempo', microsecondsPerQuarter: usPerQuarter });
        }
      }
      pos += len;
      continue;
    }

    if (status === 0xf0 || status === 0xf7) {
      const len = readVlq('sysex-length');
      if (pos + len > u8.byteLength) {
        throw new Error(`Truncated CMF SysEx event at offset ${pos}`);
      }
      pos += len;
      continue;
    }

    if (status >= 0xf1 && status <= 0xfe) {
      if (status === 0xf2) {
        readByte('song-position-lsb');
        readByte('song-position-msb');
      } else if (status === 0xf1 || status === 0xf3) {
        readByte('system-common-data');
      }
      continue;
    }

    const typeNibble = status & 0xf0;
    const channel = status & 0x0f;

    switch (typeNibble) {
      case 0x80: {
        const note = readByte('noteOff-note') & 0x7f;
        const velocity = readByte('noteOff-vel') & 0x7f;
        events.push({ tick, type: 'noteOff', channel, note, velocity });
        break;
      }
      case 0x90: {
        const note = readByte('noteOn-note') & 0x7f;
        const velocity = readByte('noteOn-vel') & 0x7f;
        if (velocity === 0) {
          events.push({ tick, type: 'noteOff', channel, note, velocity: 0 });
        } else {
          events.push({ tick, type: 'noteOn', channel, note, velocity });
        }
        break;
      }
      case 0xa0: {
        const note = readByte('polyPressure-note') & 0x7f;
        const pressure = readByte('polyPressure-val') & 0x7f;
        events.push({ tick, type: 'polyPressure', channel, note, pressure });
        break;
      }
      case 0xb0: {
        const controller = readByte('cc-controller') & 0x7f;
        const value = readByte('cc-value') & 0x7f;
        events.push({ tick, type: 'controlChange', channel, controller, value });
        break;
      }
      case 0xc0: {
        const program = readByte('programChange-prog') & 0x7f;
        events.push({ tick, type: 'programChange', channel, program });
        break;
      }
      case 0xd0: {
        const pressure = readByte('channelPressure-val') & 0x7f;
        events.push({ tick, type: 'channelPressure', channel, pressure });
        break;
      }
      case 0xe0: {
        const lsb = readByte('pitchBend-lsb') & 0x7f;
        const msb = readByte('pitchBend-msb') & 0x7f;
        events.push({ tick, type: 'pitchBend', channel, value: lsb | (msb << 7) });
        break;
      }
      default:
        throw new Error(`Unsupported CMF status byte 0x${status.toString(16)} at offset ${pos}`);
    }
  }

  const header: CmfHeader =
    basicTempo !== undefined
      ? {
          versionMajor,
          versionMinor,
          instrumentOffset,
          musicOffset,
          ticksPerQuarter,
          ticksPerSecond,
          instrumentCount,
          basicTempo,
        }
      : {
          versionMajor,
          versionMinor,
          instrumentOffset,
          musicOffset,
          ticksPerQuarter,
          ticksPerSecond,
          instrumentCount,
        };

  return {
    header,
    title,
    composer,
    remarks,
    channelInUse,
    instruments,
    events,
    totalTicks: tick,
    durationSec: ticksPerSecond > 0 ? tick / ticksPerSecond : 0,
  };
}

// ---------------------------------------------------------------------------
// MIDI Frequency & Velocity Helpers
// ---------------------------------------------------------------------------

/** Converts a (possibly fractional) MIDI note number to OPL2 { block, fnum }. */
export function midiNoteToOplFreq(noteFloat: number): { block: number; fnum: number } {
  const clamped = Math.max(0, Math.min(127, noteFloat));
  const freqHz = 440 * Math.pow(2, (clamped - 69) / 12);
  let block = 0;
  let fnum = (freqHz * 1_048_576) / OPL2_NATIVE_SAMPLE_RATE;
  while (fnum >= 1024 && block < 7) {
    fnum *= 0.5;
    block += 1;
  }
  return {
    block,
    fnum: Math.max(0, Math.min(1023, Math.round(fnum))),
  };
}

/**
 * Calibrated SBFMDRV-style logarithmic velocity & channel volume TL scaling.
 * Preserves KSL bits [7:6] and adds gentle attenuation (~12 dB/decade) to TL [5:0].
 */
function computeScaledTl(baseKslTl: number, velocity: number, channelVolume: number): number {
  const ksl = baseKslTl & 0xc0;
  const baseTl = baseKslTl & 0x3f;
  const gain = Math.max(1 / 127, (velocity / 127) * (channelVolume / 127));
  const attenTl = Math.round(-16 * Math.log10(gain));
  const finalTl = Math.max(0, Math.min(63, baseTl + attenTl));
  return ksl | finalTl;
}

const DEFAULT_SBI_RAW = new Uint8Array([
  0x21, 0x21, 0x10, 0x08, 0xf2, 0xf2, 0x45, 0x45,
  0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
]);

const DEFAULT_SBI_INSTRUMENT: SbiInstrument = {
  raw: DEFAULT_SBI_RAW,
  modChar: 0x21,
  carChar: 0x21,
  modKslTl: 0x10,
  carKslTl: 0x08,
  modArDr: 0xf2,
  carArDr: 0xf2,
  modSlRr: 0x45,
  carSlRr: 0x45,
  modWs: 0x00,
  carWs: 0x00,
  fbConn: 0x00,
};

interface OplVoiceState {
  active: boolean;
  midiChannel: number;
  midiNote: number;
  programIndex: number;
  velocity: number;
  timestamp: number;
  fnum: number;
  block: number;
}

// ---------------------------------------------------------------------------
// Stateful CmfSequencer
// ---------------------------------------------------------------------------

export class CmfSequencer {
  private readonly song: CmfSong;
  private readonly synth: Opl2RegisterSink;
  private readonly loop: boolean;
  private readonly onMarker?: (value: number, tick: number) => void;

  private readonly voices: OplVoiceState[] = [];
  private readonly channelProgram = new Int32Array(16);
  private readonly channelVolume = new Uint8Array(16);
  private readonly channelPitchBendSemitones = new Float64Array(16);
  private readonly channelTransposeSemitones = new Float64Array(16);

  private regBD = 0;
  private rhythmMode = false;
  private voiceClock = 0;

  private ticksPerSecond = 96;
  private samplesPerTick = 44100 / 96;
  private eventIndex = 0;
  private currentTick = 0;
  private sampleRemainder = 0;
  private finished = false;

  constructor(song: CmfSong, synth: Opl2RegisterSink, options: CmfSequencerOptions = {}) {
    this.song = song;
    this.synth = synth;
    this.loop = options.loop ?? true;
    this.onMarker = options.onMarker;

    for (let v = 0; v < 9; v++) {
      this.voices.push({
        active: false,
        midiChannel: -1,
        midiNote: -1,
        programIndex: -1,
        velocity: 127,
        timestamp: 0,
        fnum: 0,
        block: 0,
      });
    }

    this.reset();
  }

  isFinished(): boolean {
    return this.finished;
  }

  getCurrentTick(): number {
    return this.currentTick;
  }

  isRhythmMode(): boolean {
    return this.rhythmMode;
  }

  reset(): void {
    this.synth.reset();
    // Enable OPL2 waveform select register immediately.
    this.synth.writeRegister(OPL2_REG_TEST_WAVE_SELECT, OPL2_WAVE_SELECT_ENABLE);

    this.regBD = 0;
    this.rhythmMode = false;
    this.voiceClock = 0;

    const instCount = Math.max(1, this.song.instruments.length);
    for (let ch = 0; ch < 16; ch++) {
      this.channelProgram[ch] = ch % instCount;
      this.channelVolume[ch] = 127;
      this.channelPitchBendSemitones[ch] = 0;
      this.channelTransposeSemitones[ch] = 0;
    }

    for (let v = 0; v < this.voices.length; v++) {
      const voice = this.voices[v];
      if (!voice) continue;
      voice.active = false;
      voice.midiChannel = -1;
      voice.midiNote = -1;
      voice.programIndex = -1;
      voice.velocity = 127;
      voice.timestamp = 0;
      voice.fnum = 0;
      voice.block = 0;
    }

    this.ticksPerSecond = Math.max(1, this.song.header.ticksPerSecond);
    this.samplesPerTick = Math.max(1, this.synth.sampleRate / this.ticksPerSecond);
    this.eventIndex = 0;
    this.currentTick = 0;
    this.sampleRemainder = 0;
    this.finished = false;
  }

  render(output: Float32Array, offset = 0, length = output.length - offset): Float32Array {
    const start = Math.max(0, Math.min(output.length, Math.trunc(offset)));
    const count = Math.max(0, Math.trunc(length));
    const end = Math.min(output.length, start + count);

    for (let i = start; i < end; i++) {
      let loopWrapsThisSample = 0;

      while (!this.finished && this.sampleRemainder <= 0) {
        let hitEndOfTrack = false;

        while (this.eventIndex < this.song.events.length) {
          const ev = this.song.events[this.eventIndex];
          if (!ev || ev.tick > this.currentTick) {
            break;
          }
          this.eventIndex += 1;
          if (ev.type === 'endOfTrack') {
            hitEndOfTrack = true;
            break;
          }
          this.dispatchEvent(ev);
        }

        if (hitEndOfTrack || this.eventIndex >= this.song.events.length) {
          if (this.loop && this.song.totalTicks > 0 && loopWrapsThisSample < 1) {
            loopWrapsThisSample += 1;
            this.keyOffAllVoices();
            this.eventIndex = 0;
            this.currentTick = 0;
            this.channelPitchBendSemitones.fill(0);
            this.channelTransposeSemitones.fill(0);
            this.ticksPerSecond = Math.max(1, this.song.header.ticksPerSecond);
            this.samplesPerTick = Math.max(1, this.synth.sampleRate / this.ticksPerSecond);
            continue;
          }
          this.keyOffAllVoices();
          this.finished = true;
          break;
        }

        this.currentTick += 1;
        this.sampleRemainder += this.samplesPerTick;
      }

      const raw = this.synth.renderSample();
      output[i] = Number.isFinite(raw) ? Math.max(-1, Math.min(1, raw)) : 0;
      this.sampleRemainder -= 1;
    }

    return output;
  }

  // -------------------------------------------------------------------------
  // Event Dispatch & Voice Management
  // -------------------------------------------------------------------------

  private getPatch(programIndex: number): SbiInstrument {
    const count = this.song.instruments.length;
    if (count === 0) {
      return DEFAULT_SBI_INSTRUMENT;
    }
    const clamped = ((programIndex % count) + count) % count;
    return this.song.instruments[clamped] ?? DEFAULT_SBI_INSTRUMENT;
  }

  private dispatchEvent(ev: CmfEvent): void {
    switch (ev.type) {
      case 'noteOn':
        this.handleNoteOn(ev.channel, ev.note, ev.velocity);
        break;
      case 'noteOff':
        this.handleNoteOff(ev.channel, ev.note);
        break;
      case 'programChange':
        this.channelProgram[ev.channel] = ev.program;
        break;
      case 'controlChange':
        this.handleControlChange(ev.channel, ev.controller, ev.value);
        break;
      case 'pitchBend':
        this.channelPitchBendSemitones[ev.channel] = ((ev.value - 8192) / 8192) * 2;
        this.updateChannelPitch(ev.channel);
        break;
      case 'tempo': {
        const tps = (this.song.header.ticksPerQuarter * 1_000_000) / ev.microsecondsPerQuarter;
        if (Number.isFinite(tps) && tps > 0) {
          this.ticksPerSecond = tps;
          this.samplesPerTick = Math.max(1, this.synth.sampleRate / tps);
        }
        break;
      }
      case 'polyPressure':
      case 'channelPressure':
      case 'endOfTrack':
        break;
    }
  }

  private handleControlChange(channel: number, controller: number, value: number): void {
    switch (controller) {
      case 0x07: {
        // Channel Volume
        this.channelVolume[channel] = value & 0x7f;
        this.updateChannelVolume(channel);
        break;
      }
      case 0x63: {
        // CMF Depth Control: AM (bit 7) & VIB (bit 6) depth in 0xBD
        const amBit = (value & 0x02) !== 0 || value >= 64 ? 0x80 : 0;
        const vibBit = (value & 0x01) !== 0 || value >= 64 ? 0x40 : 0;
        this.regBD = (this.regBD & 0x3f) | amBit | vibBit;
        this.synth.writeRegister(OPL2_REG_RHYTHM, this.regBD);
        break;
      }
      case 0x66: {
        // CMF Song Marker
        this.onMarker?.(value, this.currentTick);
        break;
      }
      case 0x67: {
        // CMF Rhythm Mode toggle
        const enable = value !== 0;
        if (enable && !this.rhythmMode) {
          for (let v = 6; v <= 8; v++) {
            this.keyOffVoice(v);
          }
          this.rhythmMode = true;
          this.regBD = (this.regBD & 0xc0) | 0x20;
          this.synth.writeRegister(OPL2_REG_RHYTHM, this.regBD);
        } else if (!enable) {
          this.rhythmMode = false;
          this.regBD = this.regBD & 0xc0;
          this.synth.writeRegister(OPL2_REG_RHYTHM, this.regBD);
        }
        break;
      }
      case 0x68: {
        // CMF Pitch Up (1/128 semitone units)
        this.channelTransposeSemitones[channel] = value / 128;
        this.updateChannelPitch(channel);
        break;
      }
      case 0x69: {
        // CMF Pitch Down (1/128 semitone units)
        this.channelTransposeSemitones[channel] = -value / 128;
        this.updateChannelPitch(channel);
        break;
      }
      case 0x78: // All Sound Off
      case 0x7b: {
        // All Notes Off
        this.keyOffMidiChannel(channel);
        break;
      }
      case 0x79: {
        // Reset All Controllers
        this.channelVolume[channel] = 127;
        this.channelPitchBendSemitones[channel] = 0;
        this.channelTransposeSemitones[channel] = 0;
        this.updateChannelVolume(channel);
        this.updateChannelPitch(channel);
        break;
      }
      default:
        break;
    }
  }

  private handleNoteOn(midiChannel: number, note: number, velocity: number): void {
    if (this.rhythmMode && midiChannel >= 11 && midiChannel <= 15) {
      this.handleRhythmNoteOn(midiChannel, note, velocity);
      return;
    }

    const programIndex = this.channelProgram[midiChannel] ?? 0;
    const patch = this.getPatch(programIndex);
    const channelVol = this.channelVolume[midiChannel] ?? 127;
    const voiceIdx = this.allocateVoice(midiChannel, programIndex);
    const voice = this.voices[voiceIdx];
    if (!voice) return;

    // Ensure key-off before reprogramming so ADSR starts fresh on Key-On.
    this.synth.writeRegister(
      OPL2_REG_KEYON_BLOCK_BASE + voiceIdx,
      ((voice.block & 0x07) << 2) | ((voice.fnum >> 8) & 0x03),
    );

    this.writeMelodicPatch(voiceIdx, patch, velocity, channelVol);

    const effNote =
      note +
      (this.channelPitchBendSemitones[midiChannel] ?? 0) +
      (this.channelTransposeSemitones[midiChannel] ?? 0);
    const { block, fnum } = midiNoteToOplFreq(effNote);

    this.synth.writeRegister(OPL2_REG_FNUM_LOW_BASE + voiceIdx, fnum & 0xff);
    this.synth.writeRegister(
      OPL2_REG_KEYON_BLOCK_BASE + voiceIdx,
      0x20 | ((block & 0x07) << 2) | ((fnum >> 8) & 0x03),
    );

    voice.active = true;
    voice.midiChannel = midiChannel;
    voice.midiNote = note;
    voice.programIndex = programIndex;
    voice.velocity = velocity;
    voice.timestamp = ++this.voiceClock;
    voice.fnum = fnum;
    voice.block = block;
  }

  private handleNoteOff(midiChannel: number, note: number): void {
    if (this.rhythmMode && midiChannel >= 11 && midiChannel <= 15) {
      const bit = this.getRhythmBit(midiChannel);
      if (bit !== 0) {
        this.regBD &= ~bit;
        this.synth.writeRegister(OPL2_REG_RHYTHM, this.regBD);
      }
      return;
    }

    const limit = this.rhythmMode ? 6 : 9;
    for (let v = 0; v < limit; v++) {
      const voice = this.voices[v];
      if (voice && voice.active && voice.midiChannel === midiChannel && voice.midiNote === note) {
        this.keyOffVoice(v);
      }
    }
  }

  private getRhythmBit(midiChannel: number): number {
    switch (midiChannel) {
      case 11:
        return 0x10; // BD
      case 12:
        return 0x08; // SD
      case 13:
        return 0x04; // TOM
      case 14:
        return 0x02; // TC
      case 15:
        return 0x01; // HH
      default:
        return 0;
    }
  }

  private handleRhythmNoteOn(midiChannel: number, note: number, velocity: number): void {
    const bit = this.getRhythmBit(midiChannel);
    if (bit === 0) return;

    const programIndex = this.channelProgram[midiChannel] ?? 0;
    const patch = this.getPatch(programIndex);
    const channelVol = this.channelVolume[midiChannel] ?? 127;

    // Clear drum bit first for clean ADSR re-attack.
    this.regBD &= ~bit;
    this.synth.writeRegister(OPL2_REG_RHYTHM, this.regBD);

    let oplCh = 6;
    if (midiChannel === 11) {
      // BD: OPL ch 6 full 2-operator patch
      oplCh = 6;
      this.writeMelodicPatch(6, patch, velocity, channelVol);
    } else if (midiChannel === 12) {
      // SD: OPL ch 7 carrier slot (0x14)
      oplCh = 7;
      this.writeSingleOp(
        0x14,
        patch.carChar,
        computeScaledTl(patch.carKslTl, velocity, channelVol),
        patch.carArDr,
        patch.carSlRr,
        patch.carWs,
      );
    } else if (midiChannel === 13) {
      // TOM: OPL ch 8 modulator slot (0x12)
      oplCh = 8;
      this.writeSingleOp(
        0x12,
        patch.modChar,
        computeScaledTl(patch.modKslTl, velocity, channelVol),
        patch.modArDr,
        patch.modSlRr,
        patch.modWs,
      );
    } else if (midiChannel === 14) {
      // TC: OPL ch 8 carrier slot (0x15)
      oplCh = 8;
      this.writeSingleOp(
        0x15,
        patch.carChar,
        computeScaledTl(patch.carKslTl, velocity, channelVol),
        patch.carArDr,
        patch.carSlRr,
        patch.carWs,
      );
    } else if (midiChannel === 15) {
      // HH: OPL ch 7 modulator slot (0x11)
      oplCh = 7;
      this.writeSingleOp(
        0x11,
        patch.modChar,
        computeScaledTl(patch.modKslTl, velocity, channelVol),
        patch.modArDr,
        patch.modSlRr,
        patch.modWs,
      );
    }

    const effNote =
      note +
      (this.channelPitchBendSemitones[midiChannel] ?? 0) +
      (this.channelTransposeSemitones[midiChannel] ?? 0);
    const { block, fnum } = midiNoteToOplFreq(effNote);
    this.synth.writeRegister(OPL2_REG_FNUM_LOW_BASE + oplCh, fnum & 0xff);
    // Keep melodic key-on bit clear (0) for rhythm channels!
    this.synth.writeRegister(
      OPL2_REG_KEYON_BLOCK_BASE + oplCh,
      ((block & 0x07) << 2) | ((fnum >> 8) & 0x03),
    );

    this.regBD |= 0x20 | bit;
    this.synth.writeRegister(OPL2_REG_RHYTHM, this.regBD);
  }

  private writeSingleOp(
    slotOffset: number,
    charReg: number,
    kslTlReg: number,
    arDrReg: number,
    slRrReg: number,
    wsReg: number,
  ): void {
    this.synth.writeRegister(OPL2_REG_CHAR_BASE + slotOffset, charReg);
    this.synth.writeRegister(OPL2_REG_KSL_TL_BASE + slotOffset, kslTlReg);
    this.synth.writeRegister(OPL2_REG_AR_DR_BASE + slotOffset, arDrReg);
    this.synth.writeRegister(OPL2_REG_SL_RR_BASE + slotOffset, slRrReg);
    this.synth.writeRegister(OPL2_REG_WAVE_BASE + slotOffset, wsReg & 0x03);
  }

  private writeMelodicPatch(
    oplCh: number,
    patch: SbiInstrument,
    velocity: number,
    channelVol: number,
  ): void {
    const modOff = OPL2_CHANNEL_MOD_OFFSETS[oplCh] ?? 0;
    const carOff = OPL2_CHANNEL_CAR_OFFSETS[oplCh] ?? 3;
    const isAdditive = (patch.fbConn & 0x01) === 1;

    const modKslTl = isAdditive
      ? computeScaledTl(patch.modKslTl, velocity, channelVol)
      : patch.modKslTl;
    const carKslTl = computeScaledTl(patch.carKslTl, velocity, channelVol);

    this.writeSingleOp(modOff, patch.modChar, modKslTl, patch.modArDr, patch.modSlRr, patch.modWs);
    this.writeSingleOp(carOff, patch.carChar, carKslTl, patch.carArDr, patch.carSlRr, patch.carWs);
    this.synth.writeRegister(OPL2_REG_FB_CONN_BASE + oplCh, patch.fbConn & 0x0f);
  }

  private allocateVoice(midiChannel: number, programIndex: number): number {
    const limit = this.rhythmMode ? 6 : 9;

    // 1. Prefer oldest inactive voice already holding the same program.
    let bestSameProg = -1;
    let bestSameProgTs = Number.POSITIVE_INFINITY;
    let bestFree = -1;
    let bestFreeTs = Number.POSITIVE_INFINITY;

    for (let v = 0; v < limit; v++) {
      const voice = this.voices[v];
      if (!voice || voice.active) continue;
      if (voice.programIndex === programIndex && voice.timestamp < bestSameProgTs) {
        bestSameProg = v;
        bestSameProgTs = voice.timestamp;
      }
      if (voice.timestamp < bestFreeTs) {
        bestFree = v;
        bestFreeTs = voice.timestamp;
      }
    }

    if (bestSameProg >= 0) return bestSameProg;
    if (bestFree >= 0) return bestFree;

    // 2. Steal oldest active voice on the same MIDI channel first, then globally oldest.
    let bestSameChan = -1;
    let bestSameChanTs = Number.POSITIVE_INFINITY;
    let bestAny = 0;
    let bestAnyTs = Number.POSITIVE_INFINITY;

    for (let v = 0; v < limit; v++) {
      const voice = this.voices[v];
      if (!voice) continue;
      if (voice.midiChannel === midiChannel && voice.timestamp < bestSameChanTs) {
        bestSameChan = v;
        bestSameChanTs = voice.timestamp;
      }
      if (voice.timestamp < bestAnyTs) {
        bestAny = v;
        bestAnyTs = voice.timestamp;
      }
    }

    return bestSameChan >= 0 ? bestSameChan : bestAny;
  }

  private keyOffVoice(v: number): void {
    const voice = this.voices[v];
    if (!voice) return;
    this.synth.writeRegister(
      OPL2_REG_KEYON_BLOCK_BASE + v,
      ((voice.block & 0x07) << 2) | ((voice.fnum >> 8) & 0x03),
    );
    voice.active = false;
    voice.timestamp = ++this.voiceClock;
  }

  private keyOffMidiChannel(midiChannel: number): void {
    const limit = this.rhythmMode ? 6 : 9;
    for (let v = 0; v < limit; v++) {
      const voice = this.voices[v];
      if (voice && voice.active && voice.midiChannel === midiChannel) {
        this.keyOffVoice(v);
      }
    }
  }

  private keyOffAllVoices(): void {
    for (let v = 0; v < 9; v++) {
      const voice = this.voices[v];
      if (voice && voice.active) {
        this.keyOffVoice(v);
      }
    }
    if (this.rhythmMode) {
      this.regBD &= 0xe0;
      this.synth.writeRegister(OPL2_REG_RHYTHM, this.regBD);
    }
  }

  private updateChannelPitch(midiChannel: number): void {
    const bend = this.channelPitchBendSemitones[midiChannel] ?? 0;
    const transpose = this.channelTransposeSemitones[midiChannel] ?? 0;
    const limit = this.rhythmMode ? 6 : 9;

    for (let v = 0; v < limit; v++) {
      const voice = this.voices[v];
      if (!voice || !voice.active || voice.midiChannel !== midiChannel) continue;
      const { block, fnum } = midiNoteToOplFreq(voice.midiNote + bend + transpose);
      voice.block = block;
      voice.fnum = fnum;
      this.synth.writeRegister(OPL2_REG_FNUM_LOW_BASE + v, fnum & 0xff);
      this.synth.writeRegister(
        OPL2_REG_KEYON_BLOCK_BASE + v,
        0x20 | ((block & 0x07) << 2) | ((fnum >> 8) & 0x03),
      );
    }
  }

  private updateChannelVolume(midiChannel: number): void {
    const channelVol = this.channelVolume[midiChannel] ?? 127;
    const limit = this.rhythmMode ? 6 : 9;

    for (let v = 0; v < limit; v++) {
      const voice = this.voices[v];
      if (!voice || !voice.active || voice.midiChannel !== midiChannel) continue;
      const patch = this.getPatch(voice.programIndex);
      const modOff = OPL2_CHANNEL_MOD_OFFSETS[v] ?? 0;
      const carOff = OPL2_CHANNEL_CAR_OFFSETS[v] ?? 3;
      if ((patch.fbConn & 0x01) === 1) {
        this.synth.writeRegister(
          OPL2_REG_KSL_TL_BASE + modOff,
          computeScaledTl(patch.modKslTl, voice.velocity, channelVol),
        );
      }
      this.synth.writeRegister(
        OPL2_REG_KSL_TL_BASE + carOff,
        computeScaledTl(patch.carKslTl, voice.velocity, channelVol),
      );
    }
  }
}

// ---------------------------------------------------------------------------
// Pure Synchronous PCM Renderer (`renderCmfPcm`)
// ---------------------------------------------------------------------------

/**
 * Deterministically renders a parsed CMF song into mono PCM Float32 samples
 * bounded strictly in [-1, 1] without any browser or WebAudio dependencies.
 */
export function renderCmfPcm(
  song: CmfSong,
  sampleRate: number,
  maxSeconds: number,
): Float32Array {
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) {
    throw new RangeError(`Invalid sampleRate: ${sampleRate}`);
  }
  if (!Number.isFinite(maxSeconds) || maxSeconds <= 0) {
    return new Float32Array(0);
  }
  const totalSamples = Math.round(sampleRate * maxSeconds);
  if (totalSamples <= 0) {
    return new Float32Array(0);
  }
  const out = new Float32Array(totalSamples);
  const synth = new Opl2Synth(sampleRate);
  const sequencer = new CmfSequencer(song, synth, { loop: true });
  sequencer.render(out, 0, totalSamples);
  return out;
}
