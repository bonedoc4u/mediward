import React from 'react';
import { Loader2 } from 'lucide-react';
import type { FullListStatus } from '../../contexts/PatientContext';

/**
 * Shown above the discharged patients until every one of them has been loaded,
 * so a list that is still incomplete is never taken for the whole list.
 */
const FullListNotice: React.FC<{ status: FullListStatus; onRetry: () => void }> = ({ status, onRetry }) => {
  if (status === 'ready') return null;
  if (status === 'loading') {
    return (
      <p role="status" className="flex items-center justify-center gap-2 py-2 text-sm text-ink-muted">
        <Loader2 className="w-4 h-4 animate-spin" /> Loading discharged patients…
      </p>
    );
  }
  return (
    <div role="alert" className="flex items-center justify-between gap-2 px-4 py-2 rounded-lg border border-line bg-surface-card text-sm text-vital-critical-fg">
      <span>Could not load all discharged patients. Some may be missing here.</span>
      <button onClick={onRetry} className="min-h-[44px] px-2 font-semibold underline shrink-0">Try again</button>
    </div>
  );
};

export default FullListNotice;
