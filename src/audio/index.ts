/**
 * Public barrel exports for the Yendorian Tales Reborn WebAudio OPL2 & SFX subsystem.
 */

export {
  OPL2_CHANNEL_CAR_OFFSETS,
  OPL2_CHANNEL_CAR_OPS,
  OPL2_CHANNEL_COUNT,
  OPL2_CHANNEL_MOD_OFFSETS,
  OPL2_CHANNEL_MOD_OPS,
  OPL2_MULT_TABLE,
  OPL2_NATIVE_SAMPLE_RATE,
  OPL2_OP_TO_CHANNEL,
  OPL2_OPERATOR_COUNT,
  OPL2_REG_AR_DR_BASE,
  OPL2_REG_CHAR_BASE,
  OPL2_REG_CSM_NOTE_SEL,
  OPL2_REG_FB_CONN_BASE,
  OPL2_REG_FNUM_LOW_BASE,
  OPL2_REG_KEYON_BLOCK_BASE,
  OPL2_REG_KSL_TL_BASE,
  OPL2_REG_OFFSET_TO_OP,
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
  Opl2Synth,
} from './opl2-synth';

export {
  CmfPlayer,
  CmfSequencer,
  midiNoteToOplFreq,
  parseCmf,
  renderCmfPcm,
} from './cmf-player';
export type {
  CmfEvent,
  CmfPlayerOptions,
  CmfSequencerOptions,
  CmfSong,
  Opl2RegisterSink,
  SbiInstrument,
  WorkletNodeFactory,
} from './cmf-player';

export {
  OPL2_WORKLET_PROCESSOR_NAME,
  Opl2WorkletProcessor,
} from './opl2-worklet';
export type {
  Opl2WorkletCommand,
  Opl2WorkletStatusMessage,
} from './opl2-worklet';

export {
  SfxManager,
  computeDistanceAttenuation,
  decodeWavPcm,
  generateCaveReverbIR,
} from './sfx-manager';
export type {
  CaveReverbIrOptions,
  DecodedWavPcm,
  DistanceAttenuationOptions,
  SfxManagerOptions,
  StereoImpulseResponse,
} from './sfx-manager';
