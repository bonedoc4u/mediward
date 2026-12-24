import React from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { TriangleAlert } from 'lucide-react';
import type { SideCheck } from './side';

interface Props extends SideCheck {
  onClose: () => void;
  onPrintAnyway: () => void;
}

/** Before an OT list is printed: a blank side stops it, a disagreement is asked about. */
const SideCheckDialog: React.FC<Props> = ({ missing, differing, onClose, onPrintAnyway }) => {
  const blocked = missing.length > 0;
  return (
    <Dialog.Root open onOpenChange={open => { if (!open) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[200] bg-black/50" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-[200] flex max-h-[85vh] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 flex-col rounded-card bg-surface-card p-6 shadow-2xl outline-none">
          <Dialog.Title className="flex items-center gap-2 text-lg font-bold text-ink">
            <TriangleAlert className="h-6 w-6 shrink-0 text-vital-warning" aria-hidden="true" />
            {blocked ? 'Side of operation missing' : 'Check the side of operation'}
          </Dialog.Title>
          <Dialog.Description className="mt-2 text-sm text-ink-muted">
            {blocked ? 'Choose a side for these patients in the Side column (scroll the table sideways), then print the list.' : 'For these patients the record says something else.'}
          </Dialog.Description>
          <ul className="mt-3 space-y-2 overflow-y-auto text-sm">
            {[...missing, ...differing].map(p => (
              <li key={p.id}>
                <span className="block break-words font-semibold text-ink">{p.who}</span>
                <span className="block text-vital-warning-fg">{p.detail}</span>
              </li>
            ))}
          </ul>
          <div className="mt-5 flex flex-col gap-2">
            <button
              type="button" onClick={onClose}
              className="min-h-[44px] shrink-0 rounded-control bg-accent px-4 font-bold text-white hover:bg-accent-pressed"
            >
              Go back to the list
            </button>
            {!blocked && (
              <button
                type="button" onClick={onPrintAnyway}
                className="min-h-[44px] shrink-0 rounded-control border border-line px-4 font-medium text-ink hover:bg-surface-sunken"
              >
                Print anyway
              </button>
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
};

export default SideCheckDialog;
