// DecorPanel.tsx — decoration blocks and the measuring grid: the Decor tool's options, the settings of
// the selected block, and the grid bar on the map. Colours come from the campus theme first.
import { useEffect, useState } from 'react';
import {
  decorLook,
  decorPalette,
  deleteDecor,
  gridOf,
  gridReady,
  GRID_SPACINGS_M,
  iconChoices,
  rectSize,
  reorderDecor,
  resizeRect,
  resolveDecorColor,
  setDecorPreset,
  setGrid,
  tidyRotation,
  updateDecor,
  defaultTheme,
  type Decor,
  type Grid,
  type StudioDoc,
  type Theme,
} from '@campus-nav/core';
import type { DecorKind } from '../map/StudioMap';
import { ColorControl, NumberControl } from '../design/Controls';

const btn = 'rounded border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-50 disabled:opacity-40';
const field = 'mt-1 w-full rounded border border-slate-300 px-2 py-1.5 text-sm';

const KINDS: Array<{ id: DecorKind; label: string; icon: string }> = [
  { id: 'rect', label: 'Rectangle', icon: '▭' },
  { id: 'circle', label: 'Circle', icon: '◯' },
  { id: 'polygon', label: 'Free shape', icon: '⬠' },
  { id: 'line', label: 'Line', icon: '╱' },
];

const presetList = (theme: Theme) => Object.entries(theme.decor.presets).map(([id, p]) => ({ id, ...p }));

/** Under the tool buttons while the Decor tool is on: which shape, and which preset it starts from. */
export function DecorToolOptions({ theme, kind, onKind, preset, onPreset }: { theme: Theme; kind: DecorKind; onKind: (k: DecorKind) => void; preset: string; onPreset: (p: string) => void }) {
  return (
    <div className="col-span-full mt-2 grid max-w-32 gap-2 border-t border-slate-200 pt-2">
      <div className="grid grid-cols-4 gap-1" role="group" aria-label="Shape">
        {KINDS.map((k) => (
          <button key={k.id} aria-pressed={kind === k.id} aria-label={k.label} title={k.label} onClick={() => onKind(k.id)} className={`rounded py-1 text-base leading-none ${kind === k.id ? 'bg-slate-800 text-white' : 'bg-slate-100 hover:bg-slate-200'}`}>
            {k.icon}
          </button>
        ))}
      </div>
      <div className="grid gap-0.5" role="group" aria-label="Decoration preset">
        {presetList(theme).map((p) => (
          <button key={p.id} aria-pressed={preset === p.id} onClick={() => onPreset(p.id)} className={`flex items-center gap-2 rounded px-1.5 py-1 text-left text-xs ${preset === p.id ? 'bg-indigo-50 font-semibold ring-1 ring-indigo-400' : 'hover:bg-slate-100'}`}>
            <span className="h-4 w-4 shrink-0 rounded-sm border" style={{ background: p.fill, opacity: p.opacity, borderColor: p.outline }} aria-hidden />
            <span className="min-w-0 truncate">{p.name}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** Theme colours as swatches, then any other colour. Picking a swatch keeps following the theme. */
export function ColorPick({ theme, label, value, shown, onChange }: { theme: Theme; label: string; value: string | undefined; shown: string; onChange: (v: string | undefined) => void }) {
  return (
    <fieldset className="grid gap-1.5">
      <legend className="flex w-full items-center text-sm font-medium">
        {label}
        {value !== undefined && (
          <button type="button" className="ml-auto text-xs font-normal text-indigo-700 underline" onClick={() => onChange(undefined)}>
            Use the preset’s
          </button>
        )}
      </legend>
      <div className="flex flex-wrap gap-1" role="group" aria-label={`${label}: theme colours`}>
        {decorPalette(theme).map((c) => (
          <button key={c.value} type="button" title={c.name} aria-label={`${label}: ${c.name}`} aria-pressed={value === c.value} onClick={() => onChange(c.value)} className={`h-6 w-6 rounded border border-slate-300 ${value === c.value ? 'ring-2 ring-indigo-600 ring-offset-1' : ''}`} style={{ background: c.color }} />
        ))}
      </div>
      <ColorControl label={`${label}: custom`} value={shown} onChange={onChange} />
    </fieldset>
  );
}

/** A length in meters, applied as it is typed. */
function Meters({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  const shown = String(Math.round(value * 100) / 100);
  const [text, setText] = useState(shown);
  const [typing, setTyping] = useState(false);
  useEffect(() => {
    if (!typing) setText(shown);
  }, [shown, typing]);
  return (
    <label className="text-xs font-medium text-slate-600">
      {label}
      <input
        inputMode="decimal"
        className={field}
        value={text}
        onFocus={() => setTyping(true)}
        onBlur={() => setTyping(false)}
        onChange={(e) => {
          setText(e.target.value);
          const n = Number(e.target.value.replace(',', '.'));
          if (e.target.value.trim() && Number.isFinite(n) && n > 0) onChange(n);
        }}
      />
    </label>
  );
}

/** Settings of the selected block. Every change shows straight away; quick changes are one undo step. */
export function DecorForm({ doc, decor, onEdit, onCopy, onDeleted }: { doc: StudioDoc; decor: Decor; onEdit: (d: StudioDoc, mergeKey?: string) => void; onCopy: () => void; onDeleted: () => void }) {
  const theme = doc.theme ?? defaultTheme;
  const look = decorLook(theme, decor);
  const [label, setLabel] = useState(decor.label ?? '');
  useEffect(() => setLabel((l) => (l.trim() === (decor.label ?? '') ? l : (decor.label ?? ''))), [decor.label]); // undo / redo
  const set = (patch: Partial<Omit<Decor, 'id'>>) => onEdit(updateDecor(doc, decor.id, patch), `decor:${decor.id}:${Object.keys(patch).join()}`);
  const { shape } = decor;
  const preset = theme.decor.presets[decor.preset];
  return (
    <div className="grid gap-4" data-testid="decor-form">
      <div>
        <h2 className="font-semibold">Decoration</h2>
        <p className="text-xs text-slate-500">ID {decor.id} · only for looks: it never changes rooms or routes.</p>
      </div>
      <label className="text-sm font-medium">
        Preset
        <select className={field} value={decor.preset} onChange={(e) => onEdit(setDecorPreset(doc, decor.id, e.target.value))}>
          {presetList(theme).map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
          {!preset && <option value={decor.preset}>{decor.preset} (not in the Design tab)</option>}
        </select>
      </label>

      <div className="grid grid-cols-2 gap-2">
        {shape.kind === 'rect' && (
          <>
            <Meters label="Width (m)" value={rectSize(shape.points).width} onChange={(w) => set({ shape: { ...shape, points: resizeRect(shape.points, w, rectSize(shape.points).depth) } })} />
            <Meters label="Depth (m)" value={rectSize(shape.points).depth} onChange={(d) => set({ shape: { ...shape, points: resizeRect(shape.points, rectSize(shape.points).width, d) } })} />
          </>
        )}
        {shape.kind === 'circle' && <Meters label="Across (m)" value={shape.radiusM * 2} onChange={(d) => set({ shape: { ...shape, radiusM: d / 2 } })} />}
        {shape.kind === 'line' && <Meters label="Line width (m)" value={shape.widthM} onChange={(widthM) => set({ shape: { ...shape, widthM } })} />}
      </div>

      <div className="grid grid-cols-[1fr_auto] gap-2">
        <label className="text-sm font-medium">
          Label <span className="font-normal text-slate-500">(optional)</span>
          <input
            className={field}
            value={label}
            placeholder="e.g. Main lawn"
            onChange={(e) => {
              setLabel(e.target.value);
              set({ label: e.target.value.trim() || undefined });
            }}
          />
        </label>
        <label className="text-sm font-medium">
          Icon
          <select className={field} value={look.icon} onChange={(e) => set({ icon: e.target.value })}>
            {[...new Set([look.icon, ...iconChoices])].map((icon) => (
              <option key={icon || 'none'} value={icon}>
                {icon || 'None'}
              </option>
            ))}
          </select>
        </label>
      </div>

      <ColorPick theme={theme} label="Colour" value={decor.fill} shown={resolveDecorColor(theme, decor.fill, look.fill)} onChange={(fill) => set({ fill })} />
      <div className="grid gap-1 text-sm font-medium">
        Opacity
        <NumberControl label="Opacity" value={look.opacity} min={0} max={1} step={0.05} onChange={(v) => set({ opacity: Math.min(1, v) })} />
      </div>
      <ColorPick theme={theme} label="Border" value={decor.outline} shown={resolveDecorColor(theme, decor.outline, look.outline)} onChange={(outline) => set({ outline })} />
      <div className="grid gap-1 text-sm font-medium">
        Border width
        <NumberControl label="Border width" value={look.outlineWidthPx} min={0} max={8} step={0.5} unit="px" onChange={(v) => set({ outlineWidthPx: v })} />
      </div>
      <div className="grid gap-1 text-sm font-medium">
        Height in 3D
        <NumberControl label="Height in 3D" value={look.heightM} min={0} max={6} step={0.1} unit="m" onChange={(v) => set({ heightM: v })} />
      </div>

      <fieldset className="grid gap-1.5 text-sm">
        <legend className="mb-1 font-medium">Drawn</legend>
        <div className="flex gap-4">
          {(['under', 'over'] as const).map((layer) => (
            <label key={layer} className="flex items-center gap-1.5">
              <input type="radio" name="decor-layer" checked={decor.layer === layer} onChange={() => set({ layer })} />
              {layer === 'under' ? 'Under rooms' : 'Over rooms'}
            </label>
          ))}
        </div>
        <div className="flex gap-2">
          <button type="button" className={btn} onClick={() => onEdit(reorderDecor(doc, decor.id, 'front'))}>
            Bring to front
          </button>
          <button type="button" className={btn} onClick={() => onEdit(reorderDecor(doc, decor.id, 'back'))}>
            Send to back
          </button>
        </div>
      </fieldset>

      <div className="grid gap-2 text-sm">
        <label className="flex items-start gap-2">
          <input type="checkbox" className="mt-1" checked={decor.searchable} onChange={(e) => set({ searchable: e.target.checked })} />
          <span>
            Show in search
            <span className="block text-xs text-slate-500">{decor.searchable && !decor.label ? 'Give it a label, so people can find it.' : 'People can look it up and are guided to the nearest path point.'}</span>
          </span>
        </label>
        <label className="flex items-start gap-2">
          <input type="checkbox" className="mt-1" checked={decor.solid} onChange={(e) => set({ solid: e.target.checked })} />
          <span>
            Solid
            <span className="block text-xs text-slate-500">Can’t be walked through: Check warns about paths crossing it, and it hides AR arrows behind it.</span>
          </span>
        </label>
      </div>

      <div className="flex gap-2">
        <button type="button" className={btn} onClick={onCopy} title="Ctrl+C, then Ctrl+V to paste">
          Copy
        </button>
        <button
          type="button"
          className={`${btn} text-red-700`}
          onClick={() => {
            onEdit(deleteDecor(doc, decor.id));
            onDeleted();
          }}
        >
          Delete block
        </button>
      </div>
    </div>
  );
}

/** The measuring grid's switches, on the map. Saved with the floor. */
export function GridBar({ doc, onEdit, aligning, onAlign }: { doc: StudioDoc; onEdit: (d: StudioDoc, mergeKey?: string) => void; aligning: boolean; onAlign: () => void }) {
  const g = gridOf(doc);
  const ready = gridReady(doc);
  const set = (patch: Partial<Grid>, key?: string) => onEdit(setGrid(doc, patch), key);
  const [angle, setAngle] = useState(String(g.rotationDeg));
  useEffect(() => setAngle((a) => (Number(a) === g.rotationDeg ? a : String(g.rotationDeg))), [g.rotationDeg]);
  return (
    <div className="absolute right-3 top-3 z-[1000] flex items-center gap-3 rounded-lg bg-white/95 px-3 py-1.5 text-sm shadow" role="group" aria-label="Grid">
      {!ready && <span className="text-xs text-slate-500">Grid: calibrate the plan first</span>}
      {ready && (
        <>
          <label className="flex items-center gap-1.5" title="Show or hide the grid (G)">
            <input type="checkbox" checked={g.visible} onChange={(e) => set({ visible: e.target.checked })} />
            Grid
          </label>
          <select aria-label="Grid spacing" className="rounded border border-slate-300 px-1 py-0.5" value={g.spacingM} onChange={(e) => set({ spacingM: Number(e.target.value) as Grid['spacingM'] })}>
            {GRID_SPACINGS_M.map((m) => (
              <option key={m} value={m}>
                {m} m
              </option>
            ))}
          </select>
          <label className="flex items-center gap-1.5" title="Clicks land on the grid. Existing corners and walls still come first. Hold Alt to place something exactly where you click.">
            <input type="checkbox" checked={g.snap} onChange={(e) => set({ snap: e.target.checked })} />
            Snap to grid
          </label>
          <label className="flex items-center gap-1" title="Turn the grid (degrees clockwise)">
            Turn
            <input
              aria-label="Grid rotation"
              type="number"
              step={0.5}
              className="w-16 rounded border border-slate-300 px-1 py-0.5 text-right"
              value={angle}
              onChange={(e) => {
                setAngle(e.target.value);
                if (e.target.value.trim() && Number.isFinite(Number(e.target.value))) set({ rotationDeg: Number(e.target.value) }, 'grid:turn');
              }}
              onBlur={() => g.rotationDeg !== tidyRotation(g.rotationDeg) && set({ rotationDeg: tidyRotation(g.rotationDeg) }, 'grid:turn')}
            />
            °
          </label>
          <button type="button" aria-pressed={aligning} onClick={onAlign} className={`rounded border px-2 py-0.5 ${aligning ? 'border-indigo-600 bg-indigo-600 text-white' : 'border-slate-300 hover:bg-slate-50'}`} title="Click two points along a wall; the grid turns to match">
            Match plan
          </button>
        </>
      )}
    </div>
  );
}
