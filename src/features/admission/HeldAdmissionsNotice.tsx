import React, { useEffect, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import ConfirmDialog from '../../../components/ConfirmDialog';
import { usePatients } from '../../../contexts/PatientContext';
import { getHeldAdmissions, type HeldAdmission } from '../../../services/heldAdmissions';
import { onQueueChange } from '../../../services/syncQueue';

/**
 * A new patient recorded without signal whose IP number is someone else's
 * (audit F2). It has no close button: the patient is not admitted until this
 * is answered. Shown per patient, to the user who recorded them.
 */
const HeldAdmissionCard: React.FC<{ held: HeldAdmission }> = ({ held }) => {
  const { sendHeldAdmission, mergeHeldIntoExisting } = usePatients();
  const { patient, holder, waiting } = held;
  const [ipNo, setIpNo] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const inputId = `held-ip-${held.id}`;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const typed = ipNo.trim();
    if (!typed || typed === patient.ipNo) { setError('Type the right IP number.'); return; }
    setError(sendHeldAdmission(held.id, typed));
  };

  return (
    <section
      aria-label={`Not admitted yet: ${patient.name}`}
      className="mb-3 rounded-xl border border-vital-critical-border bg-vital-critical-surface p-4 text-sm text-vital-critical-fg"
    >
      <p className="flex items-start gap-2 font-bold">
        <AlertTriangle className="h-5 w-5 shrink-0" aria-hidden="true" />
        <span>Not admitted yet: {patient.name}, {patient.age} yrs, {patient.ward}{patient.bed ? ` bed ${patient.bed}` : ''}</span>
      </p>
      <p className="mt-1">
        IP number {patient.ipNo} is already used{holder ? ` by ${holder.label}` : ''}. This patient
        {waiting > 0 ? ` and ${waiting} entr${waiting === 1 ? 'y' : 'ies'} recorded for them (labs, notes) are` : ' is'} kept
        on this phone only. Check the slip and type the right number.
      </p>
      <form onSubmit={submit} className="mt-3 flex flex-wrap items-end gap-2">
        <div className="min-w-0 flex-1 basis-48">
          <label htmlFor={inputId} className="mb-1 block text-xs font-bold">Right IP number</label>
          <input
            id={inputId} type="text" autoComplete="off" value={ipNo}
            onChange={e => { setIpNo(e.target.value); setError(null); }}
            className="min-h-[44px] w-full rounded border border-slate-300 bg-white px-3 text-base text-slate-800"
          />
        </div>
        <button type="submit" className="min-h-[44px] rounded bg-teal-600 px-4 font-bold text-white hover:bg-teal-700">
          Admit
        </button>
        {holder?.visible && (
          <button
            type="button" onClick={() => setConfirming(true)}
            className="min-h-[44px] rounded border border-slate-300 bg-white px-4 font-medium text-slate-700 hover:bg-slate-50"
          >
            It is the same patient
          </button>
        )}
      </form>
      {error && <p role="alert" className="mt-2 font-semibold">{error}</p>}
      <ConfirmDialog
        isOpen={confirming}
        variant="warning"
        title="Same patient?"
        message={`Is ${patient.name} the same person as ${holder?.label}? ${
          waiting > 0 ? 'The labs and notes recorded here go to that record. ' : ''
        }The details typed in this admission form, including allergies, are deleted. ${
          patient.drugAllergies?.length ? `Allergies typed here: ${patient.drugAllergies.join(', ')}. ` : ''
        }Check that record first.`}
        confirmLabel="Yes, same patient"
        onConfirm={() => { setConfirming(false); mergeHeldIntoExisting(held.id); }}
        onCancel={() => setConfirming(false)}
      />
    </section>
  );
};

const HeldAdmissionsNotice: React.FC = () => {
  const [held, setHeld] = useState<HeldAdmission[]>([]);
  useEffect(() => {
    const refresh = () => setHeld(getHeldAdmissions());
    // First look on the next tick: PatientProvider names the queue's owner in
    // its own effect, and a parent's effects run after its children's.
    const first = setTimeout(refresh, 0);
    const unsubscribe = onQueueChange(refresh);
    return () => { clearTimeout(first); unsubscribe(); };
  }, []);
  return <>{held.map(h => <HeldAdmissionCard key={`${h.id}-${h.patient.ipNo}`} held={h} />)}</>;
};

export default HeldAdmissionsNotice;
