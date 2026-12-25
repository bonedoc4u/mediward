/** The death summary. Saving it also discharges the patient, on the day of death. */
import React, { useRef, useState } from 'react';
import { CheckCircle, Save } from 'lucide-react';
import { PatientStatus, type DeathSummary, type Patient } from '../../../types';
import { nowLocalMinute } from '../../../utils/dates';
import ConfirmDeathDialog from './ConfirmDeathDialog';
import { deathTimeError, readableTime } from './deathTime';

/** Safari on a Mac shows today's date in an empty box, just like a filled one: hide it until the box is used. */
const EMPTY_LOOKS_EMPTY = '[&:not(:focus)::-webkit-datetime-edit]:opacity-0';

const DEFAULT_DEATH = (p: Patient): DeathSummary => ({
  dateTimeOfDeath: '', // never suggested, see deathTime.ts
  immediateCause: '',
  antecedentCause: p.diagnosis,
  underlyingCause: p.comorbidities.join(', '),
  otherConditions: '',
  clinicalCourse: `${p.name} (${p.age}y/${p.gender}) was admitted on ${p.doa} with ${p.diagnosis}. ${p.procedure ? `Underwent ${p.procedure}${p.dos ? ` on ${p.dos}` : ''}.` : 'Managed conservatively.'}`,
  unnaturalDeath: false,
  policeIntimated: false,
  postMortemDone: false,
  certificateNo: '',
  attendingDoctor: '',
  residentDoctor: '',
});

const DeathForm: React.FC<{ patient: Patient; onUpdate: (p: Patient, opts?: { startedFrom?: Patient }) => void }> = ({ patient, onUpdate }) => {
  const [form, setForm] = useState<DeathSummary>(patient.deathSummary ?? DEFAULT_DEATH(patient));
  const [saved, setSaved] = useState(false);
  const [timeError, setTimeError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const discharges = patient.patientStatus !== PatientStatus.Discharged;
  const upd = <K extends keyof DeathSummary>(k: K, v: DeathSummary[K]) => { setForm(f => ({ ...f, [k]: v })); setSaved(false); setTimeError(null); };
  const startedFrom = useRef(patient);
  const timeBox = useRef<HTMLInputElement>(null);
  const handleSave = () => {
    const error = deathTimeError(form.dateTimeOfDeath, patient.doa);
    setTimeError(error);
    if (error) { timeBox.current?.focus(); return; }
    // Asked again only when the time is new: a certificate number added later is not.
    if (discharges || form.dateTimeOfDeath !== patient.deathSummary?.dateTimeOfDeath) setConfirming(true);
    else save();
  };
  const save = () => {
    setConfirming(false);
    const next = { ...patient, deathSummary: form, patientStatus: PatientStatus.Discharged, dod: form.dateTimeOfDeath.split('T')[0] };
    onUpdate(next, { startedFrom: startedFrom.current });
    startedFrom.current = next;
    setSaved(true);
  };
  return (
    <div className="space-y-4">
      {/* Deliberately neutral, and hardcoded dark in both themes: death is a fact to record, not a warning. */}
      <div className="bg-slate-800 rounded-xl p-4">
        <h2 className="font-bold text-white text-sm mb-1">Death Summary</h2>
        <p className="text-xs text-slate-300">Complete all fields. This document supports the medical death certificate.</p>
      </div>
      <div className="bg-surface-card rounded-xl border border-line p-5 space-y-4">
        <div>
          <label htmlFor="time-of-death" className="text-[11px] font-bold uppercase tracking-widest text-ink-muted">Date & Time of Death</label>
          <input
            id="time-of-death" ref={timeBox} type="datetime-local" max={nowLocalMinute()}
            value={form.dateTimeOfDeath} onChange={e => upd('dateTimeOfDeath', e.target.value)}
            aria-invalid={!!timeError} aria-describedby="time-of-death-note"
            className={`w-full mt-1 min-h-[44px] text-sm border rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-ink-muted ${form.dateTimeOfDeath ? '' : EMPTY_LOOKS_EMPTY} ${timeError ? 'border-vital-critical' : 'border-line'}`}
          />
          <p id="time-of-death-note" role={timeError ? 'alert' : undefined} className={`mt-1 text-xs ${timeError ? 'font-semibold text-vital-critical-fg' : 'text-ink-muted'}`}>
            {timeError ?? (form.dateTimeOfDeath ? readableTime(form.dateTimeOfDeath) : 'Not entered yet. The app does not suggest a time.')}
          </p>
        </div>
        <div className="bg-surface-sunken rounded-lg p-3 space-y-3">
          <p className="text-[11px] font-bold uppercase tracking-widest text-ink-muted">Cause of Death (Certificate Format)</p>
          {([['immediateCause','Ia — Immediate cause','e.g. Septic shock'],['antecedentCause','Ib — Antecedent cause','e.g. Postoperative wound infection'],['underlyingCause','Ic — Underlying cause (underlying disease)','e.g. Carcinoma colon'],['otherConditions','II — Other significant conditions','e.g. Hypertension, DM']] as [keyof DeathSummary, string, string][]).map(([key, label, ph]) => (
            <div key={key}>
              <label className="text-xs text-ink-muted mb-0.5 block">{label}</label>
              <input type="text" placeholder={ph} value={form[key] as string} onChange={e => upd(key, e.target.value as DeathSummary[typeof key])} className="w-full text-sm border border-line rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-ink-muted" />
            </div>
          ))}
        </div>
        <div>
          <label className="text-[11px] font-bold uppercase tracking-widest text-ink-muted">Clinical Course Summary</label>
          <textarea rows={4} value={form.clinicalCourse} onChange={e => upd('clinicalCourse', e.target.value)} className="w-full mt-1 text-sm border border-line rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-ink-muted resize-none" />
        </div>
        <div className="space-y-2">
          {([['unnaturalDeath','Unnatural / Suspicious death'],['policeIntimated','Police / Medico-legal intimation given'],['postMortemDone','Post-mortem performed / requested']] as [keyof DeathSummary, string][]).map(([key, label]) => (
            <label key={key} className="flex items-center gap-3 cursor-pointer">
              <input type="checkbox" checked={form[key] as boolean} onChange={e => upd(key, e.target.checked as DeathSummary[typeof key])} className="w-4 h-4 accent-ink-muted" />
              <span className="text-sm text-ink">{label}</span>
            </label>
          ))}
        </div>
        <div>
          <label className="text-[11px] font-bold uppercase tracking-widest text-ink-muted">Death Certificate No.</label>
          <input type="text" value={form.certificateNo} onChange={e => upd('certificateNo', e.target.value)} className="w-full mt-1 text-sm border border-line rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-ink-muted" />
        </div>
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="text-[11px] font-bold uppercase tracking-widest text-ink-muted">Attending Doctor</label>
            <input type="text" value={form.attendingDoctor} onChange={e => upd('attendingDoctor', e.target.value)} placeholder="Dr. ..." className="w-full mt-1 text-sm border border-line rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-ink-muted" />
          </div>
          <div>
            <label className="text-[11px] font-bold uppercase tracking-widest text-ink-muted">Resident Doctor</label>
            <input type="text" value={form.residentDoctor} onChange={e => upd('residentDoctor', e.target.value)} placeholder="Dr. ..." className="w-full mt-1 text-sm border border-line rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-ink-muted" />
          </div>
        </div>
        <button onClick={handleSave} className={`flex items-center gap-2 px-5 py-2 text-sm font-semibold rounded-lg transition-colors ${saved ? 'bg-vital-normal-surface text-vital-normal-fg hover:opacity-90' : 'bg-accent hover:bg-accent-pressed text-white'}`}>
          {saved ? <CheckCircle className="w-4 h-4" /> : <Save className="w-4 h-4" />}
          {saved ? 'Saved!' : 'Save Death Summary'}
        </button>
      </div>
      {confirming && (
        <ConfirmDeathDialog
          name={patient.name} ipNo={patient.ipNo} time={readableTime(form.dateTimeOfDeath)} discharges={discharges}
          onBack={() => setConfirming(false)} onConfirm={save}
        />
      )}
    </div>
  );
};

export default DeathForm;
