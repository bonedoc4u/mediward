/**
 * "Cards | List" — phone ward list only.
 *
 * Cards: the full patient card (the five things a round is run from).
 * List: two lines per patient, about twice as many on a screen.
 * It used to be "Compact list", hidden in the ⋯ menu, so few people found it.
 * The choice is kept per phone (see wardDensity.ts).
 */
import React from 'react';

interface Props {
  /** true = List (compact rows), false = Cards. */
  list: boolean;
  onChange: (list: boolean) => void;
}

const OPTIONS = [
  { list: false, label: 'Cards' },
  { list: true, label: 'List' },
] as const;

const ViewSwitch: React.FC<Props> = ({ list, onChange }) => (
  <div role="group" aria-label="Ward list view" className="md:hidden shrink-0 flex rounded-xl border border-line bg-surface-card overflow-hidden">
    {OPTIONS.map(o => {
      const on = o.list === list;
      return (
        <button
          key={o.label}
          type="button"
          aria-pressed={on}
          onClick={() => { if (!on) onChange(o.list); }}
          className={`min-h-11 min-w-11 px-3 text-sm font-semibold transition-colors ${
            on ? 'bg-accent-soft text-accent-fg' : 'text-ink-muted hover:text-ink'
          }`}
        >
          {o.label}
        </button>
      );
    })}
  </div>
);

export default ViewSwitch;
