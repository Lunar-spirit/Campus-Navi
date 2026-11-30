import { describe, it, expect } from 'vitest';
import { hello } from './index';

describe('hello', () => {
  it('greets the app by name', () => {
    expect(hello('viewer')).toBe('Hello from core, viewer!');
  });
});
