import type { CutsceneScript } from './types';

export const BOOK1_PROLOGUE_SCRIPT: CutsceneScript = {
  id: 'book1:prologue',
  book: 'book1',
  title: 'Book I: The Orb of Zamora — Prologue',
  slides: [
    {
      imagePath: './assets/book1/vga/custom-vga.png',
      durationMs: 4800,
      fadeInMs: 400,
      fadeOutMs: 400,
      subtitles: [
        {
          startMs: 0,
          endMs: 4800,
          speaker: 'Chronicler',
          text: 'For generations, the Orb of Zamora guarded the eight towns of Yendor in quiet prosperity.',
        },
      ],
    },
    {
      imagePath: './assets/book1/vga/terrain-vga.png',
      durationMs: 5200,
      fadeInMs: 400,
      fadeOutMs: 400,
      subtitles: [
        {
          startMs: 0,
          endMs: 5200,
          speaker: 'Governor of Saccate',
          text: 'Now the dark sorcerer Paltivar has stolen the Orb, and monsters pour from the northern mines!',
        },
      ],
    },
    {
      imagePath: './assets/book1/vga/custom-vga.png',
      durationMs: 5000,
      fadeInMs: 400,
      fadeOutMs: 400,
      subtitles: [
        {
          startMs: 0,
          endMs: 5000,
          speaker: 'Lynn the Seer',
          text: 'Four brave travelers arrive at Saccate. Rally the realm, mine pure Nuore, and reclaim the Orb of Zamora.',
        },
      ],
    },
  ],
};

export const BOOK1_EPILOGUE_SCRIPT: CutsceneScript = {
  id: 'book1:epilogue',
  book: 'book1',
  title: 'Book I: Victory Over Paltivar — Epilogue',
  slides: [
    {
      imagePath: './assets/book1/vga/custom-vga.png',
      durationMs: 5000,
      fadeInMs: 400,
      fadeOutMs: 400,
      subtitles: [
        {
          startMs: 0,
          endMs: 5000,
          speaker: 'Chronicler',
          text: 'With Paltivar vanquished inside his Sanctum, the Orb of Zamora blazes once more above Athaneum.',
        },
      ],
    },
    {
      imagePath: './assets/book1/vga/terrain-vga.png',
      durationMs: 5400,
      fadeInMs: 400,
      fadeOutMs: 400,
      subtitles: [
        {
          startMs: 0,
          endMs: 5400,
          speaker: 'Council of Governors',
          text: 'From Saccate to Port Hope, the eight towns hail the Champions of Yendor! Your Party Chronicle is sealed for Book II.',
        },
      ],
    },
  ],
};
