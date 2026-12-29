import type { WorldProgressState } from '../../engine/types';
import { BOOK1_QUEST_STEPS, getBook1QuestProgress } from '../../engine/book1-quests';

export interface JournalModalProps {
  world: WorldProgressState;
}

export function JournalModal({ world }: JournalModalProps) {
  const progress = getBook1QuestProgress(world);

  return (
    <div class="journal-panel" data-testid="journal-panel">
      <div class="journal-summary">
        <strong>
          Book I Campaign Progress: {progress.completedCount} / {progress.totalCount}
        </strong>
        {progress.nextStep ? (
          <p class="journal-next-objective">
            Next Objective: <strong>{progress.nextStep.title}</strong> — {progress.nextStep.summary}
          </p>
        ) : (
          <p class="journal-next-objective">
            All Book I quests completed! The Orb of Zamora has been restored.
          </p>
        )}
      </div>

      <section class="journal-section" aria-label="Campaign Milestones">
        <h3>Campaign Milestones</h3>
        <ul class="journal-milestone-list">
          {BOOK1_QUEST_STEPS.map((step) => {
            const done = Boolean(world.questFlags[step.id]);
            return (
              <li
                key={step.id}
                class={`journal-milestone ${done ? 'is-done' : ''}`}
                data-testid={`quest-milestone-${step.id}`}
              >
                <span class="milestone-badge">{done ? '✓' : '○'}</span>
                <div>
                  <strong>{step.title}</strong>
                  <div class="milestone-desc">{done ? step.completionText : step.summary}</div>
                </div>
              </li>
            );
          })}
        </ul>
      </section>

      <section class="journal-section" aria-label="Recorded Clues and Passwords">
        <h3>Auto-Logged Notes &amp; Passwords ({world.journalEntries.length})</h3>
        {world.journalEntries.length === 0 ? (
          <p class="muted">
            Speak with citizens in Saccate and explore the mines to auto-log clues and passwords.
          </p>
        ) : (
          <ul class="journal-entries-list" data-testid="journal-entries-list">
            {world.journalEntries.map((entry) => (
              <li key={entry.id} class={`journal-entry-item cat-${entry.category}`}>
                <span class="entry-tag">{entry.category.toUpperCase()}</span>
                <div>
                  <strong>{entry.title}</strong>
                  <p>{entry.text}</p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
