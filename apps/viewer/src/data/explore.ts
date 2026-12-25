// explore.ts — the Explore log (places reached, tours finished), kept only on this phone.
import { EMPTY_LOG, logArrival, readExploreLog, type ExploreLog } from '@campus-nav/core';
import { campusKey } from './campusLink';

const KEY = campusKey('campus-nav:explore');
export function loadExplore(): ExploreLog {
  try {
    return readExploreLog(JSON.parse(localStorage.getItem(KEY) ?? 'null'));
  } catch {
    return EMPTY_LOG;
  }
}
function save(log: ExploreLog): ExploreLog {
  try {
    localStorage.setItem(KEY, JSON.stringify(log));
  } catch {
    /* not remembered */
  }
  return log;
}
export const rememberArrival = (log: ExploreLog, roomId: string, tourDone?: string): ExploreLog => {
  const next = logArrival(log, roomId, tourDone);
  return next === log ? log : save(next);
};
export const forgetExplore = (): ExploreLog => save(EMPTY_LOG);
