/**
 * One patient's PAC: who they are, and the status and advice to change.
 * Shown beside the worklist on a wide screen, in a slide-over otherwise
 * (PacSheet). Staff without PAC write rights see it but cannot change it.
 *
 * Saves here are quiet: the usual "<name> updated" pop-up sat over the
 * bottom of this panel on every tap. Instead a small "Saved" shows by the
 * name once the server has the change (the record's version goes up).
 * Failures and "kept on this phone" still show their pop-up.
 */
import React, { useState } from 'react';
import { Patient } from '../../../types';
import WriteArea from '../permissions/WriteArea';
import AllergyStatus from '../patient/AllergyStatus';
import PacEditor from './PacEditor';

interface Props {
  patient: Patient;
  otText: string;
  onUpdatePatient: (patient: Patient, opts?: { quiet?: boolean }) => void;
  /** Elements for the name and the line under it (the slide-over needs its own, for screen readers). */
  Title?: React.ElementType;
  Description?: React.ElementType;
  /** Shows a "Done" button that closes the panel. */
  onClose?: () => void;
}

const PacPanel: React.FC<Props> = ({ patient, otText, onUpdatePatient, Title = 'h2', Description = 'p', onClose }) => {
  const [sent, setSent] = useState<{ ipNo: string; version: number | undefined } | null>(null);
  const saveState = sent && sent.ipNo === patient.ipNo
    ? (patient.version !== sent.version ? 'Saved' : 'Saving…')
    : null;
  const save = (next: Patient) => {
    if (saveState !== 'Saving…') setSent({ ipNo: next.ipNo, version: patient.version });
    onUpdatePatient(next, { quiet: true });
  };

  return (
    <>
      <div className="shrink-0 flex items-start gap-2 px-4 pt-4 pb-3 border-b border-line">
        <div className="flex-1 min-w-0">
          <div className="flex items-baseline gap-2">
            <Title className="text-lg font-bold text-ink break-words">{patient.name}</Title>
            <span role="status" className="shrink-0 text-xs font-semibold text-ink-muted">
              {saveState === 'Saved' ? <span className="text-vital-normal-fg">Saved ✓</span> : saveState}
            </span>
          </div>
          <Description className="text-sm text-ink-muted">
            {patient.ward} · Bed {patient.bed} · {otText}
          </Description>
          <p className="text-sm text-ink break-words mt-0.5">{patient.diagnosis}</p>
          <AllergyStatus patient={patient} className="mt-0.5 text-sm" />
        </div>
        {onClose && (
          <button type="button" onClick={onClose} className="shrink-0 min-h-11 px-3 rounded-control text-sm font-semibold text-accent-fg hover:bg-accent-soft">
            Done
          </button>
        )}
      </div>

      <div className="overflow-y-auto px-4 py-4 space-y-4" style={{ paddingBottom: 'calc(1rem + env(safe-area-inset-bottom, 0px))' }}>
        <WriteArea permission="pac:write" blockTaps>
          <PacEditor key={patient.ipNo} patient={patient} onChange={save} />
        </WriteArea>
      </div>
    </>
  );
};

export default PacPanel;
