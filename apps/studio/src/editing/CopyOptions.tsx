// CopyOptions.tsx — asked before a copy lands on another floor: new room numbers, same staircase?
import { useState } from 'react';
import Dialog, { plainButton, primaryButton } from '../components/Dialog';

export interface CopyAsk {
  title: string;
  numbers: { example: string; suggest: number; preview: (add: number) => string } | null; // rooms with numbers in the copy
  stairs: string[] | null; // names that can be linked (empty list = "its stairs and lifts")
  yes: string;
  run: (o: { addToNumbers: number; linkStairs: boolean }) => void;
}

export default function CopyOptions({ ask, onClose }: { ask: CopyAsk; onClose: () => void }) {
  const [renumber, setRenumber] = useState(!!ask.numbers?.suggest);
  const [text, setText] = useState(String(ask.numbers?.suggest || 100));
  const [link, setLink] = useState(true);
  const add = Math.round(Number(text));
  const bad = renumber && !add;
  return (
    <Dialog title={ask.title} onClose={onClose}>
      <form
        className="grid gap-4 text-sm"
        onSubmit={(e) => {
          e.preventDefault();
          if (bad) return;
          onClose();
          ask.run({ addToNumbers: ask.numbers && renumber ? add : 0, linkStairs: !!ask.stairs && link });
        }}
      >
        {ask.numbers && (
          <fieldset className="grid gap-2">
            <legend className="mb-1 font-medium">Room numbers</legend>
            <div className="flex items-center gap-2">
              <input id="copy-add" type="radio" name="numbers" checked={renumber} onChange={() => setRenumber(true)} />
              <label htmlFor="copy-add">Add</label>
              <input aria-label="Add to room numbers" type="number" step={100} className="w-24 rounded border border-slate-300 px-2 py-1" value={text} onFocus={() => setRenumber(true)} onChange={(e) => setText(e.target.value)} />
              <span className="text-slate-500">
                {ask.numbers.example} → {ask.numbers.preview(add || 0)}
              </span>
            </div>
            <label className="flex items-center gap-2">
              <input type="radio" name="numbers" checked={!renumber} onChange={() => setRenumber(false)} />
              Keep the numbers
            </label>
          </fieldset>
        )}
        {ask.stairs && (
          <label className="flex items-start gap-2">
            <input type="checkbox" className="mt-1" checked={link} onChange={(e) => setLink(e.target.checked)} />
            <span>
              Link as same staircase{ask.stairs.length ? `: ${ask.stairs.join(', ')}` : ''}
              <span className="block text-xs text-slate-500">Routes can then go between the floors here. Leave it off if these are different stairs or lifts.</span>
            </span>
          </label>
        )}
        <div className="flex gap-2">
          <button autoFocus className={primaryButton} disabled={bad}>
            {ask.yes}
          </button>
          <button type="button" className={plainButton} onClick={onClose}>
            Cancel
          </button>
        </div>
      </form>
    </Dialog>
  );
}
