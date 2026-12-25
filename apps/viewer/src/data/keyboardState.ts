// keyboardState.ts — is the phone keyboard open? Worked out from sizes only, so it can be tested.
// Phones do it in two ways: the page gets shorter (interactive-widget=resizes-content), or only the
// visible part of it does (iPhone, older Android).

export interface ViewportReading {
  width: number;
  pageHeight: number; // the page's own height (window.innerHeight)
  visibleHeight: number; // what isn't covered by a keyboard (visualViewport.height × its zoom)
  offsetTop: number; // how far the phone pushed the page up to show the text box
  typing: boolean; // a text box has the cursor
}

export interface KeyboardState {
  open: boolean;
  width: number;
  full: number; // the tallest page seen at this width: the size without a keyboard
  cover: { height: number; top: number } | null; // set when the keyboard covers the page instead of shortening it
}

/** Anything smaller is the browser's own bars coming and going. */
export const KEYBOARD_MIN_PX = 120;

export function nextKeyboard(prev: KeyboardState | null, r: ViewportReading): KeyboardState {
  const full = prev && prev.width === r.width ? Math.max(prev.full, r.pageHeight) : r.pageHeight; // turned: start again
  const missing = full - r.visibleHeight;
  // It opens only for a text box, and stays open until the height is back.
  const open = missing > KEYBOARD_MIN_PX && (r.typing || (!!prev?.open && prev.width === r.width));
  const covered = open && r.pageHeight - r.visibleHeight > KEYBOARD_MIN_PX;
  return { open, width: r.width, full, cover: covered ? { height: Math.round(r.visibleHeight), top: Math.round(r.offsetTop) } : null };
}
