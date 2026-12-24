import React from 'react';
import { AlertTriangle } from 'lucide-react';
import type { Clash } from './clashStore';
import { labelOf } from './clashText';

interface Props { waiting: Clash[]; onOpen: (id: string) => void }

/** Changes that are not saved because the user has not chosen yet. No close button: they stay until answered. */
const ClashNotice: React.FC<Props> = ({ waiting, onOpen }) => (
  <>
    {waiting.map(({ id, patient, groups }) => (
      <section
        key={id}
        aria-label={`Not saved yet: ${patient.name}`}
        className="mb-3 flex items-center gap-3 rounded-xl border border-vital-warning-border bg-vital-warning-surface px-4 py-2 text-sm text-vital-warning-fg"
      >
        <AlertTriangle className="h-5 w-5 shrink-0" aria-hidden="true" />
        <p className="flex-1 py-2">
          <strong>Your change is not saved: {patient.name}, bed {patient.bed}.</strong>{' '}
          Someone else also changed: {groups.map(g => labelOf(g).toLowerCase()).join(', ')}.
        </p>
        <button
          type="button" onClick={() => onOpen(id)}
          className="min-h-[44px] shrink-0 rounded-lg bg-accent px-4 font-bold text-white hover:bg-accent-pressed"
        >
          Choose
        </button>
      </section>
    ))}
  </>
);

export default ClashNotice;
