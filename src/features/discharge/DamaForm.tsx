/** Discharge against medical advice. */
import React, { useRef, useState } from 'react';
import { CheckCircle, Save } from 'lucide-react';
import type { DamaSummary, Patient } from '../../../types';
import { nowLocalMinute } from '../../../utils/dates';
import CheckOldText from './CheckOldText';

const DEFAULT_DAMA = (p: Patient): DamaSummary => ({
  dateTime: nowLocalMinute(),
  clinicalCondition: `${p.name} (${p.age}y/${p.gender}), admitted ${p.doa} with ${p.diagnosis}. Current status: ${p.patientStatus}.`,
  patientReason: '',
  risksExplained: '', // only whoever explained them can say so
  witnessName: '',
  signatureObtained: false,
  attendingDoctor: '',
  residentDoctor: '',
});

const DamaForm: React.FC<{ patient: Patient; onUpdate: (p: Patient, opts?: { startedFrom?: Patient }) => void }> = ({ patient, onUpdate }) => {
  const [form, setForm] = useState<DamaSummary>(patient.damaSummary ?? DEFAULT_DAMA(patient));
  const [saved, setSaved] = useState(false);
  const upd = <K extends keyof DamaSummary>(k: K, v: DamaSummary[K]) => { setForm(f => ({ ...f, [k]: v })); setSaved(false); setRisksMissing(false); };
  const [risksMissing, setRisksMissing] = useState(false);
  const startedFrom = useRef(patient);
  const handleSave = () => {
    if (!form.risksExplained.trim()) {
      setRisksMissing(true);
      document.getElementById('dama-risksExplained')?.focus();
      return;
    }
    const next = { ...patient, damaSummary: form };
    onUpdate(next, { startedFrom: startedFrom.current });
    startedFrom.current = next;
    setSaved(true);
  };
  return (
    <div className="space-y-4">
      <div className="bg-vital-warning-surface border border-vital-warning-border rounded-xl p-4">
        <h2 className="font-bold text-vital-warning-fg text-sm mb-1">Discharge Against Medical Advice (DAMA)</h2>
        <p className="text-xs text-vital-warning-fg">Document this DAMA carefully — patient/relative has refused continued in-patient care.</p>
      </div>
      <CheckOldText texts={[form.risksExplained]} />
      <div className="bg-surface-card rounded-xl border border-line p-5 space-y-4">
        <div>
          <label className="text-[11px] font-bold uppercase tracking-widest text-ink-muted">Date & Time of DAMA</label>
          <input type="datetime-local" value={form.dateTime} onChange={e => upd('dateTime', e.target.value)} className="w-full mt-1 text-sm border border-line rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-vital-warning" />
        </div>
        {([['clinicalCondition','Clinical Condition at Time of DAMA',3],['patientReason','Reason Given by Patient / Relative',2],['risksExplained','Risks Explained (document verbatim)',3],['witnessName','Witness Name',1]] as [keyof DamaSummary, string, number][]).map(([key, label, rows]) => (
          <div key={key}>
            <label htmlFor={`dama-${key}`} className="text-[11px] font-bold uppercase tracking-widest text-ink-muted">{label}</label>
            {rows === 1
              ? <input id={`dama-${key}`} type="text" value={form[key] as string} onChange={e => upd(key, e.target.value as DamaSummary[typeof key])} className="w-full mt-1 text-sm border border-line rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-vital-warning" />
              : <textarea id={`dama-${key}`} rows={rows} value={form[key] as string} onChange={e => upd(key, e.target.value as DamaSummary[typeof key])} className="w-full mt-1 text-sm border border-line rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-vital-warning resize-none" />
            }
            {key === 'risksExplained' && risksMissing && (
              <p role="alert" className="mt-1 text-xs font-semibold text-vital-critical-fg">Write which risks were explained, and to whom, before saving.</p>
            )}
          </div>
        ))}
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="text-[11px] font-bold uppercase tracking-widest text-ink-muted">Attending Doctor</label>
            <input type="text" value={form.attendingDoctor} onChange={e => upd('attendingDoctor', e.target.value)} placeholder="Dr. ..." className="w-full mt-1 text-sm border border-line rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-vital-warning" />
          </div>
          <div>
            <label className="text-[11px] font-bold uppercase tracking-widest text-ink-muted">Resident Doctor</label>
            <input type="text" value={form.residentDoctor} onChange={e => upd('residentDoctor', e.target.value)} placeholder="Dr. ..." className="w-full mt-1 text-sm border border-line rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-vital-warning" />
          </div>
        </div>
        <label className="flex items-center gap-3 cursor-pointer">
          <input type="checkbox" checked={form.signatureObtained} onChange={e => upd('signatureObtained', e.target.checked)} className="w-4 h-4 accent-vital-warning" />
          <span className="text-sm font-medium text-ink">Patient / Next-of-kin signature obtained on DAMA form</span>
        </label>
        <button onClick={handleSave} className={`flex items-center gap-2 px-5 py-2 text-sm font-semibold rounded-lg transition-colors ${saved ? 'bg-vital-normal-surface text-vital-normal-fg hover:opacity-90' : 'bg-vital-warning-surface text-vital-warning-fg hover:opacity-90'}`}>
          {saved ? <CheckCircle className="w-4 h-4" /> : <Save className="w-4 h-4" />}
          {saved ? 'Saved!' : 'Save DAMA Record'}
        </button>
      </div>
    </div>
  );
};

export default DamaForm;
