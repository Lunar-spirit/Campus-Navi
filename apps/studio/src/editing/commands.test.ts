import { describe, expect, it } from 'vitest';
import { matchesKey, searchCommands, type Command } from './commands';

const press = (key: string, o: Partial<KeyboardEvent> = {}) => ({ key, code: '', ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...o }) as KeyboardEvent;

describe('shortcuts', () => {
  it('needs exactly the right modifiers', () => {
    expect(matchesKey(press('v', { ctrlKey: true }), 'Ctrl+V')).toBe(true);
    expect(matchesKey(press('v', { metaKey: true }), 'Ctrl+V')).toBe(true);
    expect(matchesKey(press('V', { ctrlKey: true, shiftKey: true }), 'Ctrl+V')).toBe(false);
    expect(matchesKey(press('V', { ctrlKey: true, shiftKey: true }), 'Ctrl+Shift+V')).toBe(true);
    expect(matchesKey(press('v'), 'Ctrl+V')).toBe(false);
  });
  it('reads signs and digits on any keyboard', () => {
    expect(matchesKey(press('?', { shiftKey: true }), '?')).toBe(true);
    expect(matchesKey(press('!', { shiftKey: true, code: 'Digit1' }), 'Shift+1')).toBe(true);
    expect(matchesKey(press('Delete'), 'Delete')).toBe(true);
  });
});

describe('the command palette', () => {
  const c = (id: string, label: string, off = false): Command => ({ id, label, group: 'Edit', off, run: () => {} });
  const list = [c('a', 'Duplicate floor'), c('b', 'Flip left to right'), c('c', 'Floor: open Floor 2'), c('d', 'Floor above', true)];
  it('finds by any words, what starts with them first, unavailable ones last', () => {
    expect(searchCommands(list, 'floor').map((x) => x.id)).toEqual(['c', 'a', 'd']);
    expect(searchCommands(list, 'left flip').map((x) => x.id)).toEqual(['b']);
    expect(searchCommands(list, '')).toHaveLength(4);
    expect(searchCommands(list, 'zebra')).toEqual([]);
  });
});
