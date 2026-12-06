// RoomTypesEditor.tsx — colour, height and icon for each kind of room, plus the campus's own kinds.
import { useState } from 'react';
import { iconChoices, newRoomTypeId, roomTypeChoices, type RoomStyle, type Theme } from '@campus-nav/core';
import { ColorControl, NumberControl } from './Controls';

interface Props {
  theme: Theme;
  usedTypes: Set<string>; // kinds used by rooms on the floor (can't be deleted)
  onChange: (theme: Theme, mergeKey: string) => void;
}

export default function RoomTypesEditor({ theme, usedTypes, onChange }: Props) {
  const [newName, setNewName] = useState('');
  const setType = (id: string, patch: Partial<RoomStyle>, key: string) =>
    onChange({ ...theme, rooms: { ...theme.rooms, types: { ...theme.rooms.types, [id]: { ...theme.rooms.types[id], ...patch } } } }, `room:${id}:${key}`);

  const add = () => {
    const name = newName.trim();
    if (!name) return;
    const id = newRoomTypeId(theme, name);
    const other = theme.rooms.types.other;
    onChange({ ...theme, rooms: { ...theme.rooms, types: { ...theme.rooms.types, [id]: { ...other, name, icon: '⭐' } } } }, `room-add:${id}`);
    setNewName('');
  };
  const remove = (id: string) => {
    const types = { ...theme.rooms.types };
    delete types[id];
    onChange({ ...theme, rooms: { ...theme.rooms, types } }, `room-remove:${id}`);
  };

  return (
    <div className="grid gap-2">
      <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Kinds of room</h4>
      <ul className="grid gap-2">
        {roomTypeChoices(theme).map((t) => {
          const style = theme.rooms.types[t.id];
          return (
            <li key={t.id} className="rounded border border-slate-200 p-2" data-room-type={t.id}>
              <div className="mb-1 flex items-center gap-2">
                <span className="grid h-7 w-9 shrink-0 place-items-center rounded border text-sm" style={{ background: style.fill, borderColor: style.outline }}>
                  {style.icon}
                </span>
                {t.custom ? (
                  <input aria-label={`${t.name} name`} className="min-w-0 flex-1 rounded border border-slate-300 px-2 py-0.5 text-sm font-medium" value={style.name ?? ''} onChange={(e) => setType(t.id, { name: e.target.value }, 'name')} />
                ) : (
                  <span className="flex-1 text-sm font-medium">{t.name}</span>
                )}
                <select aria-label={`${t.name} icon`} className="rounded border border-slate-300 px-1 py-0.5 text-sm" value={iconChoices.includes(style.icon) ? style.icon : '__custom'} onChange={(e) => e.target.value !== '__custom' && setType(t.id, { icon: e.target.value }, 'icon')}>
                  {iconChoices.map((icon) => (
                    <option key={icon || 'none'} value={icon}>
                      {icon || 'No icon'}
                    </option>
                  ))}
                  {!iconChoices.includes(style.icon) && <option value="__custom">{style.icon}</option>}
                </select>
                <input aria-label={`${t.name} icon (type any emoji)`} title="Type or paste any emoji" className="w-10 rounded border border-slate-300 px-1 py-0.5 text-center text-sm" value={style.icon} maxLength={4} onChange={(e) => setType(t.id, { icon: e.target.value }, 'icon')} />
                {t.custom && (
                  <button
                    className="rounded px-1.5 text-sm text-red-700 hover:bg-red-50 disabled:opacity-30"
                    title={usedTypes.has(t.id) ? 'Rooms on the floor use this kind' : 'Remove this kind'}
                    aria-label={`Remove ${t.name}`}
                    disabled={usedTypes.has(t.id)}
                    onClick={() => remove(t.id)}
                  >
                    ✕
                  </button>
                )}
              </div>
              <div className="grid grid-cols-[52px_1fr] items-center gap-x-2 gap-y-1 text-xs text-slate-600">
                Fill
                <ColorControl label={`${t.name} fill`} value={style.fill} onChange={(v) => setType(t.id, { fill: v }, 'fill')} />
                Outline
                <ColorControl label={`${t.name} outline`} value={style.outline} onChange={(v) => setType(t.id, { outline: v }, 'outline')} />
                Height
                <NumberControl label={`${t.name} height`} value={style.heightM} min={0} max={6} step={0.1} unit="m" onChange={(v) => setType(t.id, { heightM: v }, 'height')} />
              </div>
            </li>
          );
        })}
      </ul>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
      >
        <input aria-label="New room kind" className="min-w-0 flex-1 rounded border border-slate-300 px-2 py-1 text-sm" placeholder="New kind, e.g. Gym" value={newName} onChange={(e) => setNewName(e.target.value)} />
        <button className="rounded bg-slate-800 px-3 py-1 text-sm font-semibold text-white disabled:opacity-40" disabled={!newName.trim()}>
          Add kind
        </button>
      </form>
    </div>
  );
}
