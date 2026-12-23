/**
 * AllergyField — drug allergies in the admission form. The parent owns the
 * typed text as well as the list, so it can save text that was never added.
 */
import React from 'react';
import { X } from 'lucide-react';
import { withTyped } from './withTyped';

interface Props {
  allergies: string[];
  onAllergies: (allergies: string[]) => void;
  typed: string;
  onTyped: (text: string) => void;
}

const AllergyField: React.FC<Props> = ({ allergies, onAllergies, typed, onTyped }) => {
  const add = () => {
    onAllergies(withTyped(allergies, typed));
    onTyped('');
  };

  return (
    <div>
      <label htmlFor="drug-allergy" className="block text-xs font-bold text-ink-muted uppercase mb-1.5">
        Drug Allergies <span className="normal-case font-normal text-vital-critical-fg ml-1">⚠ Safety critical</span>
      </label>
      <div className="flex gap-2 mb-2">
        <input
          id="drug-allergy"
          type="text"
          placeholder="Type an allergy, e.g. Penicillin"
          className="flex-1 min-w-0 min-h-[44px] text-sm px-3 border border-vital-critical-border rounded-md bg-vital-critical-surface text-ink focus:ring-2 focus:ring-accent outline-none"
          value={typed}
          onChange={e => onTyped(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter' && typed.trim()) {
              e.preventDefault();
              add();
            }
          }}
        />
        <button
          type="button"
          onClick={add}
          disabled={!typed.trim()}
          aria-label="Add allergy"
          className="shrink-0 min-h-[44px] px-4 rounded-md bg-accent hover:bg-accent-pressed disabled:opacity-40 text-white text-sm font-semibold"
        >
          Add
        </button>
      </div>
      {allergies.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {allergies.map(a => (
            <span key={a} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-bold bg-vital-critical-surface text-vital-critical-fg border border-vital-critical-border">
              {a}
              <button type="button" onClick={() => onAllergies(allergies.filter(x => x !== a))} aria-label={`Remove ${a}`} className="rounded-full p-0.5"><X className="w-3 h-3" /></button>
            </span>
          ))}
        </div>
      ) : (
        <p className="text-xs text-ink-muted">No allergies entered.</p>
      )}
    </div>
  );
};

export default AllergyField;
