/**
 * "Cards | List" — phone ward list only.
 *
 * Cards: the full patient card (the five things a round is run from).
 * List: two lines per patient, about twice as many on a screen.
 * It used to be "Compact list", hidden in the ⋯ menu, so few people found it.
 * The choice is kept per phone (see wardDensity.ts).
 *
 * Looks unlike the ward buttons on purpose: those are white boxes with a teal
 * fill when picked; this is a grey track with a white "thumb" behind the
 * current view, plus an icon, so it does not read as two more wards.
 */
import React from 'react';
import { List, StretchHorizontal } from 'lucide-react';

interface Props {
  /** true = List (compact rows), false = Cards. */
  list: boolean;
  onChange: (list: boolean) => void;
}

const OPTIONS = [
  { list: false, label: 'Cards', icon: StretchHorizontal },
  { list: true, label: 'List', icon: List },
] as const;

const ViewSwitch: React.FC<Props> = ({ list, onChange }) => (
  <div
    role="group"
    aria-label="Ward list view"
    data-testid="view-switch"
    className="md:hidden shrink-0 flex gap-0.5 p-0.5 rounded-xl bg-surface-sunken"
  >
    {OPTIONS.map(o => {
      const on = o.list === list;
      return (
        <button
          key={o.label}
          type="button"
          aria-pressed={on}
          onClick={() => { if (!on) onChange(o.list); }}
          className={`min-h-11 min-w-11 px-2 flex items-center gap-1 rounded-control text-sm font-semibold transition-colors ${
            on ? 'bg-surface-card text-ink shadow-card' : 'text-ink-muted hover:text-ink'
          }`}
        >
          <o.icon className="w-4 h-4" aria-hidden="true" />
          {o.label}
        </button>
      );
    })}
  </div>
);

export default ViewSwitch;
