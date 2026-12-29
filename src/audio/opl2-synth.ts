/**
 * Pure TypeScript YM3812 (OPL2) 2-operator FM synthesizer.
 *
 * Architectural boundary: Pure ES2022 TypeScript with zero DOM, WebAudio, or Node
 * dependencies and zero per-sample heap allocations in the synthesis hot path.
 * Runs identically in Node/Vitest and inside AudioWorkletProcessor.
 */

// ---------------------------------------------------------------------------
// Hardware Constants & Register Map
// ---------------------------------------------------------------------------

/** Native YM3812 sample rate: master clock 3,579,545 Hz / 72 cycles per sample. */
export const OPL2_NATIVE_SAMPLE_RATE = 3_579_545 / 72; // 49715.90277777778 Hz

export const OPL2_CHANNEL_COUNT = 9;
export const OPL2_OPERATOR_COUNT = 18;

export const OPL2_REG_TEST_WAVE_SELECT = 0x01;
export const OPL2_REG_CSM_NOTE_SEL = 0x08;
export const OPL2_REG_CHAR_BASE = 0x20;
export const OPL2_REG_KSL_TL_BASE = 0x40;
export const OPL2_REG_AR_DR_BASE = 0x60;
export const OPL2_REG_SL_RR_BASE = 0x80;
export const OPL2_REG_FNUM_LOW_BASE = 0xa0;
export const OPL2_REG_KEYON_BLOCK_BASE = 0xb0;
export const OPL2_REG_RHYTHM = 0xbd;
export const OPL2_REG_FB_CONN_BASE = 0xc0;
export const OPL2_REG_WAVE_BASE = 0xe0;

export const OPL2_WAVE_SELECT_ENABLE = 0x20;
export const OPL2_RHYTHM_AM_DEPTH = 0x80;
export const OPL2_RHYTHM_VIB_DEPTH = 0x40;
export const OPL2_RHYTHM_ENABLE = 0x20;
export const OPL2_RHYTHM_BD = 0x10;
export const OPL2_RHYTHM_SD = 0x08;
export const OPL2_RHYTHM_TOM = 0x04;
export const OPL2_RHYTHM_TC = 0x02;
export const OPL2_RHYTHM_HH = 0x01;

/** Register offsets for modulator and carrier slots of channels 0..8. */
export const OPL2_CHANNEL_MOD_OFFSETS = Object.freeze([
  0x00, 0x01, 0x02, 0x08, 0x09, 0x0a, 0x10, 0x11, 0x12,
] as const);
export const OPL2_CHANNEL_CAR_OFFSETS = Object.freeze([
  0x03, 0x04, 0x05, 0x0b, 0x0c, 0x0d, 0x13, 0x14, 0x15,
] as const);

/** Internal operator indices (0..17) for modulator and carrier of channels 0..8. */
export const OPL2_CHANNEL_MOD_OPS = Object.freeze([
  0, 1, 2, 6, 7, 8, 12, 13, 14,
] as const);
export const OPL2_CHANNEL_CAR_OPS = Object.freeze([
  3, 4, 5, 9, 10, 11, 15, 16, 17,
] as const);

/** Maps register slot offset 0x00..0x15 to internal operator index 0..17, or -1 for gap slots. */
export const OPL2_REG_OFFSET_TO_OP = Object.freeze([
  0, 1, 2, 3, 4, 5, -1, -1,
  6, 7, 8, 9, 10, 11, -1, -1,
  12, 13, 14, 15, 16, 17,
] as const);

/** Maps internal operator index 0..17 to owning channel 0..8. */
export const OPL2_OP_TO_CHANNEL = Object.freeze([
  0, 1, 2, 0, 1, 2,
  3, 4, 5, 3, 4, 5,
  6, 7, 8, 6, 7, 8,
] as const);

/** Authentic YM3812 frequency multiplier lookup table (0..15). */
export const OPL2_MULT_TABLE = Object.freeze([
  0.5, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 10, 12, 12, 15, 15,
] as const);

// ---------------------------------------------------------------------------
// Precomputed DSP Lookup Tables
// ---------------------------------------------------------------------------

/** 4 authentic YM3812 half-sample-centered waveforms (1024-entry LUTs). */
const WAVE_SINE = new Float64Array(1024);
const WAVE_HALF_SINE = new Float64Array(1024);
const WAVE_ABS_SINE = new Float64Array(1024);
const WAVE_PULSE_SINE = new Float64Array(1024);

for (let p = 0; p < 1024; p++) {
  const s = Math.sin((2 * Math.PI * (p + 0.5)) / 1024);
  WAVE_SINE[p] = s;
  WAVE_HALF_SINE[p] = p < 512 ? s : 0;
  WAVE_ABS_SINE[p] = Math.abs(s);
  WAVE_PULSE_SINE[p] = (p & 256) === 0 ? Math.abs(s) : 0;
}

/** Exponential attenuation LUT: 0.1875 dB/step (32 steps = 6.0 dB), 0..511. */
const ATTEN_TABLE = new Float64Array(512);
for (let i = 0; i < 512; i++) {
  ATTEN_TABLE[i] = Math.pow(2, -i / 32);
}

/**
 * Yamaha YM3812 KSL base attenuation ROM indexed by (fnum >> 6) & 0x0F.
 * Units are 0.75 dB (8 units = 6.0 dB/octave).
 */
const KSL_ROM = Object.freeze([
  0, 32, 40, 45, 48, 51, 53, 55,
  56, 58, 59, 60, 61, 62, 63, 64,
] as const);

/**
 * Authentic YM3812 KSL shift table reflecting Yamaha's non-monotonic bit encoding:
 * 0 -> 0 dB/oct, 1 -> 3.0 dB/oct (>> 1), 2 -> 1.5 dB/oct (>> 2), 3 -> 6.0 dB/oct (>> 0).
 */
const KSL_SHIFT = Object.freeze([8, 1, 2, 0] as const);

/** Authentic YM3812 envelope generator increment tables. */
const EG_INC_BASE: readonly (readonly number[])[] = Object.freeze([
  Object.freeze([0, 1, 0, 1, 0, 1, 0, 1]),
  Object.freeze([0, 1, 0, 1, 1, 1, 0, 1]),
  Object.freeze([0, 1, 1, 1, 0, 1, 1, 1]),
  Object.freeze([0, 1, 1, 1, 1, 1, 1, 1]),
]);

const EG_INC_13: readonly (readonly number[])[] = Object.freeze([
  Object.freeze([1, 1, 1, 1, 1, 1, 1, 1]),
  Object.freeze([1, 1, 1, 2, 1, 1, 1, 2]),
  Object.freeze([1, 2, 1, 2, 1, 2, 1, 2]),
  Object.freeze([1, 2, 2, 2, 1, 2, 2, 2]),
]);

const EG_INC_14: readonly (readonly number[])[] = Object.freeze([
  Object.freeze([2, 2, 2, 2, 2, 2, 2, 2]),
  Object.freeze([2, 2, 2, 4, 2, 2, 2, 4]),
  Object.freeze([2, 4, 2, 4, 2, 4, 2, 4]),
  Object.freeze([2, 4, 4, 4, 2, 4, 4, 4]),
]);

// ---------------------------------------------------------------------------
// Mixing, Headroom & Internal Types
// ---------------------------------------------------------------------------

const MIX_GAIN = 0.35;
const RHYTHM_GAIN_MULT = 2.0;
const LIMITER_KNEE = 0.65;
const LIMITER_HEADROOM = 1.0 - LIMITER_KNEE; // 0.35

const KEY_MELODIC = 0x01;
const KEY_RHYTHM = 0x02;

const ENV_OFF = 0;
const ENV_ATTACK = 1;
const ENV_DECAY = 2;
const ENV_SUSTAIN = 3;
const ENV_RELEASE = 4;
type EnvState = 0 | 1 | 2 | 3 | 4;

interface Opl2Operator {
  readonly index: number;
  readonly channel: number;
  am: boolean;
  vib: boolean;
  egt: boolean;
  ksr: boolean;
  mult: number;
  ksl: number;
  tl: number;
  ar: number;
  dr: number;
  sl: number;
  rr: number;
  ws: number;
  kslAtten: number;
  phase: number;
  envState: EnvState;
  envLevel: number;
  keyMask: number;
  prev0: number;
  prev1: number;
}

interface Opl2Channel {
  readonly index: number;
  readonly modOpIndex: number;
  readonly carOpIndex: number;
  fnum: number;
  block: number;
  keyOn: boolean;
  fb: number;
  conn: number;
  keyCode: number;
}

function softLimit(x: number): number {
  if (!Number.isFinite(x)) {
    return 0;
  }
  if (x > LIMITER_KNEE) {
    return LIMITER_KNEE + LIMITER_HEADROOM * Math.tanh((x - LIMITER_KNEE) / LIMITER_HEADROOM);
  }
  if (x < -LIMITER_KNEE) {
    return -LIMITER_KNEE + LIMITER_HEADROOM * Math.tanh((x + LIMITER_KNEE) / LIMITER_HEADROOM);
  }
  return x;
}

function createOperator(index: number): Opl2Operator {
  return {
    index,
    channel: OPL2_OP_TO_CHANNEL[index] ?? 0,
    am: false,
    vib: false,
    egt: false,
    ksr: false,
    mult: 0,
    ksl: 0,
    tl: 0,
    ar: 0,
    dr: 0,
    sl: 0,
    rr: 0,
    ws: 0,
    kslAtten: 0,
    phase: 0,
    envState: ENV_OFF,
    envLevel: 511,
    keyMask: 0,
    prev0: 0,
    prev1: 0,
  };
}

function createChannel(index: number): Opl2Channel {
  return {
    index,
    modOpIndex: OPL2_CHANNEL_MOD_OPS[index] ?? 0,
    carOpIndex: OPL2_CHANNEL_CAR_OPS[index] ?? 3,
    fnum: 0,
    block: 0,
    keyOn: false,
    fb: 0,
    conn: 0,
    keyCode: 0,
  };
}

// ---------------------------------------------------------------------------
// Opl2Synth Implementation
// ---------------------------------------------------------------------------

export class Opl2Synth {
  readonly sampleRate: number;
  private readonly nativeClockRatio: number;
  private readonly regs = new Uint8Array(256);
  private readonly ops: Opl2Operator[];
  private readonly channels: Opl2Channel[];

  private waveSelectEnabled = false;
  private csmEnabled = false;
  private noteSel = 0;
  private amDepth = false;
  private vibDepth = false;
  private rhythmMode = false;

  private egClockAccum = 0;
  private egCounter = 0;
  private amStep = 0;
  private amAtten = 0;
  private vibPos = 0;
  private lfsr = 1;

  constructor(sampleRate = 44100) {
    if (!Number.isFinite(sampleRate) || sampleRate <= 0) {
      throw new RangeError(`Invalid OPL2 sample rate: ${sampleRate}`);
    }
    this.sampleRate = sampleRate;
    this.nativeClockRatio = OPL2_NATIVE_SAMPLE_RATE / sampleRate;

    this.ops = [];
    for (let i = 0; i < OPL2_OPERATOR_COUNT; i++) {
      this.ops.push(createOperator(i));
    }

    this.channels = [];
    for (let ch = 0; ch < OPL2_CHANNEL_COUNT; ch++) {
      this.channels.push(createChannel(ch));
    }

    this.reset();
  }

  getSampleRate(): number {
    return this.sampleRate;
  }

  reset(): void {
    this.regs.fill(0);
    this.waveSelectEnabled = false;
    this.csmEnabled = false;
    this.noteSel = 0;
    this.amDepth = false;
    this.vibDepth = false;
    this.rhythmMode = false;

    this.egClockAccum = 0;
    this.egCounter = 0;
    this.amStep = 0;
    this.amAtten = 0;
    this.vibPos = 0;

    // Seed 23-bit LFSR and warm up 23 clocks so sample 0 already has rich noise.
    this.lfsr = 1;
    for (let i = 0; i < 23; i++) {
      this.stepLfsr();
    }

    for (let i = 0; i < this.ops.length; i++) {
      const op = this.ops[i];
      if (!op) continue;
      op.am = false;
      op.vib = false;
      op.egt = false;
      op.ksr = false;
      op.mult = 0;
      op.ksl = 0;
      op.tl = 0;
      op.ar = 0;
      op.dr = 0;
      op.sl = 0;
      op.rr = 0;
      op.ws = 0;
      op.kslAtten = 0;
      op.phase = 0;
      op.envState = ENV_OFF;
      op.envLevel = 511;
      op.keyMask = 0;
      op.prev0 = 0;
      op.prev1 = 0;
    }

    for (let i = 0; i < this.channels.length; i++) {
      const ch = this.channels[i];
      if (!ch) continue;
      ch.fnum = 0;
      ch.block = 0;
      ch.keyOn = false;
      ch.fb = 0;
      ch.conn = 0;
      ch.keyCode = 0;
    }
  }

  readReg(reg: number): number {
    return this.regs[reg & 0xff] ?? 0;
  }

  /** Alias for `writeReg` matching `Opl2RegisterSink`. */
  writeRegister(reg: number, val: number): void {
    this.writeReg(reg, val);
  }

  writeReg(reg: number, val: number): void {
    const r = reg & 0xff;
    const v = val & 0xff;
    this.regs[r] = v;

    if (r === OPL2_REG_TEST_WAVE_SELECT) {
      this.waveSelectEnabled = (v & OPL2_WAVE_SELECT_ENABLE) !== 0;
      return;
    }

    if (r === OPL2_REG_CSM_NOTE_SEL) {
      this.csmEnabled = (v & 0x80) !== 0;
      this.noteSel = (v >> 6) & 1;
      for (let chIdx = 0; chIdx < OPL2_CHANNEL_COUNT; chIdx++) {
        this.updateChannelDerived(chIdx);
      }
      return;
    }

    if (r >= OPL2_REG_CHAR_BASE && r <= 0x35) {
      const op = this.getOpForSlot(r - OPL2_REG_CHAR_BASE);
      if (!op) return;
      op.am = (v & 0x80) !== 0;
      op.vib = (v & 0x40) !== 0;
      op.egt = (v & 0x20) !== 0;
      op.ksr = (v & 0x10) !== 0;
      op.mult = v & 0x0f;
      if (!op.egt && op.envState === ENV_SUSTAIN) {
        op.envState = ENV_RELEASE;
      }
      return;
    }

    if (r >= OPL2_REG_KSL_TL_BASE && r <= 0x55) {
      const op = this.getOpForSlot(r - OPL2_REG_KSL_TL_BASE);
      if (!op) return;
      op.ksl = (v >> 6) & 0x03;
      op.tl = v & 0x3f;
      this.updateChannelDerived(op.channel);
      return;
    }

    if (r >= OPL2_REG_AR_DR_BASE && r <= 0x75) {
      const op = this.getOpForSlot(r - OPL2_REG_AR_DR_BASE);
      if (!op) return;
      op.ar = (v >> 4) & 0x0f;
      op.dr = v & 0x0f;
      return;
    }

    if (r >= OPL2_REG_SL_RR_BASE && r <= 0x95) {
      const op = this.getOpForSlot(r - OPL2_REG_SL_RR_BASE);
      if (!op) return;
      op.sl = (v >> 4) & 0x0f;
      op.rr = v & 0x0f;
      return;
    }

    if (r >= OPL2_REG_FNUM_LOW_BASE && r <= 0xa8) {
      const chIdx = r - OPL2_REG_FNUM_LOW_BASE;
      const ch = this.channels[chIdx];
      if (!ch) return;
      ch.fnum = (ch.fnum & 0x300) | v;
      this.updateChannelDerived(chIdx);
      return;
    }

    if (r >= OPL2_REG_KEYON_BLOCK_BASE && r <= 0xb8) {
      const chIdx = r - OPL2_REG_KEYON_BLOCK_BASE;
      const ch = this.channels[chIdx];
      if (!ch) return;
      ch.fnum = (ch.fnum & 0x0ff) | ((v & 0x03) << 8);
      ch.block = (v >> 2) & 0x07;
      ch.keyOn = (v & 0x20) !== 0;
      this.updateChannelDerived(chIdx);

      const mod = this.ops[ch.modOpIndex];
      const car = this.ops[ch.carOpIndex];
      if (mod) this.setOperatorKey(mod, KEY_MELODIC, ch.keyOn);
      if (car) this.setOperatorKey(car, KEY_MELODIC, ch.keyOn);
      return;
    }

    if (r === OPL2_REG_RHYTHM) {
      this.amDepth = (v & OPL2_RHYTHM_AM_DEPTH) !== 0;
      this.vibDepth = (v & OPL2_RHYTHM_VIB_DEPTH) !== 0;
      this.rhythmMode = (v & OPL2_RHYTHM_ENABLE) !== 0;
      this.updateAmAtten();

      const op12 = this.ops[12]; // Ch6 mod (BD)
      const op13 = this.ops[13]; // Ch7 mod (HH)
      const op14 = this.ops[14]; // Ch8 mod (TOM)
      const op15 = this.ops[15]; // Ch6 car (BD)
      const op16 = this.ops[16]; // Ch7 car (SD)
      const op17 = this.ops[17]; // Ch8 car (TC)

      if (this.rhythmMode) {
        const bd = (v & OPL2_RHYTHM_BD) !== 0;
        const sd = (v & OPL2_RHYTHM_SD) !== 0;
        const tom = (v & OPL2_RHYTHM_TOM) !== 0;
        const tc = (v & OPL2_RHYTHM_TC) !== 0;
        const hh = (v & OPL2_RHYTHM_HH) !== 0;
        if (op12) this.setOperatorKey(op12, KEY_RHYTHM, bd);
        if (op15) this.setOperatorKey(op15, KEY_RHYTHM, bd);
        if (op16) this.setOperatorKey(op16, KEY_RHYTHM, sd);
        if (op14) this.setOperatorKey(op14, KEY_RHYTHM, tom);
        if (op17) this.setOperatorKey(op17, KEY_RHYTHM, tc);
        if (op13) this.setOperatorKey(op13, KEY_RHYTHM, hh);
      } else {
        if (op12) this.setOperatorKey(op12, KEY_RHYTHM, false);
        if (op13) this.setOperatorKey(op13, KEY_RHYTHM, false);
        if (op14) this.setOperatorKey(op14, KEY_RHYTHM, false);
        if (op15) this.setOperatorKey(op15, KEY_RHYTHM, false);
        if (op16) this.setOperatorKey(op16, KEY_RHYTHM, false);
        if (op17) this.setOperatorKey(op17, KEY_RHYTHM, false);
      }
      return;
    }

    if (r >= OPL2_REG_FB_CONN_BASE && r <= 0xc8) {
      const ch = this.channels[r - OPL2_REG_FB_CONN_BASE];
      if (!ch) return;
      ch.fb = (v >> 1) & 0x07;
      ch.conn = v & 0x01;
      return;
    }

    if (r >= OPL2_REG_WAVE_BASE && r <= 0xf5) {
      const op = this.getOpForSlot(r - OPL2_REG_WAVE_BASE);
      if (!op) return;
      op.ws = v & 0x03;
    }
  }

  renderSample(): number {
    let sum = 0;

    // Channels 0..5 are always melodic 2-operator FM/Additive channels.
    const melodicLimit = this.rhythmMode ? 6 : OPL2_CHANNEL_COUNT;
    for (let chIdx = 0; chIdx < melodicLimit; chIdx++) {
      const ch = this.channels[chIdx];
      if (!ch) continue;
      sum += this.renderMelodicChannel(ch);
    }

    if (this.rhythmMode) {
      sum += this.renderRhythmChannels();
    }

    // Advance native-rate envelope generator, AM/VIB LFOs, and 23-bit LFSR.
    this.egClockAccum += this.nativeClockRatio;
    while (this.egClockAccum >= 1.0) {
      this.egClockAccum -= 1.0;
      this.egCounter = (this.egCounter + 1) >>> 0;
      if ((this.egCounter & 0x3f) === 0) {
        this.amStep = (this.amStep + 1) % 210;
        this.updateAmAtten();
      }
      this.vibPos = (this.egCounter >>> 10) & 0x07;
      this.stepEnvelopes();
      this.stepLfsr();
    }

    return softLimit(sum * MIX_GAIN);
  }

  renderBlock(out: Float32Array, offset = 0, length = out.length - offset): Float32Array {
    const start = Math.max(0, Math.min(out.length, Math.trunc(offset)));
    const count = Math.max(0, Math.trunc(length));
    const end = Math.min(out.length, start + count);
    for (let i = start; i < end; i++) {
      out[i] = this.renderSample();
    }
    return out;
  }

  // -------------------------------------------------------------------------
  // Internal Channel & Operator Synthesis
  // -------------------------------------------------------------------------

  private getOpForSlot(slot: number): Opl2Operator | undefined {
    const opIdx = OPL2_REG_OFFSET_TO_OP[slot];
    if (opIdx === undefined || opIdx < 0) {
      return undefined;
    }
    return this.ops[opIdx];
  }

  private updateChannelDerived(chIdx: number): void {
    const ch = this.channels[chIdx];
    if (!ch) return;

    const noteBit = (ch.fnum >> (this.noteSel ? 8 : 9)) & 1;
    ch.keyCode = (ch.block << 1) | noteBit;

    const raw = (KSL_ROM[(ch.fnum >> 6) & 0x0f] ?? 0) - 8 * (7 - ch.block);
    const kslBase = raw > 0 ? raw << 2 : 0; // convert 0.75 dB units -> 0.1875 dB units

    const mod = this.ops[ch.modOpIndex];
    if (mod) {
      mod.kslAtten = mod.ksl === 0 ? 0 : kslBase >> (KSL_SHIFT[mod.ksl] ?? 8);
    }
    const car = this.ops[ch.carOpIndex];
    if (car) {
      car.kslAtten = car.ksl === 0 ? 0 : kslBase >> (KSL_SHIFT[car.ksl] ?? 8);
    }
  }

  private getEffectiveRate(op: Opl2Operator, rate4Bit: number): number {
    if (rate4Bit === 0) {
      return 0; // Hardware rule: AR/DR/RR = 0 freezes that envelope phase
    }
    const kc = this.channels[op.channel]?.keyCode ?? 0;
    const rof = op.ksr ? kc : kc >> 2;
    return Math.min(63, (rate4Bit << 2) + rof);
  }

  private setOperatorKey(op: Opl2Operator, maskBit: number, on: boolean): void {
    const prev = op.keyMask;
    const next = on ? prev | maskBit : prev & ~maskBit;
    op.keyMask = next;

    if (prev === 0 && next !== 0) {
      // Rising key-on edge: reset phase and begin attack.
      op.phase = 0;
      if (this.getEffectiveRate(op, op.ar) >= 60) {
        op.envLevel = 0;
        op.envState = ENV_DECAY;
      } else {
        op.envState = ENV_ATTACK;
      }
    } else if (prev !== 0 && next === 0) {
      // Falling key-off edge: enter release if still active.
      if (op.envState !== ENV_OFF) {
        op.envState = ENV_RELEASE;
      }
    }
  }

  private updateAmAtten(): void {
    const raw = this.amStep < 105 ? this.amStep : 210 - this.amStep; // 0..105
    this.amAtten = this.amDepth ? raw >> 2 : raw >> 4;
  }

  private getVibDelta(fnum: number): number {
    const top3 = (fnum >> 7) & 0x07;
    const base = this.vibDepth ? top3 : top3 >> 1;
    switch (this.vibPos) {
      case 1:
      case 3:
        return base >> 1;
      case 2:
        return base;
      case 5:
      case 7:
        return -(base >> 1);
      case 6:
        return -base;
      default:
        return 0;
    }
  }

  private getEgIncrement(effRate: number): number {
    if (effRate <= 0) return 0;
    const hi = effRate >> 2;
    const lo = effRate & 3;
    if (hi >= 15) {
      return 4;
    }
    if (hi === 14) {
      return EG_INC_14[lo]?.[this.egCounter & 7] ?? 2;
    }
    if (hi === 13) {
      return EG_INC_13[lo]?.[this.egCounter & 7] ?? 1;
    }
    const shift = 12 - hi;
    const mask = (1 << shift) - 1;
    if ((this.egCounter & mask) !== 0) {
      return 0;
    }
    const slot = (this.egCounter >>> shift) & 7;
    return EG_INC_BASE[lo]?.[slot] ?? 0;
  }

  private stepEnvelopes(): void {
    for (let i = 0; i < this.ops.length; i++) {
      const op = this.ops[i];
      if (!op || op.envState === ENV_OFF) continue;

      if (op.envState === ENV_ATTACK) {
        const eff = this.getEffectiveRate(op, op.ar);
        if (eff >= 60) {
          op.envLevel = 0;
          op.envState = ENV_DECAY;
        } else {
          const inc = this.getEgIncrement(eff);
          if (inc > 0) {
            op.envLevel += (~op.envLevel * inc) >> 4;
            if (op.envLevel <= 0) {
              op.envLevel = 0;
              op.envState = ENV_DECAY;
            }
          }
        }
      } else if (op.envState === ENV_DECAY) {
        const sustainTarget = (op.sl === 15 ? 31 : op.sl) << 4;
        if (op.envLevel >= sustainTarget) {
          op.envState = op.egt ? ENV_SUSTAIN : ENV_RELEASE;
        } else {
          const inc = this.getEgIncrement(this.getEffectiveRate(op, op.dr));
          if (inc > 0) {
            op.envLevel += inc;
            if (op.envLevel >= 511) {
              op.envLevel = 511;
              op.envState = ENV_OFF;
            } else if (op.envLevel >= sustainTarget) {
              op.envState = op.egt ? ENV_SUSTAIN : ENV_RELEASE;
            }
          }
        }
      } else if (op.envState === ENV_SUSTAIN) {
        if (!op.egt) {
          op.envState = ENV_RELEASE;
        }
      } else if (op.envState === ENV_RELEASE) {
        const inc = this.getEgIncrement(this.getEffectiveRate(op, op.rr));
        if (inc > 0) {
          op.envLevel += inc;
          if (op.envLevel >= 511) {
            op.envLevel = 511;
            op.envState = ENV_OFF;
          }
        }
      }
    }
  }

  private stepLfsr(): void {
    const feedback =
      ((this.lfsr >>> 0) ^ (this.lfsr >>> 14) ^ (this.lfsr >>> 15) ^ (this.lfsr >>> 22)) & 1;
    this.lfsr = ((this.lfsr >>> 1) | (feedback << 22)) >>> 0;
  }

  private evalOp(op: Opl2Operator, phaseVal: number): number {
    if (op.envLevel >= 511) {
      return 0;
    }
    const totalAtten = op.envLevel + (op.tl << 2) + op.kslAtten + (op.am ? this.amAtten : 0);
    if (totalAtten >= 512) {
      return 0;
    }
    const idx = Math.floor(phaseVal) & 0x3ff;
    const effectiveWs = this.waveSelectEnabled ? op.ws : 0;

    let waveVal: number;
    switch (effectiveWs) {
      case 1:
        waveVal = WAVE_HALF_SINE[idx] ?? 0;
        break;
      case 2:
        waveVal = WAVE_ABS_SINE[idx] ?? 0;
        break;
      case 3:
        waveVal = WAVE_PULSE_SINE[idx] ?? 0;
        break;
      default:
        waveVal = WAVE_SINE[idx] ?? 0;
        break;
    }

    return waveVal * (ATTEN_TABLE[totalAtten] ?? 0);
  }

  private advanceOpPhase(op: Opl2Operator, ch: Opl2Channel, vibDelta: number): void {
    const effFnum = op.vib ? Math.max(0, ch.fnum + vibDelta) : ch.fnum;
    const mult = OPL2_MULT_TABLE[op.mult] ?? 1;
    const phaseInc = ((effFnum * (1 << ch.block) * mult) / 1024) * this.nativeClockRatio;
    op.phase += phaseInc;
    if (op.phase >= 1024) {
      op.phase -= Math.floor(op.phase / 1024) * 1024;
    }
  }

  private renderMelodicChannel(ch: Opl2Channel): number {
    const mod = this.ops[ch.modOpIndex];
    const car = this.ops[ch.carOpIndex];
    if (!mod || !car) return 0;

    const fbMod = ch.fb > 0 ? (mod.prev0 + mod.prev1) * 0.5 * (16 << ch.fb) : 0;
    const modOut = this.evalOp(mod, mod.phase + fbMod);
    mod.prev1 = mod.prev0;
    mod.prev0 = modOut;

    let chOut: number;
    if (ch.conn === 0) {
      // FM phase modulation: +/-4*pi radians at full-scale modulator (TL=0)
      chOut = this.evalOp(car, car.phase + modOut * 2048);
    } else {
      // Additive mode
      chOut = modOut + this.evalOp(car, car.phase);
    }

    const vibDelta = mod.vib || car.vib ? this.getVibDelta(ch.fnum) : 0;
    this.advanceOpPhase(mod, ch, vibDelta);
    this.advanceOpPhase(car, ch, vibDelta);

    return chOut;
  }

  private renderRhythmChannels(): number {
    const ch6 = this.channels[6];
    const ch7 = this.channels[7];
    const ch8 = this.channels[8];
    const op12 = this.ops[12]; // BD mod
    const op13 = this.ops[13]; // HH
    const op14 = this.ops[14]; // TOM
    const op15 = this.ops[15]; // BD car
    const op16 = this.ops[16]; // SD
    const op17 = this.ops[17]; // TC
    if (!ch6 || !ch7 || !ch8 || !op12 || !op13 || !op14 || !op15 || !op16 || !op17) {
      return 0;
    }

    const hhPhase10 = Math.floor(op13.phase) & 0x3ff;
    const tcPhase10 = Math.floor(op17.phase) & 0x3ff;
    const rmXor =
      (((hhPhase10 >> 2) ^ (hhPhase10 >> 7)) |
        ((hhPhase10 >> 3) ^ (tcPhase10 >> 5)) |
        ((tcPhase10 >> 3) ^ (tcPhase10 >> 5))) &
      1;
    const hhBit8 = (hhPhase10 >> 8) & 1;
    const noiseBit = this.lfsr & 1;

    // Bass Drum (Ch6): 2-op FM or unmodulated carrier when CONN=1
    const fbMod = ch6.fb > 0 ? (op12.prev0 + op12.prev1) * 0.5 * (16 << ch6.fb) : 0;
    const modOut = this.evalOp(op12, op12.phase + fbMod);
    op12.prev1 = op12.prev0;
    op12.prev0 = modOut;
    const bdOut =
      ch6.conn === 0
        ? this.evalOp(op15, op15.phase + modOut * 2048)
        : this.evalOp(op15, op15.phase);

    // High Hat (op13)
    const hhPhase = (rmXor ? 0x200 : 0x000) | ((rmXor ^ noiseBit) ? 0x034 : 0x0d0);
    const hhOut = this.evalOp(op13, hhPhase);

    // Snare Drum (op16)
    const sdPhase = (hhBit8 << 9) | ((hhBit8 ^ noiseBit) << 8);
    const sdOut = this.evalOp(op16, sdPhase);

    // Tom-Tom (op14)
    const tomOut = this.evalOp(op14, op14.phase);

    // Top Cymbal (op17)
    const tcPhase = (rmXor << 9) | 0x100;
    const tcOut = this.evalOp(op17, tcPhase);

    // Advance all 6 rhythm operator phase generators continuously
    const vib6 = op12.vib || op15.vib ? this.getVibDelta(ch6.fnum) : 0;
    const vib7 = op13.vib || op16.vib ? this.getVibDelta(ch7.fnum) : 0;
    const vib8 = op14.vib || op17.vib ? this.getVibDelta(ch8.fnum) : 0;
    this.advanceOpPhase(op12, ch6, vib6);
    this.advanceOpPhase(op15, ch6, vib6);
    this.advanceOpPhase(op13, ch7, vib7);
    this.advanceOpPhase(op16, ch7, vib7);
    this.advanceOpPhase(op14, ch8, vib8);
    this.advanceOpPhase(op17, ch8, vib8);

    return (bdOut + hhOut + sdOut + tomOut + tcOut) * RHYTHM_GAIN_MULT;
  }
}
