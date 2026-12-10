import React, { useState, useMemo, useRef, useEffect, useLayoutEffect, memo } from 'react';
import { Patient, PacStatus, PatientStatus, VitalSigns } from '../types';
import { useConfig, useAuth } from '../contexts/AppContext';
import { getStatusColor, sortByBed, groupByWard, getTriageBorderClass, needsPac, isPendingSurgicalCandidate } from '../utils/calculations';
import { getSmartAlerts } from '../utils/smartAlerts';
import { UserPlus, Pencil, Layout, Activity, BedDouble, Stethoscope, Layers, ExternalLink, CheckCircle2, AlertCircle, Loader2, ChevronDown, X, CalendarClock, CalendarCheck, Heart, Home, Leaf } from 'lucide-react';
import { exportWardListPDF } from '../utils/exportWardList';
import { toast } from '../utils/toast';
import { NoPatients, NoSearchResults } from './ui/EmptyState';
import BottomSheetPicker from './ui/BottomSheetPicker';
import { calcPod } from './HandoverSummary';
import type { SnapshotFilter } from './HandoverSummary';
import WardControls, { type WardFilters } from '../src/features/ward/WardControls';
import { buildShiftSnapshot, exportShiftHandoverPDF } from '../utils/shiftHandover';
import { countRoundedToday } from '../src/features/rounds/roundNotes';
import TodaySchedule from './TodaySchedule';
import PatientCard from '../src/features/ward/PatientCard';
import CompactPatientRow from '../src/features/ward/CompactPatientRow';
import { loadCompactList, saveCompactList, estimatedRowHeight } from '../src/features/ward/wardDensity';
import OTDatePicker from './OTDatePicker';
import { resolveEffectiveUnit } from '../utils/effectiveUnit';

const NO_FILTERS: WardFilters = { surgeryToday: false, pod01: false, pending: false, overdueTodos: false };

/** Strip ward-number prefix from bed for display: "10-05" → "05", "1A" → "1A" */
const shortBed = (bed: string) => bed.includes('-') ? bed.split('-').pop()! : bed;

// ─── NEWS2 Badge ─────────────────────────────────────────────────────────────
function getNews2Config(score: number): { label: string; badge: string; dot: string } {
  // Escalation stays legible without orange: pulse+bold red > bold red > amber > green
  if (score >= 7) return { label: `N2: ${score}`, badge: 'bg-vital-critical-surface text-vital-critical-fg border-vital-critical-border animate-pulse font-bold', dot: 'bg-vital-critical' };
  if (score >= 5) return { label: `N2: ${score}`, badge: 'bg-vital-critical-surface text-vital-critical-fg border-vital-critical-border font-bold', dot: 'bg-vital-critical' };
  if (score >= 2) return { label: `N2: ${score}`, badge: 'bg-vital-warning-surface text-vital-warning-fg border-vital-warning-border', dot: 'bg-vital-warning' };
  return { label: `N2: ${score}`, badge: 'bg-vital-normal-surface text-vital-normal-fg border-vital-normal-border', dot: 'bg-vital-normal' };
}

function News2Badge({ vitals, compact = false }: { vitals?: VitalSigns[]; compact?: boolean }) {
  const latest = vitals?.[0];
  if (!latest || latest.news2Score == null) {
    return compact ? null : (
      <span className="px-1.5 py-0.5 rounded text-[10px] border bg-surface text-ink-faint border-line" title="No vitals recorded">
        <Heart className="w-2.5 h-2.5 inline mr-0.5 opacity-50" />N2—
      </span>
    );
  }
  const cfg = getNews2Config(latest.news2Score);
  return (
    <span
      className={`px-1.5 py-0.5 rounded text-[10px] border ${cfg.badge}`}
      title={`NEWS2 score ${latest.news2Score} — recorded ${new Date(latest.timestamp).toLocaleString('en-IN', { hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'short' })}`}
    >
      <Heart className="w-2.5 h-2.5 inline mr-0.5" />{cfg.label}
    </span>
  );
}
import HandoverSummary from './HandoverSummary';
import { useWindowVirtualizer } from '@tanstack/react-virtual';
import { formatDayMonth, todayYmd } from '../utils/dates';

// ─── Virtual list item types ───
type FlatItem =
  | { kind: 'ward-header'; ward: string; isIcu: boolean; count: number; rounded: number }
  | { kind: 'patient'; patient: Patient; ward: string; isIcu: boolean };

interface Props {
  patients: Patient[];
  viewMode?: 'home' | 'pending' | 'master' | 'wenthome';
  onAddPatient?: () => void;
  onEditPatient?: (patient: Patient) => void;
  onViewPatient?: (ipNo: string) => void;
  onStartRounds?: () => void;
  onAddLab?: (ipNo: string, type: string, value: number, date: string) => Promise<void>;
  onAssignDate?: (ipNo: string, plannedDos: string) => void;
  onClearDate?: (ipNo: string) => void;
  hasMore?: boolean;
  isLoadingMore?: boolean;
  onLoadMore?: () => void;
  /** Row of the patient just viewed — briefly accent-highlighted on return. */
  highlightIpNo?: string | null;
}

const WardDashboard: React.FC<Props> = memo(({ patients, viewMode = 'home', onAddPatient, onEditPatient, onViewPatient, onStartRounds, onAddLab, onAssignDate, onClearDate, hasMore, isLoadingMore, onLoadMore, highlightIpNo }) => {
  const { wards: configWards, icuWardNames, labTypes, showNews2, hospitalName, department } = useConfig();
  const { user, selectedUnit } = useAuth();

  // Determine which unit's wards to show:
  // - Unit-assigned staff: use their own unit
  // - Admin/superadmin who picked a specific unit from UnitPicker: use selectedUnit
  // - Admin who picked 'all': show all wards
  const activeConfigWards = useMemo(() => {
    const all = configWards.filter(w => w.active).sort((a, b) => a.sortOrder - b.sortOrder);
    const effectiveUnit = resolveEffectiveUnit(user?.role, selectedUnit, user?.unit);
    if (!effectiveUnit) return all;
    return all.filter(w => !w.unit?.length || w.unit.includes(effectiveUnit) || w.isIcu);
  }, [configWards, user?.role, user?.unit, selectedUnit]);

  const [searchTerm, setSearchTerm] = useState('');
  const [showSchedule, setShowSchedule] = useState(false);   // phone only; see the schedule block below
  const [filters, setFilters] = useState<WardFilters>(NO_FILTERS);
  const [selectedWard, setSelectedWard] = useState<string>('All');

  const today = todayYmd();

  const filteredPatients = useMemo(() => {
    return patients.filter(p => {
      if (viewMode === 'wenthome') {
        return p.patientStatus === PatientStatus.WentHome;
      }
      // Always hide WentHome from active ward views
      if (p.patientStatus === PatientStatus.WentHome) return false;

      if (viewMode === 'home') {
        if (p.patientStatus === PatientStatus.Discharged) return false;
      } else if (viewMode === 'pending') {
        if (p.patientStatus === PatientStatus.Discharged) return false;
        if (!isPendingSurgicalCandidate(p)) return false;
      }

      const matchesSearch =
        (p.name || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
        (p.diagnosis || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
        (p.bed || '').includes(searchTerm) ||
        (p.ipNo || '').includes(searchTerm);

      const matchesPending = filters.pending ? (needsPac(p) && p.pacStatus === PacStatus.Pending) : true;
      const matchesSurgery = filters.surgeryToday ? (p.dos === today || p.plannedDos === today) : true;
      const matchesPod01 = filters.pod01 ? (() => { const d = calcPod(p.dos, p.dod ?? today); return d === 1 || d === 2; })() : true;
      const matchesOverdue = filters.overdueTodos ? p.todos.some(t => !t.isDone) : true;

      return matchesSearch && matchesPending && matchesSurgery && matchesPod01 && matchesOverdue;
    });
  }, [patients, searchTerm, filters, viewMode, today]);

  const patientsByWard = useMemo(() => groupByWard(filteredPatients), [filteredPatients]);

  const wardsToDisplay = useMemo(() => {
    const visible = Object.keys(patientsByWard).filter(w => selectedWard === 'All' || w === selectedWard);
    return [...visible].sort((a, b) => {
      const oa = activeConfigWards.findIndex(w => w.name === a);
      const ob = activeConfigWards.findIndex(w => w.name === b);
      return (oa === -1 ? 999 : oa) - (ob === -1 ? 999 : ob);
    });
  }, [patientsByWard, selectedWard, activeConfigWards]);

  const counts = useMemo(() => {
    const result: Record<string, number> = { All: filteredPatients.length };
    activeConfigWards.forEach(w => {
      result[w.name] = filteredPatients.filter(p => p.ward === w.name).length;
    });
    return result;
  }, [filteredPatients, activeConfigWards]);

  // ─── Flat item list for virtual scrolling ───
  const flatItems = useMemo<FlatItem[]>(() => {
    const items: FlatItem[] = [];
    for (const ward of wardsToDisplay) {
      const isIcuWard = icuWardNames.has(ward);
      const wps = [...(patientsByWard[ward] ?? [])].sort((a, b) => {
        if (viewMode === 'pending') {
          // Pending list: earliest planned surgery date first, undated cases last
          if (a.plannedDos && b.plannedDos) return a.plannedDos.localeCompare(b.plannedDos);
          if (a.plannedDos) return -1;
          if (b.plannedDos) return 1;
        }
        // All views: primary sort is bed number so the list mirrors the physical ward layout
        return sortByBed(a, b);
      });
      items.push({
        kind: 'ward-header', ward, isIcu: isIcuWard, count: wps.length,
        rounded: countRoundedToday(wps, today),
      });
      for (const patient of wps) {
        items.push({ kind: 'patient', patient, ward, isIcu: isIcuWard });
      }
    }
    return items;
  }, [wardsToDisplay, patientsByWard, icuWardNames, today]);

  const listRef = useRef<HTMLDivElement>(null);
  // scrollMargin must be measured after mount — listRef.current is null during render
  const [scrollMargin, setScrollMargin] = useState(0);
  useLayoutEffect(() => {
    if (listRef.current) setScrollMargin(listRef.current.offsetTop);
  }, []);
  // Compact list (phone, home view only): the pending list keeps full cards
  // because its surgery-date control lives on the card.
  const [compactList, setCompactList] = useState(loadCompactList);
  const toggleCompactList = () => setCompactList(on => { saveCompactList(!on); return !on; });
  const useCompactRows = compactList && viewMode === 'home';
  const virtualizer = useWindowVirtualizer({
    count: flatItems.length,
    estimateSize: (i) => estimatedRowHeight(flatItems[i].kind, useCompactRows),
    overscan: 6,
    scrollMargin,
  });
  // Rows change height when the density changes: measure them again.
  useEffect(() => { virtualizer.measure(); }, [useCompactRows, virtualizer]);

  const WardTab = ({ ward, icon: Icon, count, colorClass, activeClass }: any) => (
    <button
      onClick={() => setSelectedWard(ward)}
      aria-label={`${ward} ward, ${count} patients`}
      aria-pressed={selectedWard === ward}
      /* Phone: a compact chip (name + count, no icon, name never cut). md up: the full tile. */
      className={`shrink-0 min-h-11 px-4 py-1.5 md:px-4 md:py-4 md:flex-1 flex flex-col items-center justify-center rounded-xl border transition-all duration-200 ${
        selectedWard === ward
          ? `${activeClass} shadow-md scale-[1.02]`
          : 'bg-surface-card border-line hover:border-accent hover:shadow-sm'
      }`}
    >
      <div className={`hidden md:block p-2 rounded-full mb-2 ${selectedWard === ward ? 'bg-white/20' : 'bg-surface-sunken'}`}>
        <Icon className={`w-4 h-4 md:w-5 md:h-5 ${selectedWard === ward ? 'text-white' : colorClass}`} />
      </div>
      <span className={`text-sm font-bold whitespace-nowrap md:truncate md:w-full text-center ${selectedWard === ward ? 'text-white' : 'text-ink'}`}>{ward === 'All' ? 'All' : ward}</span>
      <span className={`text-xs ${selectedWard === ward ? 'text-white/80' : 'text-ink-muted'}`}>{count} pts</span>
    </button>
  );

  const clearFilters = () => {
    setFilters(NO_FILTERS);
    setSearchTerm('');
  };
  /** A snapshot tile shows only its own patients. */
  const showOnly = (key: SnapshotFilter) => { setSearchTerm(''); setFilters({ ...NO_FILTERS, [key]: true }); };
  const toggleFilter = (key: SnapshotFilter) => setFilters(f => ({ ...f, [key]: !f[key] }));
  const activeFilterSet = useMemo(
    () => new Set((Object.keys(filters) as SnapshotFilter[]).filter(k => filters[k])),
    [filters],
  );

  const hasActiveFilters = activeFilterSet.size > 0 || searchTerm;
  const activeWardPatients = useMemo(
    () => patients.filter(p => p.patientStatus !== PatientStatus.Discharged),
    [patients],
  );
  const handleExportShiftHandover = () => {
    exportShiftHandoverPDF(buildShiftSnapshot(activeWardPatients, today), today).catch(err => {
      console.error('[export] shift handover PDF failed:', err);
      toast.error('Could not generate the PDF. Please try again.');
    });
  };
  const showAddFab = (viewMode === 'home' || viewMode === 'master') && !!onAddPatient;

  // ─── Export ward list PDF (follows the active ward tab) ───
  const [exporting, setExporting] = useState(false);
  const handleExportPdf = async () => {
    const sections = wardsToDisplay
      .map(w => ({ name: w, patients: patientsByWard[w] ?? [] }))
      .filter(s => s.patients.length > 0);
    if (sections.length === 0) {
      toast.error('No patients to export in this view.');
      return;
    }
    setExporting(true);
    try {
      await exportWardListPDF({ sections, hospitalName, department, scopeLabel: selectedWard });
    } catch (err) {
      console.error('[export] ward list PDF failed:', err);
      toast.error('Could not generate the PDF. Please try again.');
    } finally {
      setExporting(false);
    }
  };

  // ─── Assign Date state (pending list) ───
  const [assigningDateIp, setAssigningDateIp] = useState<string | null>(null);
  const [assigningDateValue, setAssigningDateValue] = useState('');

  const handleAssignDate = (ipNo: string, date?: string) => {
    const d = date ?? assigningDateValue;
    if (!d || !onAssignDate) return;
    onAssignDate(ipNo, d);
    setAssigningDateIp(null);
    setAssigningDateValue('');
  };

  // ─── Quick Lab Entry state ───
  const [quickLabIp, setQuickLabIp] = useState<string | null>(null);
  const [quickLabType, setQuickLabType] = useState('');
  const [quickLabValue, setQuickLabValue] = useState('');
  const [quickLabSaving, setQuickLabSaving] = useState(false);

  const handleQuickLab = async () => {
    if (!quickLabIp || !quickLabType || !quickLabValue || !onAddLab) return;
    setQuickLabSaving(true);
    try {
      await onAddLab(quickLabIp, quickLabType, parseFloat(quickLabValue), today);
      setQuickLabIp(null);
      setQuickLabType('');
      setQuickLabValue('');
    } finally {
      setQuickLabSaving(false);
    }
  };

  // ─── Went Home View ─────────────────────────────────────────────────────────
  if (viewMode === 'wenthome') {
    return (
      <div className="space-y-3">
        {filteredPatients.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 text-center text-ink-faint">
            <Home className="w-12 h-12 mb-3 opacity-30" />
            <p className="text-base font-semibold text-ink-muted">No patients went home</p>
            <p className="text-sm mt-1">Patients temporarily sent home will appear here.</p>
          </div>
        ) : (
          filteredPatients.map(p => (
            <div
              key={p.ipNo}
              className="bg-surface-card rounded-xl border border-line p-4 flex items-center gap-4 cursor-pointer hover:shadow-sm hover:border-accent transition-all active:scale-[0.99]"
              onClick={() => onViewPatient?.(p.ipNo)}
            >
              <div className="w-10 h-10 rounded-lg bg-surface-sunken flex items-center justify-center text-sm font-bold font-mono text-ink shrink-0">
                {p.bed}
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-bold text-ink truncate">{p.name}</p>
                <p className="text-xs text-ink-muted mt-0.5">{p.age}y · {p.gender} · IP {p.ipNo}</p>
                <p className="text-xs text-ink-muted mt-1 break-words">{p.diagnosis}</p>
              </div>
              <div className="shrink-0 flex flex-col items-end gap-1.5">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold bg-accent-soft text-accent-fg border border-accent">
                  <span className="w-1.5 h-1.5 rounded-full bg-accent" />
                  Went Home
                </span>
                {p.doa && (
                  <span className="text-[10px] text-ink-faint">
                    DOA {new Date(p.doa).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })}
                  </span>
                )}
              </div>
            </div>
          ))
        )}
      </div>
    );
  }

  return (
    /* Phone order (max-md:order-*): search, snapshot counts, ward chips, OT
       line, then patients — so the first patient is on the first screen.
       md up keeps the source order. */
    <div className="flex flex-col gap-3 md:gap-6">
      {/* Today's Department Schedule — home view only.
          On a phone it is one collapsed line: it used to fill the first screen
          and push the patient list about 1,000px down. From md up it is always open. */}
      {viewMode === 'home' && (
        <div className="max-md:order-4">
          <button
            type="button"
            onClick={() => setShowSchedule(v => !v)}
            aria-expanded={showSchedule}
            aria-controls="today-schedule"
            className="md:hidden w-full min-h-11 flex items-center justify-between gap-2 px-4 rounded-card bg-surface-card border border-line text-sm font-semibold text-ink"
          >
            Today&apos;s OT schedule
            <ChevronDown className={`w-4 h-4 text-ink-muted transition-transform ${showSchedule ? 'rotate-180' : ''}`} aria-hidden="true" />
          </button>
          <div id="today-schedule" className={showSchedule ? 'mt-2 md:mt-0' : 'hidden md:block'}>
            <TodaySchedule
              userUnit={user?.unit ?? null}
              isAdmin={!user?.unit || user?.role === 'admin' || user?.role === 'superadmin'}
            />
          </div>
        </div>
      )}

      {/* Ward Snapshot Strip — home view only */}
      {viewMode === 'home' && (
        <div className="max-md:order-2">
          <HandoverSummary
            patients={activeWardPatients}
            onFilterSurgeryToday={() => showOnly('surgeryToday')}
            onFilterPod01={() => showOnly('pod01')}
            onFilterPacPending={() => showOnly('pending')}
            onFilterOverdueTodos={() => showOnly('overdueTodos')}
            onStartRounds={onStartRounds ?? (() => {})}
            activeFilters={activeFilterSet}
          />
        </div>
      )}

      {/* Ward Selection Tabs — rendered from ward_config */}
      <div className="max-md:order-3 flex overflow-x-auto gap-2 pb-1 md:grid md:grid-cols-4 md:gap-4 md:overflow-visible md:pb-0">
        <WardTab ward="All" icon={Layers} count={counts.All} colorClass="text-ink-muted" activeClass="bg-accent border-accent-pressed text-white" />
        {activeConfigWards.map((w, i) => {
          const NON_ICU_STYLES = [
            { icon: BedDouble,   colorClass: 'text-accent-fg', activeClass: 'bg-accent border-accent-pressed text-white' },
            { icon: Stethoscope, colorClass: 'text-accent-fg', activeClass: 'bg-accent border-accent-pressed text-white' },
            { icon: BedDouble,   colorClass: 'text-accent-fg', activeClass: 'bg-accent border-accent-pressed text-white' },
          ];
          const style = icuWardNames.has(w.name)
            ? { icon: Activity, colorClass: 'text-accent-fg', activeClass: 'bg-accent border-accent-pressed text-white' }
            : NON_ICU_STYLES[i % NON_ICU_STYLES.length];
          return (
            <WardTab key={w.name} ward={w.name} icon={style.icon}
              count={counts[w.name] ?? 0}
              colorClass={style.colorClass} activeClass={style.activeClass}
            />
          );
        })}
      </div>

      {/* Controls */}
      <div className="max-md:order-1 sticky top-0 z-10">
        <WardControls
          viewMode={viewMode}
          searchTerm={searchTerm}
          onSearch={setSearchTerm}
          filters={filters}
          onToggleFilter={toggleFilter}
          onClear={clearFilters}
          onAddPatient={onAddPatient}
          onExportWardList={handleExportPdf}
          exportingWardList={exporting}
          onExportShiftHandover={handleExportShiftHandover}
          compactList={compactList}
          onToggleCompactList={toggleCompactList}
        />
      </div>

      {/* Patient Tables by Ward — Desktop only; mobile uses virtual list below */}
      <div className="hidden md:block space-y-6">
      {wardsToDisplay.map(ward => {
        const wardPatients = [...patientsByWard[ward]].sort((a, b) => {
          if (viewMode === 'pending') {
            // Pending: earliest planned surgery date first, undated last
            if (a.plannedDos && b.plannedDos) return a.plannedDos.localeCompare(b.plannedDos);
            if (a.plannedDos) return -1;
            if (b.plannedDos) return 1;
          }
          // Primary sort: bed number (mirrors physical ward layout)
          return sortByBed(a, b);
        });
        const isIcuWard = icuWardNames.has(ward);
        return (
        <div key={ward} className="space-y-2">
          <div className={`px-4 py-2 rounded-lg flex items-center gap-2 border ${isIcuWard ? 'bg-accent-soft text-ink border-line' : 'bg-surface-sunken text-ink border-line'}`}>
            <Layout className="w-4 h-4" />
            <h3 className="font-bold uppercase tracking-wide text-sm">{ward}</h3>
            <span className="text-xs text-ink-muted">
              {wardPatients.length} patient{wardPatients.length !== 1 ? 's' : ''} · {countRoundedToday(wardPatients, today)} rounded
            </span>
          </div>

          {/* Desktop Table (md and up) */}
          <div className="hidden md:block bg-surface-card rounded-lg shadow-sm border border-line overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="text-xs text-ink-muted uppercase bg-surface border-b border-line">
                <tr>
                  <th className="px-6 py-3 min-w-[56px]">Bed</th>
                  <th className="px-6 py-3 min-w-[160px]">Patient</th>
                  {showNews2 && <th className="px-4 py-3 min-w-[80px] text-center" title="NEWS2 Early Warning Score">NEWS2</th>}
                  <th className="px-6 py-3 min-w-[140px]">Diagnosis</th>
                  <th className="px-6 py-3 min-w-[120px]">Comorbidities</th>
                  <th className="px-6 py-3 min-w-[140px]">Status</th>
                  {viewMode !== 'pending' && <th className="px-6 py-3 text-center min-w-[60px]">POD</th>}
                  <th className="px-6 py-3 min-w-[120px]">Procedure</th>
                  {viewMode === 'pending' && <th className="px-6 py-3">Planned Date</th>}
                  {(onEditPatient || onViewPatient) && <th className="px-6 py-3 text-right">Actions</th>}
                </tr>
              </thead>
              <tbody>
                {wardPatients.map((patient) => (
                  <tr
                    key={patient.ipNo}
                    className={`border-b last:border-0 hover:bg-surface transition-colors ${getTriageBorderClass(patient)} ${
                      !patient.dos && needsPac(patient) && patient.pacStatus === PacStatus.Pending ? 'bg-vital-critical-surface/30' : ''
                    } ${patient.patientStatus === PatientStatus.Discharged ? 'opacity-60 bg-surface' : ''} ${
                      highlightIpNo === patient.ipNo ? 'row-highlight' : ''
                    }`}
                  >
                    <td className="px-6 py-4 font-medium font-mono leading-5 text-ink">{shortBed(patient.bed)}</td>
                    <td className="px-6 py-4">
                      <div className="font-semibold text-ink flex items-center gap-2">
                        {onViewPatient ? (
                          <button onClick={() => onViewPatient(patient.ipNo)} className="text-accent-fg hover:text-accent-pressed hover:underline font-semibold text-left">
                            {patient.name}
                          </button>
                        ) : patient.name}
                        {patient.patientStatus === PatientStatus.Discharged && (
                          <span className="px-1.5 py-0.5 rounded text-[10px] bg-surface-sunken text-ink-muted uppercase tracking-wide">Discharged</span>
                        )}
                        {patient.dailyRounds.some(r => r.date === today) && (
                          <span title="Rounded today">
                            <CheckCircle2 className="w-3.5 h-3.5 text-vital-normal shrink-0" />
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-ink-muted flex flex-wrap items-center gap-1">
                        <span>{patient.age} / {patient.gender} • IP: {patient.ipNo}</span>
                      </div>
                      <div className="text-xs text-accent-fg">{patient.mobile}</div>
                    </td>
                    {showNews2 && (
                      <td className="px-4 py-4 text-center">
                        <News2Badge vitals={patient.vitals} />
                      </td>
                    )}
                    <td className="px-4 py-3 max-w-[280px]">
                      <span className="block whitespace-normal break-words text-sm text-ink">{patient.diagnosis}</span>
                      {getSmartAlerts(patient).map((a, i) => (
                        <span key={i} className={`inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded mt-1 mr-1 ${
                          a.type === 'critical' ? 'bg-vital-critical-surface text-vital-critical-fg' :
                          a.type === 'warning'  ? 'bg-vital-warning-surface text-vital-warning-fg' :
                                                  'bg-vital-low-surface text-vital-low-fg'
                        }`}>⚡ {a.message}</span>
                      ))}
                    </td>
                    <td className="px-6 py-4">
                      <div className="flex flex-wrap gap-1">
                        {patient.comorbidities.map(c => (
                          <span key={c} className="px-2 py-0.5 bg-surface-sunken text-ink-muted rounded text-xs">{c}</span>
                        ))}
                        {patient.comorbidities.length === 0 && <span className="text-ink-muted">—</span>}
                      </div>
                    </td>
                    <td className="px-6 py-4 space-y-2">
                      {!patient.dos && (
                        needsPac(patient) ? (
                          <span className={`px-2 py-1 rounded-full text-xs font-medium border ${getStatusColor(patient.pacStatus)} flex items-center gap-1 w-fit`}>
                            {patient.pacStatus === PacStatus.Pending
                              ? <AlertCircle className="w-3 h-3 shrink-0" aria-label="PAC Pending" />
                              : <CheckCircle2 className="w-3 h-3 shrink-0" aria-label="PAC Fit" />}
                            {patient.pacStatus}
                          </span>
                        ) : (
                          <span className="px-2 py-1 rounded-full text-xs font-medium border bg-vital-normal-surface text-vital-normal-fg border-vital-normal-border flex items-center gap-1 w-fit">
                            <Leaf className="w-3 h-3 shrink-0" aria-hidden="true" /> Conservative
                          </span>
                        )
                      )}
                      {patient.patientStatus !== PatientStatus.Fit && (
                        <span className={`px-2 py-1 rounded-full text-xs font-medium border ${patient.patientStatus === PatientStatus.Discharged ? 'bg-surface-sunken text-ink-muted border-line' : getStatusColor(patient.patientStatus)} block w-fit`}>
                          {patient.patientStatus === PatientStatus.Review ? 'Needs Review' : patient.patientStatus}
                        </span>
                      )}
                    </td>
                    {viewMode !== 'pending' && (
                      <td className="px-6 py-4 text-center">
                        {calcPod(patient.dos, patient.dod ?? today) !== undefined ? (
                          <div className="inline-block p-2 rounded-lg border-2 border-vital-normal bg-vital-normal-surface">
                            <span className="block text-[10px] uppercase font-bold text-vital-normal-fg leading-none mb-0.5">POD</span>
                            <span className="font-bold font-mono text-lg text-vital-normal-fg leading-none">{calcPod(patient.dos, patient.dod ?? today)}</span>
                          </div>
                        ) : (
                          <span className="text-ink-muted">-</span>
                        )}
                      </td>
                    )}
                    <td className="px-6 py-4">
                      {patient.procedure || <span className="text-ink-faint text-xs italic">—</span>}
                      {patient.dos && <div className="text-xs text-ink-muted font-medium">Operated {formatDayMonth(patient.dos)}</div>}
                    </td>
                    {viewMode === 'pending' && (
                      <td className="px-6 py-4">
                        {patient.plannedDos ? (
                          <button
                            onClick={() => { setAssigningDateIp(patient.ipNo); setAssigningDateValue(patient.plannedDos ?? ''); }}
                            className="flex items-center gap-1.5 px-2 py-1 bg-accent-soft hover:bg-accent-soft text-accent-fg border border-accent rounded text-xs font-semibold transition-colors"
                            title="Change planned date"
                          >
                            <CalendarCheck className="w-3.5 h-3.5" />
                            {patient.plannedDos}
                          </button>
                        ) : onAssignDate ? (
                          <button
                            onClick={() => { setAssigningDateIp(patient.ipNo); setAssigningDateValue(''); }}
                            className="flex items-center gap-1.5 px-2 py-1 bg-surface hover:bg-accent-soft text-ink-muted hover:text-accent-fg border border-dashed border-line hover:border-accent rounded text-xs transition-colors"
                            title="Assign surgery date"
                          >
                            <CalendarClock className="w-3.5 h-3.5" />
                            Assign date
                          </button>
                        ) : (
                          <span className="text-ink-faint text-xs">—</span>
                        )}
                      </td>
                    )}
                    {(onEditPatient || onViewPatient) && (
                      <td className="px-6 py-4 text-right">
                        <div className="flex items-center justify-end gap-1">
                          {onViewPatient && (
                            <button
                              onClick={() => onViewPatient(patient.ipNo)}
                              className="p-2 hover:bg-accent-soft rounded-full text-ink-faint hover:text-accent-fg transition-colors"
                              title="View Details"
                              aria-label={`View details for ${patient.name}`}
                            >
                              <ExternalLink className="w-4 h-4" />
                            </button>
                          )}
                          {onEditPatient && (
                            <button
                              onClick={() => onEditPatient(patient)}
                              className="p-2 hover:bg-surface-sunken rounded-full text-ink-muted hover:text-accent-fg transition-colors"
                              title="Edit"
                              aria-label={`Edit ${patient.name}`}
                            >
                              <Pencil className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

        </div>
        );
      })}
      </div>

      {/* The teal "Start Ward Rounds" banner that stood here on phones is gone:
          Rounds is in the bottom bar and "Start Rounds" is in the snapshot row
          above, so it was a third control for one action and 90px of height. */}

      {/* ─── Mobile: Virtualised flat card list (all wards) ─── */}
      <div className={`md:hidden max-md:order-5 ${showAddFab ? 'pb-20' : ''}`} ref={listRef}>
        <div
          role="list"
          aria-label="Patient list"
          style={{
            height: `${virtualizer.getTotalSize()}px`,
            width: '100%',
            position: 'relative',
          }}
        >
          {virtualizer.getVirtualItems().map(vi => {
            const item = flatItems[vi.index];
            return (
              <div
                key={vi.key}
                role={item.kind === 'patient' ? 'listitem' : undefined}
                data-index={vi.index}
                ref={virtualizer.measureElement}
                style={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  width: '100%',
                  transform: `translateY(${vi.start - (virtualizer.options.scrollMargin ?? 0)}px)`,
                }}
              >
                {item.kind === 'ward-header' ? (
                  <div className={`px-4 py-2 rounded-lg flex items-center gap-2 border mb-2 ${item.isIcu ? 'bg-accent-soft text-ink border-line' : 'bg-surface-sunken text-ink border-line'}`}>
                    <Layout className="w-4 h-4" />
                    <h3 className="font-bold uppercase tracking-wide text-sm">{item.ward}</h3>
                    {/* A ward is a place, not an alarm: the same neutral header for every
                        ward, ICU included. It used to pulse a red "CRITICAL" for any ICU. */}
                    <span className="text-xs text-ink-muted">
                      {item.count} patient{item.count !== 1 ? 's' : ''} · {item.rounded} rounded
                    </span>
                  </div>
                ) : useCompactRows ? (
                  <CompactPatientRow
                    patient={item.patient}
                    today={today}
                    highlighted={highlightIpNo === item.patient.ipNo}
                    onOpen={onViewPatient ? () => onViewPatient(item.patient.ipNo) : undefined}
                  />
                ) : (
                  <PatientCard
                    patient={item.patient}
                    today={today}
                    highlighted={highlightIpNo === item.patient.ipNo}
                    onOpen={onViewPatient ? () => onViewPatient(item.patient.ipNo) : undefined}
                    onEdit={onEditPatient ? () => onEditPatient(item.patient) : undefined}
                    onAddLab={onAddLab ? () => { setQuickLabIp(item.patient.ipNo); setQuickLabType(''); setQuickLabValue(''); } : undefined}
                    /* Planned date row — pending view only */
                    footer={viewMode === 'pending' ? (

                      <div className="flex items-center gap-2 border-t border-line pt-2">
                        {item.patient.plannedDos ? (
                          <button
                            onClick={() => { setAssigningDateIp(item.patient.ipNo); setAssigningDateValue(item.patient.plannedDos ?? ''); }}
                            className="flex items-center gap-1.5 px-2 py-1 bg-accent-soft text-accent-fg border border-accent rounded text-xs font-semibold"
                          >
                            <CalendarCheck className="w-3.5 h-3.5" />
                            {item.patient.plannedDos}
                          </button>
                        ) : onAssignDate ? (
                          <button
                            onClick={() => { setAssigningDateIp(item.patient.ipNo); setAssigningDateValue(''); }}
                            className="flex items-center gap-1.5 px-2 py-1 bg-surface text-ink-muted border border-dashed border-line rounded text-xs"
                          >
                            <CalendarClock className="w-3.5 h-3.5" />
                            Assign surgery date
                          </button>
                        ) : null}
                      </div>
                    ) : undefined}
                  />
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Load More — shown when more pages exist on the server */}
      {hasMore && onLoadMore && (
        <div className="max-md:order-6 flex justify-center pt-2 pb-4">
          <button
            onClick={onLoadMore}
            disabled={isLoadingMore}
            className="flex items-center gap-2 px-5 py-2 rounded-lg border border-line bg-surface-card text-ink text-sm font-medium hover:bg-surface disabled:opacity-60 transition-colors shadow-sm"
          >
            {isLoadingMore
              ? <><Loader2 className="w-4 h-4 animate-spin" /> Loading…</>
              : 'Load more patients'}
          </button>
        </div>
      )}

      {wardsToDisplay.length === 0 && (
        <div className="max-md:order-7 bg-surface-card rounded-xl border border-line">
          {hasActiveFilters ? (
            <NoSearchResults query={searchTerm || 'current filters'} />
          ) : (
            <NoPatients onAdd={onAddPatient} />
          )}
        </div>
      )}

      {/* ─── Phone: Add patient in thumb reach, above the tab bar ─── */}
      {showAddFab && !quickLabIp && (
        <button
          type="button"
          onClick={onAddPatient}
          className="md:hidden fixed right-4 z-30 min-h-14 px-5 flex items-center gap-2 rounded-full bg-accent hover:bg-accent-pressed active:bg-accent-pressed text-white font-semibold shadow-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2"
          style={{ bottom: 'var(--fab-bottom)' }}
        >
          <UserPlus className="w-5 h-5" aria-hidden="true" /> Add patient
        </button>
      )}

      {/* ─── OT Date Picker modal ─── */}
      {assigningDateIp && onAssignDate && (() => {
        const pt = patients.find(p => p.ipNo === assigningDateIp);
        return (
          <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/40 p-4">
            <OTDatePicker
              unit={pt?.unit ?? user?.unit ?? undefined}
              value={assigningDateValue}
              minDate={today}
              onSelect={date => handleAssignDate(assigningDateIp, date)}
              onClear={() => { if (assigningDateIp) onClearDate?.(assigningDateIp); setAssigningDateIp(null); setAssigningDateValue(''); }}
              onCancel={() => { setAssigningDateIp(null); setAssigningDateValue(''); }}
            />
          </div>
        );
      })()}

      {/* ─── Quick Lab Entry bottom panel — mobile only ─── */}
      {quickLabIp && onAddLab && (
        <div className="md:hidden fixed left-0 right-0 z-40 bg-surface-card border-t border-line shadow-2xl px-4 py-4 animate-in slide-in-from-bottom-4 duration-200" style={{ bottom: 'calc(var(--bottom-nav-height, 56px) + var(--safe-area-bottom, env(safe-area-inset-bottom, 0px)))' }}>
          <div className="flex items-center justify-between mb-3">
            <div>
              <p className="font-semibold text-sm text-ink">Quick Lab Entry</p>
              <p className="text-xs text-ink-muted">{patients.find(p => p.ipNo === quickLabIp)?.name ?? quickLabIp}</p>
            </div>
            <button onClick={() => setQuickLabIp(null)} className="text-ink-faint hover:text-ink-muted p-1">
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="flex gap-2">
            <BottomSheetPicker
              title="Lab Type"
              value={quickLabType}
              placeholder="Select lab type…"
              options={[
                { value: '', label: 'Select lab type…' },
                ...labTypes.filter(l => l.active).map(lt => ({ value: lt.name, label: `${lt.name} (${lt.unit})` })),
              ]}
              onChange={val => setQuickLabType(val)}
              triggerClassName="flex-1 min-h-[44px] p-2 border border-line rounded text-sm flex items-center justify-between gap-1 bg-surface-card"
            />
            <input
              type="number"
              placeholder="Value"
              value={quickLabValue}
              onChange={e => setQuickLabValue(e.target.value)}
              className="w-20 min-h-[44px] p-2 border border-line rounded text-sm font-mono focus:ring-2 focus:ring-accent outline-none"
            />
            <button
              onClick={handleQuickLab}
              disabled={!quickLabType || !quickLabValue || quickLabSaving}
              className="px-3 min-h-[44px] bg-accent hover:bg-accent-pressed text-white text-sm font-semibold rounded-lg disabled:opacity-50 transition-colors"
            >
              {quickLabSaving ? '…' : 'Save'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
});

WardDashboard.displayName = 'WardDashboard';
export default WardDashboard;
