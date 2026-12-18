/**
 * Change a patient's PAC: the status (Pending / Review / Fit) and what PAC
 * advised. Used by the PAC screen and Round Mode, so both follow one rule.
 *
 * A status that contradicts the advice below it is not saved; a line says
 * what to do first instead (pacStatusBlock).
 */
import React, { useState } from 'react';
import { Patient, PacStatus } from '../../../types';
import { pacStage } from '../../../utils/calculations';
import PacFlowChart from '../../../components/PacFlowChart';
import { applyPacFlowChange, pacStatusBlock, withPacStatus } from './pacRules';
import { PAC_BADGE } from './PacRow';

interface Props {
  patient: Patient;
  onChange: (patient: Patient) => void;
}

const STATUSES = [PacStatus.Pending, PacStatus.Review, PacStatus.Fit] as const;

const MEANING: Record<PacStatus, string> = {
  [PacStatus.Pending]: 'PAC has not seen the patient yet.',
  [PacStatus.Review]: 'Seen by PAC. The patient needs what was advised below before surgery.',
  [PacStatus.Fit]: 'Fit for surgery.',
  [PacStatus.Unfit]: 'Marked Unfit earlier. Choose a status above to change it.',
};

const PacEditor: React.FC<Props> = ({ patient, onChange }) => {
  const [blocked, setBlocked] = useState<string | null>(null);
  const stage = pacStage(patient);

  const choose = (status: PacStatus) => {
    if (status === stage) { setBlocked(null); return; }
    const reason = pacStatusBlock(patient, status);
    setBlocked(reason);
    if (!reason) onChange(withPacStatus(patient, status));
  };

  return (
    <div className="space-y-3">
      <div role="group" aria-label="PAC status" className="grid grid-cols-3 gap-2">
        {STATUSES.map(s => (
          <button
            key={s}
            type="button"
            aria-pressed={stage === s}
            onClick={() => choose(s)}
            className={`min-h-11 rounded-control border text-sm font-semibold transition-colors ${
              stage === s ? `${PAC_BADGE[s]} ring-2 ring-accent` : 'bg-surface-card border-line text-ink-muted hover:border-accent'
            }`}
          >
            {s.replace('PAC ', '')}
          </button>
        ))}
      </div>

      {blocked ? (
        <p role="alert" className="px-3 py-2 rounded-control border border-vital-warning-border bg-vital-warning-surface text-sm text-vital-warning-fg">
          {blocked}
        </p>
      ) : (
        <p className="text-sm text-ink-muted">{MEANING[stage]}</p>
      )}

      <PacFlowChart
        pacFlow={patient.pacFlow}
        patientIpNo={patient.ipNo}
        onChange={updated => { setBlocked(null); onChange(applyPacFlowChange(patient, updated)); }}
      />
    </div>
  );
};

export default PacEditor;
