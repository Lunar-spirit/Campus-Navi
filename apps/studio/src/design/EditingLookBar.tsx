// EditingLookBar.tsx — says which look the Design controls change (the campus look or a custom look for
// visitors); a custom look can be renamed or deleted here, and "Back to the campus look" leaves it.
import { useEffect, useState } from 'react';

interface Props {
  name: string;
  custom: boolean;
  onRename: (name: string) => void;
  onDelete: () => void;
  onBack: () => void;
  /** Why this look can't be deleted by this person (it is offered and they can't change that), or null. */
  deleteBlocked: string | null;
}

export default function EditingLookBar({ name, custom, onRename, onDelete, onBack, deleteBlocked }: Props) {
  const [draft, setDraft] = useState(name);
  useEffect(() => setDraft(name), [name]);
  if (!custom)
    return (
      <p className="mb-3 text-xs text-slate-500" data-testid="editing-look">
        Editing: <strong className="text-slate-700">the campus look</strong> (Campus default). To make another look for visitors, duplicate one above.
      </p>
    );
  return (
    <div className="mb-4 grid gap-2 rounded-lg border border-indigo-300 bg-indigo-50 p-3" data-testid="editing-look">
      <p className="text-xs text-indigo-900">The controls below change this custom look for visitors, not the campus look.</p>
      <label className="grid gap-1 text-sm">
        <span className="font-medium">Name</span>
        <input
          className="rounded border border-slate-300 bg-white px-2 py-1"
          value={draft}
          maxLength={40}
          aria-label="Custom look name"
          onChange={(e) => {
            setDraft(e.target.value);
            if (e.target.value.trim()) onRename(e.target.value);
          }}
        />
      </label>
      <div className="flex flex-wrap gap-2">
        <button className="rounded border border-slate-300 bg-white px-3 py-1 text-sm hover:bg-slate-50" onClick={onBack}>
          Back to the campus look
        </button>
        <button
          className="ml-auto rounded px-3 py-1 text-sm text-red-700 underline disabled:text-slate-400 disabled:no-underline"
          disabled={!!deleteBlocked}
          title={deleteBlocked ?? 'Delete this look'}
          onClick={() => {
            if (window.confirm(`Delete the look “${name}”? Ctrl+Z brings it back.`)) onDelete();
          }}
        >
          Delete look
        </button>
      </div>
    </div>
  );
}
