// TeamBar.tsx — one line above the drawing: who is editing this floor, what to do about it, and
// anything that just happened (a refused change, new work from others).
import { useState } from 'react';
import { projectFloorName, type StudioDoc } from '@campus-nav/core';
import type { Team } from './useTeam';
import { can, when } from './ui';

const bar = 'flex flex-wrap items-center gap-x-3 gap-y-1 border-b px-3 py-1.5 text-sm';
const link = 'font-semibold underline disabled:opacity-40';

export default function TeamBar({ doc, team, onOnline }: { doc: StudioDoc; team: Team; onOnline: () => void }) {
  const [busy, setBusy] = useState(false);
  if (!team.active) return null;
  const floor = projectFloorName(doc, doc.floor.id);
  const mine = team.locks.some((l) => l.mine && l.floorId === doc.floor.id);
  const act = async (what: () => Promise<string>) => {
    setBusy(true);
    try {
      team.say(await what());
    } catch (e) {
      team.say((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      {team.lockedBy ? (
        <div className={`${bar} border-amber-300 bg-amber-100 text-amber-900`} role="status" aria-label="Floor lock">
          <span>
            🔒 <b>{team.lockedBy.email}</b> is editing {floor} since {when(team.lockedBy.since)}. You can look around here, or work on another floor.
          </span>
          {can(team.campus, 'publisher') && (
            <button className={link} disabled={busy} onClick={() => confirm(`Let others edit ${floor}? ${team.lockedBy!.email} is told, and what they haven’t saved stays on their computer.`) && void act(() => team.free(doc.floor.id))}>
              Free this floor
            </button>
          )}
        </div>
      ) : team.readOnly ? (
        <div className={`${bar} border-slate-200 bg-slate-100 text-slate-700`} role="status">
          You can look at this campus but not change it (role: viewer).
        </div>
      ) : (
        mine && (
          <div className={`${bar} border-emerald-200 bg-emerald-50 text-emerald-900`} role="status" aria-label="Floor lock">
            <span>✎ You’re editing {floor}. Others can look but not change it.</span>
            <button className={link} disabled={busy || team.busy} onClick={() => void act(() => team.finish(doc.floor.id))}>
              Save and finish
            </button>
          </div>
        )
      )}
      {team.conflict && (
        <div className={`${bar} border-amber-300 bg-amber-100 text-amber-900`} role="alert">
          Someone else changed the same part of the map. Nothing is lost.
          <button className={link} onClick={onOnline}>
            Choose what to keep
          </button>
        </div>
      )}
      {team.notice && (
        <div className={`${bar} border-indigo-200 bg-indigo-50 text-indigo-900`} role="alert">
          <span>{team.notice}</span>
          <button className={link} onClick={() => team.say(null)}>
            OK
          </button>
        </div>
      )}
    </>
  );
}
