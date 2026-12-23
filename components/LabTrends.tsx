import React, { useState, useMemo, useEffect } from 'react';
import { Patient, LabResult, LabTypeConfig } from '../types';
import { useConfig } from '../contexts/AppContext';
import {
  AreaChart, Area, XAxis, YAxis, Tooltip,
  ReferenceLine, ResponsiveContainer,
} from 'recharts';
import { Activity, Plus, Search, ChevronDown } from 'lucide-react';
import { formatDayMonth } from '../utils/dates';
import TrendArrow, { type Trend } from '../src/features/labs/TrendArrow';
import AddEntrySheet, { type LabEntry } from '../src/features/labs/AddEntrySheet';
import LabsStatusNote from '../src/features/labs/LabsStatusNote';
import { labWhen, resultsOf } from '../src/features/labs/labOrder';

interface Props {
  patients: Patient[];
  /** Omit for a user who may not add lab results: the "Add entry" buttons are then not shown. */
  onAddResult?: (patientId: string, result: LabResult) => void;
  initialPatientId?: string;
  /** Fetch this patient's labs now: called when a patient is opened, and by "Try again". */
  onLoadLabs?: (patientId: string) => void;
}

// ─── Lab Chart Card ───────────────────────────────────────────────────────────
const LabChartCard: React.FC<{
  param: LabTypeConfig;
  entries: LabEntry[];
  /** Is an empty `entries` really "no results"? */
  status: Patient['labsStatus'];
  onAddEntry?: (paramId: string) => void;
}> = ({ param, entries, status = 'ready', onAddEntry }) => {
  const latest = entries[entries.length - 1];
  const prev   = entries[entries.length - 2];

  // Only an upper limit is known, so a result can be called high but never
  // normal: a haemoglobin of 4 is not above any limit.
  const isHigh = !!latest && param.alertHigh !== null && latest.value > param.alertHigh;

  const trend: Trend = !prev || !latest ? 'none'
    : latest.value < prev.value ? 'down'
    : latest.value > prev.value ? 'up'
    : 'equal';

  const strokeColor = isHigh ? 'var(--color-vital-critical)' : 'var(--color-ink-muted)';
  const borderClass = isHigh ? 'border-vital-critical-border' : 'border-line';
  const valueClass  = isHigh ? 'text-vital-critical-fg' : 'text-ink';

  return (
    <div className={`bg-surface-card rounded-xl border p-3 flex flex-col gap-1 ${borderClass}`}>
      {/* Header */}
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-semibold text-ink-muted uppercase tracking-wide">
          {param.name}
        </span>
        <div className="flex items-center gap-1">
          {isHigh   && <span className="text-[9px] font-bold bg-vital-critical-surface text-vital-critical-fg border border-vital-critical-border px-1.5 py-0.5 rounded-full">HIGH</span>}
          {!latest && status === 'ready' && <span className="text-[9px] font-bold bg-surface-sunken text-ink-faint px-1.5 py-0.5 rounded-full">No data</span>}
        </div>
      </div>

      {/* Value row */}
      <div className="flex items-baseline gap-1">
        <span className={`text-2xl font-bold font-mono leading-none ${valueClass}`}>
          {latest ? latest.value : '—'}
        </span>
        <span className="text-[10px] text-ink-faint">{param.unit}</span>
        <span className="ml-1"><TrendArrow trend={trend} /></span>
        {latest && <span className="ml-auto text-[10px] text-ink-muted">{labWhen(latest)}</span>}
      </div>

      {/* Chart */}
      <div className="h-[72px] -mx-1">
        {entries.length >= 2 ? (
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={entries} margin={{ top: 4, right: 4, bottom: 0, left: 0 }}>
              <defs>
                <linearGradient id={`grad-${param.id}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%"  stopColor={strokeColor} stopOpacity={0.25} />
                  <stop offset="95%" stopColor={strokeColor} stopOpacity={0}    />
                </linearGradient>
              </defs>
              {param.alertHigh !== null && (
                <ReferenceLine y={param.alertHigh} stroke="var(--color-vital-critical)" strokeDasharray="3 3" strokeOpacity={0.6} />
              )}
              <XAxis
                dataKey="date"
                tick={{ fontSize: 8, fill: 'var(--color-ink-muted)' }}
                tickFormatter={formatDayMonth}
                axisLine={false}
                tickLine={false}
              />
              <YAxis hide domain={['auto', 'auto']} />
              <Tooltip
                contentStyle={{ fontSize: 11, padding: '4px 8px', borderRadius: 8, border: '0.5px solid var(--color-line)' }}
                formatter={(v) => [`${v} ${param.unit}`, param.name]}
                labelFormatter={(d, points) => labWhen((points?.[0]?.payload as LabEntry | undefined) ?? { date: String(d) })}
              />
              <Area
                type="monotone"
                dataKey="value"
                stroke={strokeColor}
                strokeWidth={1.5}
                fill={`url(#grad-${param.id})`}
                dot={{ r: 3, fill: strokeColor, strokeWidth: 0 }}
                activeDot={{ r: 5 }}
              />
            </AreaChart>
          </ResponsiveContainer>
        ) : (
          <div className="h-full flex flex-col items-center justify-center gap-1 text-ink-faint">
            <Activity className="w-5 h-5" />
            <p className="text-[10px] text-ink-faint">
              {entries.length > 0 ? 'Need 2+ entries for chart'
                : status === 'loading' ? 'Loading…'
                : status === 'failed' ? 'Not loaded'
                : 'No entries yet'}
            </p>
          </div>
        )}
      </div>

      {/* Footer */}
      <div className="flex items-end justify-between gap-2 mt-1">
        <span className="text-[10px] leading-snug text-ink-muted">
          {param.alertHigh !== null
            ? `High above ${param.alertHigh} ${param.unit}. Low values not checked.`
            : 'No limits set. Results are not checked.'}
        </span>
        {onAddEntry && (
          <button
            onClick={() => onAddEntry(param.id)}
            className="shrink-0 flex items-center gap-1 text-[10px] font-semibold text-accent-fg
                       hover:text-accent-pressed transition-colors"
          >
            <Plus className="w-3 h-3" /> Add entry
          </button>
        )}
      </div>
    </div>
  );
};

// ─── Patient Picker ───────────────────────────────────────────────────────────
const PatientPicker: React.FC<{
  patients: Patient[];
  selectedId: string;
  onSelect: (id: string) => void;
}> = ({ patients, selectedId, onSelect }) => {
  const [search, setSearch] = useState('');
  const [open, setOpen]     = useState(false);

  const filtered = useMemo(() =>
    patients.filter(p =>
      p.name.toLowerCase().includes(search.toLowerCase()) ||
      p.ipNo.includes(search) ||
      p.bed.includes(search),
    ), [patients, search]);

  const selected = patients.find(p => p.ipNo === selectedId);

  return (
    <div className="relative">
      <button
        onClick={() => setOpen(o => !o)}
        className="w-full flex items-center gap-3 bg-surface-card border border-line rounded-xl
                   px-4 py-3 text-left hover:border-accent transition-colors"
      >
        {selected ? (
          <>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold text-ink truncate">{selected.name}</p>
              <p className="text-[11px] text-ink-faint">Bed {selected.bed} · IP: {selected.ipNo}</p>
            </div>
          </>
        ) : (
          <div className="flex items-center gap-2 flex-1">
            <Search className="w-4 h-4 text-ink-faint" />
            <span className="text-sm text-ink-faint">Search patient…</span>
          </div>
        )}
        <ChevronDown className={`w-4 h-4 text-ink-faint transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div className="absolute top-full mt-1 left-0 right-0 bg-surface-card border border-line
                        rounded-xl shadow-xl z-30 max-h-64 overflow-hidden flex flex-col">
          <div className="p-2 border-b border-line">
            <div className="flex items-center gap-2 bg-surface rounded-lg px-3 py-2">
              <Search className="w-3.5 h-3.5 text-ink-faint shrink-0" />
              <input
                autoFocus
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder="Name, bed or IP no."
                className="flex-1 text-sm bg-transparent outline-none text-ink placeholder:text-ink-faint"
              />
            </div>
          </div>
          <div className="overflow-y-auto flex-1">
            {filtered.length === 0 ? (
              <p className="text-center text-xs text-ink-faint py-6">No patients found</p>
            ) : (
              filtered.map(p => (
                <button
                  key={p.ipNo}
                  onClick={() => { onSelect(p.ipNo); setOpen(false); setSearch(''); }}
                  className={`w-full flex items-center gap-3 px-4 py-2.5 text-left
                              hover:bg-accent-soft transition-colors ${p.ipNo === selectedId ? 'bg-accent-soft' : ''}`}
                >
                  <div className="w-8 h-8 rounded-lg bg-surface-sunken flex items-center justify-center shrink-0">
                    <span className="text-[10px] font-bold font-mono text-ink-muted">{p.bed}</span>
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold text-ink truncate">{p.name}</p>
                    <p className="text-[10px] text-ink-faint">IP: {p.ipNo} · {p.ward}</p>
                  </div>
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
};

// ─── Main ─────────────────────────────────────────────────────────────────────
const LabTrends: React.FC<Props> = ({ patients, onAddResult, initialPatientId = '', onLoadLabs }) => {
  const { labTypesByCategory } = useConfig();
  const [selectedId, setSelectedId] = useState(initialPatientId);
  const [sheetParam, setSheetParam] = useState<LabTypeConfig | null>(null);

  const selectedPatient = patients.find(p => p.ipNo === selectedId);

  const openIpNo = selectedPatient?.ipNo;
  useEffect(() => {
    if (openIpNo) onLoadLabs?.(openIpNo);
  }, [openIpNo, onLoadLabs]);

  // All active lab types this hospital has configured (Admin Settings → Lab
  // Type Configuration), grouped by category — not a hardcoded list, so a
  // newly-added lab type appears here immediately, matching what Admin
  // Settings already tells the user to expect.
  const allLabTypes = useMemo(
    () => Array.from(labTypesByCategory.values()).flat(),
    [labTypesByCategory],
  );

  const entriesByParam = useMemo(() => {
    const results = selectedPatient?.labResults ?? [];
    const map: Record<string, LabEntry[]> = {};
    for (const param of allLabTypes) {
      map[param.id] = resultsOf(results, param.name)
        .map(r => ({ id: r.id, date: r.date, sampleTime: r.sampleTime, value: r.value }));
    }
    return map;
  }, [selectedPatient, allLabTypes]);

  const handleSaveEntry = (paramId: string, entry: LabEntry) => {
    if (!selectedPatient || !onAddResult) return;
    const param = allLabTypes.find(p => p.id === paramId);
    if (!param) return;
    onAddResult(selectedPatient.ipNo, {
      id: entry.id,
      date: entry.date,
      sampleTime: entry.sampleTime,
      type: param.name,
      value: entry.value,
    });
  };

  return (
    <div className="flex flex-col gap-4">
      {/* Patient picker */}
      <div className="bg-surface-card rounded-xl border border-line p-4 shadow-sm">
        <p className="text-[10px] font-semibold uppercase tracking-widest text-ink-faint mb-2">
          Select Patient
        </p>
        <PatientPicker
          patients={patients}
          selectedId={selectedId}
          onSelect={setSelectedId}
        />
      </div>

      {!selectedPatient ? (
        <div className="flex-1 flex flex-col items-center justify-center bg-surface
                        rounded-xl border-2 border-dashed border-line p-16 text-center">
          <Activity className="w-10 h-10 text-ink-faint mb-3" />
          <p className="text-sm font-semibold text-ink-muted">Select a patient above</p>
          <p className="text-xs text-ink-faint mt-1">Lab trends will appear here</p>
        </div>
      ) : (
        <>
          {/* Patient header */}
          <div className="bg-accent rounded-xl p-4 flex items-center gap-3">
            <div className="flex-1 min-w-0">
              <p className="text-sm font-bold text-white truncate">{selectedPatient.name}</p>
              <p className="text-[11px] text-white/70 mt-0.5">
                {selectedPatient.age}y {selectedPatient.gender} · Bed {selectedPatient.bed} · IP: {selectedPatient.ipNo}
              </p>
            </div>
            <div className="text-right shrink-0">
              <p className="text-[10px] text-white/70">{selectedPatient.ward}</p>
              <p className="text-[10px] text-white font-semibold mt-0.5">
                {(selectedPatient.labsStatus ?? 'ready') === 'ready' && `${Object.values(entriesByParam).reduce((n, e) => n + e.length, 0)} entries`}
              </p>
            </div>
          </div>

          <LabsStatusNote patient={selectedPatient} onRetry={onLoadLabs && (() => onLoadLabs(selectedPatient.ipNo))} />

          {/* Chart grid, grouped by category */}
          {allLabTypes.length === 0 ? (
            <div className="bg-surface rounded-xl border-2 border-dashed border-line p-8 text-center">
              <p className="text-sm font-semibold text-ink-muted">No lab types configured yet</p>
              <p className="text-xs text-ink-faint mt-1">Add one in Admin Settings → Lab Type Configuration</p>
            </div>
          ) : (
            Array.from(labTypesByCategory.entries()).map(([category, params]) => (
              <div key={category} className="space-y-2">
                <p className="text-[10px] font-bold uppercase tracking-widest text-ink-faint">{category}</p>
                <div className="grid grid-cols-2 gap-3">
                  {params.map(param => (
                    <LabChartCard
                      key={param.id}
                      param={param}
                      entries={entriesByParam[param.id] ?? []}
                      status={selectedPatient.labsStatus}
                      onAddEntry={onAddResult ? id => setSheetParam(allLabTypes.find(p => p.id === id) ?? null) : undefined}
                    />
                  ))}
                </div>
              </div>
            ))
          )}
        </>
      )}

      {/* Add entry bottom sheet */}
      {sheetParam && (
        <AddEntrySheet param={sheetParam} onClose={() => setSheetParam(null)} onSave={handleSaveEntry} />
      )}
    </div>
  );
};

export default LabTrends;
