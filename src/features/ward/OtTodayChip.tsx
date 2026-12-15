/**
 * "OT today" — phone only. Opens and closes today's OT schedule.
 *
 * It sits at the end of the counts row ("3 PAC Pending", "6 Overdue Orders")
 * instead of a full-width bar of its own, which cost a whole row above the
 * first patient. From md up the schedule is always open, so this is hidden.
 */
import React from 'react';
import { ChevronDown } from 'lucide-react';

interface Props {
  expanded: boolean;
  onToggle: () => void;
  /** id of the schedule panel this chip opens. */
  controls: string;
}

const OtTodayChip: React.FC<Props> = ({ expanded, onToggle, controls }) => (
  <button
    type="button"
    onClick={onToggle}
    aria-expanded={expanded}
    aria-controls={controls}
    className={`md:hidden min-h-11 px-2.5 flex items-center gap-1 rounded-card border text-xs font-semibold whitespace-nowrap transition-colors ${
      expanded ? 'bg-accent-soft border-accent text-accent-fg' : 'bg-surface-card border-line text-ink hover:border-accent'
    }`}
  >
    OT today
    <ChevronDown className={`w-4 h-4 text-ink-muted transition-transform ${expanded ? 'rotate-180' : ''}`} aria-hidden="true" />
  </button>
);

export default OtTodayChip;
