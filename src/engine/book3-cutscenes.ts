import type { CutsceneScript } from './types';

export const BOOK3_INTRO_CUTSCENE: CutsceneScript = {
  id: 'book3:intro',
  book: 'book3',
  title: 'Yendorian Tales: The Tyrants of Thaine — History Recap',
  slides: [
    {
      imagePath: './assets/book3/screens/screen_00.png',
      durationMs: 4600,
      fadeInMs: 400,
      fadeOutMs: 400,
      sfxId: 'book3_sfx_00',
      subtitles: [
        {
          startMs: 0,
          endMs: 4600,
          speaker: 'Chronicler',
          text: 'After reclaiming the Orb of Zamora and shattering the Quartz Chamber conspiracy, your party journeys to the Dwarven Homeland of Thaine.',
        },
      ],
    },
    {
      imagePath: './assets/book3/screens/screen_01.png',
      durationMs: 4800,
      fadeInMs: 400,
      fadeOutMs: 400,
      sfxId: 'book3_sfx_01',
      subtitles: [
        {
          startMs: 0,
          endMs: 4800,
          speaker: 'Narrator',
          text: 'Bariag and Obversia bleed in bitter war while the resurrected sorcerer Paltivar pulls their strings from his volcanic fortress.',
        },
      ],
    },
    {
      imagePath: './assets/book3/screens/screen_02.png',
      durationMs: 4600,
      fadeInMs: 400,
      fadeOutMs: 400,
      subtitles: [
        {
          startMs: 0,
          endMs: 4600,
          speaker: 'Dwarven Envoy',
          text: 'Brave freezing blizzards, build your Stronghold, unite the kingdoms, and end the Tyrants of Thaine forever!',
        },
      ],
    },
  ],
};

/**
 * Restores the complete synchronized subtitle track that was omitted in the
 * original 1997 MS-DOS release of The Tyrants of Thaine's volcano finale.
 */
export const BOOK3_FINALE_CUTSCENE: CutsceneScript = {
  id: 'book3:epilogue',
  book: 'book3',
  title: 'The Tyrants of Thaine — Trilogy Finale',
  slides: [
    {
      imagePath: './assets/book3/screens/screen_20.png',
      durationMs: 4800,
      fadeInMs: 400,
      fadeOutMs: 400,
      sfxId: 'book3_sfx_02',
      subtitles: [
        {
          startMs: 0,
          endMs: 4800,
          speaker: 'Paltivar',
          text: 'Impossible! Even with the might of Thaine and the volcano’s fury, your band of mortals will not yield!',
        },
      ],
    },
    {
      imagePath: './assets/book3/screens/screen_21.png',
      durationMs: 5000,
      fadeInMs: 400,
      fadeOutMs: 400,
      subtitles: [
        {
          startMs: 0,
          endMs: 5000,
          speaker: 'Narrator',
          text: 'As the volcanic spire collapses into ash, Paltivar’s dark dominion shatters once and for all across Yendor and Thaine.',
        },
      ],
    },
    {
      imagePath: './assets/book3/screens/screen_22.png',
      durationMs: 5200,
      fadeInMs: 400,
      fadeOutMs: 400,
      subtitles: [
        {
          startMs: 0,
          endMs: 5200,
          speaker: 'Chronicler',
          text: 'Bariag, Obversia, and the Dwarven Homeland stand united in peace. Your names are etched forever into the Tome of Yendor!',
        },
      ],
    },
  ],
};
