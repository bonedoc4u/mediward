import React, { useMemo, useState, useEffect, useRef, lazy, Suspense } from 'react';
import { useApp, useConfig } from '../contexts/AppContext';
import { PatientStatus, type Patient } from '../types';
import { patientStatusLabel } from '../src/features/patient/statusLabel';
import { can } from '../utils/permissions';
import { getLabTrend, needsPac, pacStage, isPendingSurgicalCandidate, wardOptionsForPatient, isShortDiagnosisCode } from '../utils/calculations';
import {
  ArrowLeft, Phone, MessageCircle, Activity, FileImage,
  Droplet, ClipboardCheck, HeartPulse,
  AlertCircle, LogOut, FileText, Trash2,
  Download, Pill, ClipboardList, Droplets, Bandage,
  Send, ChevronDown, ChevronLeft, ChevronRight, Home, ArrowRightLeft, Pencil, Plus, Leaf, History,
} from 'lucide-react';
import ConfirmDialog from './ConfirmDialog';
import AllergyStatus from '../src/features/patient/AllergyStatus';
import TrendArrow from '../src/features/labs/TrendArrow';
import LabsStatusNote from '../src/features/labs/LabsStatusNote';
import { labWhen } from '../src/features/labs/labOrder';
import RoundNotesTimeline from '../src/features/patient/RoundNotesTimeline';
import OrdersCard from '../src/features/patient/OrdersCard';
import { startRoundAt } from '../utils/roundPosition';
import PatientActionBar from '../src/features/patient/PatientActionBar';
import { findTodayRound } from '../src/features/rounds/roundNotes';
import { formatDayMonth, todayYmd } from '../utils/dates';
import DateBottomSheet from './ui/DateBottomSheet';
import { withSurgeryDate, withoutSurgeryDate } from '../src/features/patient/surgeryDate';
import ErrorBoundary from './ErrorBoundary';
import DemographicsSection from './patient/DemographicsSection';
import ComorbiditiesSection from './patient/ComorbiditiesSection';
import SurgicalHistorySection from './patient/SurgicalHistorySection';
import FractureClassificationSection from './patient/FractureClassificationSection';
import RadiologyPanel from './patient/RadiologyPanel';
import StickyPatientHeader from './patient/StickyPatientHeader';
import MoveBedSheet from './patient/MoveBedSheet';
import SharesBedMark from '../src/features/beds/SharesBedMark';
import { useReturnToBed } from '../src/features/beds/useReturnToBed';
import ReferralLetter from './ReferralLetter';
import { logAuditEvent, logExport } from '../services/auditLog';
import PatientHistory from '../src/features/history/PatientHistory';
import WriteArea from '../src/features/permissions/WriteArea';
const MedicationChart  = lazy(() => import('./MedicationChart'));
const NursingNotes     = lazy(() => import('./NursingNotes'));
const IntakeOutput     = lazy(() => import('./IntakeOutput'));
const BloodTransfusion = lazy(() => import('./BloodTransfusion'));
const WoundCare        = lazy(() => import('./WoundCare'));

// ─── Status Badge Config ──────────────────────────────────────────────────────
const STATUS_BADGE: Record<string, { bg: string; text: string; dot: string }> = {
  'Fit':        { bg: 'bg-vital-normal-surface',  text: 'text-vital-normal-fg',  dot: 'bg-vital-normal'  },
  'Review':     { bg: 'bg-vital-warning-surface', text: 'text-vital-warning-fg', dot: 'bg-vital-warning' },
  'Critical':   { bg: 'bg-vital-critical-surface',text: 'text-vital-critical-fg',dot: 'bg-vital-critical'},
  'Went Home':  { bg: 'bg-accent-soft',           text: 'text-accent-fg',        dot: 'bg-accent'        },
  'Discharged': { bg: 'bg-surface-sunken',        text: 'text-ink-muted',        dot: 'bg-ink-faint'     },
  'Stable':     { bg: 'bg-vital-normal-surface',  text: 'text-vital-normal-fg',  dot: 'bg-vital-normal'  },
};
const DEFAULT_STATUS = { bg: 'bg-surface-sunken', text: 'text-ink-muted', dot: 'bg-ink-faint' };

const PAC_BADGE: Record<string, { bg: string; text: string; border: string; dot: string; icon: string }> = {
  'PAC Fit':     { bg: 'bg-vital-normal-surface',  text: 'text-vital-normal-fg',  border: 'border-vital-normal-border',  dot: 'bg-vital-normal',  icon: '✓' },
  'PAC Pending': { bg: 'bg-surface',               text: 'text-ink-muted',       border: 'border-line',                 dot: 'bg-ink-faint',     icon: '…' },
  'PAC Unfit':   { bg: 'bg-vital-critical-surface',text: 'text-vital-critical-fg',border: 'border-vital-critical-border',dot: 'bg-vital-critical',icon: '✕' },
  'PAC Review':  { bg: 'bg-vital-warning-surface', text: 'text-vital-warning-fg', border: 'border-vital-warning-border', dot: 'bg-vital-warning', icon: '?' },
};

function formatDateChip(iso: string | undefined): string {
  if (!iso) return 'Pending';
  const d = new Date(iso);
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: '2-digit' });
}

// ─── Main Component ───────────────────────────────────────────────────────────
interface PatientDetailProps {
  /** When provided (sheet / deep-link), overrides the router's navParams.id. */
  patientId?: string;
  /** When rendered in a sheet: close it instead of navigating to the dashboard. */
  onClose?: () => void;
  /** Layout hint — trims chrome the sheet already provides (e.g. its own close). */
  inSheet?: boolean;
  /** Move to the previous/next patient in whatever cohort this detail view
   *  was opened from (e.g. Admission List's same-day patients), without
   *  returning to the list first. Omitted entirely when the caller has no
   *  such cohort to page through. */
  onPrevPatient?: () => void;
  onNextPatient?: () => void;
}

const PatientDetail: React.FC<PatientDetailProps> = ({ patientId, onClose, inSheet, onPrevPatient, onNextPatient }) => {
  const { navParams, navigateTo, patients, loadPatientLabs, updatePatient, addSurgery, deletePatient, user } = useApp();
  const effectiveId = patientId ?? navParams.id;
  // In a sheet we close it; on the full route we navigate back to the dashboard.
  const dismiss = onClose ?? (() => navigateTo('dashboard'));
  const { labTypes, wards, showNursingNotes, showMedicationChart, showIntakeOutput, showBloodTransfusion, showWoundCare, hospitalName } = useConfig();

  const [showDischargeConfirm,  setShowDischargeConfirm]  = useState(false);
  const [showWentHomeConfirm,   setShowWentHomeConfirm]   = useState(false);
  const [showDeleteConfirm,     setShowDeleteConfirm]     = useState(false);
  const [showHistory,          setShowHistory]           = useState(false);
  const [showReferral,         setShowReferral]          = useState(false);
  const [activeTab,            setActiveTab]             = useState<'overview' | 'medications' | 'nursing' | 'io' | 'transfusion' | 'wound'>('overview');
  const [editingDate,          setEditingDate]           = useState<'doa' | 'dos' | null>(null);
  // The record as it was when the date sheet was opened.
  const [dateFrom,             setDateFrom]              = useState<Patient | undefined>();
  const [diagExpanded,         setDiagExpanded]          = useState(false);
  const [showMoveBed,          setShowMoveBed]           = useState(false);

  // Slim sticky header reveals once the tall hero scrolls out of view.
  const [showSticky, setShowSticky] = useState(false);
  const heroSentinelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = heroSentinelRef.current;
    if (!el) return;
    const obs = new IntersectionObserver(([entry]) => setShowSticky(!entry.isIntersecting), { threshold: 0 });
    obs.observe(el);
    return () => obs.disconnect();
  }, [effectiveId]);

  const { returnToBed, checkingBed, returnSheet } = useReturnToBed((p, startedFrom) => {
    updatePatient({ ...p, patientStatus: PatientStatus.Review }, { startedFrom });
    dismiss();
  });

  const canDischarge = can(user, 'patient:discharge');
  const canDelete    = can(user, 'patient:delete');
  const canEdit      = can(user, 'patient:edit');
  const canRound     = can(user, 'rounds:write');

  const patient = useMemo(() => patients.find(p => p.ipNo === effectiveId), [patients, effectiveId]);

  // The list only brings labs for admitted patients, and a colleague may have
  // added one since: ask again each time a patient is opened.
  useEffect(() => {
    if (patient) void loadPatientLabs(patient.ipNo);
  }, [patient?.ipNo, loadPatientLabs]);

  // Inline-editable fields — save on blur
  const [editDiagnosis, setEditDiagnosis] = useState('');
  const [editProcedure, setEditProcedure] = useState('');
  // The record as it was when typing began; null while nobody is typing. The
  // fields follow a colleague's change, except the one being typed in.
  const typingFrom = useRef<Patient | null>(null);
  const startTyping = () => { typingFrom.current = patient ?? null; };
  useEffect(() => { typingFrom.current = null; }, [patient?.ipNo]);
  useEffect(() => {
    if (patient && !typingFrom.current) {
      setEditDiagnosis(patient.diagnosis);
      setEditProcedure(patient.procedure ?? '');
    }
  }, [patient?.ipNo, patient?.diagnosis, patient?.procedure]);

  // Audit log: opening a patient's full record is a read of PHI and should
  // leave a trail, same as every create/update/delete already does. Keyed on
  // patient?.ipNo (not the patient object itself) so this fires once per
  // patient actually opened, not on every background data refresh of the
  // same patient while the record stays open.
  useEffect(() => {
    if (patient && user) {
      logAuditEvent('VIEW', 'patient', patient.ipNo, `Viewed: ${patient.name}`);
    }
  }, [patient?.ipNo, user?.id]);

  if (!patient) {
    return (
      <div className="flex flex-col items-center justify-center py-20 text-ink-faint">
        <AlertCircle className="w-12 h-12 mb-3 opacity-50" />
        <p className="text-lg font-medium">Patient not found</p>
        <button onClick={dismiss} className="mt-4 text-accent-fg hover:underline text-sm flex items-center gap-1">
          <ArrowLeft className="w-4 h-4" /> {inSheet ? 'Close' : 'Back to dashboard'}
        </button>
      </div>
    );
  }

  const activeLabTypes     = labTypes.filter(lt => patient.labResults.some(r => r.type === lt.name));
  const today = todayYmd();
  const daysSinceAdmission = Math.floor((Date.now() - new Date(patient.doa).getTime()) / 86_400_000);
  const isAlreadyDischarged = patient.patientStatus === PatientStatus.Discharged;
  const statusBadge        = STATUS_BADGE[patient.patientStatus] ?? DEFAULT_STATUS;
  const pacBadge           = PAC_BADGE[pacStage(patient)] ?? PAC_BADGE['PAC Pending'];
  const isDiagCode         = isShortDiagnosisCode(patient.diagnosis);
  const moveBedWardOptions = wardOptionsForPatient(wards, patient.unit);

  const openDate = (which: 'doa' | 'dos') => { setDateFrom(patient); setEditingDate(which); };

  const handleDischarge = () => {
    updatePatient({ ...patient, patientStatus: PatientStatus.Discharged, dod: todayYmd() });
    setShowDischargeConfirm(false);
    navigateTo('discharge', { id: patient.ipNo });
  };

  const handleWentHome = () => {
    updatePatient({ ...patient, patientStatus: PatientStatus.WentHome });
    setShowWentHomeConfirm(false);
    dismiss();
  };

  const handleDelete = () => {
    deletePatient(patient.ipNo);
    setShowDeleteConfirm(false);
    dismiss();
  };

  const mobileNumber = patient.mobile?.replace(/\D/g, '') ?? '';

  return (
    <div className="pb-24">
      <style>{`
        @keyframes slideUp { from { transform: translateY(100%); } to { transform: translateY(0); } }
      `}</style>

      {/* ─── SLIM STICKY HEADER (reveals on scroll) ────────────────────── */}
      <StickyPatientHeader
        patient={patient}
        statusLabel={patientStatusLabel(patient.patientStatus)}
        statusColor={statusBadge}
        visible={showSticky}
        pinToViewport={!inSheet}
      />

      {/* ─── HEADER ─────────────────────────────────────────────────────
          White, not a solid teal block: colour on this screen is kept for
          clinical status. The IP number has its own line and never wraps. */}
      <div className="bg-surface-card border-b border-line mb-4 -mx-4 sm:-mx-8 px-4 sm:px-8 pt-2 pb-4">

        {/* Back / close. Prev/Next (only when opened from a page-able list,
            e.g. Admission List) sit on the right of this row. */}
        <div className="flex items-center justify-between mb-2">
          <button
            onClick={dismiss}
            className="min-h-11 -ml-2 px-2 flex items-center gap-1.5 text-sm font-semibold text-ink-muted hover:text-ink rounded-control transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <ArrowLeft className="w-4 h-4" /> {inSheet ? 'Close' : 'Dashboard'}
          </button>
          {(onPrevPatient || onNextPatient) && (
            <div className="flex items-center gap-1">
              <button
                onClick={onPrevPatient}
                disabled={!onPrevPatient}
                aria-label="Previous patient"
                className="min-w-11 min-h-11 flex items-center justify-center rounded-full text-ink-muted hover:text-ink hover:bg-surface-sunken disabled:opacity-30 disabled:hover:bg-transparent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
              <button
                onClick={onNextPatient}
                disabled={!onNextPatient}
                aria-label="Next patient"
                className="min-w-11 min-h-11 flex items-center justify-center rounded-full text-ink-muted hover:text-ink hover:bg-surface-sunken disabled:opacity-30 disabled:hover:bg-transparent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <ChevronRight className="w-5 h-5" />
              </button>
            </div>
          )}
        </div>

        {/* Bed + name + identifiers */}
        <div className="flex items-start gap-3">
          {canEdit ? (
            <button
              onClick={() => setShowMoveBed(true)}
              aria-label={patient.bed ? `Change bed (currently ${patient.bed})` : 'Assign bed'}
              title="Tap to assign / change bed"
              className="relative bg-accent hover:bg-accent-pressed w-12 h-12 shrink-0 rounded-control flex items-center justify-center text-lg font-medium font-mono text-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2"
            >
              {patient.bed || <Plus className="w-5 h-5 text-white/80" />}
              <span className="absolute -bottom-1 -right-1 bg-surface-card rounded-full p-0.5 border-2 border-accent">
                <Pencil className="w-2.5 h-2.5 text-accent-fg" />
              </span>
            </button>
          ) : (
            <div className="bg-accent w-12 h-12 shrink-0 rounded-control flex items-center justify-center text-lg font-medium font-mono text-white">
              {patient.bed || '—'}
            </div>
          )}
          <div className="min-w-0 flex-1">
            <h1 className="text-2xl font-bold text-ink tracking-tight leading-tight break-words">{patient.name}</h1>
            <p className="text-sm text-ink-muted mt-0.5">
              {patient.age}y · {patient.gender}{patient.ward ? ` · ${patient.ward}` : ''}
            </p>
            <p className="text-sm text-ink-muted">
              IP <span className="font-mono text-ink whitespace-nowrap">{patient.ipNo}</span>
            </p>
          </div>
        </div>

        {/* Patient status + PAC status */}
        <div className="flex flex-wrap gap-1.5 mt-3">
          <SharesBedMark patient={patient} withNames />
          {patientStatusLabel(patient.patientStatus) && (
            <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold ${statusBadge.bg} ${statusBadge.text}`}>
              <span className={`w-1.5 h-1.5 rounded-full ${statusBadge.dot}`} />
              {patientStatusLabel(patient.patientStatus)}
            </span>
          )}
          {/* PAC belongs to a surgery still to come. Once operated (and no
              further surgery planned) the badge goes: an operated patient
              used to keep showing "PAC Pending". */}
          {needsPac(patient) ? (isPendingSurgicalCandidate(patient) && (
            <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold border ${pacBadge.bg} ${pacBadge.text} ${pacBadge.border}`}>
              <span className={`w-1.5 h-1.5 rounded-full ${pacBadge.dot}`} />
              {pacStage(patient)}
            </span>
          )) : (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold border bg-vital-normal-surface text-vital-normal-fg border-vital-normal-border">
              <Leaf className="w-3 h-3" aria-hidden="true" /> Conservative
            </span>
          )}
        </div>

        {/* POD + days admitted */}
        <div className="flex gap-3 mt-4">
          {patient.pod !== undefined && (
            <div className="flex-1 bg-surface-sunken border border-line rounded-card px-4 py-2.5 text-center">
              <p className="text-ink-muted text-[11px] font-bold uppercase tracking-wider">Post-Op Day</p>
              <p className="text-2xl font-medium font-mono text-ink leading-tight mt-0.5">{patient.pod}</p>
            </div>
          )}
          <div className="flex-1 bg-surface-sunken border border-line rounded-card px-4 py-2.5 text-center">
            <p className="text-ink-muted text-[11px] font-bold uppercase tracking-wider">Days in hospital</p>
            <p className="text-2xl font-medium font-mono text-ink leading-tight mt-0.5">{daysSinceAdmission}</p>
          </div>
        </div>
      </div>

      {/* Sentinel: once this scrolls above the top, the slim sticky header shows. */}
      <div ref={heroSentinelRef} className="h-0" aria-hidden="true" />

      {/* ─── ALLERGIES — first thing under the patient's identity ──────── */}
      <AllergyStatus patient={patient} variant="banner" className="mb-3 rounded-card border" />

      {/* ─── DIAGNOSIS + PROCEDURE CARD ────────────────────────────────── */}
      <div className="bg-surface-card rounded-2xl shadow-sm border border-line overflow-hidden mb-3">
        <div className="px-4 py-4 space-y-3.5">

          {/* Diagnosis */}
          <div>
            <p className="text-[10px] font-bold uppercase tracking-widest text-ink-faint mb-1.5">Diagnosis</p>
            {canEdit ? (
              <div className="flex items-start gap-2">
                {isDiagCode && (
                  <button
                    onClick={() => setDiagExpanded(!diagExpanded)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 bg-accent-soft border border-accent rounded-lg shrink-0 mt-0.5"
                  >
                    <span className="font-mono text-sm font-bold text-accent-fg leading-none">{editDiagnosis}</span>
                    <ChevronDown className={`w-3.5 h-3.5 text-accent-fg transition-transform ${diagExpanded ? 'rotate-180' : ''}`} />
                  </button>
                )}
                <input
                  value={isDiagCode && !diagExpanded ? '' : editDiagnosis}
                  placeholder={isDiagCode && !diagExpanded ? 'Tap code to expand…' : 'Enter diagnosis'}
                  onChange={e => setEditDiagnosis(e.target.value)}
                  onFocus={startTyping}
                  onBlur={() => {
                    const startedFrom = typingFrom.current ?? patient;
                    typingFrom.current = null;
                    if (editDiagnosis.trim() && editDiagnosis !== startedFrom.diagnosis) {
                      updatePatient({ ...patient, diagnosis: editDiagnosis.trim() }, { startedFrom });
                    } else {
                      setEditDiagnosis(patient.diagnosis);
                    }
                  }}
                  className={`flex-1 text-[18px] font-semibold text-ink bg-transparent border-b border-transparent hover:border-line focus:border-accent focus:bg-accent-soft/40 outline-none py-0.5 transition-colors leading-snug placeholder:text-ink-faint placeholder:text-sm placeholder:font-normal ${isDiagCode && !diagExpanded ? 'hidden' : 'block'}`}
                />
                {isDiagCode && !diagExpanded && (
                  <span className="text-[11px] text-ink-faint italic self-center">tap to expand/edit</span>
                )}
              </div>
            ) : (
              <p className="text-[18px] font-semibold text-ink leading-snug">{patient.diagnosis}</p>
            )}
          </div>

          <div className="h-px bg-line" />

          {/* Procedure */}
          <div>
            <p className="text-[10px] font-bold uppercase tracking-widest text-ink-faint mb-1.5">Procedure</p>
            {canEdit ? (
              <input
                value={editProcedure}
                onChange={e => setEditProcedure(e.target.value)}
                onFocus={startTyping}
                onBlur={() => {
                  const startedFrom = typingFrom.current ?? patient;
                  typingFrom.current = null;
                  const trimmed = editProcedure.trim();
                  if (trimmed !== (startedFrom.procedure ?? '')) {
                    updatePatient({ ...patient, procedure: trimmed || undefined }, { startedFrom });
                  } else {
                    setEditProcedure(patient.procedure ?? '');
                  }
                }}
                className="w-full text-[18px] font-semibold text-ink bg-transparent border-b border-transparent hover:border-line focus:border-accent focus:bg-accent-soft/40 outline-none py-0.5 transition-colors leading-snug placeholder:text-ink-faint placeholder:text-sm placeholder:font-normal"
                placeholder="Enter procedure (optional)"
              />
            ) : (
              <p className="text-[18px] font-semibold text-ink leading-snug">
                {patient.procedure || <span className="text-ink-faint italic text-base font-normal">Pending</span>}
              </p>
            )}
            {patient.procedure && patient.dos && (
              <p className="text-sm text-ink-muted mt-1">Operated {formatDayMonth(patient.dos)}</p>
            )}
          </div>
        </div>
      </div>

      {/* ─── COMORBIDITIES & ALLERGIES (inline-editable) ───────────────── */}
      <ComorbiditiesSection patient={patient} canEdit={canEdit} onUpdate={updatePatient} />

      {/* ─── ROUND NOTES — a timeline of real notes, newest first ──────── */}
      <RoundNotesTimeline
        rounds={patient.dailyRounds}
        today={today}
        /* Writing today's note is in the bottom action bar (below). */
      />

      {/* ─── ORDERS — open ones first, with how long each has been open ── */}
      <OrdersCard todos={patient.todos} today={today} />

      {/* ─── RADIOLOGY (first-class for an ortho ward: directly after notes and orders) ────────── */}
      <RadiologyPanel patient={patient} onOpenFull={() => navigateTo('radiology', { id: patient.ipNo })} />

      {/* ─── TREATMENT + DATES ROW ─────────────────────────────────────── */}
      <div className="grid grid-cols-2 gap-3 mb-3">

        {/* Treatment segmented control */}
        <div className="bg-surface-card rounded-2xl shadow-sm border border-line px-3 py-3">
          <p className="text-[10px] font-bold uppercase tracking-widest text-ink-faint mb-2">Treatment</p>
          <div className="flex gap-0.5 p-0.5 bg-surface-sunken rounded-xl" style={{ height: 36 }}>
            <button
              onClick={() => canEdit && updatePatient({ ...patient, management: 'surgical_fixation' })}
              className={`flex-1 text-xs font-bold rounded-lg transition-all leading-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                (patient.management ?? 'surgical_fixation') === 'surgical_fixation'
                  ? 'bg-accent text-white shadow-sm'
                  : 'text-ink-muted hover:text-ink'
              }`}
            >
              Surgical
            </button>
            <button
              onClick={() => canEdit && updatePatient({ ...patient, management: 'conservative' })}
              className={`flex-1 text-xs font-bold rounded-lg transition-all leading-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                patient.management === 'conservative'
                  ? 'bg-accent text-white shadow-sm'
                  : 'text-ink-muted hover:text-ink'
              }`}
            >
              Conserv.
            </button>
          </div>
        </div>

        {/* Date chips */}
        <div className="bg-surface-card rounded-2xl shadow-sm border border-line px-3 py-3">
          <p className="text-[10px] font-bold uppercase tracking-widest text-ink-faint mb-2">Dates</p>
          <div className="flex gap-2">
            <button
              onClick={() => canEdit && openDate('doa')}
              className="flex-1 flex flex-col px-2 py-1.5 bg-surface hover:bg-accent-soft border border-line hover:border-accent rounded-xl transition-colors text-left group"
            >
              <span className="text-[9px] font-bold uppercase tracking-wider text-ink-faint group-hover:text-accent-fg">DOA</span>
              <span className="text-[11px] font-semibold font-mono text-ink leading-none mt-0.5">{formatDateChip(patient.doa)}</span>
            </button>
            <button
              onClick={() => canEdit && openDate('dos')}
              className="flex-1 flex flex-col px-2 py-1.5 bg-surface hover:bg-accent-soft border border-line hover:border-accent rounded-xl transition-colors text-left group"
            >
              <span className="text-[9px] font-bold uppercase tracking-wider text-ink-faint group-hover:text-accent-fg">DOS</span>
              <span className="text-[11px] font-semibold font-mono text-ink leading-none mt-0.5">{formatDateChip(patient.dos) || <span className="text-ink-faint">Pending</span>}</span>
            </button>
          </div>
        </div>
      </div>

      {/* ─── DEMOGRAPHICS & ADMISSION (inline-editable) ────────────────── */}
      <DemographicsSection patient={patient} canEdit={canEdit} onUpdate={updatePatient} />

      {/* ─── CONTACT CARD ──────────────────────────────────────────────── */}
      {patient.mobile && (
        <div className="bg-surface-card rounded-2xl shadow-sm border border-line px-4 py-3 mb-3">
          <p className="text-[10px] font-bold uppercase tracking-widest text-ink-faint mb-2">Contact</p>
          <div className="flex items-center gap-3">
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold text-ink">{patient.mobile}</p>
              <p className="text-[11px] text-ink-faint">Patient / Guardian</p>
            </div>
            <a
              href={`tel:${mobileNumber}`}
              className="flex items-center justify-center w-10 h-10 bg-accent-soft hover:bg-accent-soft border border-accent rounded-xl transition-colors shrink-0"
              aria-label="Call"
            >
              <Phone className="w-4.5 h-4.5 text-accent-fg" />
            </a>
            {/* WhatsApp keeps its brand green intentionally — recognizable third-party
                affordance, not one of this app's clinical-state colors. */}
            <a
              href={`https://wa.me/${mobileNumber.startsWith('91') ? mobileNumber : '91' + mobileNumber}`}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center justify-center w-10 h-10 bg-green-50 hover:bg-green-100 border border-green-200 rounded-xl transition-colors shrink-0"
              aria-label="WhatsApp"
            >
              <MessageCircle className="w-4.5 h-4.5 text-green-600" />
            </a>
          </div>
        </div>
      )}

      {/* ─── PAC STATUS CARD: only while a surgery is still to come (not for
           conservative or already-operated patients; the PAC screen it opens
           does not list them either) ── */}
      {isPendingSurgicalCandidate(patient) && (
      <button
        onClick={() => navigateTo('pac')}
        className={`w-full text-left bg-surface-card rounded-2xl shadow-sm border border-line px-4 py-3 mb-3 flex items-center gap-4 hover:border-accent active:scale-[0.99] transition-all`}
      >
        <div className={`w-11 h-11 rounded-xl flex items-center justify-center text-xl font-black border-2 ${pacBadge.bg} ${pacBadge.border} ${pacBadge.text} shrink-0`}>
          {pacBadge.icon}
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-[10px] font-bold uppercase tracking-widest text-ink-faint">PAC / Pre-Op Clearance</p>
          <p className={`text-base font-bold mt-0.5 ${pacBadge.text}`}>{pacStage(patient)}</p>
          {patient.pacChecklist && (
            <p className="text-[11px] text-ink-faint mt-0.5 truncate">
              {Object.values(patient.pacChecklist).filter(Boolean).length} items completed
            </p>
          )}
        </div>
        <HeartPulse className="w-5 h-5 text-ink-faint shrink-0" />
      </button>
      )}

      {/* ─── SURGICAL HISTORY (second-surgery support) ─────────────────── */}
      <SurgicalHistorySection patient={patient} canEdit={canEdit} onUpdate={updatePatient} onAddSurgery={addSurgery} />

      {/* ─── FRACTURE CLASSIFICATION ─────────────────────────────────── */}
      <FractureClassificationSection patient={patient} canEdit={canEdit} onUpdate={updatePatient} />

      {/* ─── QUICK ACTIONS ─────────────────────────────────────────────── */}
      <div className="flex gap-2 overflow-x-auto pb-1 mb-4 -mx-1 px-1 scrollbar-hide">
        {/* Refer and Move bed live in the action bar's "⋯" menu when it shows. */}
        {!canRound && (
          <button onClick={() => setShowReferral(true)} className="flex items-center gap-2 px-3 py-2.5 min-h-[44px] shrink-0 bg-surface-card rounded-xl shadow-sm border border-line hover:border-accent hover:bg-accent-soft transition-colors text-xs font-bold text-ink whitespace-nowrap">
            <Send className="w-4 h-4 text-accent-fg" /> Refer
          </button>
        )}
        <button onClick={() => navigateTo('rounds')} className="flex items-center gap-2 px-3 py-2.5 min-h-[44px] shrink-0 bg-surface-card rounded-xl shadow-sm border border-line hover:border-accent hover:bg-accent-soft transition-colors text-xs font-bold text-ink whitespace-nowrap">
          <ClipboardCheck className="w-4 h-4 text-accent-fg" /> Daily Rounds
        </button>
        <button onClick={() => navigateTo('labs', { id: patient.ipNo })} className="flex items-center gap-2 px-3 py-2.5 min-h-[44px] shrink-0 bg-surface-card rounded-xl shadow-sm border border-line hover:border-accent hover:bg-accent-soft transition-colors text-xs font-bold text-ink whitespace-nowrap">
          <Droplet className="w-4 h-4 text-accent-fg" /> Lab Trends
        </button>
        <button onClick={() => navigateTo('radiology', { id: patient.ipNo })} className="flex items-center gap-2 px-3 py-2.5 min-h-[44px] shrink-0 bg-surface-card rounded-xl shadow-sm border border-line hover:border-accent hover:bg-accent-soft transition-colors text-xs font-bold text-ink whitespace-nowrap">
          <FileImage className="w-4 h-4 text-accent-fg" /> Radiology
        </button>
        <button onClick={() => navigateTo('pac')} className="flex items-center gap-2 px-3 py-2.5 min-h-[44px] shrink-0 bg-surface-card rounded-xl shadow-sm border border-line hover:border-accent hover:bg-accent-soft transition-colors text-xs font-bold text-ink whitespace-nowrap">
          <HeartPulse className="w-4 h-4 text-accent-fg" /> PAC Status
        </button>
        {canEdit && !canRound && (
          <button onClick={() => setShowMoveBed(true)} className="flex items-center gap-2 px-3 py-2.5 min-h-[44px] shrink-0 bg-surface-card rounded-xl shadow-sm border border-line hover:border-accent hover:bg-accent-soft transition-colors text-xs font-bold text-ink whitespace-nowrap">
            <ArrowRightLeft className="w-4 h-4 text-accent-fg" /> Move bed
          </button>
        )}
        <button
          onClick={() => {
            const blob = new Blob([JSON.stringify(patient, null, 2)], { type: 'application/json' });
            const url  = URL.createObjectURL(blob);
            const a    = document.createElement('a');
            a.href     = url;
            a.download = `patient_${patient.ipNo}_${todayYmd()}.json`;
            a.click();
            URL.revokeObjectURL(url);
            logExport('patient record (JSON)', { ipNo: patient.ipNo });
          }}
          className="flex items-center gap-2 px-3 py-2.5 min-h-[44px] shrink-0 bg-surface-sunken rounded-xl shadow-sm border border-line hover:bg-accent-soft transition-colors text-xs font-bold text-ink-muted whitespace-nowrap"
        >
          <Download className="w-4 h-4 text-ink-muted" /> Export
        </button>
        {can(user, 'team:manage') && (
          <button onClick={() => setShowHistory(true)} className="flex items-center gap-2 px-3 py-2.5 min-h-[44px] shrink-0 bg-surface-sunken rounded-xl shadow-sm border border-line hover:bg-accent-soft transition-colors text-xs font-bold text-ink-muted whitespace-nowrap">
            <History className="w-4 h-4 text-ink-muted" /> History
          </button>
        )}
        {isAlreadyDischarged ? (
          <button onClick={() => navigateTo('discharge', { id: patient.ipNo })} className="flex items-center gap-2 px-3 py-2.5 min-h-[44px] shrink-0 bg-accent-soft rounded-xl shadow-sm border border-accent hover:bg-accent-soft transition-colors text-xs font-bold text-accent-fg whitespace-nowrap">
            <FileText className="w-4 h-4 text-accent-fg" /> Discharge Summary
          </button>
        ) : patient.patientStatus === PatientStatus.WentHome ? (
          <button onClick={() => returnToBed(patient)} disabled={checkingBed} className="disabled:opacity-60 flex items-center gap-2 px-3 py-2.5 min-h-[44px] shrink-0 bg-accent-soft rounded-xl shadow-sm border border-accent hover:bg-accent-soft transition-colors text-xs font-bold text-accent-fg whitespace-nowrap">
            <ArrowLeft className="w-4 h-4 text-accent-fg" /> {checkingBed ? 'Checking bed…' : 'Return to Ward'}
          </button>
        ) : canDischarge ? (
          <>
            <button onClick={() => setShowWentHomeConfirm(true)} className="flex items-center gap-2 px-3 py-2.5 min-h-[44px] shrink-0 bg-accent-soft rounded-xl shadow-sm border border-accent hover:bg-accent-soft transition-colors text-xs font-bold text-accent-fg whitespace-nowrap">
              <Home className="w-4 h-4 text-accent-fg" /> Went Home
            </button>
            <button onClick={() => setShowDischargeConfirm(true)} className="flex items-center gap-2 px-3 py-2.5 min-h-[44px] shrink-0 bg-vital-critical-surface rounded-xl shadow-sm border border-vital-critical-border hover:opacity-90 transition-colors text-xs font-bold text-vital-critical-fg whitespace-nowrap">
              <LogOut className="w-4 h-4 text-vital-critical" /> Discharge
            </button>
          </>
        ) : null}
      </div>

      {/* ─── OPTIONAL TABS (Medications / Nursing / I/O etc.) ──────────── */}
      {(showMedicationChart || showNursingNotes || showIntakeOutput || showBloodTransfusion || showWoundCare) && (
        <div role="tablist" className="flex gap-1 border-b border-line bg-surface-card rounded-t-2xl px-2 pt-2 overflow-x-auto scrollbar-hide mb-0">
          {([
            { key: 'overview',    label: 'Overview',    icon: <Activity className="w-4 h-4" />,       always: true  },
            { key: 'medications', label: 'Medications', icon: <Pill className="w-4 h-4" />,           always: false, enabled: showMedicationChart  },
            { key: 'nursing',     label: 'Nursing',     icon: <ClipboardList className="w-4 h-4" />, always: false, enabled: showNursingNotes     },
            { key: 'io',          label: 'I/O',         icon: <Droplets className="w-4 h-4" />,      always: false, enabled: showIntakeOutput      },
            { key: 'transfusion', label: 'Transfusion', icon: <Droplet className="w-4 h-4" />,       always: false, enabled: showBloodTransfusion  },
            { key: 'wound',       label: 'Wound',       icon: <Bandage className="w-4 h-4" />,       always: false, enabled: showWoundCare         },
          ] as { key: typeof activeTab; label: string; icon: React.ReactNode; always: boolean; enabled?: boolean }[])
            .filter(tab => tab.always || tab.enabled)
            .map(tab => (
              <button
                key={tab.key}
                role="tab"
                aria-selected={activeTab === tab.key}
                onClick={() => setActiveTab(tab.key)}
                className={`flex items-center gap-1.5 px-3 py-2 min-h-[44px] text-sm font-medium rounded-t-xl transition-colors border-b-2 -mb-px whitespace-nowrap ${
                  activeTab === tab.key
                    ? 'border-accent text-accent-fg'
                    : 'border-transparent text-ink-muted hover:text-ink'
                }`}
              >
                {tab.icon} {tab.label}
              </button>
            ))}
        </div>
      )}

      {/* Tab content */}
      {showMedicationChart && activeTab === 'medications' && (
        <div className="bg-surface-card rounded-b-2xl shadow-sm border border-t-0 border-line p-5">
          <ErrorBoundary fallbackMessage="Medication chart failed to load.">
            <Suspense fallback={<div className="text-center py-8 text-ink-faint text-sm">Loading…</div>}>
              <WriteArea permission="charting:write"><MedicationChart patientIpNo={patient.ipNo} hospitalId={user?.hospitalId ?? ''} allergyRecord={patient} /></WriteArea>
            </Suspense>
          </ErrorBoundary>
        </div>
      )}
      {showNursingNotes && activeTab === 'nursing' && (
        <div className="bg-surface-card rounded-b-2xl shadow-sm border border-t-0 border-line p-5">
          <ErrorBoundary fallbackMessage="Nursing notes failed to load.">
            <Suspense fallback={<div className="text-center py-8 text-ink-faint text-sm">Loading…</div>}>
              <WriteArea permission="charting:write"><NursingNotes patientIpNo={patient.ipNo} hospitalId={user?.hospitalId ?? ''} /></WriteArea>
            </Suspense>
          </ErrorBoundary>
        </div>
      )}
      {showIntakeOutput && activeTab === 'io' && (
        <div className="bg-surface-card rounded-b-2xl shadow-sm border border-t-0 border-line p-5">
          <ErrorBoundary fallbackMessage="Intake/Output chart failed to load.">
            <Suspense fallback={<div className="text-center py-8 text-ink-faint text-sm">Loading…</div>}>
              <WriteArea permission="charting:write"><IntakeOutput patientIpNo={patient.ipNo} /></WriteArea>
            </Suspense>
          </ErrorBoundary>
        </div>
      )}
      {showBloodTransfusion && activeTab === 'transfusion' && (
        <div className="bg-surface-card rounded-b-2xl shadow-sm border border-t-0 border-line p-5">
          <ErrorBoundary fallbackMessage="Blood transfusion records failed to load.">
            <Suspense fallback={<div className="text-center py-8 text-ink-faint text-sm">Loading…</div>}>
              <WriteArea permission="charting:write"><BloodTransfusion patientIpNo={patient.ipNo} /></WriteArea>
            </Suspense>
          </ErrorBoundary>
        </div>
      )}
      {showWoundCare && activeTab === 'wound' && (
        <div className="bg-surface-card rounded-b-2xl shadow-sm border border-t-0 border-line p-5">
          <ErrorBoundary fallbackMessage="Wound care records failed to load.">
            <Suspense fallback={<div className="text-center py-8 text-ink-faint text-sm">Loading…</div>}>
              <WriteArea permission="charting:write"><WoundCare patientIpNo={patient.ipNo} /></WriteArea>
            </Suspense>
          </ErrorBoundary>
        </div>
      )}

      {/* ─── OVERVIEW TAB CONTENT ──────────────────────────────────────── */}
      {activeTab === 'overview' && (
        <>
          {/* Lab Summary */}
          {(activeLabTypes.length > 0 || (patient.labsStatus ?? 'ready') !== 'ready') && (
            <div className="bg-surface-card rounded-2xl shadow-sm border border-line p-4 mt-3">
              <h3 className="font-bold text-ink flex items-center gap-2 mb-3 text-sm">
                <Activity className="w-4 h-4 text-accent-fg" /> Lab Summary
              </h3>
              <LabsStatusNote patient={patient} onRetry={() => loadPatientLabs(patient.ipNo)} />
              <div className="grid grid-cols-2 gap-2 mt-2 empty:hidden">
                {activeLabTypes.map(lt => {
                  const data  = getLabTrend(patient.labResults, lt.name);
                  const isHigh = lt.alertHigh !== null && data.latest !== undefined && data.latest > lt.alertHigh;
                  return (
                    <div key={lt.name} className="bg-surface rounded-xl p-3 border border-line">
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-[10px] font-bold text-ink-muted uppercase">{lt.name}</span>
                        <TrendArrow trend={data.trend} />
                      </div>
                      {data.latest !== undefined ? (
                        <>
                          <span className={`text-xl font-bold font-mono ${isHigh ? 'text-vital-critical-fg' : 'text-ink'}`}>{data.latest}</span>
                          <span className="text-xs text-ink-faint ml-1">{lt.unit}</span>
                          {data.latestDate && <p className="text-xs text-ink-faint mt-0.5">{labWhen({ date: data.latestDate, sampleTime: data.latestTime })}</p>}
                        </>
                      ) : (
                        <span className="text-sm text-ink-faint">No data</span>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

        </>
      )}

      {/* ─── REMOVE RECORD — last thing on the page, away from everyday controls ── */}
      {canDelete && (
        <div className="mt-6 pt-4 border-t border-line flex justify-start">
          <button
            type="button"
            onClick={() => setShowDeleteConfirm(true)}
            className="min-h-11 flex items-center gap-2 px-4 text-sm font-semibold text-vital-critical-fg border border-vital-critical-border rounded-control hover:bg-vital-critical-surface transition-colors"
          >
            <Trash2 className="w-4 h-4" aria-hidden="true" /> Remove record
          </button>
        </div>
      )}

      {/* ─── DIALOGS ───────────────────────────────────────────────────── */}
      <ConfirmDialog
        isOpen={showWentHomeConfirm}
        title="Send Patient Home"
        message={`Mark ${patient.name} as Went Home? They will be removed from the active ward list but can be returned at any time.`}
        confirmLabel="Yes, Went Home"
        variant="warning"
        onConfirm={handleWentHome}
        onCancel={() => setShowWentHomeConfirm(false)}
      />
      <ConfirmDialog
        isOpen={showDischargeConfirm}
        title="Discharge Patient"
        message={`Discharge ${patient.name}? Today (${formatDayMonth(today)}) will be set as the discharge date.`}
        confirmLabel="Confirm Discharge"
        variant="warning"
        onConfirm={handleDischarge}
        onCancel={() => setShowDischargeConfirm(false)}
      />
      <ConfirmDialog
        isOpen={showDeleteConfirm}
        title="Remove patient record"
        message={`This removes ${patient.name} (IP ${patient.ipNo}) from every list. An admin can bring it back under Settings, Advanced.`}
        confirmLabel="Remove record"
        variant="danger"
        onConfirm={handleDelete}
        onCancel={() => setShowDeleteConfirm(false)}
      />

      {/* ─── Main action in thumb reach (users who can write round notes) ── */}
      {canRound && (
        <PatientActionBar
          inSheet={inSheet}
          hasTodayNote={(findTodayRound(patient.dailyRounds, today)?.roundNote ?? '').trim() !== ''}
          onWriteToday={() => { startRoundAt(patient); navigateTo('round-mode'); }}
          onReferral={() => setShowReferral(true)}
          onMoveBed={canEdit ? () => setShowMoveBed(true) : undefined}
        />
      )}

      {showReferral   && (
        <ReferralLetter
          patient={patient}
          hospitalName={hospitalName ?? 'Hospital'}
          referringDoctor={user?.name ?? 'Doctor'}
          onClose={() => setShowReferral(false)}
        />
      )}

      {showHistory && <PatientHistory patient={patient} onClose={() => setShowHistory(false)} />}

      {returnSheet}

      {/* Move bed bottom sheet */}
      {showMoveBed && (
        <MoveBedSheet
          patient={patient}
          wardOptions={moveBedWardOptions.map(w => w.name)}
          onSave={(bed, ward, startedFrom) => updatePatient({ ...patient, bed, ward }, { startedFrom })}
          onClose={() => setShowMoveBed(false)}
        />
      )}

      {/* Date bottom sheet */}
      {editingDate && (
        <DateBottomSheet
          label={editingDate === 'doa' ? 'Date of Admission' : 'Date of Surgery'}
          value={(editingDate === 'doa' ? patient.doa : patient.dos) ?? ''}
          onSave={val => updatePatient(
            editingDate === 'doa'
              ? { ...patient, doa: val || undefined } as Parameters<typeof updatePatient>[0]
              : withSurgeryDate(patient, val),
            { startedFrom: dateFrom },
          )}
          // DOA is required; only a DOS set by mistake can be cleared.
          onClear={editingDate === 'dos' ? () => updatePatient(withoutSurgeryDate(patient), { startedFrom: dateFrom }) : undefined}
          clearConfirm="Clear the date of surgery? The post-op day count will stop."
          onClose={() => setEditingDate(null)}
        />
      )}
    </div>
  );
};

export default PatientDetail;
