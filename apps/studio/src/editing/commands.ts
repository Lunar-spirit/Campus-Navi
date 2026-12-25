// commands.ts — every action of the Studio in one list. The keyboard, the right-click menu, the command
// palette and the shortcuts sheet all read it, so they can never disagree.

export interface Command {
  id: string;
  label: string;
  group: 'Edit' | 'Selection' | 'Arrange' | 'View' | 'Tools' | 'Floors' | 'Go to';
  keys?: string[]; // e.g. 'Ctrl+Shift+V' (Ctrl is also ⌘)
  off?: boolean; // can't be done right now
  menu?: 'item' | 'map' | 'both'; // in the right-click menu of a thing, of the empty map, or both
  always?: boolean; // the keys also work in Design mode and on sliders
  run: () => void;
}

/** Is this key press the shortcut? */
export function matchesKey(e: KeyboardEvent, keys: string): boolean {
  const parts = keys.split('+');
  const key = parts.pop()!;
  const letter = /^[A-Z]$/.test(key);
  const digit = /^\d$/.test(key);
  if ((e.ctrlKey || e.metaKey) !== parts.includes('Ctrl') || e.altKey !== parts.includes('Alt')) return false;
  // Signs such as "?" need Shift on some keyboards and not on others: only the sign counts.
  if ((letter || digit || key.length > 1) && e.shiftKey !== parts.includes('Shift')) return false;
  if (digit) return e.code === `Digit${key}`;
  return e.key.toLowerCase() === key.toLowerCase();
}

/** Commands whose name holds every typed word, best first. */
export function searchCommands(list: Command[], query: string): Command[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const rank = (c: Command) => {
    const text = c.label.toLowerCase();
    if (!words.every((w) => `${text} ${c.group.toLowerCase()}`.includes(w))) return -1;
    return (text.startsWith(words[0] ?? '') ? 2 : words.every((w) => text.includes(w)) ? 1 : 0) + (c.off ? 0 : 3);
  };
  return list
    .map((c, i) => ({ c, i, r: rank(c) }))
    .filter((x) => x.r >= 0)
    .sort((a, b) => b.r - a.r || a.i - b.i)
    .map((x) => x.c);
}

/** Mouse actions and keys handled on the map itself, for the shortcuts sheet. */
export const MOUSE_HELP: Array<[string, string]> = [
  ['Click', 'Select'],
  ['Shift + click', 'Add to the selection, or take out'],
  ['Drag over empty space', 'Select everything inside the box'],
  ['Alt + drag', 'Also select what the box only touches'],
  ['Drag something', 'Move it (Alt: no snapping)'],
  ['Double-click', 'Edit inside a group'],
  ['Right-click', 'Menu'],
  ['Arrow keys', 'Nudge by one grid step (Shift: ten); with nothing selected, move the map'],
  ['Space + drag, or middle button', 'Move the map'],
  ['Mouse wheel', 'Zoom'],
  ['Turn handle + Shift', 'Turn in steps of 15°'],
];
