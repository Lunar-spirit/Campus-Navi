// HoldButton.tsx — a button that does something for as long as it's pressed (Walk mode).
// Uses pointer events so it works the same for fingers, mouse and pen.
import type { ReactNode } from 'react';

interface Props {
  onStart: () => void;
  onEnd: () => void;
  className?: string;
  label: string; // for screen readers
  children: ReactNode;
}

export default function HoldButton({ onStart, onEnd, className, label, children }: Props) {
  return (
    <button
      type="button"
      aria-label={label}
      className={`hold-button ${className ?? ''}`}
      onPointerDown={(e) => {
        e.preventDefault(); // no text selection / focus scroll
        // Touch pointers are "captured" by default; release so sliding off the button counts as letting go.
        if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
        onStart();
      }}
      onPointerUp={onEnd}
      onPointerCancel={onEnd}
      onPointerLeave={onEnd}
      onContextMenu={(e) => e.preventDefault()} // no long-press menu
      onKeyDown={(e) => {
        if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
          e.preventDefault();
          onStart();
        }
      }}
      onKeyUp={(e) => {
        if (e.key === ' ' || e.key === 'Enter') onEnd();
      }}
      onBlur={onEnd}
    >
      {children}
    </button>
  );
}
