// ViewerThemesPanel.tsx — Design tab → "Viewer display options": whether phones show Display &
// accessibility at all, whether visitors may choose a theme, every look (the campus look, the built-in ones
// and this campus's own) with thumbnails and a tick box each (none is compulsory; a gentle note when no
// high-contrast look is ticked), the default (one of the ticked looks), "Follow phone's light/dark setting"
// with a ticked light and dark look, which other options show (text size, reduce motion, high contrast) and
// "Keep campus brand". Only owners and publishers can change these (the database refuses others); any editor
// can copy a look into a custom one and edit it. Phones get the changes with the next Publish.
import { useMemo } from 'react';
import {
  ALL_DISPLAY_OPTIONS,
  CAMPUS_THEME,
  docCustomThemes,
  docViewerThemes,
  isLastOfferedTheme,
  NO_HIGH_CONTRAST_NOTE,
  noHighContrastOffered,
  setDefaultTheme,
  setDisplayOption,
  setFollowPhone,
  setKeepBrand,
  setShowDisplaySettings,
  setThemeChoice,
  setThemeOffered,
  themeCatalogue,
  themeOffered,
  themeThumbnailUrl,
  type DisplayOptions,
  type StudioDoc,
  type Theme,
} from '@campus-nav/core';
import type { ReactNode } from 'react';

interface Props {
  doc: StudioDoc;
  campusTheme: Theme;
  onEdit: (d: StudioDoc) => void;
  /** Why this person can't change what visitors may pick (not an owner or publisher), or null. */
  locked: string | null;
  editing: string; // the look the controls below change ("campus" or a custom id)
  onEditLook: (id: string) => void;
  onDuplicate: (id: string) => void;
}

const select = 'rounded border border-slate-300 bg-white px-1.5 py-1 text-sm disabled:opacity-50';
const small = 'rounded border border-slate-300 px-2 py-0.5 text-xs hover:bg-slate-50 disabled:opacity-40';

/** A labelled on/off switch with a short explanation. */
function Switch({ label, hint, on, disabled, onChange, testId }: { label: string; hint: ReactNode; on: boolean; disabled?: boolean; onChange: (on: boolean) => void; testId: string }) {
  return (
    <label className={`flex items-start gap-2 text-sm ${disabled ? 'opacity-50' : ''}`}>
      <input type="checkbox" role="switch" className="mt-1 h-4 w-4 shrink-0" checked={on} disabled={disabled} onChange={(e) => onChange(e.target.checked)} aria-label={label} data-testid={testId} />
      <span className="min-w-0">
        <span className="font-medium">{label}</span>
        <span className="block text-xs text-slate-500">{hint}</span>
      </span>
    </label>
  );
}

const OPTIONS: Array<{ id: keyof DisplayOptions; label: string; hint: string }> = [
  { id: 'largeText', label: 'Text size', hint: 'Normal, Large or Largest. Phones still follow their own text size.' },
  { id: 'reduceMotion', label: 'Reduce motion', hint: 'No fly-overs or moving dashes. Phones set to reduce motion always get it.' },
  { id: 'highContrast', label: 'High contrast switch', hint: 'Turns any look into its high-contrast version.' },
];

export default function ViewerThemesPanel({ doc, campusTheme, onEdit, locked, editing, onEditLook, onDuplicate }: Props) {
  const s = docViewerThemes(doc);
  const custom = docCustomThemes(doc);
  const catalogue = useMemo(() => themeCatalogue(campusTheme, custom), [campusTheme, custom]);
  const offered = catalogue.filter((c) => themeOffered(s, c.id));
  const def = s?.default ?? CAMPUS_THEME;
  const pair = s?.followPhone;
  const shown = s?.showSettings !== false;
  const choice = s?.themeChoice !== false;
  const options = { ...ALL_DISPLAY_OPTIONS, ...s?.options };
  const pairChoices = (dark: boolean) => {
    const same = offered.filter((c) => c.dark === dark);
    return same.length ? same : offered;
  };

  return (
    <section aria-labelledby="viewer-themes-title" className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3" data-testid="viewer-themes">
      <div>
        <h2 id="viewer-themes-title" className="font-semibold">
          Viewer display options
        </h2>
        <p className="text-xs text-slate-500">What visitors may change in Display & accessibility on their phone. Changes reach phones with the next Publish.</p>
      </div>
      {locked && (
        <p className="rounded bg-slate-100 px-3 py-2 text-xs text-slate-700" role="note">
          {locked}
        </p>
      )}
      <Switch
        label="Show Display & accessibility settings to viewers"
        hint={shown ? 'Phones have a Display & accessibility screen.' : 'Hidden: phones show the default look (or the light/dark pair) and still follow their own dark mode, text size, contrast and motion settings.'}
        on={shown}
        disabled={!!locked}
        onChange={(on) => onEdit(setShowDisplaySettings(doc, on))}
        testId="show-display-settings"
      />
      <div className={`grid gap-2 border-l-2 border-slate-200 pl-3 ${shown ? '' : 'opacity-60'}`}>
        <Switch
          label="Let viewers choose a theme"
          hint={offered.length > 1 ? 'A grid of the ticked looks below.' : 'Tick at least two looks below for a choice.'}
          on={choice}
          disabled={!!locked || !shown}
          onChange={(on) => onEdit(setThemeChoice(doc, on))}
          testId="theme-choice"
        />
        {OPTIONS.map((o) => (
          <Switch key={o.id} label={o.label} hint={o.hint} on={options[o.id]} disabled={!!locked || !shown} onChange={(on) => onEdit(setDisplayOption(doc, o.id, on))} testId={`option-${o.id}`} />
        ))}
      </div>
      <h3 className="text-sm font-semibold">Looks</h3>

      <ul className="grid grid-cols-[minmax(0,1fr)] gap-1.5" aria-label="Looks">
        {catalogue.map((c) => {
          const on = themeOffered(s, c.id);
          const last = on && isLastOfferedTheme(s, c.id);
          const what = c.id === def ? ' (the default: another ticked look becomes the default)' : c.id === pair?.light || c.id === pair?.dark ? ' (part of the light/dark pair: unticking turns the pair off)' : '';
          return (
            <li key={c.id} className={`flex items-center gap-2 rounded-lg border p-1.5 ${editing === c.id ? 'border-indigo-500 bg-indigo-50' : 'border-slate-200'}`} data-viewer-theme={c.id}>
              <input
                type="checkbox"
                className="h-4 w-4 shrink-0"
                checked={on}
                disabled={!!locked || last}
                title={last ? 'Phones need at least one look.' : on ? `Offered to visitors${what}` : 'Not offered'}
                aria-label={`Offer ${c.name} to visitors`}
                onChange={(e) => onEdit(setThemeOffered(doc, c.id, e.target.checked))}
              />
              <img src={themeThumbnailUrl(c.theme)} alt="" width={64} height={48} className="shrink-0 rounded border border-slate-200" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">
                  {c.name}
                  {c.id === def && <span className="ml-1.5 rounded bg-indigo-100 px-1 text-[10px] font-semibold uppercase text-indigo-800">default</span>}
                  {c.custom && <span className="ml-1.5 rounded bg-amber-100 px-1 text-[10px] font-semibold uppercase text-amber-900">custom</span>}
                </span>
                <span className="block truncate text-xs text-slate-500" title={c.description}>
                  {c.description}
                </span>
              </span>
              {(c.custom || c.id === CAMPUS_THEME) && editing !== c.id && (
                <button className={small} onClick={() => onEditLook(c.id)} aria-label={`Edit ${c.name}`}>
                  Edit
                </button>
              )}
              <button className={small} onClick={() => onDuplicate(c.id)} aria-label={`Duplicate ${c.name}`} title="Copy into a custom look you can change">
                Duplicate
              </button>
            </li>
          );
        })}
      </ul>
      {noHighContrastOffered(s) && (
        <p className="rounded bg-amber-50 px-3 py-2 text-xs text-amber-900" role="note" data-testid="no-high-contrast-note">
          No high-contrast look is ticked. {NO_HIGH_CONTRAST_NOTE}
        </p>
      )}

      <label className="grid gap-1 text-sm">
        <span className="font-medium">Default look</span>
        <select className={select} value={def} disabled={!!locked} onChange={(e) => onEdit(setDefaultTheme(doc, e.target.value))} aria-label="Default look" data-testid="default-theme">
          {offered.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <span className="text-xs text-slate-500">One of the ticked looks: what phones show until the visitor picks one.</span>
      </label>

      <div className="grid gap-1.5 text-sm">
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={!!pair}
            disabled={!!locked}
            onChange={(e) => onEdit(setFollowPhone(doc, e.target.checked ? { light: offered.find((c) => !c.dark)?.id ?? 'light', dark: offered.find((c) => c.dark)?.id ?? 'dark' } : null))}
            aria-label="Follow phone's light/dark setting"
          />
          <span className="font-medium">Follow phone’s light/dark setting</span>
        </label>
        <span className="text-xs text-slate-500">Visitors who haven’t picked a look get the light or the dark one to match their phone, and can choose “Automatic”. Both are ticked looks.</span>
        {pair && (
          <div className="grid grid-cols-2 gap-2">
            {(['light', 'dark'] as const).map((side) => (
              <label key={side} className="grid gap-0.5 text-xs">
                <span>{side === 'light' ? 'Light look' : 'Dark look'}</span>
                <select className={select} value={pair[side]} disabled={!!locked} onChange={(e) => onEdit(setFollowPhone(doc, { ...pair, [side]: e.target.value }))} aria-label={side === 'light' ? 'Light look' : 'Dark look'}>
                  {pairChoices(side === 'dark').map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
        )}
      </div>

      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" checked={!!s?.keepBrand} disabled={!!locked} onChange={(e) => onEdit(setKeepBrand(doc, e.target.checked))} aria-label="Keep campus brand on all themes" />
        <span>
          <span className="font-medium">Keep campus brand on all themes</span>
          <span className="block text-xs text-slate-500">Every look keeps the campus accent colour (made readable where needed) and typeface. The high-contrast looks stay as they are.</span>
        </span>
      </label>
      <p className="text-xs text-slate-500" data-testid="offered-count">
        {!shown ? 'Phones show no Display & accessibility settings.' : choice && offered.length > 1 ? `Phones offer ${offered.length} looks.` : 'Phones show no theme picker.'}
      </p>
    </section>
  );
}
