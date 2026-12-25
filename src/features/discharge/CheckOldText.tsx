import React from 'react';
import { writtenByTheApp } from './recordedFacts';

/** Asks to check sentences that an older version of the app filled in by itself. */
const CheckOldText: React.FC<{ texts: (string | undefined)[] }> = ({ texts }) => {
  const found = writtenByTheApp(...texts);
  if (found.length === 0) return null;
  return (
    <div role="note" className="no-print rounded-xl border border-vital-warning-border bg-vital-warning-surface p-4 text-sm text-vital-warning-fg">
      <p className="font-bold">Please check this text. The app filled it in, not a doctor:</p>
      <ul className="mt-1 list-disc space-y-1 pl-5">{found.map(s => <li key={s}>“…{s}”</li>)}</ul>
    </div>
  );
};

export default CheckOldText;
