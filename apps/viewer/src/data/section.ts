// section.ts — my class section, picked once and remembered on this phone (timetable, Dashboard's "Next class").
import { campusKey } from './campusLink';

const SECTION_KEY = campusKey('campus-nav:section');
export const readSection = (): string | null => {
  try {
    return localStorage.getItem(SECTION_KEY);
  } catch {
    return null;
  }
};
export const saveSection = (id: string): void => {
  try {
    localStorage.setItem(SECTION_KEY, id);
  } catch {
    /* not remembered */
  }
};
