import { useState } from 'preact/hooks';
import type { PartyState } from '../../engine/types';
import { playTavernWager, type TavernGameKind } from '../../engine/book1-systems';

export interface GamblingModalProps {
  party: PartyState;
  onUpdateParty: (party: PartyState) => void;
  onClose: () => void;
}

export function GamblingModal({ party, onUpdateParty, onClose }: GamblingModalProps) {
  const [game, setGame] = useState<TavernGameKind>('high_low');
  const [guess, setGuess] = useState<'high' | 'low'>('high');
  const [wagerInput, setWagerInput] = useState('25');
  const [lastResult, setLastResult] = useState('Place a wager on High-Low (1-12) or Tavern Dice (2d6).');

  const handlePlay = () => {
    const wager = Number.parseInt(wagerInput, 10);
    const res = playTavernWager(party, { game, wager, guess });
    setLastResult(res.message);
    if (res.played) {
      onUpdateParty(res.party);
    }
  };

  return (
    <div class="gambling-panel" data-testid="gambling-panel">
      <div class="gambling-header">
        <p class="gambling-gold" data-testid="gambling-gold">
          Party Purse: <strong>{party.gold}g</strong>
        </p>
        <div class="gambling-tabs" role="tablist" aria-label="Tavern Games">
          <button
            type="button"
            role="tab"
            class={`btn btn-sm ${game === 'high_low' ? 'btn-primary' : 'btn-ghost'}`}
            aria-selected={game === 'high_low' ? 'true' : 'false'}
            data-testid="gamble-tab-high-low"
            onClick={() => setGame('high_low')}
          >
            High-Low
          </button>
          <button
            type="button"
            role="tab"
            class={`btn btn-sm ${game === 'dice' ? 'btn-primary' : 'btn-ghost'}`}
            aria-selected={game === 'dice' ? 'true' : 'false'}
            data-testid="gamble-tab-dice"
            onClick={() => setGame('dice')}
          >
            Tavern Dice (2d6)
          </button>
        </div>
      </div>

      <div class="gambling-controls">
        <label class="gambling-field">
          <span>Wager (Gold)</span>
          <input
            type="number"
            min={1}
            max={Math.max(1, party.gold)}
            value={wagerInput}
            data-testid="gamble-wager-input"
            onInput={(e) => setWagerInput((e.currentTarget as HTMLInputElement).value)}
          />
        </label>

        {game === 'high_low' && (
          <div class="gambling-guess-group" role="group" aria-label="High or Low Guess">
            <button
              type="button"
              class={`btn btn-sm ${guess === 'low' ? 'btn-primary' : 'btn-secondary'}`}
              aria-pressed={guess === 'low' ? 'true' : 'false'}
              data-testid="gamble-guess-low"
              onClick={() => setGuess('low')}
            >
              Low (1–6)
            </button>
            <button
              type="button"
              class={`btn btn-sm ${guess === 'high' ? 'btn-primary' : 'btn-secondary'}`}
              aria-pressed={guess === 'high' ? 'true' : 'false'}
              data-testid="gamble-guess-high"
              onClick={() => setGuess('high')}
            >
              High (7–12)
            </button>
          </div>
        )}
      </div>

      <p class="gambling-result" data-testid="gamble-result" aria-live="polite">
        {lastResult}
      </p>

      <div class="gambling-actions">
        <button
          type="button"
          class="btn btn-primary"
          data-testid="gamble-play-btn"
          disabled={party.gold <= 0}
          onClick={handlePlay}
        >
          Roll &amp; Wager
        </button>
        <button type="button" class="btn btn-ghost" data-testid="gamble-close-btn" onClick={onClose}>
          Leave Table
        </button>
      </div>
    </div>
  );
}
