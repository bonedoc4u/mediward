/**
 * PendingFab — the procedure list's phone button that opens the pending
 * patients drawer. Above the tab bar (--fab-bottom), it shrinks to a round
 * button with the count while the page scrolls down, like the ward list's
 * Add patient, so it stops covering the OT tabs (iPhone check, 11 Dec 2026).
 */
import React from 'react';
import { UserPlus } from 'lucide-react';
import { useFabCollapsed } from '../../src/features/ward/useFabCollapsed';

interface Props {
  count: number;
  onClick: () => void;
}

const PendingFab: React.FC<Props> = ({ count, onClick }) => {
  const collapsed = useFabCollapsed();
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`Pending (${count})`}
      data-collapsed={collapsed || undefined}
      className={`lg:hidden fixed right-4 z-40 h-14 flex items-center justify-center gap-2 rounded-full bg-accent hover:bg-accent-pressed active:bg-accent-pressed text-white font-semibold shadow-lg transition-[width,padding,background-color] duration-200 ease-out motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 ${
        collapsed ? 'w-14 px-0' : 'px-5'
      }`}
      style={{ bottom: 'var(--fab-bottom)' }}
    >
      {collapsed ? (
        <span className="text-base font-bold tabular-nums">{count}</span>
      ) : (
        <>
          <UserPlus className="w-5 h-5 shrink-0" aria-hidden="true" />
          <span className="whitespace-nowrap">Pending ({count})</span>
        </>
      )}
    </button>
  );
};

export default PendingFab;
