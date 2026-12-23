/**
 * AllergyField — the three-way drug allergy question, in the admission form
 * and on the patient page. The parent owns the whole draft, so it can save
 * text that was never added and refuse to save without an answer.
 */
import React, { useId } from 'react';
import { X } from 'lucide-react';
import { withTyped } from './withTyped';
import type { AllergyAnswer, AllergyDraft } from './allergyAnswer';

const ANSWERS: { value: AllergyAnswer; label: string }[] = [
  { value: 'has', label: 'Has allergies' },
  { value: 'none', label: 'No known allergies' },
  { value: 'not_asked', label: 'Not asked yet' },
];

interface Props {
  value: AllergyDraft;
  onChange: (value: AllergyDraft) => void;
}

const AllergyField: React.FC<Props> = ({ value, onChange }) => {
  const id = useId();
  const { answer, list, typed } = value;
  // Changing the answer must not quietly throw away an allergy.
  const locked = list.length > 0 || typed.trim() !== '';
  const add = () => onChange({ ...value, list: withTyped(list, typed), typed: '' });

  return (
    <fieldset>
      <legend className="block text-xs font-bold text-ink-muted uppercase mb-1.5">
        Drug Allergies <span className="normal-case font-normal text-vital-critical-fg ml-1">⚠ Safety critical</span>
      </legend>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        {ANSWERS.map(a => {
          const disabled = locked && a.value !== 'has';
          return (
            <label
              key={a.value}
              className={`flex items-center gap-2 min-h-[44px] px-3 rounded-md border text-sm font-semibold focus-within:ring-2 focus-within:ring-accent ${
                answer === a.value ? 'border-accent bg-accent-soft text-ink' : 'border-line bg-surface-card text-ink'
              } ${disabled ? 'opacity-50' : 'cursor-pointer'}`}
            >
              <input
                type="radio"
                name={id}
                className="w-4 h-4 accent-accent shrink-0"
                checked={answer === a.value}
                disabled={disabled}
                onChange={() => onChange({ ...value, answer: a.value })}
              />
              {a.label}
            </label>
          );
        })}
      </div>

      {answer === 'has' && (
        <div className="mt-2 space-y-2">
          <div className="flex gap-2">
            <input
              type="text"
              aria-label="Allergy"
              placeholder="Type an allergy, e.g. Penicillin"
              className="flex-1 min-w-0 min-h-[44px] text-sm px-3 border border-vital-critical-border rounded-md bg-vital-critical-surface text-ink focus:ring-2 focus:ring-accent outline-none"
              value={typed}
              onChange={e => onChange({ ...value, typed: e.target.value })}
              onKeyDown={e => {
                if (e.key !== 'Enter' || !typed.trim()) return;
                e.preventDefault();
                add();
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
          {list.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {list.map(a => (
                <span key={a} className="inline-flex items-center gap-1 pl-3 rounded-full text-sm font-bold bg-vital-critical-surface text-vital-critical-fg border border-vital-critical-border">
                  {a}
                  <button
                    type="button"
                    onClick={() => onChange({ ...value, list: list.filter(x => x !== a) })}
                    aria-label={`Remove ${a}`}
                    className="w-11 h-11 flex items-center justify-center rounded-full"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </span>
              ))}
            </div>
          )}
          {locked && <p className="text-xs text-ink-muted">To choose another answer, remove the allergy first.</p>}
        </div>
      )}
    </fieldset>
  );
};

export default AllergyField;
