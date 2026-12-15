/**
 * One ward button above the ward list ("All", "Male Ward", …).
 *
 * Phone: one line, "Male Ward 3", 44px tall. It used to be two lines
 * ("Male Ward" over "3 pts"), which cost height above the first patient.
 * md up: the full tile with an icon and "3 pts".
 */
import React from 'react';

interface Props {
  ward: string;
  icon: React.ComponentType<{ className?: string }>;
  count: number;
  /** Icon colour when not selected (md up). */
  colorClass: string;
  /** Colours when selected. */
  activeClass: string;
  selected: boolean;
  onSelect: () => void;
}

const WardTab: React.FC<Props> = ({ ward, icon: Icon, count, colorClass, activeClass, selected, onSelect }) => (
  <button
    type="button"
    onClick={onSelect}
    aria-label={`${ward} ward, ${count} patients`}
    aria-pressed={selected}
    className={`shrink-0 min-h-11 px-4 py-1.5 md:px-4 md:py-4 md:flex-1 flex items-center gap-1.5 md:flex-col md:justify-center md:gap-0 rounded-xl border transition-all duration-200 ${
      selected
        ? `${activeClass} shadow-md scale-[1.02]`
        : 'bg-surface-card border-line hover:border-accent hover:shadow-sm'
    }`}
  >
    <div className={`hidden md:block p-2 rounded-full mb-2 ${selected ? 'bg-white/20' : 'bg-surface-sunken'}`}>
      <Icon className={`w-4 h-4 md:w-5 md:h-5 ${selected ? 'text-white' : colorClass}`} />
    </div>
    <span className={`text-sm font-bold whitespace-nowrap md:truncate md:w-full text-center ${selected ? 'text-white' : 'text-ink'}`}>{ward}</span>
    <span className={`text-sm md:text-xs tabular-nums ${selected ? 'text-white/80' : 'text-ink-muted'}`}>
      {count}<span className="hidden md:inline"> pts</span>
    </span>
  </button>
);

export default WardTab;
