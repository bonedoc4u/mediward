/**
 * DoneFold — finished orders folded into one "3 done" line that opens on tap.
 * Struck-through done orders under an "0 pending" heading crowded Round Mode
 * and the patient page (interface review, 11 Dec 2026). They are still there,
 * one tap away. Give it a `key` per patient so it starts closed for each one.
 */
import React, { useState } from 'react';
import { ChevronRight } from 'lucide-react';

export const doneFoldLabel = (count: number) => `${count} done`;

interface Props {
  count: number;
  children: React.ReactNode;
}

const DoneFold: React.FC<Props> = ({ count, children }) => {
  const [open, setOpen] = useState(false);
  if (count === 0) return null;
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(o => !o)}
        className="w-full min-h-11 flex items-center gap-2 px-3 rounded-control text-sm font-semibold text-ink-muted hover:bg-surface-sunken focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        <ChevronRight className={`w-4 h-4 shrink-0 transition-transform motion-reduce:transition-none ${open ? 'rotate-90' : ''}`} aria-hidden="true" />
        {doneFoldLabel(count)}
      </button>
      {open && <div className="mt-1.5">{children}</div>}
    </div>
  );
};

export default DoneFold;
