/**
 * One line of the PAC worklist: who, when their OT is, how far PAC has got,
 * and what is still outstanding. Tapping it opens the patient's PAC panel.
 */
import React from 'react';
import { ChevronRight } from 'lucide-react';
import { Patient, PacStatus } from '../../../types';
import { formatDayMonth } from '../../../utils/dates';
import { pacStage } from '../../../utils/calculations';
import AllergyStatus from '../patient/AllergyStatus';
import { allergyText } from '../patient/allergyAnswer';
import { isPacUrgent, pacOtDate, pacOutstanding } from './pacRules';

interface Props {
  patient: Patient;
  today: string;
  tomorrow: string;
  onOpen: () => void;
  /** This patient's PAC is the one showing beside the list. */
  selected?: boolean;
}

/** PAC Pending stays neutral (it is the normal pre-op state, not an alarm). */
export const PAC_BADGE: Record<string, string> = {
  [PacStatus.Fit]: 'bg-vital-normal-surface text-vital-normal-fg border-vital-normal-border',
  [PacStatus.Pending]: 'bg-surface-sunken text-ink-muted border-line',
  [PacStatus.Review]: 'bg-vital-warning-surface text-vital-warning-fg border-vital-warning-border',
  [PacStatus.Unfit]: 'bg-vital-critical-surface text-vital-critical-fg border-vital-critical-border',
};

export function otLabel(ot: string | undefined, today: string, tomorrow: string): string {
  if (!ot) return 'No OT date yet';
  if (ot === today) return 'OT today';
  if (ot === tomorrow) return 'OT tomorrow';
  if (ot < today) return `OT date passed (${formatDayMonth(ot)})`;
  return `OT ${formatDayMonth(ot)}`;
}

const shortBed = (bed: string) => (bed.includes('-') ? bed.split('-').pop()! : bed);

const PacRow: React.FC<Props> = ({ patient, today, tomorrow, onOpen, selected = false }) => {
  const ot = pacOtDate(patient);
  const urgent = isPacUrgent(patient, tomorrow);
  const outstanding = pacOutstanding(patient);
  const stage = pacStage(patient);

  return (
    <button
      type="button"
      onClick={onOpen}
      aria-current={selected || undefined}
      aria-label={`${patient.name}, ${patient.ward} bed ${patient.bed}, ${patient.diagnosis}. ${allergyText(patient)}. ${stage}. ${otLabel(ot, today, tomorrow)}. Open PAC`}
      className={`w-full min-h-11 flex items-center gap-3 px-3 py-2.5 rounded-card border text-left transition-colors hover:border-accent ${
        selected ? 'border-accent bg-accent-soft' : `bg-surface-card ${urgent ? 'border-vital-critical-border' : 'border-line'}`
      }`}
    >
      <span className="shrink-0 w-10 h-10 rounded-control bg-accent text-white text-sm font-bold flex items-center justify-center tabular-nums">
        {shortBed(patient.bed)}
      </span>
      <span className="flex-1 min-w-0">
        <span className="flex items-center gap-2">
          <span className="font-semibold text-ink truncate">{patient.name}</span>
          <span className={`shrink-0 px-1.5 py-px rounded text-xs font-semibold border ${PAC_BADGE[stage] ?? PAC_BADGE[PacStatus.Pending]}`}>
            {stage.replace('PAC ', '')}
          </span>
        </span>
        <span className="block text-sm text-ink-muted truncate">
          {patient.ward} · {patient.diagnosis}
        </span>
        <AllergyStatus patient={patient} className="text-sm" />
        <span className={`block text-sm ${urgent ? 'font-semibold text-vital-critical-fg' : 'text-ink-muted'}`}>
          {otLabel(ot, today, tomorrow)}
        </span>
        {stage === PacStatus.Pending && <span className="block text-sm text-ink">{outstanding[0]}</span>}
        {(stage === PacStatus.Review || stage === PacStatus.Unfit) && (
          <span className="block text-sm text-ink break-words">
            {outstanding.length > 0 ? `Waiting for: ${outstanding.join(', ')}` : 'Seen, no advice added yet'}
          </span>
        )}
      </span>
      <ChevronRight className="shrink-0 w-4 h-4 text-ink-faint" aria-hidden="true" />
    </button>
  );
};

export default PacRow;
