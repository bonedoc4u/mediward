import React, { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import { useApp, useConfig } from '../contexts/AppContext';
import { Patient, PatientStatus, DischargeSummary as DS, DamaSummary, DeathSummary } from '../types';
import { jsPDF } from 'jspdf';
import {
  ArrowLeft, FileDown, Save, Search, FileText,
  CheckCircle, LogOut, RotateCcw, AlertTriangle, Plus, X as XIcon, Pill,
} from 'lucide-react';
import BottomSheetPicker from './ui/BottomSheetPicker';
import FullListNotice from './discharge/FullListNotice';
import { todayYmd } from '../utils/dates';
import { useReturnToBed } from '../src/features/beds/useReturnToBed';
import AllergyStatus from '../src/features/patient/AllergyStatus';
import { allergyPrintText } from '../src/features/patient/allergyPrint';
import { FRACTURE_REGIONS, capitalizeSide } from '../utils/fractureClassifications';

/** "Neck of Femur (Right): Garden IV, Pauwels III" per fracture, joined with "; ". */
function formatFractures(patient: Patient): string {
  return (patient.fractures ?? []).map(f => {
    const label = FRACTURE_REGIONS.find(r => r.key === f.region)?.label ?? f.region;
    const side = f.side ? ` (${capitalizeSide(f.side)})` : '';
    const classifications = f.classifications.map(c => `${c.system} ${c.grade}`).join(', ');
    return `${label}${side}${classifications ? `: ${classifications}` : ''}`;
  }).join('; ');
}

// ─── Auto-generate hospital course from patient data ───
function buildDefaultCourse(patient: Patient): string {
  const parts: string[] = [];
  parts.push(
    `${patient.name} (${patient.age}y / ${patient.gender}) was admitted on ${patient.doa} with ${patient.diagnosis}.`
  );
  if (patient.comorbidities.length > 0) {
    parts.push(`Known comorbidities: ${patient.comorbidities.join(', ')}.`);
  }
  if (patient.procedure) {
    parts.push(
      `${patient.dos ? `On ${patient.dos}, ` : ''}${patient.procedure} was performed under anesthesia. Post-operative course was uneventful.`
    );
  } else {
    parts.push('Patient was managed conservatively.');
  }
  const sortedRounds = [...(patient.dailyRounds || [])]
    .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
  if (sortedRounds.length > 0) {
    parts.push('\nPost-operative progress:');
    sortedRounds.slice(-4).forEach(r => {
      if (r.note) parts.push(`${r.date}: ${r.note}`);
    });
  }
  return parts.join(' ');
}

function buildDefaultSummary(patient: Patient): DS {
  return {
    hospitalCourse: buildDefaultCourse(patient),
    conditionAtDischarge: 'Stable, afebrile, vitals within normal limits. Wound healthy.',
    dischargeMedications: '',
    followUpInstructions: 'Review in OPD.',
    followUpDate: '',
    woundCare: 'Keep wound clean and dry. Change dressing as advised.',
    restrictions: 'As advised by surgeon.',
    attendingDoctor: '',
    residentDoctor: '',
    icd10Code: '',
    icd10Secondary: '',
    finalDiagnosis: patient.diagnosis,
  };
}

// ─── Common ICD-10 codes for surgical wards ───────────────────────
// Covers ortho, general surgery, gynaec, urology, ENT, neurosurgery
const COMMON_ICD10: { code: string; desc: string }[] = [
  // Orthopaedics
  { code: 'S72.0', desc: 'Fracture of neck of femur' },
  { code: 'S72.1', desc: 'Pertrochanteric fracture of femur' },
  { code: 'S72.3', desc: 'Fracture of shaft of femur' },
  { code: 'S82.1', desc: 'Fracture of proximal tibia' },
  { code: 'S82.3', desc: 'Fracture of shaft of tibia' },
  { code: 'S52.5', desc: 'Fracture of lower end of radius' },
  { code: 'M16.1', desc: 'Primary coxarthrosis (Hip OA)' },
  { code: 'M17.1', desc: 'Primary gonarthrosis (Knee OA)' },
  { code: 'M51.1', desc: 'Lumbar disc degeneration with radiculopathy' },
  { code: 'M48.0', desc: 'Spinal stenosis' },
  { code: 'M80.0', desc: 'Osteoporosis with pathological fracture' },
  // General Surgery
  { code: 'K40.9', desc: 'Inguinal hernia, unilateral, without obstruction' },
  { code: 'K41.9', desc: 'Femoral hernia, unilateral, without obstruction' },
  { code: 'K80.1', desc: 'Calculus of gallbladder with acute cholecystitis' },
  { code: 'K35.8', desc: 'Acute appendicitis' },
  { code: 'K57.3', desc: 'Diverticular disease of large intestine' },
  { code: 'K92.1', desc: 'Melaena (GI bleed)' },
  { code: 'C18.9', desc: 'Malignant neoplasm of colon, unspecified' },
  { code: 'C20', desc: 'Malignant neoplasm of rectum' },
  // Urology
  { code: 'N20.0', desc: 'Calculus of kidney (nephrolithiasis)' },
  { code: 'N20.1', desc: 'Calculus of ureter' },
  { code: 'N40.0', desc: 'Benign prostatic hyperplasia (BPH)' },
  { code: 'C61', desc: 'Malignant neoplasm of prostate' },
  { code: 'C67.9', desc: 'Malignant neoplasm of bladder, unspecified' },
  // ENT
  { code: 'J35.1', desc: 'Hypertrophy of tonsils (tonsillectomy)' },
  { code: 'J34.2', desc: 'Deviated nasal septum' },
  { code: 'H26.9', desc: 'Cataract, unspecified' },
  // Gynaecology
  { code: 'D25.9', desc: 'Leiomyoma of uterus, unspecified (fibroid)' },
  { code: 'N83.2', desc: 'Ovarian cyst' },
  { code: 'C53.9', desc: 'Malignant neoplasm of cervix uteri, unspecified' },
  // Neurosurgery
  { code: 'G91.0', desc: 'Communicating hydrocephalus' },
  { code: 'I61.9', desc: 'Intracerebral haemorrhage, unspecified' },
  { code: 'I63.9', desc: 'Cerebral infarction, unspecified' },
  { code: 'G35', desc: 'Multiple sclerosis' },
  // Comorbidities
  { code: 'I10', desc: 'Essential (primary) hypertension' },
  { code: 'E11.9', desc: 'Type 2 diabetes mellitus, without complications' },
  { code: 'I25.1', desc: 'Atherosclerotic heart disease (CAD)' },
  { code: 'N18.9', desc: 'Chronic kidney disease, unspecified (CKD)' },
  { code: 'J44.1', desc: 'Chronic obstructive pulmonary disease with exacerbation (COPD)' },
  { code: 'J45.9', desc: 'Asthma, unspecified' },
];

// ─── Inline ICD-10 search (single row) ────────────────────────────
const Icd10Picker: React.FC<{
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
}> = ({ value, onChange, placeholder }) => {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);

  const matches = useMemo(() => {
    if (!query.trim()) return [];
    const q = query.toLowerCase();
    return COMMON_ICD10.filter(
      i => i.code.toLowerCase().includes(q) || i.desc.toLowerCase().includes(q)
    ).slice(0, 8);
  }, [query]);

  return (
    <div className="relative w-full">
      <input
        type="text"
        value={value || query}
        onChange={e => { onChange(e.target.value); setQuery(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        placeholder={placeholder ?? 'ICD-10 code or search…'}
        className="w-full text-xs px-2 py-1.5 border border-line rounded-lg bg-surface-sunken focus:outline-none focus:ring-1 focus:ring-accent"
      />
      {open && matches.length > 0 && (
        <ul className="absolute z-30 left-0 right-0 mt-1 bg-surface-card border border-line rounded-lg shadow-lg max-h-48 overflow-y-auto">
          {matches.map(item => (
            <li key={item.code}>
              <button
                type="button"
                onMouseDown={() => { onChange(`${item.code} — ${item.desc}`); setQuery(''); setOpen(false); }}
                // blue reclassified to accent: purely decorative differentiation for a
                // search-result row, not attached to any lab/clinical value (per the
                // mapping table's own carve-out + the verified precedent in
                // RoundMode.tsx of reclassifying non-lab blue instances to accent,
                // task-4-report.md).
                className="w-full text-left px-3 py-2 text-xs hover:bg-accent-soft flex items-baseline gap-2"
              >
                <span className="font-mono font-bold text-accent-fg shrink-0">{item.code}</span>
                <span className="text-ink">{item.desc}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

// ─── Multi-diagnosis list (final diagnosis + ICD-10 per entry) ─────
interface DiagnosisEntry { text: string; icd10: string; }

/** Encodes/decodes DiagnosisEntry[] ↔ two newline-separated strings */
function encodeDiagnoses(entries: DiagnosisEntry[]): { finalDiagnosis: string; icd10Code: string } {
  return {
    finalDiagnosis: entries.map(e => e.text).join('\n'),
    icd10Code: entries.map(e => e.icd10).join('\n'),
  };
}
function decodeDiagnoses(finalDiagnosis: string, icd10Code: string): DiagnosisEntry[] {
  const texts = (finalDiagnosis || '').split('\n');
  const codes = (icd10Code || '').split('\n');
  const len = Math.max(texts.length, 1);
  return Array.from({ length: len }, (_, i) => ({
    text: texts[i] ?? '',
    icd10: codes[i] ?? '',
  }));
}

const MultiDiagnosisField: React.FC<{
  finalDiagnosis: string;
  icd10Code: string;
  icd10Secondary: string;
  onChange: (patch: { finalDiagnosis: string; icd10Code: string; icd10Secondary: string }) => void;
}> = ({ finalDiagnosis, icd10Code, icd10Secondary, onChange }) => {
  const [entries, setEntries] = useState<DiagnosisEntry[]>(() =>
    decodeDiagnoses(finalDiagnosis, icd10Code)
  );

  const commit = (next: DiagnosisEntry[]) => {
    setEntries(next);
    const { finalDiagnosis: fd, icd10Code: ic } = encodeDiagnoses(next.filter(e => e.text.trim() || e.icd10.trim()));
    onChange({ finalDiagnosis: fd, icd10Code: ic, icd10Secondary });
  };

  const updateEntry = (idx: number, patch: Partial<DiagnosisEntry>) => {
    commit(entries.map((e, i) => i === idx ? { ...e, ...patch } : e));
  };
  const removeEntry = (idx: number) => {
    const next = entries.filter((_, i) => i !== idx);
    commit(next.length ? next : [{ text: '', icd10: '' }]);
  };
  const addEntry = () => commit([...entries, { text: '', icd10: '' }]);

  return (
    <div className="mb-5">
      <div className="text-[11px] font-bold uppercase tracking-widest text-ink-muted mb-2 border-b border-line pb-1 flex items-center justify-between">
        <span>Final Diagnosis (at Discharge)</span>
        <button
          type="button"
          onClick={addEntry}
          // hover:text-blue-800/hover:bg-blue-50 were a stray mismatched color next to an
          // otherwise-teal base (text-accent-fg) — the same "copy-paste artifact" pattern
          // RoundMode.tsx found and folded into its sibling teal fill (task-4-report.md).
          // Folded into the accent family here too, using accent-pressed for the hover-text
          // darken step (mirrors how bg-accent-pressed serves as the pressed/hover shade).
          className="flex items-center gap-1 text-[10px] normal-case font-semibold text-accent-fg hover:text-accent-pressed px-2 py-0.5 rounded-md hover:bg-accent-soft transition-colors"
        >
          <Plus className="w-3 h-3" /> Add Diagnosis
        </button>
      </div>

      <div className="space-y-2">
        {entries.map((entry, idx) => (
          <div key={idx} className="flex items-start gap-2 group">
            {/* Diagnosis number badge */}
            {/* bg-slate-200 as a background fill isn't a literal mapping-table row
                (only 50/100 are tabled for surface-sunken); extrapolated to the same
                chip/well family for consistency (same idiom as RadiologyComparator's
                text-slate-200/300 -> ink-faint extrapolation, task-6-report.md). */}
            <span className="shrink-0 w-5 h-5 mt-1.5 rounded-full bg-surface-sunken text-ink text-[10px] font-bold flex items-center justify-center">
              {idx + 1}
            </span>

            {/* Diagnosis text + ICD-10 — stacked on mobile, side-by-side on sm+ */}
            <div className="flex-1 min-w-0 flex flex-col sm:flex-row gap-1.5">
              <input
                type="text"
                value={entry.text}
                onChange={e => updateEntry(idx, { text: e.target.value })}
                placeholder="Diagnosis description…"
                className="w-full text-sm border-0 border-b border-dashed border-line focus:border-accent focus:outline-none bg-transparent py-1 text-ink"
              />

              {/* ICD-10 picker */}
              <div className="sm:w-48 shrink-0">
                <Icd10Picker
                  value={entry.icd10}
                  onChange={v => updateEntry(idx, { icd10: v })}
                  placeholder="ICD-10…"
                />
              </div>
            </div>

            {/* Remove row */}
            {entries.length > 1 && (
              <button
                type="button"
                onClick={() => removeEntry(idx)}
                className="shrink-0 mt-1.5 p-0.5 text-ink-muted hover:text-vital-critical opacity-0 group-hover:opacity-100 transition-opacity"
              >
                <XIcon className="w-4 h-4" />
              </button>
            )}
          </div>
        ))}
      </div>

      {/* Secondary / comorbidity ICD-10 codes */}
      <div className="mt-4">
        <div className="text-[11px] font-bold uppercase tracking-widest text-ink-muted mb-1 border-b border-line pb-1 flex items-center justify-between">
          <span>Secondary ICD-10 Codes (comorbidities)</span>
          <span className="text-[9px] font-normal text-ink-muted normal-case">ICD-10 / ICD-11</span>
        </div>
        <input
          type="text"
          value={icd10Secondary}
          onChange={e => onChange({ finalDiagnosis, icd10Code, icd10Secondary: e.target.value })}
          placeholder="e.g. I10 — Hypertension, E11.9 — Type 2 DM"
          className="w-full text-sm border-0 border-b border-dashed border-line focus:border-accent focus:outline-none bg-transparent py-1 text-ink"
        />
      </div>
    </div>
  );
};

// ─── Editable section field ───
const DocField = ({
  label, value, onChange, rows = 3, readOnly = false,
}: {
  label: string; value: string; onChange?: (v: string) => void; rows?: number; readOnly?: boolean;
}) => {
  const ref = useRef<HTMLTextAreaElement>(null);

  // Auto-grow on mount and whenever value changes
  useEffect(() => {
    if (ref.current) {
      ref.current.style.height = 'auto';
      ref.current.style.height = ref.current.scrollHeight + 'px';
    }
  }, [value]);

  return (
    <div className="mb-5">
      <div className="text-[11px] font-bold uppercase tracking-widest text-ink-muted mb-1 border-b border-line pb-1">
        {label}
      </div>
      {readOnly ? (
        <p className="text-sm text-ink leading-relaxed min-h-[1.5rem] whitespace-pre-wrap break-words">{value || '—'}</p>
      ) : (
        <textarea
          ref={ref}
          rows={rows}
          value={value}
          onChange={e => {
            // Auto-grow on user input
            e.target.style.height = 'auto';
            e.target.style.height = e.target.scrollHeight + 'px';
            onChange?.(e.target.value);
          }}
          className="w-full text-sm text-ink leading-relaxed resize-none overflow-hidden border-0 border-b border-dashed border-line focus:border-accent focus:outline-none bg-transparent py-1 placeholder-ink-faint"
          placeholder={`Enter ${label.toLowerCase()}...`}
        />
      )}
    </div>
  );
};

// ─── Medication Picker (discharge medications with autocomplete) ────────────
const FREQUENCIES = ['OD', 'BD', 'TDS', 'QID', 'SOS', 'PRN', 'Stat', 'Weekly', 'Alternate day'];
const DURATIONS   = ['3 days', '5 days', '7 days', '10 days', '2 weeks', '1 month', '3 months', 'Continue', 'Till review'];

interface MedEntry { name: string; dose: string; freq: string; duration: string; }

function parseMedLines(raw: string): MedEntry[] {
  if (!raw.trim()) return [];
  return raw.split('\n').filter(Boolean).map(line => {
    // Format: "Tab. Metformin 500mg — BD — 1 month"
    const parts = line.split(' — ');
    return { name: parts[0] ?? line, dose: '', freq: parts[1] ?? '', duration: parts[2] ?? '' };
  });
}
function formatMedEntry(e: MedEntry): string {
  const parts = [e.name];
  if (e.freq)     parts.push(e.freq);
  if (e.duration) parts.push(e.duration);
  return parts.join(' — ');
}

const MedicationPicker: React.FC<{
  patient: Patient;
  value: string;
  onChange: (v: string) => void;
}> = ({ patient, value, onChange }) => {
  const { medications } = useConfig();
  const [entries, setEntries] = useState<MedEntry[]>(() => parseMedLines(value));
  const [search, setSearch] = useState('');
  const [showDrop, setShowDrop] = useState(false);
  const [addForm, setAddForm] = useState<{ name: string; dose: string; freq: string; duration: string } | null>(null);

  const commit = (next: MedEntry[]) => {
    setEntries(next);
    onChange(next.map(formatMedEntry).join('\n'));
  };

  const suggestions = useMemo(() => {
    if (!search.trim()) return [];
    const q = search.toLowerCase();
    return medications
      .filter(m => m.active && (
        m.name.toLowerCase().includes(q) ||
        m.brand.toLowerCase().includes(q) ||
        m.category.toLowerCase().includes(q)
      ))
      .slice(0, 10);
  }, [search, medications]);

  const selectMed = (name: string, form: string, strength: string) => {
    const label = `${form === 'Injection' ? 'Inj.' : form === 'Syrup' ? 'Syr.' : form === 'Tablet' ? 'Tab.' : form === 'Capsule' ? 'Cap.' : form === 'Infusion' ? 'Inf.' : form.slice(0, 4) + '.'} ${name}${strength ? ' ' + strength : ''}`;
    setAddForm({ name: label, dose: '', freq: 'OD', duration: '5 days' });
    setSearch('');
    setShowDrop(false);
  };

  const confirmAdd = () => {
    if (!addForm) return;
    commit([...entries, addForm]);
    setAddForm(null);
  };

  const removeEntry = (idx: number) => {
    commit(entries.filter((_, i) => i !== idx));
  };

  return (
    <div className="mb-5">
      <div className="text-[11px] font-bold uppercase tracking-widest text-ink-muted mb-2 border-b border-line pb-1 flex items-center gap-1.5">
        <Pill className="w-3.5 h-3.5" />
        <span>Discharge Medications</span>
      </div>

      {/* Existing entries.
          JUDGMENT CALL: this whole row's blue (and the add-form panel's indigo, below)
          are reclassified to accent, not vital-low or neutral-chip. Neither shade is
          attached to a lab/clinical value in this file (this is a medication-list UI,
          not a lab screen), so the mapping table's own carve-out applies ("if a blue
          instance is really just a neutral info banner unrelated to any lab/clinical
          value, prefer accent"). Unlike RoundMode.tsx's purely-informational purple
          comorbidity tags (which went to a neutral chip, task-4-report.md), these rows
          represent an actively-confirmed/selected state (the user searched for and
          added this medication), which is the "selection tint" role bg-accent-soft is
          explicitly defined for in the mapping table — so accent, not neutral, here. */}
      {entries.length > 0 && (
        <div className="mb-3 space-y-1.5">
          {entries.map((e, i) => (
            <div key={i} className="flex items-start gap-2 group bg-accent-soft border border-accent rounded-lg px-3 py-2">
              <span className="shrink-0 w-5 h-5 mt-0.5 rounded-full bg-surface-card text-accent-fg text-[10px] font-bold flex items-center justify-center">{i + 1}</span>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold text-ink leading-tight">{e.name}</p>
                <div className="flex gap-2 mt-1 flex-wrap">
                  {e.freq && <span className="text-[10px] font-medium bg-surface-card border border-accent text-accent-fg px-1.5 py-0.5 rounded">{e.freq}</span>}
                  {e.duration && <span className="text-[10px] font-medium bg-surface-card border border-line text-ink px-1.5 py-0.5 rounded">{e.duration}</span>}
                </div>
              </div>
              <button type="button" onClick={() => removeEntry(i)}
                className="shrink-0 mt-0.5 p-0.5 text-ink-muted hover:text-vital-critical opacity-0 group-hover:opacity-100 transition-opacity">
                <XIcon className="w-4 h-4" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Add form (shown after selecting a med). Indigo -> accent, same reasoning as the
          existing-entries row above: a pending/in-progress action, not a lab value. */}
      {addForm && (
        <div className="mb-3 border border-accent bg-accent-soft rounded-xl p-3 space-y-2">
          <p className="text-xs font-semibold text-accent-fg">{addForm.name}</p>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="text-[10px] font-bold uppercase text-ink-muted mb-0.5 block">Frequency</label>
              <BottomSheetPicker
                title="Frequency"
                value={addForm.freq}
                options={FREQUENCIES.map(f => ({ value: f, label: f }))}
                onChange={val => setAddForm(f => f && ({ ...f, freq: val }))}
                triggerClassName="w-full text-xs border border-line rounded-lg px-2 py-1.5 bg-surface-card focus:outline-none flex items-center justify-between gap-1"
              />
            </div>
            <div>
              <label className="text-[10px] font-bold uppercase text-ink-muted mb-0.5 block">Duration</label>
              <BottomSheetPicker
                title="Duration"
                value={addForm.duration}
                options={DURATIONS.map(d => ({ value: d, label: d }))}
                onChange={val => setAddForm(f => f && ({ ...f, duration: val }))}
                triggerClassName="w-full text-xs border border-line rounded-lg px-2 py-1.5 bg-surface-card focus:outline-none flex items-center justify-between gap-1"
              />
            </div>
          </div>
          <div className="flex gap-2 justify-end">
            <button type="button" onClick={() => setAddForm(null)}
              className="text-xs px-3 py-1.5 border border-line rounded-lg hover:bg-surface-sunken">Cancel</button>
            <button type="button" onClick={confirmAdd}
              className="text-xs px-3 py-1.5 bg-accent text-white rounded-lg hover:bg-accent-pressed">Add to list</button>
          </div>
        </div>
      )}

      <AllergyStatus patient={patient} className="mb-2 text-sm" />

      {/* Search box */}
      <div className="relative">
        <div className="flex items-center gap-2 border border-line rounded-xl px-3 py-2 bg-surface-sunken focus-within:ring-1 focus-within:ring-accent focus-within:border-accent">
          <Search className="w-3.5 h-3.5 text-ink-muted shrink-0" />
          <input
            type="text"
            value={search}
            onChange={e => { setSearch(e.target.value); setShowDrop(true); }}
            onFocus={() => setShowDrop(true)}
            onBlur={() => setTimeout(() => setShowDrop(false), 150)}
            placeholder={medications.length ? 'Search medication by name or brand…' : 'No medications loaded — seed list in Admin settings'}
            className="flex-1 text-xs bg-transparent focus:outline-none text-ink placeholder-ink-faint"
          />
          <button type="button" onClick={() => { setShowDrop(false); setSearch(''); setAddForm({ name: search.trim(), dose: '', freq: 'OD', duration: '5 days' }); }}
            disabled={!search.trim()}
            className="shrink-0 flex items-center gap-1 text-[10px] font-semibold text-accent-fg hover:text-accent-pressed disabled:opacity-30">
            <Plus className="w-3 h-3" /> Custom
          </button>
        </div>

        {showDrop && suggestions.length > 0 && (
          <ul className="absolute z-30 left-0 right-0 mt-1 bg-surface-card border border-line rounded-xl shadow-lg max-h-56 overflow-y-auto">
            {suggestions.map(m => (
              <li key={m.id}>
                <button type="button"
                  onMouseDown={() => selectMed(m.name, m.form, m.strength)}
                  className="w-full text-left px-3 py-2.5 hover:bg-accent-soft flex items-start gap-3">
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-semibold text-ink">{m.name} {m.strength && <span className="font-normal text-ink-muted">{m.strength}</span>}</p>
                    {m.brand && <p className="text-[10px] text-ink-muted">{m.brand}</p>}
                  </div>
                  <span className="shrink-0 text-[9px] font-medium bg-surface-sunken text-ink-muted px-1.5 py-0.5 rounded mt-0.5">{m.form}</span>
                  {/* Category tag: unlike the row above, this is a plain reference label
                      (like its sibling form-badge right next to it), not a selected/
                      confirmed state -> neutral chip, not accent, matching RoundMode.tsx's
                      purple-comorbidity-tag precedent (task-4-report.md) for the same
                      "informational tag, not a primary action" reasoning. */}
                  <span className="shrink-0 text-[9px] font-medium bg-surface-sunken text-ink-muted px-1.5 py-0.5 rounded mt-0.5">{m.category}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
};

// ─── DAMA Form ───────────────────────────────────────────────────────────────
const DEFAULT_DAMA = (p: Patient): DamaSummary => ({
  dateTime: new Date().toISOString().slice(0, 16),
  clinicalCondition: `${p.name} (${p.age}y/${p.gender}), admitted ${p.doa} with ${p.diagnosis}. Current status: ${p.patientStatus}.`,
  patientReason: '',
  risksExplained: 'The risks of leaving against medical advice, including deterioration, complications, and potential mortality, were explained to the patient/relative in their preferred language.',
  witnessName: '',
  signatureObtained: false,
  attendingDoctor: '',
  residentDoctor: '',
});

const DamaFormComponent: React.FC<{ patient: Patient; onUpdate: (p: Patient, opts?: { startedFrom?: Patient }) => void }> = ({ patient, onUpdate }) => {
  const [form, setForm] = useState<DamaSummary>(patient.damaSummary ?? DEFAULT_DAMA(patient));
  const [saved, setSaved] = useState(false);
  const upd = <K extends keyof DamaSummary>(k: K, v: DamaSummary[K]) => { setForm(f => ({ ...f, [k]: v })); setSaved(false); };
  const startedFrom = useRef(patient);
  const handleSave = () => {
    const next = { ...patient, damaSummary: form };
    onUpdate(next, { startedFrom: startedFrom.current });
    startedFrom.current = next;
    setSaved(true);
  };
  return (
    <div className="space-y-4">
      {/* Confirmed by reading (not assumed): this is the DAMA warning banner the task
          brief anticipated. Maps to the full vital-warning triplet. The original used
          two amber text shades (900 for the bold title, 700 for the body) but only one
          text-vital-warning-fg token exists -> both map to it (minor loss of the
          title/body weight distinction, documented judgment call). */}
      <div className="bg-vital-warning-surface border border-vital-warning-border rounded-xl p-4">
        <h2 className="font-bold text-vital-warning-fg text-sm mb-1">Discharge Against Medical Advice (DAMA)</h2>
        <p className="text-xs text-vital-warning-fg">Document this DAMA carefully — patient/relative has refused continued in-patient care.</p>
      </div>
      <div className="bg-surface-card rounded-xl border border-line p-5 space-y-4">
        <div>
          <label className="text-[11px] font-bold uppercase tracking-widest text-ink-muted">Date & Time of DAMA</label>
          <input type="datetime-local" value={form.dateTime} onChange={e => upd('dateTime', e.target.value)} className="w-full mt-1 text-sm border border-line rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-vital-warning" />
        </div>
        {([['clinicalCondition','Clinical Condition at Time of DAMA',3],['patientReason','Reason Given by Patient / Relative',2],['risksExplained','Risks Explained (document verbatim)',3],['witnessName','Witness Name',1]] as [keyof DamaSummary, string, number][]).map(([key, label, rows]) => (
          <div key={key}>
            <label className="text-[11px] font-bold uppercase tracking-widest text-ink-muted">{label}</label>
            {rows === 1
              ? <input type="text" value={form[key] as string} onChange={e => upd(key, e.target.value as DamaSummary[typeof key])} className="w-full mt-1 text-sm border border-line rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-vital-warning" />
              : <textarea rows={rows} value={form[key] as string} onChange={e => upd(key, e.target.value as DamaSummary[typeof key])} className="w-full mt-1 text-sm border border-line rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-vital-warning resize-none" />
            }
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
        {/* JUDGMENT CALL: NOT solid bg-vital-normal/bg-vital-warning + text-white, despite
            that being listed as an option in the mapping table for the green case. Same
            contrast finding made twice already in this plan (Task 4's Conservative button;
            OTListManagement's Export Excel button): dark-mode --color-vital-normal (#4ade80)
            and --color-vital-warning (#fbbf24) are both light/bright colors, and white text
            on either computes to poor contrast as a solid button fill. Uses the pale
            surface/fg trio + hover:opacity-90 instead, same fix applied at both other
            Save buttons in this file (Death form below, main toolbar). */}
        <button onClick={handleSave} className={`flex items-center gap-2 px-5 py-2 text-sm font-semibold rounded-lg transition-colors ${saved ? 'bg-vital-normal-surface text-vital-normal-fg hover:opacity-90' : 'bg-vital-warning-surface text-vital-warning-fg hover:opacity-90'}`}>
          {saved ? <CheckCircle className="w-4 h-4" /> : <Save className="w-4 h-4" />}
          {saved ? 'Saved!' : 'Save DAMA Record'}
        </button>
      </div>
    </div>
  );
};

// ─── Death Summary Form ───────────────────────────────────────────────────────
const DEFAULT_DEATH = (p: Patient): DeathSummary => ({
  dateTimeOfDeath: new Date().toISOString().slice(0, 16),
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

const DeathFormComponent: React.FC<{ patient: Patient; onUpdate: (p: Patient, opts?: { startedFrom?: Patient }) => void }> = ({ patient, onUpdate }) => {
  const [form, setForm] = useState<DeathSummary>(patient.deathSummary ?? DEFAULT_DEATH(patient));
  const [saved, setSaved] = useState(false);
  const upd = <K extends keyof DeathSummary>(k: K, v: DeathSummary[K]) => { setForm(f => ({ ...f, [k]: v })); setSaved(false); };
  const startedFrom = useRef(patient);
  const handleSave = () => {
    const next = { ...patient, deathSummary: form, patientStatus: PatientStatus.Discharged, dod: form.dateTimeOfDeath.split('T')[0] };
    onUpdate(next, { startedFrom: startedFrom.current });
    startedFrom.current = next;
    setSaved(true);
  };
  return (
    <div className="space-y-4">
      {/*
        Death Summary banner — JUDGMENT CALL, left hardcoded (bg-slate-800 + text-white +
        text-slate-300), not tokenized. Not a mechanical mapping-table lookup; documented
        here + commit message + task-7-report.md.

        Confirmed by reading (not assumed): unlike the DAMA banner above (which is a real
        vital-warning case), this banner deliberately does NOT use red or amber. Death is a
        completed, factual event to be documented, not a warning to act on or a danger to
        flag — so it uses the same restrained "dark, solemn, non-clinical-color" treatment
        the app already uses for identity/hero chrome elsewhere, per the mapping table's own
        carve-out for bg-slate-700/800/900 as a deliberate dark block ("leave it hardcoded
        and note why").

        Two token-only options were considered and rejected, same reasoning as the verified
        Patient Header precedent (RoundMode.tsx line ~553-577, RadiologyComparator.tsx line
        ~540-568, both read and confirmed):
          1. bg-surface-card — in LIGHT mode surface-card is WHITE, which would erase this
             banner into the identical white of the card directly below it, losing the
             visual separation that signals "this sub-form carries extra gravity" — a real
             visual regression, not a mere color-space conversion.
          2. bg-accent — would recolor a deliberately-neutral/solemn banner as the app's
             upbeat brand teal, which is the wrong semantic (this isn't a primary action).
        This is safe (not the illegibility bug this whole plan warns about): text-white/
        text-slate-300 paired with a hardcoded raw dark color can never flip to
        white-on-white the way bg-ink + text-white would.
      */}
      <div className="bg-slate-800 rounded-xl p-4">
        <h2 className="font-bold text-white text-sm mb-1">Death Summary</h2>
        <p className="text-xs text-slate-300">Complete all fields. This document supports the medical death certificate.</p>
      </div>
      <div className="bg-surface-card rounded-xl border border-line p-5 space-y-4">
        <div>
          <label className="text-[11px] font-bold uppercase tracking-widest text-ink-muted">Date & Time of Death</label>
          {/* JUDGMENT CALL: focus:ring-slate-400 (here and every other field in this form)
              -> ring-ink-muted, not ring-accent and not border-line. Not a literal
              mapping-table row (rings aren't tabled). Reasoning: this form's fields
              deliberately don't use the app's teal accent ring or the DAMA form's amber
              ring — consistent with the Death banner's own deliberate avoidance of both
              colors above. border-line was rejected as the "obvious" structural mapping
              because its value (#dce4e4) is tuned for subtle dividers and would render a
              barely-visible focus ring — a real accessibility regression for keyboard
              navigation. ink-muted is a stronger neutral, visible in both themes, and
              keeps the same "neutral, non-branded" distinction intentional here. */}
          <input type="datetime-local" value={form.dateTimeOfDeath} onChange={e => upd('dateTimeOfDeath', e.target.value)} className="w-full mt-1 text-sm border border-line rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-ink-muted" />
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
              {/* accent-slate-700 -> accent-ink-muted, same "deliberately neutral, not
                  branded/clinical" reasoning as the ring-ink-muted judgment call above,
                  applied to the native checkbox tint. */}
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
        {/* Same solid-fill contrast fix as the DAMA Save button above for the "saved"
            (green) state. The "unsaved" state here is plain bg-slate-800 (non-clinical,
            the app's default dark CTA button, same as everywhere else in this file) ->
            bg-accent/accent-pressed + text-white, the established safe pairing
            (OTListManagement.tsx's Export PDF conversion, task-5-report.md: "bg-ink flips
            to a near-white value in dark mode ... bg-accent/accent-pressed is guaranteed
            dark in both themes and is the standard safe pairing with text-white"). */}
        <button onClick={handleSave} className={`flex items-center gap-2 px-5 py-2 text-sm font-semibold rounded-lg transition-colors ${saved ? 'bg-vital-normal-surface text-vital-normal-fg hover:opacity-90' : 'bg-accent hover:bg-accent-pressed text-white'}`}>
          {saved ? <CheckCircle className="w-4 h-4" /> : <Save className="w-4 h-4" />}
          {saved ? 'Saved!' : 'Save Death Summary'}
        </button>
      </div>
    </div>
  );
};

// ─── Discharge Document Form ───
const DischargeForm: React.FC<{
  patient: Patient;
  onUpdate: (p: Patient, opts?: { startedFrom?: Patient }) => void;
  onBack: () => void;
  onReadmit: (p: Patient) => void;
}> = ({ patient, onUpdate, onBack, onReadmit }) => {
  const { hospitalName, department } = useConfig();
  const [summary, setSummary] = useState<DS>(
    patient.dischargeSummary || buildDefaultSummary(patient)
  );
  const [saved, setSaved] = useState(false);
  const [confirmReadmit, setConfirmReadmit] = useState(false);
  const [docMode, setDocMode] = useState<'discharge' | 'dama' | 'death'>('discharge');

  // The record as it was when this form was filled in, or last saved.
  const startedFrom = useRef(patient);

  // Reset if patient changes
  useEffect(() => {
    startedFrom.current = patient;
    setSummary(patient.dischargeSummary || buildDefaultSummary(patient));
  }, [patient.ipNo]);

  const update = useCallback((key: keyof DS, value: string) => {
    setSummary(s => ({ ...s, [key]: value }));
    setSaved(false);
  }, []);

  const handleSave = useCallback(() => {
    const next = { ...patient, dischargeSummary: summary };
    onUpdate(next, { startedFrom: startedFrom.current });
    startedFrom.current = next;
    setSaved(true);
    setTimeout(() => setSaved(false), 2500);
  }, [patient, summary, onUpdate]);

  const handleExportPdf = useCallback(() => {
    const doc = new jsPDF({ unit: 'mm', format: 'a4' });
    const pw = doc.internal.pageSize.getWidth();
    const ph = doc.internal.pageSize.getHeight();
    const margin = 18;
    const contentW = pw - margin * 2;
    let y = 15;

    const checkPage = (needed: number) => {
      if (y + needed > ph - 15) { doc.addPage(); y = 20; }
    };

    const sectionHeader = (title: string) => {
      checkPage(14);
      doc.setFillColor(240, 242, 245);
      doc.rect(margin, y - 4, contentW, 8, 'F');
      doc.setFontSize(9);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(30, 41, 59);
      doc.text(title, margin + 2, y + 1);
      doc.setTextColor(0, 0, 0);
      y += 10;
    };

    const bodyText = (text: string, italic = false) => {
      doc.setFontSize(10);
      doc.setFont('helvetica', italic ? 'italic' : 'normal');
      doc.setTextColor(40, 40, 40);
      const lines = doc.splitTextToSize(text || '—', contentW - 4);
      lines.forEach((line: string) => {
        checkPage(6);
        doc.text(line, margin + 2, y);
        y += 5.5;
      });
      y += 2;
    };

    // ── Hospital Header ──
    doc.setFillColor(30, 41, 59);
    doc.rect(0, 0, pw, 28, 'F');
    doc.setFontSize(13);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(255, 255, 255);
    doc.text(hospitalName.toUpperCase(), pw / 2, 10, { align: 'center' });
    doc.setFontSize(10);
    doc.setFont('helvetica', 'normal');
    doc.text(department.toUpperCase(), pw / 2, 17, { align: 'center' });
    doc.setFontSize(12);
    doc.setFont('helvetica', 'bold');
    doc.text('DISCHARGE SUMMARY', pw / 2, 24, { align: 'center' });
    doc.setTextColor(0, 0, 0);
    y = 36;

    // ── Patient Info Grid ──
    doc.setDrawColor(180, 180, 180);
    doc.setLineWidth(0.3);
    const col1 = margin;
    const col2 = pw / 2 + 2;
    const infoRows = [
      ['Name', patient.name, 'Age / Sex', `${patient.age}y / ${patient.gender}`],
      ['IP No', patient.ipNo, 'Ward / Bed', `${patient.ward} / Bed ${patient.bed}`],
      ['Date of Admission', patient.doa, 'Date of Discharge', patient.dod || todayYmd()],
      ['Consultant', summary.attendingDoctor || '________________', 'Resident', summary.residentDoctor || '________________'],
    ];
    infoRows.forEach(([l1, v1, l2, v2]) => {
      checkPage(8);
      doc.setFont('helvetica', 'bold'); doc.setFontSize(8.5); doc.setTextColor(80, 80, 80);
      doc.text(`${l1}:`, col1, y);
      doc.setFont('helvetica', 'normal'); doc.setTextColor(20, 20, 20);
      doc.text(v1, col1 + 32, y);
      doc.setFont('helvetica', 'bold'); doc.setTextColor(80, 80, 80);
      doc.text(`${l2}:`, col2, y);
      doc.setFont('helvetica', 'normal'); doc.setTextColor(20, 20, 20);
      doc.text(v2, col2 + 32, y);
      y += 7;
    });
    doc.setDrawColor(200, 200, 200);
    doc.line(margin, y, pw - margin, y);
    y += 6;

    // Mobile & phone
    if (patient.mobile) {
      doc.setFont('helvetica', 'bold'); doc.setFontSize(8.5); doc.setTextColor(80, 80, 80);
      doc.text('Contact:', col1, y);
      doc.setFont('helvetica', 'normal'); doc.setTextColor(20, 20, 20);
      doc.text(patient.mobile, col1 + 32, y);
      y += 8;
    }

    // ── Document Sections ──
    sectionHeader('ADMISSION DIAGNOSIS');
    bodyText(patient.diagnosis);

    if (summary.finalDiagnosis) {
      sectionHeader('FINAL DIAGNOSIS (AT DISCHARGE)');
      const diagLines = summary.finalDiagnosis.split('\n').filter(Boolean);
      const codeLines = (summary.icd10Code || '').split('\n');
      diagLines.forEach((line, i) => {
        const code = codeLines[i]?.trim();
        bodyText(code ? `${i + 1}. ${line}  [${code}]` : `${i + 1}. ${line}`);
      });
    }

    if (summary.icd10Secondary) {
      sectionHeader('SECONDARY ICD-10 CODES (COMORBIDITIES)');
      bodyText(summary.icd10Secondary);
    }

    if (patient.procedure) {
      sectionHeader('PROCEDURE / OPERATION DONE');
      bodyText(patient.procedure + (patient.dos ? `  (Date: ${patient.dos})` : ''));
    }

    if ((patient.fractures ?? []).length > 0) {
      sectionHeader('FRACTURE CLASSIFICATION');
      bodyText(formatFractures(patient));
    }

    if (patient.comorbidities.length > 0) {
      sectionHeader('COMORBIDITIES');
      bodyText(patient.comorbidities.join(', '));
    }

    sectionHeader('HOSPITAL COURSE');
    bodyText(summary.hospitalCourse);

    sectionHeader('CONDITION AT DISCHARGE');
    bodyText(summary.conditionAtDischarge);

    // Right above the medicines, for whoever dispenses them.
    sectionHeader('DRUG ALLERGIES');
    bodyText(allergyPrintText(patient));

    sectionHeader('DISCHARGE MEDICATIONS');
    bodyText(summary.dischargeMedications);

    sectionHeader('WOUND CARE');
    bodyText(summary.woundCare);

    sectionHeader('ACTIVITY RESTRICTIONS');
    bodyText(summary.restrictions);

    sectionHeader('FOLLOW-UP INSTRUCTIONS');
    bodyText(summary.followUpInstructions);
    if (summary.followUpDate) {
      doc.setFont('helvetica', 'bold'); doc.setFontSize(9);
      doc.text(`Follow-Up Date: `, margin + 2, y);
      doc.setFont('helvetica', 'normal');
      doc.text(summary.followUpDate, margin + 35, y);
      y += 8;
    }

    // ── Signature area ──
    checkPage(30);
    y += 8;
    doc.setDrawColor(150, 150, 150);
    doc.line(margin + 5, y, margin + 55, y);
    doc.line(pw - margin - 55, y, pw - margin - 5, y);
    y += 5;
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.setTextColor(80, 80, 80);
    doc.text('Consultant Signature', margin + 5, y);
    doc.text('Resident Signature', pw - margin - 55, y);

    doc.save(`DischargeSummary_${patient.ipNo}_${patient.dod || 'draft'}.pdf`);
  }, [patient, summary]);

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="no-print bg-surface-card rounded-lg shadow-sm border border-line p-3 flex flex-wrap items-center justify-between gap-3 sticky top-0 z-10">
        <button
          onClick={onBack}
          className="flex items-center gap-1.5 text-sm text-ink-muted hover:text-accent-fg transition-colors"
        >
          <ArrowLeft className="w-4 h-4" /> All Discharged Patients
        </button>
        <div className="flex items-center gap-2">
          {/* Readmit — inline confirm so it can't be triggered accidentally */}
          {confirmReadmit ? (
            <div className="flex items-center gap-2 bg-vital-warning-surface border border-vital-warning-border rounded-lg px-3 py-1.5">
              <AlertTriangle className="w-4 h-4 text-vital-warning shrink-0" />
              <span className="text-xs font-medium text-vital-warning-fg">Readmit to ward?</span>
              {/* Button must have a distinct background from its own parent container
                  (which is also bg-vital-warning-surface). Using bg-surface-card
                  (neutral card surface) with text-vital-warning-fg + border-vital-warning-border
                  keeps the warning semantic meaning and follows the same file's neighboring
                  Cancel button's "distinct-from-parent" pattern (line ~949). This avoids
                  re-triggering the earlier solid-fill-white-text WCAG failure (~1.67:1). */}
              <button
                onClick={() => { setConfirmReadmit(false); onReadmit(patient); }}
                className="px-2.5 py-1 bg-surface-card text-vital-warning-fg border border-vital-warning-border hover:bg-vital-warning-surface text-xs font-bold rounded transition-colors"
              >
                Yes, readmit
              </button>
              <button
                onClick={() => setConfirmReadmit(false)}
                // bg-slate-200/300 as background fills aren't literal table rows;
                // extrapolated to the surface-sunken/surface pair (same idiom as
                // WardDashboard.tsx's verified "border-line ... hover:bg-surface"
                // secondary-button pattern, line ~800) rather than inventing a new token.
                className="px-2.5 py-1 bg-surface-sunken hover:bg-surface text-ink text-xs font-bold rounded transition-colors"
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              onClick={() => setConfirmReadmit(true)}
              className="flex items-center gap-2 px-3 py-2 text-sm font-semibold border border-vital-warning-border text-vital-warning-fg hover:bg-vital-warning-surface rounded-lg transition-colors"
            >
              <RotateCcw className="w-4 h-4" /> Readmit to Ward
            </button>
          )}
          {/* Same solid-fill contrast fix as the DAMA/Death Save buttons above (saved=
              pale vital-normal trio, not solid+white); unsaved state is the same
              non-clinical bg-accent/accent-pressed CTA pairing used throughout this file. */}
          <button
            onClick={handleSave}
            className={`flex items-center gap-2 px-4 py-2 text-sm font-semibold rounded-lg transition-colors ${
              saved
                ? 'bg-vital-normal-surface text-vital-normal-fg hover:opacity-90'
                : 'bg-accent hover:bg-accent-pressed text-white'
            }`}
          >
            {saved ? <CheckCircle className="w-4 h-4" /> : <Save className="w-4 h-4" />}
            {saved ? 'Saved!' : 'Save'}
          </button>
          <button
            onClick={handleExportPdf}
            className="flex items-center gap-2 px-4 py-2 text-sm font-semibold bg-accent hover:bg-accent-pressed text-white rounded-lg transition-colors"
          >
            <FileDown className="w-4 h-4" /> Export PDF
          </button>
        </div>
      </div>

      {/* Document mode tabs.
          JUDGMENT CALL: active-tab styling changed from a solid color fill +
          text-white to bg-surface-card + a semantic text color, matching the
          verified precedent in OTListManagement.tsx's own tab bar (line
          ~862-866: `bg-surface-card text-vital-critical-fg shadow-sm` /
          `bg-surface-card text-accent-fg shadow-sm`, read and confirmed).
          Reason: a solid fill here would become dark-mode
          --color-vital-warning (#fbbf24, a bright amber-400) with white text
          on top for the DAMA tab, which computes to poor contrast — the same
          "solid vital-* fill + white text fails WCAG AA in dark mode" finding
          already made twice in this plan (Task 4's Conservative button,
          task-4-report.md; OTListManagement's Export Excel button,
          task-5-report.md). The Death tab has no vital-* meaning at all
          (death isn't "critical" or "warning" — see the Death Summary banner
          judgment call below), so it uses text-ink for neutral emphasis
          instead of a clinical color. */}
      <div className="no-print flex gap-1 p-1 bg-surface-sunken rounded-xl">
        {([['discharge','Discharge Summary','text-accent-fg'],['dama','DAMA','text-vital-warning-fg'],['death','Death Summary','text-ink']] as [typeof docMode, string, string][]).map(([mode, label, activeColor]) => (
          <button
            key={mode}
            onClick={() => setDocMode(mode)}
            className={`flex-1 py-1.5 text-xs font-semibold rounded-lg transition-colors ${
              docMode === mode ? `bg-surface-card ${activeColor} shadow-sm` : 'text-ink-muted hover:text-ink'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="rounded-lg overflow-hidden border border-line">
        <AllergyStatus patient={patient} variant="banner" className="border-b-0" />
      </div>

      {/* DAMA template */}
      {docMode === 'dama' && <DamaFormComponent patient={patient} onUpdate={onUpdate} />}

      {/* Death Summary template */}
      {docMode === 'death' && <DeathFormComponent patient={patient} onUpdate={onUpdate} />}

      {/* Discharged badge */}
      {docMode === 'discharge' && patient.patientStatus === PatientStatus.Discharged && patient.dod && (
        <div className="flex items-center gap-2 px-4 py-2 bg-accent-soft border border-accent rounded-lg text-sm text-accent-fg">
          <CheckCircle className="w-4 h-4 text-accent" />
          Patient discharged on <span className="font-bold">{patient.dod}</span>
          &nbsp;• {Math.floor((Date.now() - new Date(patient.doa).getTime()) / (1000 * 60 * 60 * 24))} days admitted
        </div>
      )}

      {/* ── Document (discharge mode only) ── */}
      {docMode !== 'discharge' ? null : <>
      {/* (discharge document rendered below) */}
      <div className="bg-surface-card rounded-xl shadow-md border border-line max-w-4xl mx-auto">
        {/* Document Header — overflow-hidden kept here so the dark bg clips to rounded-xl corners.
            JUDGMENT CALL, left hardcoded (bg-slate-800 + text-white/text-slate-300/
            text-slate-200), not tokenized. Documented here + commit message +
            task-7-report.md.

            This is the on-screen letterhead for the discharge document (hospital name,
            department, "DISCHARGE SUMMARY"), and it deliberately mirrors the exported
            PDF's own letterhead a few hundred lines up in this same file
            (`doc.setFillColor(30, 41, 59)` in handleExportPdf — 30,41,59 is exactly
            slate-800's RGB value). That PDF header is generated by jsPDF as raw RGB
            bytes, entirely outside the Tailwind/CSS token system, and can never respond
            to the app's theme (a PDF page has no "dark mode"). Keeping this on-screen
            preview visually matched to what actually gets exported/printed is the
            deliberate reason for the hardcoding, not an oversight.
            Two token-only options were considered and rejected, same core reasoning as
            the Death Summary banner and the verified Patient Header precedent
            (RoundMode.tsx ~553-577, RadiologyComparator.tsx ~540-568):
              1. bg-surface-card — in LIGHT mode surface-card is WHITE, identical to the
                 document card's own background directly below, which would erase the
                 letterhead bar entirely — a real visual regression.
              2. bg-accent — would recolor a formal hospital-document letterhead as the
                 app's own brand teal, which doesn't represent what this bar is (an
                 institutional letterhead, not an in-app action).
            Safe for the same reason as the other hardcoded-dark blocks in this file:
            hardcoded light text paired with a hardcoded dark bg can never flip to
            white-on-white. */}
        <div className="bg-slate-800 text-white text-center py-5 px-6 rounded-t-xl overflow-hidden">
          <p className="text-xs font-semibold tracking-widest uppercase text-slate-300 mb-0.5">
            {hospitalName}
          </p>
          <p className="text-sm font-medium text-slate-200">{department}</p>
          <h1 className="text-xl font-bold tracking-wide mt-2">DISCHARGE SUMMARY</h1>
        </div>

        <div className="p-6 md:p-8">
          {/* Patient Info */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-x-6 gap-y-3 mb-6 pb-5 border-b border-line text-sm">
            {[
              ['Name', patient.name],
              ['Age / Sex', `${patient.age}y / ${patient.gender}`],
              ['IP No', patient.ipNo],
              ['Ward / Bed', `${patient.ward} / Bed ${patient.bed}`],
              ['Date of Admission', patient.doa],
              ['Date of Discharge', patient.dod || <span className="text-ink-muted italic">Not yet discharged</span>],
              ['Contact', patient.mobile],
              ['Comorbidities', patient.comorbidities.join(', ') || 'None'],
            ].map(([label, val]) => (
              <div key={String(label)}>
                <span className="block text-[10px] font-bold uppercase tracking-wide text-ink-muted">{label}</span>
                <span className="text-ink font-medium">{val}</span>
              </div>
            ))}
          </div>

          {/* Doctor fields — inline editable */}
          <div className="grid grid-cols-2 gap-4 mb-6 pb-5 border-b border-line">
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wide text-ink-muted mb-1">Consultant / Attending Doctor</label>
              <input
                type="text"
                value={summary.attendingDoctor}
                onChange={e => update('attendingDoctor', e.target.value)}
                placeholder="Dr. ..."
                className="w-full text-sm border-0 border-b border-dashed border-line focus:border-accent focus:outline-none bg-transparent py-1 text-ink"
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wide text-ink-muted mb-1">Resident Doctor</label>
              <input
                type="text"
                value={summary.residentDoctor}
                onChange={e => update('residentDoctor', e.target.value)}
                placeholder="Dr. ..."
                className="w-full text-sm border-0 border-b border-dashed border-line focus:border-accent focus:outline-none bg-transparent py-1 text-ink"
              />
            </div>
          </div>

          {/* Admission Diagnosis (read-only) */}
          <DocField label="Admission Diagnosis" value={patient.diagnosis} readOnly />
          {patient.procedure && (
            <DocField
              label={`Procedure / Operation Done${patient.dos ? ` (Date: ${patient.dos})` : ''}`}
              value={patient.procedure}
              readOnly
            />
          )}

          {(patient.fractures ?? []).length > 0 && (
            <DocField
              label="Fracture Classification"
              value={formatFractures(patient)}
              readOnly
            />
          )}

          {/* Final Diagnosis & ICD-10 — multi-diagnosis list */}
          <MultiDiagnosisField
            finalDiagnosis={summary.finalDiagnosis ?? ''}
            icd10Code={summary.icd10Code ?? ''}
            icd10Secondary={summary.icd10Secondary ?? ''}
            onChange={patch => setSummary(s => s ? { ...s, ...patch } : s)}
          />

          {/* Editable sections */}
          <DocField
            label="Hospital Course"
            value={summary.hospitalCourse}
            onChange={v => update('hospitalCourse', v)}
            rows={6}
          />
          <DocField
            label="Condition at Discharge"
            value={summary.conditionAtDischarge}
            onChange={v => update('conditionAtDischarge', v)}
            rows={2}
          />
          <MedicationPicker
            patient={patient}
            value={summary.dischargeMedications}
            onChange={v => update('dischargeMedications', v)}
          />
          <DocField
            label="Wound Care"
            value={summary.woundCare}
            onChange={v => update('woundCare', v)}
            rows={2}
          />
          <DocField
            label="Activity Restrictions"
            value={summary.restrictions}
            onChange={v => update('restrictions', v)}
            rows={2}
          />
          <DocField
            label="Follow-Up Instructions"
            value={summary.followUpInstructions}
            onChange={v => update('followUpInstructions', v)}
            rows={2}
          />
          <div className="mb-5">
            <label className="block text-[11px] font-bold uppercase tracking-widest text-ink-muted mb-1 border-b border-line pb-1">
              Follow-Up Appointment Date
            </label>
            <input
              type="date"
              value={summary.followUpDate}
              onChange={e => update('followUpDate', e.target.value)}
              className="text-sm border-0 border-b border-dashed border-line focus:border-accent focus:outline-none bg-transparent py-1 text-ink"
            />
          </div>

          {/* Signature area */}
          <div className="grid grid-cols-2 gap-8 mt-10 pt-5 border-t-2 border-line">
            <div className="text-center">
              {/* JUDGMENT CALL: border-slate-400 -> border-ink-muted, not border-line.
                  Not a literal table row (border-line only tables the -100/-200/-300
                  shades). This signature blank line is deliberately heavier/darker than
                  ordinary dividers (border-slate-400 vs. the -200/-300 used everywhere
                  else in this file) so it reads as a "sign here" line, not a divider —
                  border-line's value is tuned for subtle dividers and would render this
                  signature line nearly invisible. */}
              <div className="h-12 border-b-2 border-ink-muted mb-2" />
              <p className="text-xs font-bold text-ink uppercase tracking-wide">Consultant Signature</p>
              {summary.attendingDoctor && (
                <p className="text-xs text-ink-muted mt-0.5">{summary.attendingDoctor}</p>
              )}
            </div>
            <div className="text-center">
              <div className="h-12 border-b-2 border-ink-muted mb-2" />
              <p className="text-xs font-bold text-ink uppercase tracking-wide">Resident Signature</p>
              {summary.residentDoctor && (
                <p className="text-xs text-ink-muted mt-0.5">{summary.residentDoctor}</p>
              )}
            </div>
          </div>
        </div>
      </div>
    </>}
    </div>
  );
};

// ─── Discharged Patient List ───
const DischargedList: React.FC<{
  patients: Patient[];
  onSelect: (id: string) => void;
  onReadmit: (p: Patient) => void;
}> = ({ patients, onSelect, onReadmit }) => {
  const { fullListStatus, loadAllPatients } = useApp();
  const [search, setSearch] = useState('');

  const filtered = useMemo(() =>
    patients.filter(p =>
      p.name.toLowerCase().includes(search.toLowerCase()) ||
      p.ipNo.includes(search) ||
      p.diagnosis.toLowerCase().includes(search.toLowerCase())
    ),
    [patients, search]
  );

  return (
    <div className="space-y-4">
      {/* Search */}
      <div className="bg-surface-card rounded-lg shadow-sm border border-line p-4">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-ink-muted" />
          <input
            type="text"
            placeholder="Search by name, IP No, diagnosis..."
            value={search}
            onChange={e => setSearch(e.target.value)}
            className="w-full pl-10 pr-4 py-2 border border-line rounded-lg text-sm focus:ring-2 focus:ring-accent focus:outline-none"
          />
        </div>
      </div>

      <FullListNotice status={fullListStatus} onRetry={loadAllPatients} />

      {/* List. "None" is only true once every patient has been loaded. */}
      {filtered.length === 0 ? fullListStatus === 'ready' && (
        <div className="p-12 flex flex-col items-center justify-center text-ink-muted">
          <LogOut className="w-10 h-10 mb-3 opacity-30" />
          <p className="font-medium">{patients.length === 0 ? 'No discharged patients yet.' : 'No results found.'}</p>
        </div>
      ) : (
        <>
          {/* Mobile card layout */}
          <div className="sm:hidden space-y-3">
            {filtered.map(patient => {
              const stayDays = patient.dod && patient.doa
                ? Math.round((new Date(patient.dod).getTime() - new Date(patient.doa).getTime()) / (1000 * 60 * 60 * 24))
                : null;
              const hasSummary = !!patient.dischargeSummary;
              return (
                <div key={patient.ipNo} className="bg-surface-card rounded-xl border border-line shadow-sm p-4 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-bold text-ink truncate">{patient.name}</p>
                      <p className="text-xs text-ink-muted">{patient.age}y / {patient.gender} · IP: {patient.ipNo}</p>
                      <p className="text-xs text-ink-muted">{patient.ward} / Bed {patient.bed}</p>
                    </div>
                    <div className="flex flex-col items-end gap-1 shrink-0">
                      {/* Length-of-stay badge: a day count, not a lab value -> accent,
                          matching the verified "DOS badge" precedent in RoundMode.tsx
                          (task-4-report.md: "a schedule date, not a lab value"). */}
                      {stayDays !== null && (
                        <span className="px-2 py-0.5 bg-accent-soft text-accent-fg border border-accent rounded text-xs font-medium">{stayDays}d</span>
                      )}
                      {hasSummary
                        ? <span className="text-xs text-accent-fg flex items-center gap-1"><CheckCircle className="w-3 h-3" />Done</span>
                        : <span className="text-xs text-vital-warning-fg">Pending</span>}
                    </div>
                  </div>
                  <p className="text-sm text-ink line-clamp-2">{patient.diagnosis}</p>
                  <div className="text-xs text-ink-muted flex gap-3">
                    <span>Admitted: {patient.doa}</span>
                    <span>Discharged: {patient.dod || '—'}</span>
                  </div>
                  <div className="flex gap-2 pt-1">
                    <button
                      onClick={() => onReadmit(patient)}
                      className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2.5 min-h-[44px] text-xs font-semibold border border-vital-warning-border text-vital-warning-fg hover:bg-vital-warning-surface rounded-lg transition-colors"
                    >
                      <RotateCcw className="w-3.5 h-3.5 shrink-0" /> Readmit
                    </button>
                    <button
                      onClick={() => onSelect(patient.ipNo)}
                      className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2.5 min-h-[44px] text-xs font-semibold bg-accent hover:bg-accent-pressed text-white rounded-lg transition-colors"
                    >
                      <FileText className="w-3.5 h-3.5 shrink-0" /> {hasSummary ? 'Edit Summary' : 'Create Summary'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Desktop table layout */}
          <div className="hidden sm:block bg-surface-card rounded-xl shadow-sm border border-line overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left min-w-[700px]">
                <thead className="text-xs text-ink-muted uppercase bg-surface border-b border-line">
                  <tr>
                    <th className="px-5 py-3">Patient</th>
                    <th className="px-5 py-3">Diagnosis</th>
                    <th className="px-5 py-3 whitespace-nowrap">Admission</th>
                    <th className="px-5 py-3 whitespace-nowrap">Discharge</th>
                    <th className="px-5 py-3">Stay</th>
                    <th className="px-5 py-3">Summary</th>
                    <th className="px-5 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map(patient => {
                    const stayDays = patient.dod && patient.doa
                      ? Math.round((new Date(patient.dod).getTime() - new Date(patient.doa).getTime()) / (1000 * 60 * 60 * 24))
                      : null;
                    const hasSummary = !!patient.dischargeSummary;
                    return (
                      <tr key={patient.ipNo} className="border-b last:border-0 hover:bg-surface transition-colors">
                        <td className="px-5 py-4">
                          <div className="font-semibold text-ink">{patient.name}</div>
                          <div className="text-xs text-ink-muted">{patient.age}y / {patient.gender} • IP: {patient.ipNo}</div>
                          <div className="text-xs text-ink-muted">{patient.ward} / Bed {patient.bed}</div>
                        </td>
                        <td className="px-5 py-4 max-w-xs">
                          <p className="text-ink truncate" title={patient.diagnosis}>{patient.diagnosis}</p>
                          {patient.procedure && <p className="text-xs text-ink-muted truncate">{patient.procedure}</p>}
                        </td>
                        <td className="px-5 py-4 text-ink whitespace-nowrap">{patient.doa}</td>
                        <td className="px-5 py-4 text-ink whitespace-nowrap">{patient.dod || '—'}</td>
                        <td className="px-5 py-4">
                          {stayDays !== null ? (
                            <span className="px-2 py-1 bg-accent-soft text-accent-fg border border-accent rounded text-xs font-medium">{stayDays}d</span>
                          ) : '—'}
                        </td>
                        <td className="px-5 py-4">
                          {hasSummary ? (
                            <span className="flex items-center gap-1 text-xs text-accent-fg"><CheckCircle className="w-3.5 h-3.5" /> Completed</span>
                          ) : (
                            <span className="text-xs text-vital-warning-fg">Pending</span>
                          )}
                        </td>
                        <td className="px-5 py-4 text-right">
                          <div className="flex items-center justify-end gap-2 whitespace-nowrap">
                            <button
                              onClick={() => onReadmit(patient)}
                              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-vital-warning-border text-vital-warning-fg hover:bg-vital-warning-surface rounded-lg transition-colors"
                              title="Readmit to ward"
                            >
                              <RotateCcw className="w-3.5 h-3.5" /> Readmit
                            </button>
                            <button
                              onClick={() => onSelect(patient.ipNo)}
                              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-accent hover:bg-accent-pressed text-white rounded-lg transition-colors"
                            >
                              <FileText className="w-3.5 h-3.5" /> {hasSummary ? 'Edit Summary' : 'Create Summary'}
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
};

// ─── Main View ───
const DischargeSummaryView: React.FC = () => {
  const { patients, navigateTo, navParams, updatePatient } = useApp();

  const dischargedPatients = useMemo(() =>
    patients
      .filter(p => p.patientStatus === PatientStatus.Discharged)
      .sort((a, b) => (b.dod || b.doa).localeCompare(a.dod || a.doa)),
    [patients]
  );

  const selectedPatient = useMemo(() =>
    navParams.id ? patients.find(p => p.ipNo === navParams.id) : null,
    [patients, navParams.id]
  );

  const { returnToBed, returnSheet } = useReturnToBed(useCallback((patient: Patient, startedFrom: Patient) => {
    updatePatient({ ...patient, patientStatus: PatientStatus.Fit, dod: undefined }, { startedFrom });
    navigateTo('dashboard');
  }, [updatePatient, navigateTo]));

  if (selectedPatient) {
    return (
      <div id="discharge-summary-root">
        <style>{`
          @media print {
            body > *:not(#discharge-summary-root) { display: none !important; }
            #discharge-summary-root { display: block !important; }
            .no-print { display: none !important; }
            .print-full { width: 100% !important; max-width: none !important; }
          }
        `}</style>
        <DischargeForm
          patient={selectedPatient}
          onUpdate={updatePatient}
          onBack={() => navigateTo('discharge')}
          onReadmit={returnToBed}
        />
        {returnSheet}
      </div>
    );
  }

  return (
    <>
      <DischargedList
        patients={dischargedPatients}
        onSelect={id => navigateTo('discharge', { id })}
        onReadmit={returnToBed}
      />
      {returnSheet}
    </>
  );
};

export default DischargeSummaryView;
