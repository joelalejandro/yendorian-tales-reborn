import { useEffect, useRef, useState } from 'preact/hooks';
import type { GameRuntime } from '../../engine/game-runtime';
import type { CutsceneScript } from '../../engine/types';

export interface CutscenePlayerProps {
  runtime: GameRuntime;
  script: CutsceneScript;
}

type FadeStage = 'fade-in' | 'hold' | 'fade-out';

export function CutscenePlayer({ runtime, script }: CutscenePlayerProps) {
  const [slideIndex, setSlideIndex] = useState<number>(0);
  const [fadeStage, setFadeStage] = useState<FadeStage>('fade-in');
  const [paused, setPaused] = useState<boolean>(false);
  const [elapsedMs, setElapsedMs] = useState<number>(0);
  const lastPlayedSlideRef = useRef<number>(-1);

  const slides = script.slides;
  const currentSlide = slides[slideIndex] ?? slides[0];
  const subtitlesEnabled = runtime.settings.value.subtitles;

  // Reset when script changes
  useEffect(() => {
    setSlideIndex(0);
    setFadeStage('fade-in');
    setPaused(false);
    setElapsedMs(0);
    lastPlayedSlideRef.current = -1;
  }, [script.id]);

  // Trigger slide voice/SFX once per slide transition
  useEffect(() => {
    if (!currentSlide) return;
    if (lastPlayedSlideRef.current !== slideIndex) {
      lastPlayedSlideRef.current = slideIndex;
      if (currentSlide.sfxId) {
        runtime.playSfx(currentSlide.sfxId, { distance: 1.0, pan: 0 });
      }
    }
  }, [slideIndex, currentSlide, runtime]);

  // Tick elapsed time and fade stages when not paused
  useEffect(() => {
    if (paused || !currentSlide) return;

    const tickMs = 80;
    const fadeInMs = currentSlide.fadeInMs ?? 400;
    const fadeOutMs = currentSlide.fadeOutMs ?? 400;
    const durationMs = Math.max(1200, currentSlide.durationMs);

    const timer = window.setInterval(() => {
      setElapsedMs((prev) => {
        const next = prev + tickMs;
        if (next < fadeInMs) {
          setFadeStage('fade-in');
        } else if (next < durationMs - fadeOutMs) {
          setFadeStage('hold');
        } else if (next < durationMs) {
          setFadeStage('fade-out');
        } else {
          // Advance to next slide or finish cutscene
          if (slideIndex + 1 < slides.length) {
            setSlideIndex((idx) => idx + 1);
            setFadeStage('fade-in');
            return 0;
          } else {
            void runtime.finishCutscene();
            return durationMs;
          }
        }
        return next;
      });
    }, tickMs);

    return () => {
      window.clearInterval(timer);
    };
  }, [paused, slideIndex, currentSlide, slides.length, runtime]);

  if (!currentSlide) {
    return null;
  }

  const activeSubtitle =
    currentSlide.subtitles.find((s) => elapsedMs >= s.startMs && elapsedMs <= s.endMs) ??
    currentSlide.subtitles[0] ??
    null;

  const handleNext = () => {
    if (slideIndex + 1 < slides.length) {
      setSlideIndex((idx) => idx + 1);
      setElapsedMs(0);
      setFadeStage('fade-in');
    } else {
      void runtime.finishCutscene();
    }
  };

  return (
    <section
      class="cutscene-player"
      data-testid="cutscene-player"
      aria-label="Cutscene Theater"
      data-book={script.book}
      data-paused={String(paused)}
    >
      <div class="cutscene-stage">
        <img
          class="cutscene-image"
          data-testid="cutscene-image"
          src={currentSlide.imagePath}
          alt={script.title}
          width={318}
          height={198}
          data-fade-stage={fadeStage}
          data-slide-index={String(slideIndex)}
        />
      </div>

      {subtitlesEnabled && (
        <div
          class="cutscene-subtitle"
          data-testid="cutscene-subtitle"
          role="status"
          aria-live="polite"
        >
          {activeSubtitle?.speaker && (
            <span class="cutscene-subtitle-speaker">{activeSubtitle.speaker}:</span>
          )}
          <span>{activeSubtitle?.text ?? ''}</span>
        </div>
      )}

      <div class="cutscene-controls">
        <span
          class="cutscene-slide-indicator"
          data-testid="cutscene-slide-indicator"
          data-slide-current={String(slideIndex + 1)}
          data-slide-total={String(slides.length)}
        >
          Slide {slideIndex + 1} / {slides.length}
        </span>

        <button
          type="button"
          class="yt-btn"
          data-testid="cutscene-pause-btn"
          aria-pressed={paused ? 'true' : 'false'}
          onClick={() => setPaused((p) => !p)}
        >
          {paused ? 'Resume' : 'Pause'}
        </button>

        <button
          type="button"
          class="yt-btn"
          data-testid="cutscene-next-btn"
          onClick={handleNext}
        >
          {slideIndex + 1 < slides.length ? 'Next Slide' : 'Continue'}
        </button>

        <button
          type="button"
          class="yt-btn yt-btn-primary"
          data-testid="cutscene-skip-btn"
          onClick={() => void runtime.finishCutscene()}
        >
          Skip Cutscene
        </button>
      </div>
    </section>
  );
}
