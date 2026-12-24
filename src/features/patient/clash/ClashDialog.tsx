/**
 * ClashDialog — two people changed the same thing; the user picks what to keep
 * (audit F3). Closing it, or tapping outside, never decides anything: the
 * change stays on the phone and a notice stays on screen.
 */
import React, { useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { GitMerge } from 'lucide-react';
import type { Choice, Clash } from './clashStore';
import { clashLines, labelOf } from './clashText';

interface Props {
  clash: Clash;
  onSave: (choices: Record<string, Choice>) => void;
  onLater: () => void;
}

const SIDES: { value: Choice; title: string }[] = [
  { value: 'mine', title: 'Your change' },
  { value: 'theirs', title: 'Already saved by someone else' },
];

const Question: React.FC<{ clash: Clash; group: string; choice?: Choice; onChoose: (c: Choice) => void }> = ({ clash, group, choice, onChoose }) => {
  const lines = clashLines(clash, group);
  return (
    <fieldset className="mb-5">
      <legend className="mb-2 font-bold text-ink">{labelOf(group)}</legend>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {SIDES.map(({ value, title }) => (
          <label
            key={value}
            className={`flex min-h-[44px] cursor-pointer items-start gap-2 rounded-xl border p-3 focus-within:ring-2 focus-within:ring-accent ${
              choice === value ? 'border-accent bg-accent-soft' : 'border-line bg-surface-card'}`}
          >
            <input
              type="radio" name={`${clash.id}-${group}`} aria-label={`${labelOf(group)}: ${title}`}
              checked={choice === value} onChange={() => onChoose(value)} className="mt-0.5 h-5 w-5 shrink-0 accent-accent"
            />
            <span className="min-w-0 flex-1">
              <span className="block text-xs font-bold text-ink-muted">{title}</span>
              {lines.map(line => (
                <span key={line.label} className="mt-1 block whitespace-pre-wrap break-words text-sm text-ink">
                  {lines.length === 1 && line.label === labelOf(group) ? '' : <span className="text-ink-muted">{line.label}: </span>}
                  <strong className="font-semibold">{line[value]}</strong>
                </span>
              ))}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
};

const ClashDialog: React.FC<Props> = ({ clash, onSave, onLater }) => {
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  const { patient, groups } = clash;
  const ready = groups.every(g => choices[g]);

  // The same dialog component as the app's sheets: a question can come up over
  // an open sheet, and that sheet would otherwise take its taps and focus.
  return (
    <Dialog.Root open onOpenChange={open => { if (!open) onLater(); }}>
      <Dialog.Portal>
        <Dialog.Overlay data-testid="clash-backdrop" className="fixed inset-0 z-[500] bg-black/60" />
        <Dialog.Content
          aria-describedby="clash-about"
          className="fixed left-1/2 top-1/2 z-[500] flex max-h-[85svh] w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 flex-col rounded-2xl bg-surface-card shadow-2xl outline-none"
        >
          <header className="flex items-start gap-3 border-b border-line px-5 py-4">
            <GitMerge className="mt-0.5 h-6 w-6 shrink-0 text-vital-warning" aria-hidden="true" />
            <div>
              <Dialog.Title className="font-bold text-ink">Which is right for {patient.name}?</Dialog.Title>
              <p id="clash-about" className="mt-0.5 text-sm text-ink-muted">
                {patient.ward}, bed {patient.bed}. You and someone else changed the same thing. Your change is not saved yet.
              </p>
            </div>
          </header>
          <div className="flex-1 overflow-y-auto px-5 pt-4">
            {groups.map(group => (
              <Question
                key={group} clash={clash} group={group} choice={choices[group]}
                onChoose={c => setChoices(prev => ({ ...prev, [group]: c }))}
              />
            ))}
          </div>
          <footer className="flex gap-3 border-t border-line px-5 py-4">
            <button
              type="button" onClick={onLater}
              className="min-h-[44px] flex-1 rounded-xl border border-line text-sm font-medium text-ink hover:bg-surface-sunken"
            >
              Decide later
            </button>
            <button
              type="button" disabled={!ready} onClick={() => onSave(choices)}
              className="min-h-[44px] flex-1 rounded-xl bg-accent text-sm font-bold text-white hover:bg-accent-pressed disabled:bg-surface-sunken disabled:text-ink-muted"
            >
              {ready ? 'Save' : groups.length > 1 ? 'Choose for each' : 'Choose one'}
            </button>
          </footer>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
};

export default ClashDialog;
