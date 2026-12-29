import type { CutsceneScript } from './types';

export const BOOK2_INTRO_CUTSCENE: CutsceneScript = {
  id: 'book2:intro',
  book: 'book2',
  title: 'Book I: Chapter 2 — The Lost Isles of Yendor',
  slides: [
    {
      imagePath: './assets/book2/screens/screen_00.png',
      durationMs: 4600,
      fadeInMs: 400,
      fadeOutMs: 400,
      sfxId: 'book2_sfx_00',
      subtitles: [
        {
          startMs: 0,
          endMs: 4600,
          speaker: 'Narrator',
          text: 'Peace after Paltivar’s fall proved brief. Strange raiders now strike Port Hope and the Blackwing Mines.',
        },
      ],
    },
    {
      imagePath: './assets/book2/screens/screen_01.png',
      durationMs: 4800,
      fadeInMs: 400,
      fadeOutMs: 400,
      sfxId: 'book2_sfx_01',
      subtitles: [
        {
          startMs: 0,
          endMs: 4800,
          speaker: 'Governor of Port Hope',
          text: 'Summon the champions! Uncover who commands the raids across all 68 realms of the Lost Isles.',
        },
      ],
    },
    {
      imagePath: './assets/book2/screens/screen_02.png',
      durationMs: 4600,
      fadeInMs: 400,
      fadeOutMs: 400,
      subtitles: [
        {
          startMs: 0,
          endMs: 4600,
          speaker: 'Chronicler',
          text: 'From Port Hope’s sewers to the Quartz Chamber, the conspiracy of Cyril, Simech, and Irudon awaits.',
        },
      ],
    },
  ],
};

export const BOOK2_ENDING_CUTSCENE: CutsceneScript = {
  id: 'book2:epilogue',
  book: 'book2',
  title: 'Chapter 2 Finale — Triumph in the Quartz Chamber',
  slides: [
    {
      imagePath: './assets/book2/screens/screen_13.png',
      durationMs: 4800,
      fadeInMs: 400,
      fadeOutMs: 400,
      sfxId: 'book2_sfx_02',
      subtitles: [
        {
          startMs: 0,
          endMs: 4800,
          speaker: 'Narrator',
          text: 'With Irudon vanquished in the Quartz Chamber, the shadow conspiracy over Port Hope collapses!',
        },
      ],
    },
    {
      imagePath: './assets/book2/screens/screen_14.png',
      durationMs: 5000,
      fadeInMs: 400,
      fadeOutMs: 400,
      subtitles: [
        {
          startMs: 0,
          endMs: 5000,
          speaker: 'Governor of Port Hope',
          text: 'Your Chapter 2 Party Chronicle is sealed — ready for the final journey against the Tyrants of Thaine.',
        },
      ],
    },
  ],
};
