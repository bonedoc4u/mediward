/**
 * A patient's PAC in a bottom panel, opened from the PAC worklist:
 * status (Pending / Review / Unfit / Fit) and the clearance flowchart.
 * Staff without PAC write rights see it but cannot change it (WriteArea).
 */
import React, { useState } from 'react';
import { Patient, PacStatus, PacFlowData } from '../../../types';
import { Sheet, SheetContent, SheetTitle, SheetDescription } from '../../../components/ui/Sheet';
import PacFlowChart from '../../../components/PacFlowChart';
import WriteArea from '../permissions/WriteArea';
import { applyPacFlowChange, pacSeen, withPacStatus } from './pacRules';
import { PAC_BADGE } from './PacRow';

interface Props {
  patient: Patient | null;
  otText: string;
  onClose: () => void;
  onUpdatePatient: (patient: Patient, opts?: { quiet?: boolean }) => void;
}

const STATUSES = [PacStatus.Pending, PacStatus.Review, PacStatus.Unfit, PacStatus.Fit] as const;

/**
 * Saves here are quiet: the usual "<name> updated" pop-up sat over the
 * bottom of this panel on every tap. Instead a small "Saved" shows by the
 * name once the server has the change (the record's version goes up).
 * Failures and "kept on this phone" still show their pop-up.
 */
const PacSheet: React.FC<Props> = ({ patient, otText, onClose, onUpdatePatient }) => {
  const [sent, setSent] = useState<{ ipNo: string; version: number | undefined } | null>(null);
  const saveState = sent && patient && sent.ipNo === patient.ipNo
    ? (patient.version !== sent.version ? 'Saved' : 'Saving…')
    : null;
  const save = (next: Patient) => {
    if (saveState !== 'Saving…') setSent({ ipNo: next.ipNo, version: patient?.version });
    onUpdatePatient(next, { quiet: true });
  };

  return (
  <Sheet open={!!patient} onOpenChange={open => { if (!open) onClose(); }}>
    <SheetContent side="bottom" hideClose className="md:max-w-xl md:mx-auto">
      {patient && (
        <>
          <div className="flex items-start gap-2 px-4 pt-4 pb-3 border-b border-line">
            <div className="flex-1 min-w-0">
              <div className="flex items-baseline gap-2">
                <SheetTitle className="text-lg font-bold text-ink break-words">{patient.name}</SheetTitle>
                <span role="status" className="shrink-0 text-xs font-semibold text-ink-muted">
                  {saveState === 'Saved' ? <span className="text-vital-normal-fg">Saved ✓</span> : saveState}
                </span>
              </div>
              <SheetDescription className="text-sm text-ink-muted">
                {patient.ward} · Bed {patient.bed} · {otText}
              </SheetDescription>
              <p className="text-sm text-ink break-words mt-0.5">{patient.diagnosis}</p>
            </div>
            <button type="button" onClick={onClose} className="shrink-0 min-h-11 px-3 rounded-control text-sm font-semibold text-accent-fg hover:bg-accent-soft">
              Done
            </button>
          </div>

          <div className="overflow-y-auto px-4 py-4 space-y-4" style={{ paddingBottom: 'calc(1rem + env(safe-area-inset-bottom, 0px))' }}>
            <WriteArea permission="pac:write" blockTaps>
              <div role="group" aria-label="PAC status" className="grid grid-cols-4 gap-1">
                {STATUSES.map(s => {
                  const on = patient.pacStatus === s;
                  return (
                    <button
                      key={s}
                      type="button"
                      aria-pressed={on}
                      onClick={() => { if (!on) save(withPacStatus(patient, s)); }}
                      className={`min-h-11 rounded-control border text-sm font-semibold transition-colors ${
                        on ? `${PAC_BADGE[s]} ring-2 ring-accent` : 'bg-surface-card border-line text-ink-muted hover:border-accent'
                      }`}
                    >
                      {s.replace('PAC ', '')}
                    </button>
                  );
                })}
              </div>
              <div className="mt-4">
                <PacFlowChart
                  pacFlow={{ branches: [], ...patient.pacFlow, seenByAnaesthesia: pacSeen(patient) }}
                  patientIpNo={patient.ipNo}
                  onChange={(updated: PacFlowData) => save(applyPacFlowChange(patient, updated))}
                />
              </div>
            </WriteArea>
          </div>
        </>
      )}
    </SheetContent>
  </Sheet>
  );
};

export default PacSheet;
