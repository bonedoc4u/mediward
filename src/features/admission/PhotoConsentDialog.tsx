import React, { useRef } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { ShieldCheck } from 'lucide-react';

interface Props {
  /** The form still holds the patient before; "No" clears it. */
  clearsForm: boolean;
  onAgreed: () => void;
  onRefused: () => void;
  onCancel: () => void;
}

/** Asked before a slip photo leaves the hospital. Neither answer is the default. */
const PhotoConsentDialog: React.FC<Props> = ({ clearsForm, onAgreed, onRefused, onCancel }) => {
  const content = useRef<HTMLDivElement>(null);
  const choice = 'min-h-[44px] rounded-control border border-accent px-4 py-2 text-left text-ink hover:bg-surface-sunken';
  return (
    <Dialog.Root open onOpenChange={open => { if (!open) onCancel(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[200] bg-black/50" />
        <Dialog.Content
          ref={content}
          // Focus the question, not "Yes": a stray Enter must not answer it.
          onOpenAutoFocus={e => { e.preventDefault(); content.current?.focus(); }}
          // The form underneath closes itself on Escape: this key is for us only.
          onEscapeKeyDown={e => e.stopImmediatePropagation()}
          className="fixed left-1/2 top-1/2 z-[200] max-h-[90svh] w-[calc(100%-2rem)] max-w-sm -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-card bg-surface-card p-6 shadow-2xl outline-none"
        >
          <Dialog.Title className="flex items-center gap-2 text-lg font-bold text-ink">
            <ShieldCheck className="h-6 w-6 shrink-0 text-vital-warning" aria-hidden="true" />
            Does the patient agree?
          </Dialog.Title>
          <Dialog.Description className="mt-2 text-sm text-ink-muted">
            To fill in this form, the whole photo of the slip is sent to{' '}
            <span className="font-semibold text-ink">Anthropic, an outside AI company</span>. It shows the name, IP number,
            phone, address and diagnosis, and may be handled outside India. Ask the patient or their guardian first.
          </Dialog.Description>
          <div className="mt-5 flex flex-col gap-2">
            <button type="button" onClick={onAgreed} className={choice}>
              <span className="block font-bold">Yes, they agreed</span>
              <span className="block text-sm text-ink-muted">Take or choose the photo.</span>
            </button>
            <button type="button" onClick={onRefused} className={choice}>
              <span className="block font-bold">No, type it in</span>
              <span className="block text-sm text-ink-muted">
                {clearsForm ? 'No photo is sent. Clears the form for the new patient.' : 'No photo is sent. The admission works the same.'}
              </span>
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
};

export default PhotoConsentDialog;
