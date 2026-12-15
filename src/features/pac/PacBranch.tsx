/**
 * One PAC clearance branch ("Medicine fitness", "Cardiology"…) with its
 * requirements, as a card that fits a phone.
 *
 * It used to be a 176px box in a sideways tree: 16px tick boxes, a 12px bin,
 * and a requirement's delete button that only appeared on mouse hover, so it
 * could not be deleted on a phone. Every control here is 44px.
 */
import React, { useEffect, useRef, useState } from 'react';
import { Check, Plus, Trash2, X } from 'lucide-react';
import { PacFlowBranch } from '../../../types';

interface Props {
  branch: PacFlowBranch;
  readOnly: boolean;
  onToggleDone: () => void;
  onAddItem: (label: string) => void;
  onToggleItem: (id: string) => void;
  onDeleteItem: (id: string) => void;
  /** Asks first; the parent shows the confirmation. */
  onDelete: () => void;
}

const PacBranch: React.FC<Props> = ({ branch, readOnly, onToggleDone, onAddItem, onToggleItem, onDeleteItem, onDelete }) => {
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => { if (adding) inputRef.current?.focus(); }, [adding]);

  const add = () => {
    const t = text.trim();
    if (!t) return;
    onAddItem(t);
    setText('');
    requestAnimationFrame(() => inputRef.current?.focus());   // quick entry of several
  };

  return (
    <div className={`rounded-card border ${branch.isDone ? 'border-vital-normal-border bg-vital-normal-surface' : 'border-line bg-surface-card'}`}>
      <div className="flex items-center gap-1 pl-3">
        <div className="flex-1 min-w-0 py-2">
          <p className={`text-sm font-semibold break-words ${branch.isDone ? 'text-vital-normal-fg' : 'text-ink'}`}>{branch.label}</p>
          {branch.isDone && branch.clearedBy && (
            <p className="text-xs text-ink-muted">Cleared by {branch.clearedBy}</p>
          )}
        </div>
        <button
          type="button"
          onClick={onToggleDone}
          disabled={readOnly}
          aria-pressed={branch.isDone}
          className={`shrink-0 min-h-11 px-3 flex items-center gap-1 rounded-control text-sm font-semibold transition-colors disabled:opacity-60 ${
            branch.isDone ? 'bg-vital-normal-fg text-white' : 'bg-surface-sunken text-ink hover:bg-accent-soft'
          }`}
        >
          <Check className="w-4 h-4" aria-hidden="true" />
          {branch.isDone ? 'Cleared' : 'Mark cleared'}
        </button>
        {!readOnly && (
          <button
            type="button"
            onClick={onDelete}
            aria-label={`Remove ${branch.label}`}
            className="shrink-0 w-11 h-11 flex items-center justify-center rounded-control text-ink-faint hover:text-vital-critical-fg hover:bg-vital-critical-surface"
          >
            <Trash2 className="w-4 h-4" aria-hidden="true" />
          </button>
        )}
      </div>

      {(branch.items.length > 0 || !readOnly) && (
        <ul className="border-t border-line">
          {branch.items.map(item => (
            <li key={item.id} className="flex items-center">
              <button
                type="button"
                role="checkbox"
                aria-checked={item.isDone}
                onClick={() => onToggleItem(item.id)}
                disabled={readOnly}
                className="flex-1 min-w-0 min-h-11 pl-3 flex items-center gap-2 text-left text-sm disabled:opacity-60"
              >
                <span className={`shrink-0 w-5 h-5 rounded border flex items-center justify-center ${item.isDone ? 'bg-vital-normal border-vital-normal text-white' : 'border-line bg-surface-card'}`}>
                  {item.isDone && <Check className="w-3.5 h-3.5" aria-hidden="true" />}
                </span>
                <span className={`break-words ${item.isDone ? 'line-through text-ink-muted' : 'text-ink'}`}>{item.label}</span>
              </button>
              {!readOnly && (
                <button
                  type="button"
                  onClick={() => onDeleteItem(item.id)}
                  aria-label={`Remove ${item.label}`}
                  className="shrink-0 w-11 h-11 flex items-center justify-center text-ink-faint hover:text-vital-critical-fg"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              )}
            </li>
          ))}
          {!readOnly && (
            <li className="px-2 py-1">
              {adding ? (
                <div className="flex items-center gap-1">
                  <input
                    ref={inputRef}
                    type="text"
                    value={text}
                    aria-label={`New requirement for ${branch.label}`}
                    placeholder="e.g. Echo, Hb above 10"
                    onChange={e => setText(e.target.value)}
                    onKeyDown={e => {
                      if (e.key === 'Enter') add();
                      if (e.key === 'Escape') { setAdding(false); setText(''); }
                    }}
                    className="flex-1 min-w-0 min-h-11 px-3 rounded-control border border-line bg-surface-card text-sm text-ink focus:outline-none focus:ring-2 focus:ring-accent"
                  />
                  <button type="button" onClick={add} disabled={!text.trim()} className="shrink-0 min-h-11 px-3 rounded-control bg-accent text-white text-sm font-semibold disabled:opacity-40">
                    Add
                  </button>
                  <button type="button" onClick={() => { setAdding(false); setText(''); }} aria-label="Stop adding" className="shrink-0 w-11 h-11 flex items-center justify-center text-ink-muted">
                    <X className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>
              ) : (
                <button type="button" onClick={() => setAdding(true)} className="min-h-11 px-1 flex items-center gap-1 text-sm font-medium text-accent-fg">
                  <Plus className="w-4 h-4" aria-hidden="true" /> Add requirement
                </button>
              )}
            </li>
          )}
        </ul>
      )}
    </div>
  );
};

export default PacBranch;
