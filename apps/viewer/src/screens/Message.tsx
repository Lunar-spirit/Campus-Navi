// Message.tsx — friendly full-sheet message (unknown sticker, unknown room).
import { forwardRef } from 'react';
import Sheet, { primaryButton, secondaryButton } from '../components/Sheet';

interface Props {
  title: string;
  text: string;
  primary: { label: string; onClick: () => void };
  secondary?: { label: string; onClick: () => void };
}

const Message = forwardRef<HTMLElement, Props>(function Message(p, ref) {
  return (
    <Sheet ref={ref} label={p.title}>
      <div role="alert" className="py-2">
        <h1 className="text-xl font-bold">{p.title}</h1>
        <p className="mt-1 text-[var(--ui-muted)]">{p.text}</p>
      </div>
      <div className="mt-3 grid gap-2">
        <button type="button" className={primaryButton} onClick={p.primary.onClick}>
          {p.primary.label}
        </button>
        {p.secondary && (
          <button type="button" className={secondaryButton} onClick={p.secondary.onClick}>
            {p.secondary.label}
          </button>
        )}
      </div>
    </Sheet>
  );
});

export default Message;
