// ViewerThemesPanel.tsx — Design tab → "Themes for viewers": every look (the campus look, the built-in
// ones and this campus's own), with thumbnails; which ones visitors may pick on their phone, the default,
// "Follow phone's light/dark setting" with a light and a dark look, and "Keep campus brand". The
// high-contrast looks and Dark are always offered (accessibility). Only owners and publishers can change
// these (the database refuses others); any editor can copy a look into a custom one and edit it. Phones
// get the changes with the next Publish.
import { useMemo } from 'react';
import {
  ALWAYS_OFFERED,
  ALWAYS_OFFERED_REASON,
  CAMPUS_THEME,
  docCustomThemes,
  docViewerThemes,
  presetById,
  setDefaultTheme,
  setFollowPhone,
  setKeepBrand,
  setThemeOffered,
  themeCatalogue,
  themeOffered,
  themeThumbnailUrl,
  type StudioDoc,
  type Theme,
} from '@campus-nav/core';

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

export default function ViewerThemesPanel({ doc, campusTheme, onEdit, locked, editing, onEditLook, onDuplicate }: Props) {
  const s = docViewerThemes(doc);
  const custom = docCustomThemes(doc);
  const catalogue = useMemo(() => themeCatalogue(campusTheme, custom), [campusTheme, custom]);
  const offered = catalogue.filter((c) => themeOffered(s, c.id));
  const def = s?.default ?? CAMPUS_THEME;
  const pair = s?.followPhone;
  const alwaysNames = ALWAYS_OFFERED.map((id) => presetById(id)!.name).join(', ').replace(/, ([^,]*)$/, ' and $1');

  return (
    <section aria-labelledby="viewer-themes-title" className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3" data-testid="viewer-themes">
      <div>
        <h2 id="viewer-themes-title" className="font-semibold">
          Themes for viewers
        </h2>
        <p className="text-xs text-slate-500">Visitors pick one of the ticked looks in Display & accessibility on their phone. Changes reach phones with the next Publish.</p>
      </div>
      {locked && (
        <p className="rounded bg-slate-100 px-3 py-2 text-xs text-slate-700" role="note">
          {locked}
        </p>
      )}
      <p className="rounded bg-sky-50 px-3 py-2 text-xs text-sky-900" title={ALWAYS_OFFERED_REASON}>
        {alwaysNames} are always offered, for accessibility: people with low vision or light sensitivity need a high-contrast and a dark look.
      </p>

      <ul className="grid grid-cols-[minmax(0,1fr)] gap-1.5" aria-label="Looks">
        {catalogue.map((c) => {
          const on = themeOffered(s, c.id);
          const fixed = c.always || (on && (c.id === def || c.id === pair?.light || c.id === pair?.dark));
          const why = c.always ? ALWAYS_OFFERED_REASON : c.id === def ? 'The default look: choose another default first.' : 'Part of the light/dark pair: change the pair first.';
          return (
            <li key={c.id} className={`flex items-center gap-2 rounded-lg border p-1.5 ${editing === c.id ? 'border-indigo-500 bg-indigo-50' : 'border-slate-200'}`} data-viewer-theme={c.id}>
              <input
                type="checkbox"
                className="h-4 w-4 shrink-0"
                checked={on}
                disabled={!!locked || fixed}
                title={fixed ? why : on ? 'Offered to visitors' : 'Not offered'}
                aria-label={`Offer ${c.name} to visitors`}
                onChange={(e) => onEdit(setThemeOffered(doc, c.id, e.target.checked))}
              />
              <img src={themeThumbnailUrl(c.theme)} alt="" width={64} height={48} className="shrink-0 rounded border border-slate-200" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">
                  {c.name}
                  {c.id === def && <span className="ml-1.5 rounded bg-indigo-100 px-1 text-[10px] font-semibold uppercase text-indigo-800">default</span>}
                  {c.always && <span className="ml-1.5 rounded bg-sky-100 px-1 text-[10px] font-semibold uppercase text-sky-800">always</span>}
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

      <label className="grid gap-1 text-sm">
        <span className="font-medium">Default look</span>
        <select className={select} value={def} disabled={!!locked} onChange={(e) => onEdit(setDefaultTheme(doc, e.target.value))} aria-label="Default look" data-testid="default-theme">
          {catalogue.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <span className="text-xs text-slate-500">What phones show until the visitor picks a look.</span>
      </label>

      <div className="grid gap-1.5 text-sm">
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={!!pair}
            disabled={!!locked}
            onChange={(e) => onEdit(setFollowPhone(doc, e.target.checked ? { light: offered.find((c) => !c.dark && !c.always)?.id ?? 'light', dark: offered.find((c) => c.dark && !c.always)?.id ?? 'dark' } : null))}
            aria-label="Follow phone's light/dark setting"
          />
          <span className="font-medium">Follow phone’s light/dark setting</span>
        </label>
        <span className="text-xs text-slate-500">Visitors who haven’t picked a look get the light or the dark one to match their phone, and can choose “Automatic”.</span>
        {pair && (
          <div className="grid grid-cols-2 gap-2">
            {(['light', 'dark'] as const).map((side) => (
              <label key={side} className="grid gap-0.5 text-xs">
                <span>{side === 'light' ? 'Light look' : 'Dark look'}</span>
                <select className={select} value={pair[side]} disabled={!!locked} onChange={(e) => onEdit(setFollowPhone(doc, { ...pair, [side]: e.target.value }))} aria-label={side === 'light' ? 'Light look' : 'Dark look'}>
                  {catalogue
                    .filter((c) => c.dark === (side === 'dark'))
                    .map((c) => (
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
          <span className="block text-xs text-slate-500">Every look keeps the campus accent colour and typeface (made readable where needed). The high-contrast looks stay as they are.</span>
        </span>
      </label>
      <p className="text-xs text-slate-500" data-testid="offered-count">
        Phones offer {offered.length} looks.
      </p>
    </section>
  );
}
