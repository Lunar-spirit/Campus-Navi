// keyboard.ts — follows the phone keyboard. While it covers the page, --app-height / --app-top give the
// part that is still visible; closed, both are gone and the app is simply 100dvh again.
import { nextKeyboard, type KeyboardState } from './keyboardState';

let state: KeyboardState | null = null;
const listeners = new Set<() => void>();

const typing = () => {
  const el = document.activeElement;
  return el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && !['button', 'checkbox', 'radio', 'range', 'submit', 'color', 'file'].includes(el.type));
};

function read() {
  const vv = window.visualViewport;
  const before = state?.open ?? false;
  state = nextKeyboard(state, {
    width: window.innerWidth,
    pageHeight: window.innerHeight,
    visibleHeight: vv ? vv.height * vv.scale : window.innerHeight,
    offsetTop: vv?.offsetTop ?? 0,
    typing: typing(),
  });
  const root = document.documentElement;
  if (state.cover) {
    root.style.setProperty('--app-height', `${state.cover.height}px`);
    root.style.setProperty('--app-top', `${state.cover.top}px`);
  } else {
    root.style.removeProperty('--app-height');
    root.style.removeProperty('--app-top');
  }
  root.toggleAttribute('data-keyboard', state.open);
  if (before !== state.open) listeners.forEach((l) => l());
}

export const keyboardOpen = () => state?.open ?? false;
export function subscribeKeyboard(l: () => void) {
  listeners.add(l);
  return () => void listeners.delete(l);
}

read();
window.addEventListener('resize', read);
window.visualViewport?.addEventListener('resize', read);
window.visualViewport?.addEventListener('scroll', read);
document.addEventListener('focusin', read);
