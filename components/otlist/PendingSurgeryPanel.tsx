import React, { useState, useMemo } from 'react';
import { useDraggable } from '@dnd-kit/core';
import { Search, GripVertical, Plus } from 'lucide-react';
import { Patient } from '../../types';
import { PENDING_ID_PREFIX } from '../../utils/otListTypes';
import AllergyStatus from '../../src/features/patient/AllergyStatus';

function daysPending(doa: string): number {
  const admitted = new Date(doa + 'T00:00:00');
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const diffMs = today.getTime() - admitted.getTime();
  return Math.max(0, Math.round(diffMs / (1000 * 60 * 60 * 24)));
}

interface PendingCardProps {
  patient: Patient;
  onAssign: (patient: Patient) => void;
}

function PendingCard({ patient, onAssign }: PendingCardProps) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `${PENDING_ID_PREFIX}${patient.ipNo}`,
  });
  // No `transform` here: plain useDraggable (unlike useSortable) has no
  // built-in "hide the source, only show the overlay" behaviour, so
  // translating this card would make both it and the DragOverlay track the
  // pointer at once. The card stays put while dragging; DragOverlay (in
  // OTListManagement) shows the moving preview instead.
  const style: React.CSSProperties = {
    zIndex: isDragging ? 1000 : 'auto',
    opacity: isDragging ? 0.5 : 1,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      className="flex items-start gap-2 p-3 bg-surface-card rounded-lg border border-line hover:border-accent transition-colors"
    >
      <button
        {...attributes}
        {...listeners}
        type="button"
        className="cursor-grab touch-none text-ink-muted shrink-0 min-w-11 min-h-11 flex items-center justify-center"
        aria-label={`Drag ${patient.name}`}
      >
        <GripVertical className="w-4 h-4" />
      </button>
      <div className="flex-1 min-w-0">
        <div className="font-medium text-ink text-sm truncate">
          {patient.name} <span className="text-ink-muted font-normal">({patient.ipNo})</span>
        </div>
        <div className="text-xs text-ink truncate">{patient.diagnosis}</div>
        <AllergyStatus patient={patient} className="mt-0.5 text-xs" />
        <div className="text-xs text-ink-muted mt-0.5">Pending {daysPending(patient.doa)}d</div>
      </div>
      {/* bg-accent-soft/hover:bg-accent-soft (no visible hover shift) matches the verified
          real precedent in WardDashboard.tsx (lines ~545, ~758) for this exact idiom. */}
      <button
        type="button"
        onClick={() => onAssign(patient)}
        className="bg-accent-soft text-accent-fg rounded-md hover:bg-accent-soft shrink-0 min-w-11 min-h-11 flex items-center justify-center"
        aria-label={`Add ${patient.name} to current list`}
      >
        <Plus className="w-4 h-4" />
      </button>
    </div>
  );
}

interface PendingSurgeryPanelProps {
  pendingPatients: Patient[];
  onAssign: (patient: Patient) => void;
}

const PendingSurgeryPanel: React.FC<PendingSurgeryPanelProps> = ({ pendingPatients, onAssign }) => {
  const [searchTerm, setSearchTerm] = useState('');

  const sorted = useMemo(
    () => [...pendingPatients].sort((a, b) => a.doa.localeCompare(b.doa)),
    [pendingPatients],
  );

  const filtered = sorted.filter(p =>
    p.name.toLowerCase().includes(searchTerm.toLowerCase()) || p.ipNo.toLowerCase().includes(searchTerm.toLowerCase()),
  );

  return (
    <div className="w-full lg:w-80 shrink-0 bg-surface-sunken rounded-xl border border-line p-3 flex flex-col gap-3 max-h-[calc(100vh-200px)]">
      <div>
        <h2 className="text-sm font-bold text-ink uppercase tracking-wide">
          Pending Surgery ({pendingPatients.length})
        </h2>
        <div className="relative mt-2">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-ink-muted" />
          <input
            type="text"
            placeholder="Search name or IP..."
            value={searchTerm}
            onChange={e => setSearchTerm(e.target.value)}
            className="w-full pl-8 pr-3 py-1.5 text-sm bg-surface-card border border-line rounded-lg focus:outline-none focus:ring-2 focus:ring-accent"
          />
        </div>
      </div>
      <div className="flex-1 overflow-y-auto space-y-2">
        {filtered.length === 0 ? (
          <div className="text-center py-8 text-ink-muted text-sm">No patients pending surgery.</div>
        ) : (
          filtered.map(patient => (
            <PendingCard key={patient.ipNo} patient={patient} onAssign={onAssign} />
          ))
        )}
      </div>
    </div>
  );
};

export default PendingSurgeryPanel;
