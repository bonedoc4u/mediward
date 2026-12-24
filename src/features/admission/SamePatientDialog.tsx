import React from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { ScanLine } from 'lucide-react';

interface Props {
  /** Who the form is about now: a name, an IP number, or "a patient". */
  who: string;
  onSame: () => void;
  onDifferent: () => void;
  onCancel: () => void;
}

/** A slip is scanned into a form that already holds a patient. Neither answer is the default. */
const SamePatientDialog: React.FC<Props> = ({ who, onSame, onDifferent, onCancel }) => {
  const choice = 'min-h-[44px] rounded-control border border-accent px-4 py-2 text-left text-ink hover:bg-surface-sunken';
  return (
    <Dialog.Root open onOpenChange={open => { if (!open) onCancel(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[200] bg-black/50" />
        <Dialog.Content
          // The form underneath closes itself on Escape: this key is for us only.
          onEscapeKeyDown={e => e.stopImmediatePropagation()}
          className="fixed left-1/2 top-1/2 z-[200] w-[calc(100%-2rem)] max-w-sm -translate-x-1/2 -translate-y-1/2 rounded-card bg-surface-card p-6 shadow-2xl outline-none"
        >
          <Dialog.Title className="flex items-center gap-2 text-lg font-bold text-ink">
            <ScanLine className="h-6 w-6 shrink-0 text-vital-warning" aria-hidden="true" />
            Same patient?
          </Dialog.Title>
          <Dialog.Description className="mt-2 break-words text-sm text-ink-muted">
            This form already has details for <span className="font-semibold text-ink">{who}</span>. Who is the slip for?
          </Dialog.Description>
          <div className="mt-5 flex flex-col gap-2">
            <button type="button" onClick={onSame} className={choice}>
              <span className="block font-bold">Same patient</span>
              <span className="block text-sm text-ink-muted">Keeps the bed, procedure, status and allergy answer.</span>
            </button>
            <button type="button" onClick={onDifferent} className={choice}>
              <span className="block font-bold">Different patient</span>
              <span className="block text-sm text-ink-muted">Clears everything except ward and unit.</span>
            </button>
            <button type="button" onClick={onCancel} className="min-h-[44px] rounded-control px-4 font-medium text-ink-muted hover:bg-surface-sunken">
              Cancel
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
};

export default SamePatientDialog;
