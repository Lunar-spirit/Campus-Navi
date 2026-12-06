// RoomForm.tsx — the details every room needs: label, name, type, other names, hidden.
import { useEffect, useRef, useState } from 'react';
import { RoomTypeSchema, type RoomDetails, type RoomType } from '@campus-nav/core';

const TYPE_LABELS: Record<RoomType, string> = {
  classroom: 'Classroom',
  lab: 'Lab',
  office: 'Office',
  restroom: 'Restroom',
  canteen: 'Canteen',
  library: 'Library',
  hall: 'Hall',
  stairs: 'Stairs',
  elevator: 'Lift / elevator',
  entrance: 'Entrance',
  other: 'Other',
};

interface Props {
  initial: RoomDetails;
  takenLabels: string[]; // labels of other rooms (warn about duplicates)
  submitLabel: string;
  onSubmit: (d: RoomDetails) => void;
  onCancel?: () => void;
  autoFocus?: boolean;
}

export default function RoomForm({ initial, takenLabels, submitLabel, onSubmit, onCancel, autoFocus }: Props) {
  const [label, setLabel] = useState(initial.label);
  const [name, setName] = useState(initial.name ?? '');
  const [type, setType] = useState<RoomType>(initial.type);
  const [aliases, setAliases] = useState(initial.aliases.join(', '));
  const [hidden, setHidden] = useState(initial.hidden);
  const labelRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (autoFocus) labelRef.current?.focus();
  }, [autoFocus]);

  const duplicate = label.trim() !== '' && takenLabels.some((l) => l.trim().toLowerCase() === label.trim().toLowerCase());
  const field = 'mt-1 w-full rounded border border-slate-300 px-2 py-1.5 text-sm';

  return (
    <form
      className="grid gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!label.trim()) return labelRef.current?.focus();
        onSubmit({ label, name, type, aliases: aliases.split(','), hidden });
      }}
    >
      <label className="text-sm font-medium">
        Label (number on the door)
        <input ref={labelRef} className={field} value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. 214" required />
        {duplicate && <span className="mt-1 block text-xs text-amber-700">Another room already has this label.</span>}
      </label>
      <label className="text-sm font-medium">
        Name <span className="font-normal text-slate-500">(optional)</span>
        <input className={field} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Physics Lab" />
      </label>
      <label className="text-sm font-medium">
        Type
        <select className={field} value={type} onChange={(e) => setType(e.target.value as RoomType)}>
          {RoomTypeSchema.options.map((t) => (
            <option key={t} value={t}>
              {TYPE_LABELS[t]}
            </option>
          ))}
        </select>
      </label>
      <label className="text-sm font-medium">
        Other names people search for <span className="font-normal text-slate-500">(comma separated)</span>
        <input className={field} value={aliases} onChange={(e) => setAliases(e.target.value)} placeholder="e.g. physics, lab 2" />
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={hidden} onChange={(e) => setHidden(e.target.checked)} />
        Hide from search (store rooms, plant rooms…)
      </label>
      <div className="flex gap-2">
        <button type="submit" className="rounded bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700">
          {submitLabel}
        </button>
        {onCancel && (
          <button type="button" onClick={onCancel} className="rounded border border-slate-300 px-4 py-2 text-sm">
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}
