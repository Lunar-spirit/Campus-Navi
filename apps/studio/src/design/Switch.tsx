// Switch.tsx — a labelled on/off switch with a short explanation (Design tab panels).
import type { ReactNode } from 'react';

export default function Switch({ label, hint, on, disabled, onChange, testId }: { label: string; hint?: ReactNode; on: boolean; disabled?: boolean; onChange: (on: boolean) => void; testId: string }) {
  return (
    <label className={`flex items-start gap-2 text-sm ${disabled ? 'opacity-50' : ''}`}>
      <input type="checkbox" role="switch" className="mt-1 h-4 w-4 shrink-0" checked={on} disabled={disabled} onChange={(e) => onChange(e.target.checked)} aria-label={label} data-testid={testId} />
      <span className="min-w-0">
        <span className="font-medium">{label}</span>
        {hint && <span className="block text-xs text-slate-500">{hint}</span>}
      </span>
    </label>
  );
}
