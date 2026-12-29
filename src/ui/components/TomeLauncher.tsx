import { useRef, useState } from 'preact/hooks';
import type { GameRuntime } from '../../engine/game-runtime';
import type { BookId } from '../../engine/types';

export interface TomeLauncherProps {
  runtime: GameRuntime;
}

interface BookCardMeta {
  readonly id: BookId;
  readonly era: string;
  readonly title: string;
  readonly subtitle: string;
}

const BOOK_CARDS: readonly BookCardMeta[] = [
  {
    id: 'book1',
    era: '1994 • First-Person 3D Remaster',
    title: 'Yendorian Tales: Book I',
    subtitle:
      'Delve the Overworld, Towns, and Deep Mines of Yendor in full 256-colour VGA first-person perspective with minecart rails and Nuore ore veins.',
  },
  {
    id: 'book2',
    era: '1995 • 120 World Blocks',
    title: 'Book I: Chapter 2',
    subtitle:
      'Sail from Port Hope across the Lost Isles of Yendor with 61 animated monsters, 52 spells, and OPL2 AdLib soundtrack.',
  },
  {
    id: 'book3',
    era: '1997 • 140 World Blocks',
    title: 'The Tyrants of Thaine',
    subtitle:
      'Lead your party across the Dwarven Homeland and overthrow the Tyrants of Thaine in the trilogy finale.',
  },
];

export function TomeLauncher({ runtime }: TomeLauncherProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const hasSaves = runtime.saveSlots.value.length > 0;

  const handleDirectImport = async (event: Event) => {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    setImportError(null);
    try {
      const text = await file.text();
      await runtime.importSaveAndLoad(text, file.name);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Invalid save JSON file.');
    }
  };

  return (
    <section
      class="tome-launcher"
      data-testid="tome-launcher"
      aria-labelledby="tome-title"
    >
      <header class="tome-header">
        <h1 id="tome-title">Yendorian Tales Reborn</h1>
        <p class="tome-tagline">
          SW Games&apos; 1994–1997 MS-DOS CRPG Trilogy — Unified WebGL2 &amp; OPL2 Engine
        </p>
      </header>

      <nav class="tome-actions-bar" aria-label="Tome actions">
        <button
          type="button"
          class="yt-btn yt-btn-primary"
          data-testid="tome-continue"
          disabled={!hasSaves}
          onClick={() => void runtime.continueLatestSave()}
        >
          Continue Journey
        </button>
        <button
          type="button"
          class="yt-btn"
          data-testid="open-party-creator-btn"
          onClick={() => {
            void runtime.unlockAudio();
            runtime.activeModal.value = 'party-creator';
          }}
        >
          Customize Party
        </button>
        <button
          type="button"
          class="yt-btn"
          data-testid="open-saves-btn"
          onClick={() => {
            void runtime.unlockAudio();
            runtime.activeModal.value = 'saves';
          }}
        >
          Saves
        </button>
        <button
          type="button"
          class="yt-btn"
          data-testid="open-chronicles-btn"
          onClick={() => {
            void runtime.unlockAudio();
            runtime.activeModal.value = 'chronicles';
          }}
        >
          Party Chronicles
        </button>
        <button
          type="button"
          class="yt-btn"
          data-testid="open-settings-btn"
          onClick={() => {
            void runtime.unlockAudio();
            runtime.activeModal.value = 'settings';
          }}
        >
          Settings
        </button>
        <button
          type="button"
          class="yt-btn"
          data-testid="tome-import-json-btn"
          onClick={() => fileInputRef.current?.click()}
        >
          Import Save JSON
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept=".json,application/json"
          class="sr-only-file-input"
          data-testid="tome-import-json-input"
          aria-label="Import Save JSON file"
          onChange={(e) => void handleDirectImport(e)}
        />
      </nav>

      {importError && (
        <div
          class="yt-alert"
          role="alert"
          data-testid="save-error"
          style={{ maxWidth: '40rem', marginInline: 'auto' }}
        >
          {importError}
        </div>
      )}

      <div class="tome-books-grid">
        {BOOK_CARDS.map((card) => (
          <article
            key={card.id}
            class="book-card"
            data-testid={`book-card-${card.id}`}
            data-book={card.id}
          >
            <div>
              <div class="book-card-era">{card.era}</div>
              <h2>{card.title}</h2>
              <p>{card.subtitle}</p>
            </div>
            <div class="book-card-actions">
              <button
                type="button"
                class="yt-btn yt-btn-primary"
                data-testid={`launch-${card.id}`}
                onClick={() => void runtime.launchBook(card.id)}
              >
                Enter World
              </button>
              <button
                type="button"
                class="yt-btn"
                data-testid={`cutscene-${card.id}`}
                onClick={() => void runtime.startIntroCutscene(card.id)}
              >
                Intro Cutscene
              </button>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
