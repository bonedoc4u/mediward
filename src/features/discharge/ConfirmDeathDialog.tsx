import React from 'react';
import * as Dialog from '@radix-ui/react-dialog';

interface Props {
  name: string;
  ipNo: string;
  /** As people read it, e.g. "23 Dec 2026, 2:00 am". */
  time: string;
  /** Saving also moves the patient to the discharged list. */
  discharges: boolean;
  onBack: () => void;
  onConfirm: () => void;
}

const ConfirmDeathDialog: React.FC<Props> = ({ name, ipNo, time, discharges, onBack, onConfirm }) => (
  <Dialog.Root open onOpenChange={open => { if (!open) onBack(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className="fixed inset-0 z-[200] bg-black/50" />
      <Dialog.Content className="fixed left-1/2 top-1/2 z-[200] w-[calc(100%-2rem)] max-w-sm -translate-x-1/2 -translate-y-1/2 rounded-card bg-surface-card p-6 shadow-2xl outline-none">
        <Dialog.Title className="text-lg font-bold text-ink">Is this time of death correct?</Dialog.Title>
        <Dialog.Description asChild>
          <div className="mt-2 space-y-2 text-sm text-ink-muted">
            <p className="break-words"><span className="font-semibold text-ink">{name}</span> (IP {ipNo})</p>
            <p className="text-base font-bold text-ink">{time}</p>
            {discharges && <p>Saving also moves this patient to the discharged list, with this date.</p>}
          </div>
        </Dialog.Description>
        <div className="mt-5 flex flex-col gap-2">
          <button
            type="button" onClick={onBack}
            className="min-h-[44px] rounded-control bg-accent px-4 font-bold text-white hover:bg-accent-pressed"
          >
            Go back
          </button>
          <button
            type="button" onClick={onConfirm}
            className="min-h-[44px] rounded-control border border-line px-4 font-medium text-ink hover:bg-surface-sunken"
          >
            Yes, save death summary
          </button>
        </div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>
);

export default ConfirmDeathDialog;
