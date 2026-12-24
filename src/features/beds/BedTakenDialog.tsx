import React from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { BedDouble } from 'lucide-react';

interface Props {
  ward: string;
  bed: string;
  /** Who is in it, e.g. "Patient A, 45 M, Ortho A bed 3". */
  holders: string[];
  onChoose: () => void;
  onUseAnyway: () => void;
}

/** Someone is already in this bed. Closing it means "choose another bed". */
const BedTakenDialog: React.FC<Props> = ({ ward, bed, holders, onChoose, onUseAnyway }) => (
  <Dialog.Root open onOpenChange={open => { if (!open) onChoose(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className="fixed inset-0 z-[200] bg-black/50" />
      <Dialog.Content
        // The form underneath closes itself on Escape: this key is for us only.
        onEscapeKeyDown={e => e.stopImmediatePropagation()}
        className="fixed left-1/2 top-1/2 z-[200] w-[calc(100%-2rem)] max-w-sm -translate-x-1/2 -translate-y-1/2 rounded-card bg-surface-card p-6 shadow-2xl outline-none"
      >
        <Dialog.Title className="flex items-center gap-2 text-lg font-bold text-ink">
          <BedDouble className="h-6 w-6 shrink-0 text-vital-warning" aria-hidden="true" />
          Bed {bed} is taken
        </Dialog.Title>
        <Dialog.Description asChild>
          <div className="mt-2 text-sm text-ink-muted">
            <p>In {ward}, this bed is held by:</p>
            <ul className="mt-1 space-y-1 font-semibold text-ink">
              {holders.map(h => <li key={h} className="break-words">{h}</li>)}
            </ul>
          </div>
        </Dialog.Description>
        <div className="mt-5 flex flex-col gap-2">
          <button
            type="button" onClick={onChoose}
            className="min-h-[44px] rounded-control bg-accent px-4 font-bold text-white hover:bg-accent-pressed"
          >
            Choose another bed
          </button>
          <button
            type="button" onClick={onUseAnyway}
            className="min-h-[44px] rounded-control border border-line px-4 font-medium text-ink hover:bg-surface-sunken"
          >
            Use this bed anyway
          </button>
        </div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>
);

export default BedTakenDialog;
