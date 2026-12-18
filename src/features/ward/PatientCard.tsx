/**
 * PatientCard — one patient on the phone ward list.
 *
 * Shows the five things a round is run from, in reading order: diagnosis,
 * procedure (with its date), POD, comorbidities (all of them), and the last
 * round note. Plus drug allergies, because a card that hides them is unsafe.
 *
 * Layout is dense on purpose (more patients per phone screen): status
 * labels sit beside the name, comorbidities are one line of text, the note
 * is one line, and the only button is Labs. Editing is in the patient page.
 *
 * Colour rule: red appears only for a patient marked Critical and for
 * allergies. Being in an ICU ward is a location, not a warning, so this
 * component does not even know which ward is an ICU.
 */
import React from 'react';
import { AlertCircle, AlertTriangle, CheckCircle2, FlaskConical, Leaf } from 'lucide-react';
import { PacStatus, Patient, PatientStatus } from '../../../types';
import { calculatePOD, getStatusColor, needsPac, hasPendingSurgery, isPacNotFit, pacStage } from '../../../utils/calculations';
import { formatDayMonth } from '../../../utils/dates';
import { findPreviousNote, findTodayRound, noteMeta, timeLabel } from '../rounds/roundNotes';

interface Props {
  patient: Patient;
  /** Today as YYYY-MM-DD (device time zone). */
  today: string;
  /** Briefly marks the card the user just came back from. */
  highlighted?: boolean;
  onOpen?: () => void;
  onAddLab?: () => void;
  /** Extra row under the card body (the pending list puts the surgery-date control here). */
  footer?: React.ReactNode;
}

/** Strip the ward-number prefix from a bed label: "10-05" → "05", "1A" → "1A". */
const shortBed = (bed: string) => (bed.includes('-') ? bed.split('-').pop()! : bed);

const genderInitial = (gender: string) => (gender ? gender.charAt(0).toUpperCase() : '');

const PatientCard: React.FC<Props> = ({ patient, today, highlighted, onOpen, onAddLab, footer }) => {
  const pod = calculatePOD(patient.dos, patient.dod ?? today);
  const isCritical = patient.patientStatus === PatientStatus.Critical;
  const allergies = (patient.drugAllergies ?? []).map(a => a.trim()).filter(Boolean);
  const procedureDate = formatDayMonth(patient.dos);

  const todayRound = findTodayRound(patient.dailyRounds, today);
  const todayNote = (todayRound?.roundNote ?? '').trim();
  const previous = findPreviousNote(patient.dailyRounds, today);
  const roundedAt = timeLabel(todayRound?.roundNoteAt);

  // PAC belongs to a surgery still to come (shared rule, utils/calculations).
  const showPac = hasPendingSurgery(patient);
  const pacNotFit = isPacNotFit(patient);

  /* Status labels: the one fact scanned for mid-round (round due / rounded)
     stays a clear outlined label, not faint grey text. */
  const labels = (
    <>
      {todayRound ? (
        <span className="flex items-center gap-1 px-1.5 py-px rounded-full border border-vital-normal-border bg-vital-normal-surface text-xs font-semibold text-vital-normal-fg">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          {roundedAt ? <>Rounded <span className="font-mono">{roundedAt}</span></> : 'Rounded today'}
        </span>
      ) : (
        <span className="px-1.5 py-px rounded-full border border-accent text-xs font-semibold text-accent-fg">Round due</span>
      )}
      {showPac && (
        needsPac(patient) ? (
          <span className={`flex items-center gap-1 px-1.5 py-px rounded text-xs font-medium border ${getStatusColor(pacStage(patient))}`}>
            {pacNotFit && <AlertCircle className="w-3 h-3" aria-hidden="true" />}
            {patient.pacStatus === PacStatus.Fit && <CheckCircle2 className="w-3 h-3" aria-hidden="true" />}
            {pacStage(patient)}
          </span>
        ) : (
          <span className="flex items-center gap-1 px-1.5 py-px rounded text-xs font-medium border bg-vital-normal-surface text-vital-normal-fg border-vital-normal-border">
            <Leaf className="w-3 h-3" aria-hidden="true" /> Conservative
          </span>
        )
      )}
      {patient.patientStatus !== PatientStatus.Fit && (
        <span className={`flex items-center gap-1 px-1.5 py-px rounded text-xs font-medium border ${getStatusColor(patient.patientStatus)}`}>
          {isCritical && <AlertCircle className="w-3 h-3" aria-hidden="true" />}
          {patient.patientStatus === PatientStatus.DischargeReady && <CheckCircle2 className="w-3 h-3" aria-hidden="true" />}
          {patient.patientStatus === PatientStatus.Review ? 'Needs Review' : patient.patientStatus}
        </span>
      )}
    </>
  );

  const body = (
    <>
      {/* Right padding keeps the name and POD clear of the Labs button. */}
      <div className={`flex items-start gap-3 ${onAddLab ? 'pr-12' : ''}`}>
        <span
          data-critical={isCritical || undefined}
          className={`w-10 h-10 shrink-0 flex items-center justify-center rounded-control text-white text-base font-medium font-mono ${
            isCritical ? 'bg-vital-critical' : 'bg-accent'
          }`}
        >
          {shortBed(patient.bed)}
        </span>
        <span className="flex-1 min-w-0">
          <span className="block text-base font-bold text-ink leading-snug break-words">{patient.name}</span>
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-0.5">
            <span className="text-sm text-ink-muted">
              {patient.age} {genderInitial(patient.gender)} · <span className="font-mono whitespace-nowrap">{patient.ipNo}</span>
            </span>
            {labels}
          </span>
        </span>
        {pod !== undefined && (
          <span className="shrink-0 flex flex-col items-center min-w-11 px-1.5 py-0.5 rounded-control bg-surface-sunken border border-line">
            <span className="text-[11px] font-bold text-ink-muted tracking-wide leading-tight">POD</span>
            <span className="text-lg leading-tight font-mono text-ink">{pod}</span>
          </span>
        )}
      </div>

      {allergies.length > 0 && (
        <span role="note" className="mt-1.5 flex items-start gap-1.5 text-sm font-bold text-vital-critical-fg">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>Allergy: {allergies.join(', ')}</span>
        </span>
      )}

      <span className="mt-1.5 block text-base font-bold text-ink leading-snug break-words">{patient.diagnosis}</span>
      {patient.procedure && (
        <span className="block text-sm text-ink break-words">
          {patient.procedure}{procedureDate ? ` · ${procedureDate}` : ''}
        </span>
      )}

      {/* Every comorbidity, as one line of text (never "+N more"). */}
      {patient.comorbidities.length > 0 && (
        <span className="block text-sm font-semibold text-ink-muted break-words" aria-label="Comorbidities">
          {patient.comorbidities.map((c, i) => (
            <React.Fragment key={c}>
              {i > 0 && <span aria-hidden="true"> · </span>}
              <span>{c}</span>
            </React.Fragment>
          ))}
        </span>
      )}

      {/* The note itself, one line. Whether the patient was rounded today is
          in the labels beside the name. */}
      {(todayNote || previous) && (
        <span className="mt-1.5 pt-1.5 border-t border-line text-sm text-ink leading-snug line-clamp-1">
          {todayNote ? todayNote : (
            <>
              <span className="font-semibold text-ink-muted">{noteMeta(previous!, today)}: </span>
              {previous!.roundNote}
            </>
          )}
        </span>
      )}
    </>
  );

  return (
    <article
      aria-label={`Bed ${shortBed(patient.bed)}, ${patient.name}`}
      className={`relative bg-surface-card border border-line rounded-card mb-2 ${highlighted ? 'row-highlight' : ''}`}
    >
      {onOpen ? (
        <button type="button" onClick={onOpen} className="block w-full text-left p-3 rounded-card hover:bg-surface active:bg-surface-sunken transition-colors">
          {body}
        </button>
      ) : (
        <div className="p-3">{body}</div>
      )}

      {/* Outside the open-patient button (no nested buttons), placed over its
          top-right corner. 44px, with a visible word under the icon. */}
      {onAddLab && (
        <button
          type="button"
          onClick={onAddLab}
          aria-label={`Labs for ${patient.name}`}
          title="Add a lab result"
          className="absolute top-2 right-2 w-11 h-11 flex flex-col items-center justify-center gap-0.5 rounded-control bg-surface-sunken text-ink hover:bg-accent-soft hover:text-accent-fg transition-colors"
        >
          <FlaskConical className="w-4 h-4 text-ink-muted" aria-hidden="true" />
          <span className="text-[11px] font-semibold leading-none">Labs</span>
        </button>
      )}

      {footer && <div className="px-3 pb-2">{footer}</div>}
    </article>
  );
};

export default React.memo(PatientCard);
