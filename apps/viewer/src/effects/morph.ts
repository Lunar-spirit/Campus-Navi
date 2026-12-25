// morph.ts — "shared element" screen changes: the tapped room's name turns into the destination title and the
// sheet takes its new size, while the live map flies underneath. Uses the View Transitions API; without it the
// title pops in (index.css). Reduced motion or the effect switched off: a plain change.
import { flushSync } from 'react-dom';

type WithTransitions = Document & { startViewTransition?: (update: () => void) => { finished: Promise<void> } };
const root = document.documentElement;
const POP_CLASS = 'morph-pop';

export function morphTo(roomId: string | null, act: () => void): void {
  const fx = root.dataset.fx?.split(' ') ?? [];
  if (!fx.includes('morph') || fx.includes('calm')) return act();
  const doc = document as WithTransitions;
  if (!doc.startViewTransition) {
    act();
    root.classList.add(POP_CLASS);
    window.setTimeout(() => root.classList.remove(POP_CLASS), 1000);
    return;
  }
  const title = roomId ? document.querySelector<HTMLElement>(`[data-room="${CSS.escape(roomId)}"] [data-room-title]`) : null;
  title?.style.setProperty('view-transition-name', 'destination');
  root.classList.add('morphing');
  const done = () => root.classList.remove('morphing');
  doc
    .startViewTransition(() => {
      title?.style.removeProperty('view-transition-name');
      flushSync(act);
    })
    .finished.then(done, done);
}
