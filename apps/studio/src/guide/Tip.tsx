// Tip.tsx — an explanation that appears when the mouse rests on a control or the keyboard reaches it.
import { useId, type ReactNode } from 'react';

export interface TipText {
  title: string;
  text: string; // what it does, in one or two plain sentences
  example?: string;
  shortcut?: string;
}

export default function Tip({ tip, side, children, className = '' }: { tip: TipText; side: 'right' | 'below' | 'below-end'; children: (describedBy: string) => ReactNode; className?: string }) {
  const id = useId();
  const place = { right: 'left-full top-0 ml-2', below: 'left-1/2 top-full mt-1 -translate-x-1/2', 'below-end': 'right-0 top-full mt-1' }[side];
  return (
    <span className={`studio-tip relative ${className}`}>
      {children(id)}
      <span id={id} role="tooltip" className={`studio-tip__text pointer-events-none absolute z-[2000] w-60 rounded-lg bg-slate-900 p-3 text-left text-xs font-normal text-white shadow-lg ${place}`}>
        <span className="flex justify-between gap-2 text-sm font-semibold">
          {tip.title}
          {tip.shortcut && <kbd className="rounded bg-slate-700 px-1.5 text-xs">{tip.shortcut}</kbd>}
        </span>
        <span className="mt-1 block">{tip.text}</span>
        {tip.example && <span className="mt-1 block text-slate-300">{tip.example}</span>}
      </span>
    </span>
  );
}
