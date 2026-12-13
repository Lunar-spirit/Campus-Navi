// DecorPresetsEditor.tsx — the look of each decoration preset (Lawn, Pillar...), plus the campus's own.
import { useState } from 'react';
import { iconChoices, isBuiltInDecorPreset, newDecorPresetId, type DecorStyle, type Theme } from '@campus-nav/core';
import { ColorControl, NumberControl } from './Controls';

interface Props {
  theme: Theme;
  used: Set<string>; // presets used by blocks on the map (can't be deleted)
  onChange: (theme: Theme, mergeKey: string) => void;
}

export default function DecorPresetsEditor({ theme, used, onChange }: Props) {
  const [newName, setNewName] = useState('');
  const { presets } = theme.decor;
  const save = (next: Record<string, DecorStyle>, key: string) => onChange({ ...theme, decor: { ...theme.decor, presets: next as Theme['decor']['presets'] } }, key);
  const set = (id: string, patch: Partial<DecorStyle>) => save({ ...presets, [id]: { ...presets[id], ...patch } }, `decor:${id}:${Object.keys(patch).join()}`);
  const add = () => {
    const name = newName.trim().slice(0, 40);
    if (!name) return;
    const id = newDecorPresetId(theme, name);
    save({ ...presets, [id]: { ...presets.garden, name, icon: '' } }, `decor-add:${id}`);
    setNewName('');
  };
  const remove = (id: string) => {
    const { [id]: _gone, ...rest } = presets as Record<string, DecorStyle>;
    save(rest, `decor-remove:${id}`);
  };

  return (
    <div className="grid gap-2">
      <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Presets</h4>
      <ul className="grid gap-2">
        {Object.entries(presets).map(([id, p]) => {
          const own = !isBuiltInDecorPreset(id);
          return (
            <li key={id} className="rounded border border-slate-200 p-2" data-decor-preset={id}>
              <div className="mb-1 flex items-center gap-2">
                <span className="grid h-7 w-9 shrink-0 place-items-center rounded border text-sm" style={{ background: p.fill, borderColor: p.outline }}>
                  {p.icon}
                </span>
                <input aria-label={`${id} name`} maxLength={40} className="min-w-0 flex-1 rounded border border-slate-300 px-2 py-0.5 text-sm font-medium" value={p.name} onChange={(e) => e.target.value.trim() && set(id, { name: e.target.value })} />
                <select aria-label={`${p.name} icon`} className="rounded border border-slate-300 px-1 py-0.5 text-sm" value={p.icon} onChange={(e) => set(id, { icon: e.target.value })}>
                  {[...new Set([p.icon, ...iconChoices])].map((icon) => (
                    <option key={icon || 'none'} value={icon}>
                      {icon || 'No icon'}
                    </option>
                  ))}
                </select>
                {own && (
                  <button className="rounded px-1.5 text-sm text-red-700 hover:bg-red-50 disabled:opacity-30" title={used.has(id) ? 'Blocks on the map use this preset' : 'Remove this preset'} aria-label={`Remove ${p.name}`} disabled={used.has(id)} onClick={() => remove(id)}>
                    ✕
                  </button>
                )}
              </div>
              <div className="grid grid-cols-[52px_1fr] items-center gap-x-2 gap-y-1 text-xs text-slate-600">
                Fill
                <ColorControl label={`${p.name} fill`} value={p.fill} onChange={(fill) => set(id, { fill })} />
                Opacity
                <NumberControl label={`${p.name} opacity`} value={p.opacity} min={0} max={1} step={0.05} onChange={(v) => set(id, { opacity: Math.min(1, v) })} />
                Border
                <ColorControl label={`${p.name} border`} value={p.outline} onChange={(outline) => set(id, { outline })} />
                Width
                <NumberControl label={`${p.name} border width`} value={p.outlineWidthPx} min={0} max={8} step={0.5} unit="px" onChange={(v) => set(id, { outlineWidthPx: v })} />
                Height
                <NumberControl label={`${p.name} height`} value={p.heightM} min={0} max={6} step={0.1} unit="m" onChange={(v) => set(id, { heightM: v })} />
                New
                <span className="flex flex-wrap gap-3">
                  <label className="flex items-center gap-1">
                    <input type="checkbox" checked={p.layer === 'over'} onChange={(e) => set(id, { layer: e.target.checked ? 'over' : 'under' })} /> over rooms
                  </label>
                  <label className="flex items-center gap-1">
                    <input type="checkbox" checked={p.solid} onChange={(e) => set(id, { solid: e.target.checked })} /> solid
                  </label>
                </span>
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
        <input aria-label="New decoration preset" className="min-w-0 flex-1 rounded border border-slate-300 px-2 py-1 text-sm" placeholder="New preset, e.g. Flower bed" value={newName} onChange={(e) => setNewName(e.target.value)} />
        <button className="rounded bg-slate-800 px-3 py-1 text-sm font-semibold text-white disabled:opacity-40" disabled={!newName.trim()}>
          Add preset
        </button>
      </form>
    </div>
  );
}
