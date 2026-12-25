// DisplaySettings.tsx — "Display & accessibility": the look (a grid of the looks this campus offers, with
// thumbnails), high contrast, text size, reduced motion and voice guidance, kept on this phone. The campus
// decides (Studio → Design → Viewer display options, Interface) whether the looks, layouts, density, high contrast,
// text size and reduce motion show; voice guidance and "Tilt-down mini map" always do.
import { useRef, useSyncExternalStore, type ReactNode } from 'react';
import type { Density, LayoutId } from '@campus-nav/core';
import { AUTO_THEME, DENSITIES, followPhonePair, LAYOUTS, offeredLayouts, offeredThemes, themeThumbnailUrl, viewerLook } from '@campus-nav/core';
import { getDisplay, setDisplay, subscribeDisplay, type TextSize } from '../data/display';
import { theme as campusTheme } from '../data/floor';
import { campusSettings, chooseTheme, getDisplayRules, getPickedTheme, subscribeViewerTheme } from '../data/viewerTheme';
import type { VoiceChoice } from '../hooks/useVoices';
import { campusInterface, chooseDensity, chooseLayout, useInterface } from '../data/viewerInterface';
import { CheckIcon } from '../screens/icons';
import Dialog from './Dialog';

interface Props {
  onClose: () => void;
  voices: VoiceChoice[] | null; // null: this phone can't speak
  phoneReducesMotion: boolean;
}

const SIZES: Array<{ id: TextSize; label: string }> = [
  { id: 'normal', label: 'Normal' },
  { id: 'large', label: 'Large' },
  { id: 'largest', label: 'Largest' },
];

export default function DisplaySettings({ onClose, voices, phoneReducesMotion }: Props) {
  const d = useSyncExternalStore(subscribeDisplay, getDisplay);
  const picked = useSyncExternalStore(subscribeViewerTheme, getPickedTheme);
  const rules = useSyncExternalStore(subscribeViewerTheme, getDisplayRules);
  const settings = campusSettings();
  const look = useInterface();
  const offered = settings && rules.themePicker ? offeredThemes(settings, campusTheme) : []; // none: an older map, theme choice off or one look
  const pair = offered.length ? followPhonePair(settings) : undefined;
  const checkedId = picked.auto ? AUTO_THEME : picked.id;
  const lookUrl = (id: string) => themeThumbnailUrl(viewerLook(id, campusTheme, settings));
  const first = useRef<HTMLButtonElement>(null);
  const choice = (active: boolean) =>
    `min-h-11 flex-1 rounded-full border px-3 text-sm font-semibold ${active ? 'border-[var(--ui-primary)] bg-[var(--ui-primary-soft)] text-[var(--ui-primary)]' : 'border-[var(--ui-border)] text-[var(--ui-text)]'}`;
  /** A row of choices with a heading. */
  const choices = (label: string, testId: string, options: Array<{ id: string; label: string; hint?: string }>, value: string, onPick: (id: string) => void) => (
    <fieldset className="py-2" data-testid={testId}>
      <legend className="font-semibold">{label}</legend>
      <div className="mt-1 flex gap-2" role="radiogroup" aria-label={label}>
        {options.map((o) => (
          <button key={o.id} type="button" role="radio" aria-checked={value === o.id} title={o.hint} className={choice(value === o.id)} onClick={() => onPick(o.id)}>
            {o.label}
          </button>
        ))}
      </div>
    </fieldset>
  );
  const toggleRow = (label: string, hint: string, on: boolean, onChange: (on: boolean) => void, id: string, disabled = false) => (
    <div className="flex items-center gap-3 py-2">
      <div className="min-w-0 flex-1">
        <p className="font-semibold" id={`${id}-label`}>
          {label}
        </p>
        <p className="text-sm text-[var(--ui-muted)]" id={`${id}-hint`}>
          {hint}
        </p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-labelledby={`${id}-label`}
        aria-describedby={`${id}-hint`}
        disabled={disabled}
        onClick={() => onChange(!on)}
        ref={!offered.length && id === (rules.options.highContrast ? 'contrast' : 'voice') ? first : undefined}
        className={`relative h-8 w-14 shrink-0 rounded-full border-2 disabled:opacity-40 ${on ? 'border-[var(--ui-primary)] bg-[var(--ui-primary)]' : 'border-[var(--ui-muted)] bg-[var(--ui-surface)]'}`}
        data-testid={`switch-${id}`}
      >
        <span className={`absolute top-0.5 h-6 w-6 rounded-full transition-[left] ${on ? 'left-[1.6rem] bg-[var(--ui-primary-text)]' : 'left-0.5 bg-[var(--ui-muted)]'}`} aria-hidden />
      </button>
    </div>
  );

  /** One look in the grid: its picture and name; picking it applies at once and is kept on this phone. */
  function themeTile(id: string, name: string, description: string, picture: ReactNode) {
    const checked = checkedId === id;
    return (
      <button
        key={id}
        type="button"
        role="radio"
        aria-checked={checked}
        aria-label={name}
        title={description}
        ref={checked ? first : undefined}
        onClick={() => chooseTheme(id)}
        data-theme-id={id}
        className={`grid w-28 shrink-0 content-start gap-1 rounded-[var(--ui-button-radius)] border-2 p-1 text-left text-xs font-semibold ${checked ? 'border-[var(--ui-primary)] bg-[var(--ui-primary-soft)] text-[var(--ui-primary)]' : 'border-[var(--ui-border)] text-[var(--ui-text)]'}`}
      >
        <span className="relative block aspect-[4/3] overflow-hidden rounded-[calc(var(--ui-button-radius)*0.5)]" aria-hidden>
          {picture}
          {checked && <span className="absolute right-1 top-1 grid h-5 w-5 place-items-center rounded-full bg-[var(--ui-primary)] text-[var(--ui-primary-text)] [&_svg]:h-3.5 [&_svg]:w-3.5"><CheckIcon /></span>}
        </span>
        <span className="px-0.5 pb-0.5 leading-tight">{name}</span>
      </button>
    );
  }

  const voiceLang = d.voiceLang ?? 'en';
  return (
    <Dialog title="Display & accessibility" onClose={onClose} testId="display-settings" focus={() => first.current}>
        {offered.length > 0 && (
          <fieldset className="py-2" data-testid="theme-picker">
            <legend className="font-semibold">Theme</legend>
            <div className="-mx-[var(--pad)] mt-2 flex gap-2 overflow-x-auto px-[var(--pad)] pb-2 pt-0.5" role="radiogroup" aria-label="Theme">
              {pair &&
                themeTile(
                  AUTO_THEME,
                  'Automatic (follow phone)',
                  'Light or dark, the same as your phone.',
                  <>
                    <img src={lookUrl(pair.light)} alt="" className="absolute inset-0 h-full w-full object-cover" />
                    <img src={lookUrl(pair.dark)} alt="" className="absolute inset-0 h-full w-full object-cover [clip-path:polygon(100%_0,100%_100%,0_100%)]" />
                  </>,
                )}
              {offered.map((o) => themeTile(o.id, o.name, o.description, <img src={lookUrl(o.id)} alt="" className="absolute inset-0 h-full w-full object-cover" />))}
            </div>
            {picked.reason === 'phone-contrast' && <p className="mt-2 text-sm text-[var(--ui-muted)]">Your phone asks for more contrast, so a high-contrast look shows until you pick one.</p>}
            {picked.reason === 'phone-scheme' && <p className="mt-2 text-sm text-[var(--ui-muted)]">Following your phone’s {picked.id === pair?.dark ? 'dark' : 'light'} setting.</p>}
          </fieldset>
        )}
        {look.layoutPicker && choices('Layout', 'layout-picker', offeredLayouts(campusInterface()).map((id) => ({ id, label: LAYOUTS[id].name, hint: LAYOUTS[id].description })), look.layout, (id) => chooseLayout(id as LayoutId))}
        {rules.options.largeText && choices('Text size', 'text-size', SIZES, d.text, (id) => setDisplay({ text: id as TextSize }))}
        {look.densityPicker && choices('Density', 'density-picker', Object.entries(DENSITIES).map(([id, label]) => ({ id, label })), look.density, (id) => chooseDensity(id as Density))}
        {rules.options.highContrast && toggleRow('High contrast', 'Black outlines, bold labels and a yellow route.', d.contrast, (on) => setDisplay({ contrast: on }), 'contrast')}
        {rules.options.reduceMotion && toggleRow(
          'Reduce motion',
          phoneReducesMotion ? 'On, because your phone asks for less motion.' : 'No map fly-overs, sliding or moving dashes.',
          phoneReducesMotion || d.motion === 'reduce',
          (on) => setDisplay({ motion: on ? 'reduce' : 'system' }),
          'motion',
          phoneReducesMotion,
        )}
        {toggleRow(
          'Voice guidance',
          voices === null ? 'This phone or browser can’t speak directions.' : voices.length ? 'Says each step out loud.' : 'No voice installed on this phone yet.',
          d.voice && !!voices?.length,
          (on) => setDisplay({ voice: on }),
          'voice',
          !voices?.length,
        )}
        {d.voice && voices && voices.length > 1 && (
          <fieldset className="pb-2">
            <legend className="font-semibold">Voice language</legend>
            <div className="mt-1 flex gap-2" role="radiogroup" aria-label="Voice language">
              {voices.map((v) => (
                <button key={v.lang} type="button" role="radio" aria-checked={voiceLang === v.lang} className={choice(voiceLang === v.lang)} onClick={() => setDisplay({ voiceLang: v.lang })} lang={v.lang}>
                  {v.label}
                </button>
              ))}
            </div>
          </fieldset>
        )}
        {look.effects.sounds && toggleRow('Sounds', 'Soft tones for turns, floors and arriving.', d.sounds, (on) => setDisplay({ sounds: on }), 'sounds')}
        {toggleRow('Tilt-down mini map', 'Camera guide and AR: point the phone at the floor to see a mini map, raise it for the path.', d.tiltMap, (on) => setDisplay({ tiltMap: on }), 'tilt-map')}
        {d.tiltMap && 'vibrate' in navigator && toggleRow('Vibrate with the mini map', 'A light tap when the mini map appears.', d.tiltVibrate, (on) => setDisplay({ tiltVibrate: on }), 'tilt-vibrate')}
    </Dialog>
  );
}
