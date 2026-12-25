// DesignPanel.tsx — the Design tab's side panel: preset looks, readability warnings with
// "Fix for me", every theme control in groups, and theme files.
import { useMemo, useRef, useState } from 'react';
import {
  checkReadability,
  defaultTheme,
  fixAllReadability,
  getThemeValue,
  readThemeFile,
  resolveDecorColor,
  setThemeValue,
  themeGroups,
  themePresets,
  type Theme,
} from '@campus-nav/core';
import { FieldInput } from './Controls';
import RoomTypesEditor from './RoomTypesEditor';
import DecorPresetsEditor from './DecorPresetsEditor';
import { download } from '../state/storage';

interface Props {
  theme: Theme;
  usedTypes: Set<string>;
  usedDecor: Set<string>; // decoration presets used on the map
  onChange: (theme: Theme, mergeKey?: string) => void;
  onSendToPhone?: () => void; // dev only
  sendStatus: string;
}

const btn = 'rounded border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-50';

function Swatches({ theme }: { theme: Theme }) {
  const t = theme.rooms.types;
  return (
    <span className="flex h-9 overflow-hidden rounded" style={{ background: theme.map.floor, boxShadow: `inset 0 0 0 1px ${theme.map.floorOutline}` }} aria-hidden>
      {[t.classroom, t.lab, t.office, t.library].map((s, i) => (
        <span key={i} className="m-1 w-4 rounded-sm" style={{ background: s.fill, border: `1px solid ${s.outline}` }} />
      ))}
      <span className="my-auto ml-1 h-1.5 w-8 rounded-full" style={{ background: theme.route.color, boxShadow: `0 0 0 2px ${theme.route.casingColor}` }} />
      <span className="my-auto ml-auto mr-1 h-4 w-4 rounded-full" style={{ background: theme.ui.primary }} />
    </span>
  );
}

export default function DesignPanel({ theme, usedTypes, usedDecor, onChange, onSendToPhone, sendStatus }: Props) {
  const issues = useMemo(() => checkReadability(theme), [theme]);
  const [open, setOpen] = useState<Set<string>>(() => new Set(['rooms']));
  const [fileError, setFileError] = useState('');
  const groupRefs = useRef(new Map<string, HTMLDetailsElement>());
  const activePreset = themePresets.find((p) => JSON.stringify(p.theme) === JSON.stringify(theme))?.id;

  const showGroup = (id: string) => {
    setOpen((s) => new Set(s).add(id));
    requestAnimationFrame(() => groupRefs.current.get(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  };

  const importTheme = async (file: File) => {
    setFileError('');
    try {
      const result = readThemeFile(JSON.parse(await file.text()));
      if (result.ok) onChange(result.theme, 'import');
      else setFileError(result.error);
    } catch {
      setFileError('That file is not JSON. Choose a theme file exported from the Design tab, or a campus.json.');
    }
  };

  return (
    <div className="grid gap-5">
      {/* Presets */}
      <section aria-labelledby="presets-title">
        <h2 id="presets-title" className="mb-2 font-semibold">
          Start from a look
        </h2>
        <div className="grid grid-cols-2 gap-2">
          {themePresets.map((p) => (
            <button
              key={p.id}
              aria-pressed={activePreset === p.id}
              onClick={() => onChange(p.theme, `preset:${p.id}`)}
              title={p.description}
              className={`grid gap-1 rounded-lg border p-2 text-left text-sm ${activePreset === p.id ? 'border-indigo-600 ring-2 ring-indigo-200' : 'border-slate-200 hover:border-slate-400'}`}
            >
              <Swatches theme={p.theme} />
              <span className="font-medium">{p.name}</span>
            </button>
          ))}
        </div>
      </section>

      {/* Readability */}
      <section aria-labelledby="readability-title" data-testid="readability">
        <div className="mb-2 flex items-center gap-2">
          <h2 id="readability-title" className="font-semibold">
            Easy to read?
          </h2>
          {issues.length > 1 && (
            <button className="ml-auto rounded bg-emerald-600 px-3 py-1 text-sm font-semibold text-white" onClick={() => onChange(fixAllReadability(theme), 'fix-all')}>
              Fix all for me
            </button>
          )}
        </div>
        {issues.length === 0 ? (
          <p className="rounded bg-emerald-50 px-3 py-2 text-sm text-emerald-800">✓ Everything is easy to read.</p>
        ) : (
          <ul className="grid gap-2">
            {issues.map((issue) => (
              <li key={issue.id} className="rounded border border-amber-300 bg-amber-50 p-2 text-sm text-amber-950" data-issue={issue.id}>
                <p>{issue.message}</p>
                <div className="mt-1.5 flex gap-2">
                  <button className="rounded bg-amber-600 px-2.5 py-1 text-xs font-semibold text-white" onClick={() => onChange(issue.fix(theme), `fix:${issue.id}`)}>
                    Fix for me
                  </button>
                  <button className="rounded px-2 py-1 text-xs text-amber-900 underline" onClick={() => showGroup(issue.group)}>
                    Show the setting
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Every control, in groups */}
      <section aria-labelledby="controls-title" className="grid gap-2">
        <h2 id="controls-title" className="font-semibold">
          Change anything
        </h2>
        {themeGroups.map((g) => (
          <details
            key={g.id}
            ref={(el) => {
              if (el) groupRefs.current.set(g.id, el);
            }}
            open={open.has(g.id)}
            onToggle={(e) => {
              const isOpen = (e.target as HTMLDetailsElement).open;
              setOpen((s) => {
                if (s.has(g.id) === isOpen) return s;
                const n = new Set(s);
                if (isOpen) n.add(g.id);
                else n.delete(g.id);
                return n;
              });
            }}
            className="rounded-lg border border-slate-200"
            data-group={g.id}
          >
            <summary className="cursor-pointer px-3 py-2 text-sm font-semibold">
              {g.title}
              {g.advanced && <span className="ml-2 text-xs font-normal text-slate-500">advanced</span>}
              {issues.some((i) => i.group === g.id) && <span className="ml-2 rounded bg-amber-200 px-1.5 text-xs font-normal text-amber-900">check</span>}
            </summary>
            <div className="grid gap-3 border-t border-slate-100 px-3 py-3">
              <p className="text-xs text-slate-500">{g.description}</p>
              {g.fields.map((f) => (
                <div key={f.path} className="grid gap-1" data-path={f.path} data-kind={f.control.kind}>
                  <span className="text-xs font-medium text-slate-700" title={f.path}>
                    {f.label}
                  </span>
                  <FieldInput control={f.control} label={f.label} value={f.control.kind === 'color' ? resolveDecorColor(theme, String(getThemeValue(theme, f.path)), '#000000') : getThemeValue(theme, f.path)} onChange={(v) => onChange(setThemeValue(theme, f.path, v), `field:${f.path}`)} />
                  {f.help && <span className="text-xs text-slate-500">{f.help}</span>}
                </div>
              ))}
              {g.roomTypes && <RoomTypesEditor theme={theme} usedTypes={usedTypes} onChange={onChange} />}
              {g.decorPresets && <DecorPresetsEditor theme={theme} used={usedDecor} onChange={onChange} />}
            </div>
          </details>
        ))}
      </section>

      {/* Files */}
      <section aria-labelledby="theme-files-title" className="grid gap-2">
        <h2 id="theme-files-title" className="font-semibold">
          Theme file
        </h2>
        <p className="text-xs text-slate-500">The look is saved with this campus automatically, and goes to the phone app with the map.</p>
        {onSendToPhone && (
          <button className="rounded bg-indigo-600 px-3 py-2 text-sm font-semibold text-white" onClick={onSendToPhone}>
            Send to the phone app (this computer)
          </button>
        )}
        {sendStatus && (
          <p className="text-xs text-slate-600" role="status">
            {sendStatus}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <button className={btn} onClick={() => download(`${theme.name.replace(/[^A-Za-z0-9_-]+/g, '-').toLowerCase() || 'theme'}.theme.json`, theme)}>
            Export theme
          </button>
          <label className={`${btn} cursor-pointer`}>
            Import theme…
            <input type="file" accept="application/json,.json" hidden aria-label="Import theme" onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = ''; // the same file can be chosen again
                if (file) void importTheme(file);
              }}
            />
          </label>
          <button className={btn} onClick={() => onChange(defaultTheme, 'reset')}>
            Reset to default
          </button>
        </div>
        {fileError && (
          <p className="text-sm text-red-700" role="alert">
            {fileError}
          </p>
        )}
      </section>
    </div>
  );
}
