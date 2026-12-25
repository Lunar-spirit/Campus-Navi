// InterfacePanel.tsx — Design tab → "Interface": exactly what viewers see. Layouts to offer and the default,
// the lobby Kiosk, effects, density, which optional elements show, icons or labels, instruction size, sheet height, fading, and what
// visitors may change themselves. Only owners and publishers (the database refuses others). The phone preview
// follows every change at once; phones get them with the next Publish.
import { useEffect } from 'react';
import {
  DENSITIES,
  docViewerInterface,
  EFFECTS,
  FULL_EFFECTS,
  INTERFACE_ELEMENTS,
  LAYOUT_IDS,
  isPhoneLayout,
  kioskOffered,
  LAYOUTS,
  MINIMAL_EFFECTS,
  offeredLayouts,
  sameEffects,
  setDefaultLayout,
  setEffect,
  setEffects,
  setElementShown,
  setLayoutOffered,
  setViewerInterface,
  type StudioDoc,
} from '@campus-nav/core';
import KioskLink from './KioskLink';
import { setPreviewLayout, usePreviewLayout } from './previewChannel';
import Switch from './Switch';

interface Props {
  doc: StudioDoc;
  onEdit: (d: StudioDoc) => void;
  locked: string | null; // why this person can't change it, or null
  settingsHidden: boolean; // Display & accessibility is hidden, so visitors can't choose anything
}

/** A short row of choices. */
function Choice<T extends string>({ label, value, options, disabled, onChange }: { label: string; value: T; options: Record<T, string>; disabled: boolean; onChange: (v: T) => void }) {
  return (
    <div className="flex items-center justify-between gap-3 text-sm">
      <span className="font-medium">{label}</span>
      <div className="flex rounded-lg bg-slate-100 p-0.5" role="radiogroup" aria-label={label}>
        {(Object.keys(options) as T[]).map((id) => (
          <button key={id} type="button" role="radio" aria-checked={value === id} disabled={disabled} className={`rounded-md px-2.5 py-1 text-xs font-medium disabled:opacity-50 ${value === id ? 'bg-white shadow-sm' : 'text-slate-600'}`} onClick={() => onChange(id)}>
            {options[id]}
          </button>
        ))}
      </div>
    </div>
  );
}

export default function InterfacePanel({ doc, onEdit, locked, settingsHidden }: Props) {
  const s = docViewerInterface(doc);
  const off = !!locked;
  const offered = offeredLayouts(s);
  const previewed = usePreviewLayout();
  useEffect(() => () => setPreviewLayout(null), []);
  const set = (change: Parameters<typeof setViewerInterface>[1]) => onEdit(setViewerInterface(doc, change));
  const heading = 'text-sm font-semibold';
  return (
    <section aria-label="Interface" className="grid gap-4" data-testid="interface-panel">
      <p className="text-xs text-slate-500">What viewers see. The phone preview follows along; phones get it with the next Publish.</p>
      {locked && (
        <p className="rounded bg-slate-100 px-3 py-2 text-xs text-slate-700" role="note">
          {locked}
        </p>
      )}
      <div className="grid gap-2">
        <h3 className={heading}>Layouts</h3>
        {LAYOUT_IDS.map((id) => (
          <div key={id} className="flex items-start gap-2 rounded-lg border border-slate-200 p-2 text-sm" data-layout={id}>
            <input type="checkbox" className="mt-1 h-4 w-4" checked={s.layouts.includes(id)} disabled={off || (offered.length === 1 && offered[0] === id)} aria-label={`Offer ${LAYOUTS[id].name}`} onChange={(e) => onEdit(setLayoutOffered(doc, id, e.target.checked))} />
            <span className="min-w-0 flex-1">
              <span className="font-medium">{LAYOUTS[id].name}</span>
              <span className="block text-xs text-slate-500">{LAYOUTS[id].description}</span>
            </span>
            <button type="button" className={`rounded border px-2 py-0.5 text-xs ${previewed === id ? 'border-indigo-600 bg-indigo-50 text-indigo-700' : 'border-slate-300 hover:bg-slate-50'}`} aria-pressed={previewed === id} aria-label={`Preview ${LAYOUTS[id].name}`} onClick={() => setPreviewLayout(previewed === id ? null : id)}>
              Preview
            </button>
            {isPhoneLayout(id) && <label className="flex items-center gap-1 text-xs">
              <input type="radio" name="default-layout" checked={s.defaultLayout === id} disabled={off} onChange={() => onEdit(setDefaultLayout(doc, id))} aria-label={`${LAYOUTS[id].name} is the default`} />
              Default
            </label>}
          </div>
        ))}
        <Switch label="Let viewers choose a layout" hint={offered.length < 2 ? 'Tick two phone layouts for a choice.' : 'In Display & accessibility on the phone.'} on={s.layoutChoice} disabled={off || settingsHidden} onChange={(on) => set({ layoutChoice: on })} testId="layout-choice" />
        <Switch label="Let viewers change density and text size" on={s.viewerChoices} disabled={off || settingsHidden} onChange={(on) => set({ viewerChoices: on })} testId="viewer-choices" />
        {kioskOffered(s) && (
          <KioskLink doc={doc}>
            <label className="flex items-center gap-2 text-sm">
              Starts over after
              <input type="range" min={20} max={600} step={10} value={s.kioskResetS} disabled={off} onChange={(e) => set({ kioskResetS: Number(e.target.value) })} className="flex-1" aria-label="Kiosk starts over after, in seconds" />
              <span className="w-12 text-right tabular-nums">{s.kioskResetS} s</span>
            </label>
          </KioskLink>
        )}
        {settingsHidden && <p className="text-xs text-slate-500">Display & accessibility is hidden from viewers (Viewer display options), so there is nothing for them to choose.</p>}
      </div>
      <div className="grid gap-3" data-testid="effects">
        <h3 className={heading}>Effects</h3>
        <div className="flex gap-2">
          {([['Minimal effects', MINIMAL_EFFECTS], ['Full effects', FULL_EFFECTS]] as const).map(([label, set]) => (
            <button key={label} type="button" disabled={off} aria-pressed={sameEffects(s.effects, set)} className={`flex-1 rounded border px-2 py-1.5 text-sm font-medium disabled:opacity-50 ${sameEffects(s.effects, set) ? 'border-indigo-600 bg-indigo-50 text-indigo-700' : 'border-slate-300 hover:bg-slate-50'}`} onClick={() => onEdit(setEffects(doc, set))}>
              {label}
            </button>
          ))}
        </div>
        <p className="text-xs text-slate-500">Phones set to reduce motion get a simple fade or nothing. “Full effects” leaves sounds off.</p>
        {[...new Set(EFFECTS.map((e) => e.group))].map((group) => (
          <fieldset key={group} className="grid gap-2">
            <legend className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">{group}</legend>
            {EFFECTS.filter((e) => e.group === group).map((e) => (
              <Switch key={e.id} label={e.label} hint={e.hint} on={s.effects[e.id]} disabled={off} onChange={(on) => onEdit(setEffect(doc, e.id, on))} testId={`effect-${e.id}`} />
            ))}
          </fieldset>
        ))}
      </div>
      <div className="grid gap-2">
        <h3 className={heading}>Style</h3>
        <Choice label="Density" value={s.density} options={DENSITIES} disabled={off} onChange={(density) => set({ density })} />
        <Choice label="Buttons" value={s.buttons} options={{ icons: 'Icons only', labels: 'Icons with labels' }} disabled={off} onChange={(buttons) => set({ buttons })} />
        <Choice label="Instruction text" value={s.instructionText} options={{ normal: 'Normal', large: 'Large' }} disabled={off} onChange={(instructionText) => set({ instructionText })} />
        <Choice label="Bottom sheet starts" value={s.sheetStart} options={{ small: 'Small', medium: 'Medium' }} disabled={off} onChange={(sheetStart) => set({ sheetStart })} />
      </div>
      <div className="grid gap-2">
        <h3 className={heading}>Show on phones</h3>
        {INTERFACE_ELEMENTS.map((e) => (
          <Switch key={e.id} label={e.label} hint={e.hint} on={s.show[e.id]} disabled={off} onChange={(on) => onEdit(setElementShown(doc, e.id, on))} testId={`show-${e.id}`} />
        ))}
      </div>
      <div className="grid gap-2">
        <h3 className={heading}>While walking</h3>
        <Switch label="Map buttons fade back" hint="A touch brings them back. Never with high contrast." on={s.fadeControls} disabled={off} onChange={(fadeControls) => set({ fadeControls })} testId="fade-controls" />
        <label className={`flex items-center gap-2 text-sm ${s.fadeControls ? '' : 'opacity-50'}`}>
          After
          <input type="range" min={1} max={15} step={1} value={s.fadeDelayS} disabled={off || !s.fadeControls} onChange={(e) => set({ fadeDelayS: Number(e.target.value) })} className="flex-1" aria-label="Fade after, in seconds" />
          <span className="w-10 text-right tabular-nums">{s.fadeDelayS} s</span>
        </label>
      </div>
    </section>
  );
}
