/**
 * PAC worklist ("Pre-op Clearance" in the menu).
 *
 * Answers the daily question: who is not yet fit for anaesthesia, and when
 * is their OT? One line per patient with a surgery still to come, soonest
 * OT first, the least ready first within a day; a not-fit patient with OT
 * tomorrow or sooner is outlined in red. Fit patients fold into "Cleared".
 * Tapping a line opens that patient's PAC (status + flowchart) in a panel.
 *
 * It used to be one tall card per patient with the whole flowchart open and
 * a block of instructions on top: one patient per phone screen, sorted by
 * bed, with no OT date and no summary of what was still outstanding.
 */
import React, { useMemo, useState } from 'react';
import { CheckCircle2, ChevronDown } from 'lucide-react';
import { Patient } from '../types';
import { localYmd, todayYmd } from '../utils/dates';
import { pacOtDate, pacWorklist } from '../src/features/pac/pacRules';
import PacRow, { otLabel } from '../src/features/pac/PacRow';
import PacSheet from '../src/features/pac/PacSheet';

interface Props {
  patients: Patient[];
  onUpdatePatient: (patient: Patient, opts?: { quiet?: boolean }) => void;
}

const PacManagement: React.FC<Props> = ({ patients, onUpdatePatient }) => {
  const today = todayYmd();
  const tomorrow = useMemo(() => {
    const d = new Date(`${today}T12:00:00`);
    d.setDate(d.getDate() + 1);
    return localYmd(d);
  }, [today]);

  const { waiting, cleared } = useMemo(() => pacWorklist(patients), [patients]);
  const [openIp, setOpenIp] = useState<string | null>(null);
  const [showCleared, setShowCleared] = useState(false);
  // Read the live record, so the panel shows each change as it is saved.
  const open = openIp ? patients.find(p => p.ipNo === openIp) ?? null : null;

  const row = (p: Patient) => (
    <li key={p.ipNo}>
      <PacRow patient={p} today={today} tomorrow={tomorrow} onOpen={() => setOpenIp(p.ipNo)} />
    </li>
  );

  return (
    <div className="space-y-3 pb-24 md:pb-6">
      <p className="text-sm text-ink-muted">
        Patients waiting for surgery, soonest OT first. Tap a patient to update their PAC.
      </p>

      {waiting.length > 0 ? (
        <ul aria-label="Waiting for PAC" className="space-y-2">{waiting.map(row)}</ul>
      ) : (
        <div className="p-8 text-center rounded-card border border-dashed border-line text-ink-muted">
          <CheckCircle2 className="w-8 h-8 mx-auto mb-2 text-vital-normal" aria-hidden="true" />
          <p className="font-semibold text-ink">Everyone waiting for surgery is PAC fit</p>
        </div>
      )}

      {cleared.length > 0 && (
        <section>
          <button
            type="button"
            onClick={() => setShowCleared(v => !v)}
            aria-expanded={showCleared}
            className="w-full min-h-11 px-1 flex items-center gap-2 text-sm font-semibold text-ink-muted"
          >
            <ChevronDown className={`w-4 h-4 transition-transform ${showCleared ? 'rotate-180' : ''}`} aria-hidden="true" />
            Cleared ({cleared.length})
          </button>
          {showCleared && <ul aria-label="PAC cleared" className="space-y-2">{cleared.map(row)}</ul>}
        </section>
      )}

      <PacSheet
        patient={open}
        otText={open ? otLabel(pacOtDate(open), today, tomorrow) : ''}
        onClose={() => setOpenIp(null)}
        onUpdatePatient={onUpdatePatient}
      />
    </div>
  );
};

export default PacManagement;
