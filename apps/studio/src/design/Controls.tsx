// Controls.tsx — one input per kind of theme value (colour, number, switch, font, shadow, dash).
import { useEffect, useState } from 'react';
import { fontChoices, parseColor, toHex, withAlpha, type FieldControl } from '@campus-nav/core';

const input = 'rounded border border-slate-300 px-2 py-1 text-sm';

export function ColorControl({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  const parsed = parseColor(value);
  const hex = toHex(value) ?? '#000000';
  const alpha = parsed?.a ?? 1;
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return (
    <div className="flex items-center gap-2">
      <input type="color" aria-label={label} value={hex} onChange={(e) => onChange(alpha < 1 ? withAlpha(e.target.value, alpha) : e.target.value)} className="h-8 w-10 cursor-pointer rounded border border-slate-300 bg-white p-0.5" />
      <input
        aria-label={`${label} (text)`}
        className={`${input} w-32 font-mono text-xs ${parsed ? '' : 'border-red-400'}`}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          if (parseColor(e.target.value)) onChange(e.target.value.trim());
        }}
      />
      {parsed && alpha < 1 && (
        <input type="range" aria-label={`${label} strength`} title="See-through" min={0} max={1} step={0.05} value={alpha} onChange={(e) => onChange(withAlpha(value, Number(e.target.value)))} className="w-16" />
      )}
    </div>
  );
}

export function NumberControl({ value, onChange, label, min, max, step, unit }: { value: number; onChange: (v: number) => void; label: string; min: number; max: number; step: number; unit?: string }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  return (
    <div className="flex items-center gap-2">
      <input type="range" aria-label={label} min={min} max={Math.max(max, value)} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className="min-w-0 flex-1" />
      <input
        aria-label={`${label} (number)`}
        inputMode="decimal"
        className={`${input} w-16 text-right`}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          const n = Number(e.target.value.replace(',', '.'));
          if (e.target.value.trim() !== '' && Number.isFinite(n) && n >= min) onChange(n);
        }}
      />
      {unit && <span className="w-6 text-xs text-slate-500">{unit}</span>}
    </div>
  );
}

const SHADOWS = [
  { label: 'None', value: 'none' },
  { label: 'Soft', value: '0 -4px 24px rgba(15,23,42,0.12)' },
  { label: 'Strong', value: '0 -6px 30px rgba(15,23,42,0.3)' },
  { label: 'Outline', value: '0 0 0 2px #000000' },
  { label: 'Toy', value: '0 0 0 2px rgba(31,42,68,0.9), 0 6px 0 rgba(31,42,68,0.25)' },
];

/** The control for one theme field. */
export function FieldInput({ control, value, onChange, label }: { control: FieldControl; value: unknown; onChange: (v: unknown) => void; label: string }) {
  switch (control.kind) {
    case 'color':
      return <ColorControl label={label} value={String(value)} onChange={onChange} />;
    case 'number':
      return <NumberControl label={label} value={Number(value)} onChange={onChange} min={control.min} max={control.max} step={control.step} unit={control.unit} />;
    case 'boolean':
      return <input type="checkbox" aria-label={label} checked={value === true} onChange={(e) => onChange(e.target.checked)} className="h-4 w-4" />;
    case 'text':
      return <input aria-label={label} className={`${input} w-full`} value={String(value)} onChange={(e) => e.target.value.trim() && onChange(e.target.value)} />;
    case 'font': {
      const known = fontChoices.find((f) => f.value === value);
      return (
        <select aria-label={label} className={`${input} w-full`} value={known ? known.value : '__custom'} onChange={(e) => e.target.value !== '__custom' && onChange(e.target.value)}>
          {fontChoices.map((f) => (
            <option key={f.label} value={f.value} style={{ fontFamily: f.value }}>
              {f.label}
            </option>
          ))}
          {!known && <option value="__custom">{String(value)}</option>}
        </select>
      );
    }
    case 'shadow': {
      const known = SHADOWS.find((s) => s.value === value);
      return (
        <div className="flex gap-2">
          <select aria-label={label} className={`${input}`} value={known ? known.value : '__custom'} onChange={(e) => e.target.value !== '__custom' && onChange(e.target.value)}>
            {SHADOWS.map((s) => (
              <option key={s.label} value={s.value}>
                {s.label}
              </option>
            ))}
            <option value="__custom">Custom</option>
          </select>
          <input aria-label={`${label} (CSS)`} className={`${input} min-w-0 flex-1 font-mono text-xs`} value={String(value)} onChange={(e) => onChange(e.target.value)} />
        </div>
      );
    }
    case 'dash': {
      const [dash, gap] = value as [number, number];
      const set = (i: 0 | 1, n: number) => n > 0 && onChange(i === 0 ? [n, gap] : [dash, n]);
      return (
        <div className="flex items-center gap-2 text-xs text-slate-600">
          Dash
          <input aria-label={`${label}: dash`} type="number" min={0.25} step={0.25} className={`${input} w-16`} value={dash} onChange={(e) => set(0, Number(e.target.value))} />
          Gap
          <input aria-label={`${label}: gap`} type="number" min={0.25} step={0.25} className={`${input} w-16`} value={gap} onChange={(e) => set(1, Number(e.target.value))} />
        </div>
      );
    }
  }
}
