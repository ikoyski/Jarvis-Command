import { useEffect, useRef } from 'react';
import { Heart, X } from 'lucide-react';

interface AboutDialogProps {
  onClose: () => void;
}

const focusableSelector =
  'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function AboutDialog({ onClose }: AboutDialogProps) {
  const dialogRef = useRef<HTMLElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const previouslyFocused = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;

    closeButtonRef.current?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }

      if (event.key !== 'Tab') return;

      const focusable = dialogRef.current?.querySelectorAll<HTMLElement>(focusableSelector);
      if (!focusable?.length) {
        event.preventDefault();
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];

      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      previouslyFocused?.focus();
    };
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/65 backdrop-blur-sm p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="jarvis-about-title"
        aria-describedby="jarvis-about-description"
        className="relative flex w-full max-w-3xl max-h-[88dvh] flex-col overflow-hidden rounded-2xl border ui-surface shadow-2xl theme-panel-frame"
      >
        <header className="flex items-start justify-between gap-4 border-b ui-border px-6 py-5 ui-subsurface">
          <div className="flex items-start gap-3">
            <Heart className="mt-1 h-5 w-5 shrink-0 ui-accent-text" aria-hidden="true" />
            <div>
              <h2 id="jarvis-about-title" className="font-display text-xl font-bold ui-text-primary">
                About Jarvis Command
              </h2>
              <p className="mt-1 text-xs ui-text-muted">A personal project, built with purpose.</p>
            </div>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            aria-label="Close About dialog"
            className="rounded-lg border ui-control p-2 ui-text-muted transition-colors hover:ui-text-primary"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5 text-sm leading-relaxed">
          <p id="jarvis-about-description" className="ui-text-secondary">
            Jarvis Command is a voice-first AI command console that brings together conversational AI,
            voice interaction, MCP-connected tools, browser automation, web research, and a dynamic workspace.
          </p>

          <section className="mt-6 border-t ui-border pt-5" aria-labelledby="jarvis-family-dedication">
            <div className="mb-4 flex items-center gap-2">
              <Heart className="h-4 w-4 ui-accent-text" aria-hidden="true" />
              <h3 id="jarvis-family-dedication" className="font-display text-lg font-bold ui-text-primary">
                A Dedication to My Family
              </h3>
            </div>

            <div className="space-y-4 ui-text-secondary">
              <p>
                Behind every project is a story, and behind this project are the two people who inspire me the most.
              </p>
              <p>
                I dedicate this web application to my wonderful wife, whose love, support, patience, and understanding
                have given me the encouragement to keep learning, creating, and pursuing the things I enjoy. Her
                constant support means more to me than words can express, and I am truly grateful to have her by my
                side through every idea, challenge, and accomplishment.
              </p>
              <p>
                I also dedicate this to my son, who inspires me to keep growing and becoming a better person. Watching
                him grow from a little boy into a young man is one of the greatest joys of my life. My hope is that he
                grows up to be a good man—kind, respectful, humble, responsible, and strong enough to face life's
                challenges with courage and faith. May he always remember to follow his dreams, learn from his
                mistakes, treat others with kindness, and never forget the values that matter most.
              </p>
              <p>
                Everything I create carries a little piece of the inspiration I receive from them.
              </p>
              <p>
                To my wife and my son: thank you for being my inspiration, my motivation, and one of the greatest
                blessings in my life. This work is dedicated to both of you, with all my love.
              </p>
            </div>
          </section>
        </div>

        <footer className="flex justify-end border-t ui-border px-6 py-4 ui-subsurface">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-5 py-2 text-sm font-semibold ui-accent-btn transition-colors"
          >
            Close
          </button>
        </footer>
      </section>
    </div>
  );
}
