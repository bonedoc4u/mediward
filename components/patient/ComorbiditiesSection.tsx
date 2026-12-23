/**
 * ComorbiditiesSection.tsx — inline-editable comorbidities and drug allergies.
 * Comorbidities offer the same preset quick-pick as the add-patient form
 * (useComorbidityPresets); allergies are free-text. Chips store the full name
 * and display the short label. Saves go through PatientContext.updatePatient
 * (audited, sanitized, offline-safe).
 */
import React, { useEffect, useState } from 'react';
import { HeartPulse, Plus, X } from 'lucide-react';
import { Patient, ComorbidityEntry } from '../../types';
import { useComorbidityPresets } from '../../hooks/useComorbidityPresets';
import EditableSectionCard from './EditableSectionCard';
import { withTyped } from '../../src/features/patient/withTyped';

interface Props {
  patient: Patient;
  canEdit: boolean;
  onUpdate: (patient: Patient) => void;
}

const ComorbiditiesSection: React.FC<Props> = ({ patient, canEdit, onUpdate }) => {
  const { comorbidityMap } = useComorbidityPresets();
  const [comorbidities, setComorbidities] = useState<string[]>(patient.comorbidities);
  const [allergies, setAllergies] = useState<string[]>(patient.drugAllergies ?? []);
  // Text still in the boxes. Kept here, not in ChipEditor, so Save includes it.
  const [comorbidityText, setComorbidityText] = useState('');
  const [allergyText, setAllergyText] = useState('');

  const reset = (nextComorbidities: string[], nextAllergies: string[]) => {
    setComorbidities(nextComorbidities);
    setAllergies(nextAllergies);
    setComorbidityText('');
    setAllergyText('');
  };

  useEffect(() => {
    reset(patient.comorbidities, patient.drugAllergies ?? []);
  }, [patient.ipNo]);

  const handleSave = (): string | null => {
    const nextComorbidities = withTyped(comorbidities, comorbidityText);
    const nextAllergies = withTyped(allergies, allergyText);
    onUpdate({
      ...patient,
      comorbidities: nextComorbidities,
      drugAllergies: nextAllergies.length ? nextAllergies : undefined,
    });
    reset(nextComorbidities, nextAllergies);
    return null;
  };

  const handleCancel = () => reset(patient.comorbidities, patient.drugAllergies ?? []);

  const shortOf = (item: string) => comorbidityMap.find(e => e.full === item)?.short ?? item;
  const hasContent = patient.comorbidities.length > 0 || (patient.drugAllergies?.length ?? 0) > 0;

  return (
    <EditableSectionCard
      title="Comorbidities & allergies"
      icon={<HeartPulse className="w-3.5 h-3.5" />}
      canEdit={canEdit}
      onSave={handleSave}
      onCancel={handleCancel}
      view={
        hasContent ? (
          <div className="space-y-2">
            {patient.comorbidities.length > 0 && (
              <ChipRow label="Comorbidities" items={patient.comorbidities} tone="slate" labelOf={shortOf} />
            )}
            {(patient.drugAllergies?.length ?? 0) > 0 && (
              <ChipRow label="Drug allergies" items={patient.drugAllergies!} tone="red" />
            )}
          </div>
        ) : (
          <p className="text-sm text-ink-faint italic">None recorded</p>
        )
      }
      edit={
        <div className="space-y-3">
          <ChipEditor label="Comorbidities" items={comorbidities} onChange={setComorbidities} text={comorbidityText} onText={setComorbidityText} tone="slate" placeholder="Add custom comorbidity…" presets={comorbidityMap} />
          <ChipEditor label="Drug allergies" items={allergies} onChange={setAllergies} text={allergyText} onText={setAllergyText} tone="red" placeholder="Add drug allergy…" />
        </div>
      }
    />
  );
};

// ── Read-only chip row ──
const TONE = {
  slate: 'bg-surface-sunken text-ink',
  red: 'bg-vital-critical-surface text-vital-critical-fg border border-vital-critical-border',
} as const;

const ChipRow: React.FC<{ label: string; items: string[]; tone: keyof typeof TONE; labelOf?: (item: string) => string }> = ({ label, items, tone, labelOf }) => (
  <div>
    <p className="text-[10px] font-semibold uppercase tracking-wide text-ink-faint mb-1">{label}</p>
    <div className="flex flex-wrap gap-1.5">
      {items.map(c => (
        <span key={c} title={c} className={`px-2.5 py-1 rounded-lg text-xs font-medium ${TONE[tone]}`}>{labelOf ? labelOf(c) : c}</span>
      ))}
    </div>
  </div>
);

// ── Editable chip input (with optional preset quick-pick) ──
const ChipEditor: React.FC<{
  label: string;
  items: string[];
  onChange: (items: string[]) => void;
  text: string;
  onText: (text: string) => void;
  tone: keyof typeof TONE;
  placeholder: string;
  presets?: ComorbidityEntry[];
}> = ({ label, items, onChange, text, onText, tone, placeholder, presets }) => {
  const addTyped = () => {
    onChange(withTyped(items, text));
    onText('');
  };

  const shortOf = (item: string) => presets?.find(p => p.full === item)?.short ?? item;
  const available = presets?.filter(p => !items.some(i => i.toLowerCase() === p.full.toLowerCase())) ?? [];

  return (
    <div>
      <p className="text-[10px] font-semibold uppercase tracking-wide text-ink-faint mb-1">{label}</p>

      {/* Selected chips */}
      {items.length > 0 && (
        <div className="flex flex-wrap gap-1.5 mb-1.5">
          {items.map(c => (
            <span key={c} title={c} className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium ${TONE[tone]}`}>
              {shortOf(c)}
              <button onClick={() => onChange(items.filter(i => i !== c))} aria-label={`Remove ${c}`} className="hover:text-vital-critical-fg">
                <X className="w-3 h-3" />
              </button>
            </span>
          ))}
        </div>
      )}

      {/* Preset quick-pick (comorbidities) */}
      {available.length > 0 && (
        <div className="flex flex-wrap gap-1.5 mb-2 max-h-32 overflow-y-auto p-0.5">
          {available.map(p => (
            <button
              key={p.short}
              type="button"
              title={p.full}
              onClick={() => onChange(withTyped(items, p.full))}
              className="flex items-center gap-1 px-2 py-1 rounded-md text-xs border border-line bg-surface-card text-ink-muted hover:border-accent hover:text-accent-fg hover:bg-accent-soft transition-colors"
            >
              <Plus className="w-3 h-3" /> <span className="font-semibold font-mono">{p.short}</span>
            </button>
          ))}
        </div>
      )}

      {/* Free-text custom entry */}
      <div className="flex gap-2">
        <input
          value={text}
          onChange={e => onText(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addTyped(); } }}
          placeholder={placeholder}
          className="flex-1 px-3 py-2 min-h-[44px] border border-line rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-accent"
        />
        <button onClick={addTyped} disabled={!text.trim()} aria-label={`Add to ${label}`} className="w-11 h-11 flex items-center justify-center bg-accent hover:bg-accent-pressed disabled:opacity-30 text-white rounded-lg transition-colors shrink-0">
          <Plus className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};

export default ComorbiditiesSection;
