/**
 * PacFlowChart — what PAC (pre-anaesthetic check) advised for a patient:
 * branches such as "Medicine fitness" or "Cardiology", each with its own
 * requirements ("Echo", "Hb above 10") to tick off. The status that follows
 * from it (open → Review, all cleared → Fit) is worked out in
 * src/features/pac/pacRules.ts applyPacFlowChange; PacEditor shows both.
 *
 * Top to bottom so it fits a phone. It used to be a sideways tree that ran
 * off the screen, with 16px tick boxes and a requirement delete button that
 * only showed on mouse hover. 
 */
import React, { useEffect, useRef, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { PacFlowBranch, PacFlowData, PacFlowItem } from '../types';
import { useAuth } from '../contexts/AppContext';
import { logAuditEvent } from '../services/auditLog';
import ConfirmDialog from './ConfirmDialog';
import PacBranch from '../src/features/pac/PacBranch';

const emptyFlow = (): PacFlowData => ({ seenByAnaesthesia: false, branches: [] });

interface Props {
  pacFlow?: PacFlowData;
  onChange: (updated: PacFlowData) => void;
  readOnly?: boolean;
  /** Patient IP number — used for medico-legal audit log entries on PAC clearance. */
  patientIpNo?: string;
}

const PacFlowChart: React.FC<Props> = ({ pacFlow, onChange, readOnly = false, patientIpNo }) => {
  const { user } = useAuth();
  const flow = pacFlow ?? emptyFlow();
  const [adding, setAdding] = useState(false);
  const [label, setLabel] = useState('');
  const [confirmRemove, setConfirmRemove] = useState<PacFlowBranch | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => { if (adding) inputRef.current?.focus(); }, [adding]);

  const update = (next: Partial<PacFlowData>) => onChange({ ...flow, ...next });
  const updateBranch = (id: string, patch: Partial<PacFlowBranch>) =>
    update({ branches: flow.branches.map(b => (b.id === id ? { ...b, ...patch } : b)) });
  const itemsOf = (id: string) => flow.branches.find(b => b.id === id)?.items ?? [];

  const addBranch = () => {
    const t = label.trim();
    if (!t) return;
    update({ branches: [...flow.branches, { id: `b-${Date.now()}`, label: t, isDone: false, items: [] }] });
    setLabel('');
    requestAnimationFrame(() => inputRef.current?.focus());   // quick entry of several
  };

  const toggleBranch = (branch: PacFlowBranch) => {
    const nowDone = !branch.isDone;
    updateBranch(branch.id, {
      isDone: nowDone,
      clearedBy: nowDone ? (user?.name ?? 'Unknown') : undefined,
      clearedAt: nowDone ? new Date().toISOString() : undefined,
    });
    // Medico-legal audit trail — who cleared what and when
    if (user && patientIpNo) {
      logAuditEvent(
        user.id, user.name, 'UPDATE', 'pac_branch', patientIpNo,
        `PAC branch '${branch.label}' ${nowDone ? 'cleared' : 'un-cleared'} by ${user.name}`,
      );
    }
  };

  const cleared = flow.branches.filter(b => b.isDone).length;
  const allClear = flow.branches.length > 0 && cleared === flow.branches.length;

  return (
    <div className="space-y-3">
      {flow.branches.length > 0 && (
        <p className={`text-xs font-semibold ${allClear ? 'text-vital-normal-fg' : 'text-ink-muted'}`}>
          {allClear ? 'All clearances done: PAC Fit' : `${cleared} of ${flow.branches.length} cleared`}
        </p>
      )}

      {flow.branches.map(branch => (
        <PacBranch
          key={branch.id}
          branch={branch}
          readOnly={readOnly}
          onToggleDone={() => toggleBranch(branch)}
          onAddItem={t => {
            const item: PacFlowItem = { id: `i-${Date.now()}`, label: t, isDone: false };
            updateBranch(branch.id, { items: [...itemsOf(branch.id), item] });
          }}
          onToggleItem={id => updateBranch(branch.id, { items: itemsOf(branch.id).map(i => (i.id === id ? { ...i, isDone: !i.isDone } : i)) })}
          onDeleteItem={id => updateBranch(branch.id, { items: itemsOf(branch.id).filter(i => i.id !== id) })}
          onDelete={() => setConfirmRemove(branch)}
        />
      ))}

      {!readOnly && (adding ? (
        <div className="flex items-center gap-1">
          <input
            ref={inputRef}
            type="text"
            value={label}
            aria-label="New clearance"
            placeholder="e.g. Medicine fitness, Cardiology"
            onChange={e => setLabel(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter') addBranch();
              if (e.key === 'Escape') { setAdding(false); setLabel(''); }
            }}
            className="flex-1 min-w-0 min-h-11 px-3 rounded-control border border-line bg-surface-card text-sm text-ink focus:outline-none focus:ring-2 focus:ring-accent"
          />
          <button type="button" onClick={addBranch} disabled={!label.trim()} className="shrink-0 min-h-11 px-3 rounded-control bg-accent text-white text-sm font-semibold disabled:opacity-40">
            Add
          </button>
          <button type="button" onClick={() => { setAdding(false); setLabel(''); }} aria-label="Stop adding" className="shrink-0 w-11 h-11 flex items-center justify-center text-ink-muted">
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setAdding(true)}
          className="w-full min-h-11 flex items-center justify-center gap-1.5 rounded-card border border-dashed border-line text-sm font-semibold text-accent-fg hover:border-accent"
        >
          <Plus className="w-4 h-4" aria-hidden="true" />
          {flow.branches.length === 0 ? 'Add what PAC advised (e.g. Medicine fitness)' : 'Add more advice'}
        </button>
      ))}

      <ConfirmDialog
        isOpen={!!confirmRemove}
        title="Remove this clearance?"
        message={confirmRemove ? `Remove "${confirmRemove.label}" and its ${confirmRemove.items.length} requirement${confirmRemove.items.length === 1 ? '' : 's'} from this patient's PAC?` : ''}
        confirmLabel="Remove"
        variant="danger"
        onConfirm={() => {
          if (confirmRemove) update({ branches: flow.branches.filter(b => b.id !== confirmRemove.id) });
          setConfirmRemove(null);
        }}
        onCancel={() => setConfirmRemove(null)}
      />
    </div>
  );
};

export default PacFlowChart;
