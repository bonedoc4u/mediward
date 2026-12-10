/**
 * CompactPatientRow — one patient on the phone ward list in Compact mode.
 *
 * Two lines for finding a patient fast: bed, name, diagnosis, POD and whether
 * they were rounded today. Drug allergies stay visible (a list that hides them
 * is unsafe), and so does a status that asks for attention. Everything else
 * is one tap away in the record. Full cards (PatientCard) remain the default.
 */
import React from 'react';
import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import { Patient, PatientStatus } from '../../../types';
import { calculatePOD } from '../../../utils/calculations';
import { findTodayRound, timeLabel } from '../rounds/roundNotes';

interface Props {
  patient: Patient;
  /** Today as YYYY-MM-DD (device time zone). */
  today: string;
  highlighted?: boolean;
  onOpen?: () => void;
}

const shortBed = (bed: string) => (bed.includes('-') ? bed.split('-').pop()! : bed);

/** The status words worth a glance; a stable patient ("Fit") shows none. */
function statusWord(status: Patient['patientStatus']): string | null {
  if (status === PatientStatus.Critical) return 'Critical';
  if (status === PatientStatus.Review) return 'Needs review';
  if (status === PatientStatus.DischargeReady) return 'Discharge ready';
  return null;
}

const CompactPatientRow: React.FC<Props> = ({ patient, today, highlighted, onOpen }) => {
  const pod = calculatePOD(patient.dos, patient.dod ?? today);
  const isCritical = patient.patientStatus === PatientStatus.Critical;
  const allergies = (patient.drugAllergies ?? []).map(a => a.trim()).filter(Boolean);
  const todayRound = findTodayRound(patient.dailyRounds, today);
  const roundedAt = timeLabel(todayRound?.roundNoteAt);
  const status = statusWord(patient.patientStatus);

  const body = (
    <>
      <span
        className={`w-10 h-10 shrink-0 flex items-center justify-center rounded-control text-white text-sm font-medium font-mono ${
          isCritical ? 'bg-vital-critical' : 'bg-accent'
        }`}
      >
        {shortBed(patient.bed)}
      </span>
      <span className="flex-1 min-w-0">
        <span className="flex items-baseline gap-2 min-w-0">
          <span className="truncate text-base font-bold text-ink">{patient.name}</span>
          {pod !== undefined && <span className="shrink-0 text-xs font-semibold text-ink-muted font-mono">POD {pod}</span>}
        </span>
        <span className="block truncate text-sm text-ink">{patient.diagnosis}</span>
        {allergies.length > 0 && (
          <span role="note" className="flex items-center gap-1 text-xs font-bold text-vital-critical-fg min-w-0">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">Allergy: {allergies.join(', ')}</span>
          </span>
        )}
      </span>
      <span className="shrink-0 flex flex-col items-end gap-1 text-xs font-semibold">
        {status && (
          <span className={isCritical ? 'text-vital-critical-fg' : 'text-ink-muted'}>{status}</span>
        )}
        {todayRound ? (
          <span className="flex items-center gap-1 text-vital-normal-fg">
            <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
            {roundedAt ? <span className="font-mono">{roundedAt}</span> : 'Rounded'}
          </span>
        ) : (
          <span className="px-1.5 py-0.5 rounded-full border border-accent text-accent-fg">Round due</span>
        )}
      </span>
    </>
  );

  const rowClass = 'w-full flex items-center gap-3 p-2.5 min-h-14 text-left rounded-card';
  return (
    <article
      aria-label={`Bed ${shortBed(patient.bed)}, ${patient.name}`}
      className={`bg-surface-card border border-line rounded-card mb-1.5 ${highlighted ? 'row-highlight' : ''}`}
    >
      {onOpen ? (
        <button type="button" onClick={onOpen} className={`${rowClass} hover:bg-surface active:bg-surface-sunken transition-colors`}>
          {body}
        </button>
      ) : (
        <div className={rowClass}>{body}</div>
      )}
    </article>
  );
};

export default React.memo(CompactPatientRow);
