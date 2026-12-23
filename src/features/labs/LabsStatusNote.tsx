/**
 * Says so when lab results are still loading or could not be loaded, so an
 * empty space is never read as "no results". Shows nothing once loaded.
 */
import React from 'react';
import { AlertCircle, Loader2 } from 'lucide-react';
import type { Patient } from '../../../types';

const LabsStatusNote: React.FC<{ patient: Patient; onRetry?: () => void }> = ({ patient, onRetry }) => {
  const { labsStatus: status, labResults } = patient;
  if (!status || status === 'ready') return null;
  const some = labResults.length > 0;

  if (status === 'loading') {
    if (some) return null; // the results already here stay on screen while newer ones load
    return (
      <p role="status" className="flex items-center gap-2 text-sm text-ink-muted">
        <Loader2 className="w-4 h-4 animate-spin" aria-hidden /> Loading labs…
      </p>
    );
  }
  return (
    <div role="alert" className="flex items-center gap-2 rounded-xl border border-vital-warning-border bg-vital-warning-surface px-3 py-1 text-sm text-vital-warning-fg">
      <AlertCircle className="w-4 h-4 shrink-0" aria-hidden />
      <span className="flex-1">
        {some ? 'Could not load the newest labs. Some results may be missing.' : 'Could not load labs. There may be results not shown here.'}
      </span>
      {onRetry && (
        <button onClick={onRetry} className="min-h-[44px] px-2 font-semibold underline">Try again</button>
      )}
    </div>
  );
};

export default LabsStatusNote;
