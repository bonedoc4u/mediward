import React, { useState, useMemo, useCallback, lazy, Suspense, useEffect, useRef } from 'react';
import { useScrollRestoration, useReturnHighlight, setLastViewedPatient } from './hooks/useScrollRestoration';
import { closeActiveLightbox } from './hooks/useLightboxBackHandler';
import { usePublicScreenHashSync } from './hooks/usePublicScreenHashSync';
import { useAuth, usePatients, useUI, useConfig } from './contexts/AppContext';
import { Patient, ViewMode, PatientStatus, AdmissionSource } from './types';
import type { UnitStat } from './components/UnitPicker';
import { can, canOpenView } from './utils/permissions';
import { isAwaitingPac, getAdmissionDayCohort } from './utils/calculations';
import { todayYmd } from './utils/dates';
import { App as CapApp } from '@capacitor/app';
import { StatusBar, Style as StatusBarStyle } from '@capacitor/status-bar';
import LoginPage from './components/LoginPage';
import LandingPage from './components/LandingPage';
import BiometricEnrollmentOffer from './components/BiometricEnrollmentOffer';
import ResetPasswordPage from './components/ResetPasswordPage';
import SuperAdminPanel from './components/SuperAdminPanel';
import DepartmentPicker from './components/DepartmentPicker';
import UnitPicker from './components/UnitPicker';
import ErrorBoundary from './components/ErrorBoundary';
import NotificationCenter from './components/NotificationCenter';
import AssistantButton from './components/AssistantButton';
import { CLINICAL_ASSISTANT_ENABLED } from './utils/features';
import GlobalSearch from './components/GlobalSearch';
import WardSkeleton from './components/WardSkeleton';
import ToastContainer from './components/ToastContainer';
import {
  LayoutDashboard, FileImage, Menu, X, Home, ClipboardList, Database,
  Activity, Users, HeartPulse, LogOut, Stethoscope, ListChecks, Syringe,
  Loader2, Shield, Settings, BookOpen,
} from 'lucide-react';

// Lazy load heavy components
const WardDashboard = lazy(() => import('./components/WardDashboard'));
const RadiologyComparator = lazy(() => import('./components/RadiologyComparator'));
const LabTrends = lazy(() => import('./components/LabTrends'));
const TeamManagement = lazy(() => import('./components/TeamManagement'));
const AddPatientModal = lazy(() => import('./components/AddPatientModal'));
const DailyRounds = lazy(() => import('./components/DailyRounds'));
const PacManagement = lazy(() => import('./components/PacManagement'));
const AiClinicalAssistant = lazy(() => import('./components/AiClinicalAssistant'));
const OTListManagement = lazy(() => import('./components/OTListManagement'));
const PreOpPrep = lazy(() => import('./components/PreOpPrep'));
const PatientDetail = lazy(() => import('./components/PatientDetail'));
const PatientSheet = lazy(() => import('./components/PatientSheet'));
const DischargeSummaryView = lazy(() => import('./components/DischargeSummary'));
const RoundMode = lazy(() => import('./components/RoundMode'));
const AuditLogViewer = lazy(() => import('./components/AuditLogViewer'));
const AdminSettings = lazy(() => import('./components/AdminSettings'));
const StatusPage = lazy(() => import('./components/StatusPage'));
const AdmissionList = lazy(() => import('./components/AdmissionList'));
import OfflineBanner from './components/OfflineBanner';
import type { AdmitResult } from './src/features/admission/admission';
import HeldAdmissionsNotice from './src/features/admission/HeldAdmissionsNotice';
import OtherUsersPendingNotice from './src/features/sync/OtherUsersPendingNotice';
import { NetworkBanner } from './components/NetworkBanner';
import PwaInstallBanner from './components/PwaInstallBanner';
import SwUpdateBanner from './components/SwUpdateBanner';
import ClinicalDisclaimer, { hasAcceptedDisclaimer, hasAcceptedDisclaimerRemote, markDisclaimerAccepted } from './components/ClinicalDisclaimer';
import ClashDialog from './src/features/patient/clash/ClashDialog';
import ClashNotice from './src/features/patient/clash/ClashNotice';
import { useClashQuestions } from './src/features/patient/clash/useClashQuestions';
import LegalPage from './components/LegalPage';
import { PHONE_TAB_IDS } from './src/features/nav/phoneTabs';

// ─── Lock Screen ─────────────────────────────────────────────────────────────
// Shown when the tab/device is hidden for >60 s. Requires password re-entry
// so the next person who picks up a shared tablet cannot see PHI.
// The fingerprint auto-prompt below fires unconditionally, personal phone or
// shared device: it's purely local (no server call, no session extension) and
// always falls back to the password field, so it doesn't weaken the
// shared-device protection this comment describes.
const LockScreen: React.FC<{
  userName: string;
  onUnlock: (password: string) => Promise<{ success: boolean; error?: string }>;
  onLogout: () => void;
  onAutoBiometric: () => Promise<boolean>;
}> = ({ userName, onUnlock, onLogout, onAutoBiometric }) => {
  const [password, setPassword] = React.useState('');
  const [error, setError]       = React.useState('');
  const [loading, setLoading]   = React.useState(false);

  // Auto-prompt biometric the moment the lock screen appears — the
  // password field below stays visible and usable the whole time as the
  // fallback, not gated behind waiting for this to resolve.
  React.useEffect(() => {
    onAutoBiometric();
    // Intentionally run only once per mount (a fresh lock screen instance),
    // not on every re-render. (react-hooks/exhaustive-deps is off project-wide
    // — see eslint.config.js — so no disable directive is needed here.)
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password) return;
    setLoading(true);
    setError('');
    const result = await onUnlock(password);
    setLoading(false);
    if (!result.success) {
      setError(result.error ?? 'Incorrect password');
      setPassword('');
    }
  };

  return (
    <div className="fixed inset-0 bg-slate-900 flex items-center justify-center z-[9999] px-4">
      <div className="w-full max-w-sm bg-white rounded-2xl shadow-2xl p-8 space-y-6">
        <div className="text-center space-y-1">
          <div className="inline-flex items-center justify-center w-14 h-14 rounded-full bg-slate-100 mb-2">
            <Shield className="w-7 h-7 text-slate-600" />
          </div>
          <h2 className="text-xl font-bold text-slate-800">Session Locked</h2>
          <p className="text-sm text-slate-500">
            Enter your password to continue as <span className="font-medium text-slate-700">{userName}</span>
          </p>
        </div>
        <form onSubmit={handleSubmit} className="space-y-4">
          <input
            type="password"
            value={password}
            onChange={e => { setPassword(e.target.value); setError(''); }}
            placeholder="Password"
            autoFocus
            className="w-full px-4 py-3 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
          />
          {error && <p className="text-xs text-red-600 text-center">{error}</p>}
          <button
            type="submit"
            disabled={loading || !password}
            className="w-full py-3 bg-teal-600 hover:bg-teal-700 disabled:opacity-50 text-white text-sm font-semibold rounded-xl transition-colors"
          >
            {loading ? 'Verifying…' : 'Unlock'}
          </button>
        </form>
        <button
          onClick={onLogout}
          className="w-full text-center text-xs text-slate-400 hover:text-slate-600 transition-colors"
        >
          Not you? Log out and switch user
        </button>
      </div>
    </div>
  );
};

// ─── Navigation Config ───
interface NavItem {
  id: ViewMode;
  label: string;
  icon: React.ComponentType<any>;
  section: string;
}

// Static nav items — PAC/OT labels are dynamically set inside App using config
const BASE_NAV_ITEMS_LEFT: NavItem[] = [
  { id: 'dashboard',  label: 'Dashboard',      icon: LayoutDashboard, section: 'Overview' },
  { id: 'admissions', label: 'Admission List',  icon: BookOpen,        section: 'Overview' },
  { id: 'pending',    label: 'Pending List',    icon: ClipboardList,   section: 'Overview' },
  { id: 'master',     label: 'Master List',     icon: Database,        section: 'Overview' },
  { id: 'discharge',  label: 'Discharge',       icon: LogOut,          section: 'Overview' },
  { id: 'wenthome',   label: 'Went Home',       icon: Home,            section: 'Overview' },
  { id: 'rounds',     label: 'Daily Rounds',    icon: ListChecks,      section: 'Clinical Tools' },
  { id: 'labs',       label: 'Lab Trends',      icon: Activity,        section: 'Clinical Tools' },
  { id: 'radiology',  label: 'Radiology',       icon: FileImage,       section: 'Clinical Tools' },
];
const BASE_NAV_ITEMS_RIGHT: NavItem[] = [
  { id: 'preop',    label: 'Pre-Op Prep',    icon: Syringe,  section: 'Surgical' },
  { id: 'team',     label: 'Team Settings',  icon: Users,    section: 'Admin' },
  { id: 'audit',    label: 'Audit Log',      icon: Shield,   section: 'Admin' },
  { id: 'settings', label: 'Configuration', icon: Settings, section: 'Admin' },
];

// Views that render a patient list and therefore support the quick-view sheet.
// The sheet opens whenever one of these views carries a patient id in the hash.
const SHEET_LIST_VIEWS: ViewMode[] = ['dashboard', 'pending', 'master', 'wenthome', 'admissions'];

// ─── Loading Fallback ───
const ViewLoader = () => (
  <div className="flex items-center justify-center py-20">
    <Loader2 className="w-6 h-6 animate-spin text-teal-500" />
  </div>
);

// ─── Main App ───
const App: React.FC = () => {
  const {
    isAuthenticated, isRecoveryMode, isLocked, unlock, unlockWithBiometric, user, verifyPassword, logout,
    viewingHospitalId, viewingHospitalName, setViewingHospital,
    selectedDepartment, selectedUnit, setSelectedDepartment, setSelectedUnit, clearWorkspaceSelection,
  } = useAuth();
  const [showPrivacy, setShowPrivacy] = useState(
    () => window.location.hash === '#/privacy',
  );
  const [showTerms, setShowTerms] = useState(
    () => window.location.hash === '#/terms',
  );
  // ─── Public landing page (unauthenticated only) ───
  // A device that has signed in here before skips straight to the login
  // screen, same as today — only a genuinely first-time visit (a fresh
  // browser/device, e.g. an external reviewer) sees the explainer first.
  // The flag is set by AuthContext's login() on a successful password login.
  const [showLogin, setShowLogin] = useState(
    () => window.location.hash === '#/login' || !!localStorage.getItem('mediward_has_signed_in'),
  );
  // The three states above are seeded from the hash on first render only;
  // keep them in sync with later hash changes while signed out.
  usePublicScreenHashSync({ isAuthenticated, setShowPrivacy, setShowTerms, setShowLogin });
  // The static index.html <title> ("MediWard Manager") is fine once inside
  // the authenticated app, but a reviewer or search engine hitting the
  // public landing/login screens should see something more descriptive.
  useEffect(() => {
    if (isAuthenticated || showPrivacy || showTerms) return;
    document.title = showLogin ? 'MediWard — Sign In' : 'MediWard — Clinical Ward Management';
  }, [isAuthenticated, showLogin, showPrivacy, showTerms]);
  // ─── Clinical disclaimer acceptance (once per user, per doc version) ───
  // null = still determining for the current user, true = accepted, false = must show.
  // localStorage is a per-session fast-path (cleared on logout); the DB audit table
  // is the cross-device source of truth, so a returning user isn't re-prompted while
  // a different user on a shared device still is.
  const [disclaimerOk, setDisclaimerOk] = useState<boolean | null>(() => (hasAcceptedDisclaimer() ? true : null));
  const checkedDisclaimerFor = useRef<string | null>(null);
  const [superAdminMode, setSuperAdminMode] = useState(false);
  // Clinical Assistant panel. `assistantUsed` stays true after the first open
  // so the panel keeps its results; until then its code is not even loaded.
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [assistantUsed, setAssistantUsed] = useState(false);
  const openAssistant = useCallback(() => { setAssistantUsed(true); setAssistantOpen(true); }, []);
  const {
    patients, isLoadingPatients, updatePatient, addPatient, deletePatient,
    addLabResult, loadPatientLabs, addInvestigation, deleteInvestigation,
    hasMore, isLoadingMore, loadMorePatients, saveRound,
    answerQuestion, realtimeStatus,
  } = usePatients();
  const {
    currentView, navigateTo, navParams,
    isMobileMenuOpen, setIsMobileMenuOpen, isTransitioning,
  } = useUI();
  const { preOpModuleName, procedureListName, department, hospitalName, unitOptions, isLoadingConfig } = useConfig();

  const resolvedUnits = unitOptions.length > 0 ? unitOptions : ['OR1', 'OR2', 'OR3', 'OR4', 'OR5'];

  const unitStats = useMemo<Record<string, UnitStat>>(() => {
    const today = todayYmd();
    const active = patients.filter(p => p.patientStatus !== PatientStatus.Discharged && p.patientStatus !== PatientStatus.WentHome);
    const stats: Record<string, UnitStat> = {
      all: {
        total: active.length,
        pacPending: active.filter(isAwaitingPac).length,
        surgeryToday: active.filter(p => p.dos === today || p.plannedDos === today).length,
      },
    };
    resolvedUnits.forEach(u => {
      const unitPts = active.filter(p => p.unit === u);
      stats[u] = {
        total: unitPts.length,
        pacPending: unitPts.filter(isAwaitingPac).length,
        surgeryToday: unitPts.filter(p => p.dos === today || p.plannedDos === today).length,
      };
    });
    return stats;
  }, [patients, resolvedUnits]);

  // Four tabs plus More (src/features/nav/phoneTabs.ts). Pre-op lives in the
  // More menu, like every other screen.
  const mobileTabs = useMemo(() => {
    const all: Record<(typeof PHONE_TAB_IDS)[number], { label: string; icon: typeof LayoutDashboard }> = {
      dashboard:    { label: 'Ward',   icon: LayoutDashboard },
      admissions:   { label: 'Admits', icon: BookOpen        },
      // "Rounds" opens Round Mode — the screen a round is actually run from.
      // It used to open Daily Rounds (an orders list), and Round Mode was only
      // reachable from a button further down the ward screen. Daily Rounds is
      // still in the menu.
      'round-mode': { label: 'Rounds', icon: ListChecks      },
      otlist:       { label: procedureListName, icon: ClipboardList },
    };
    return PHONE_TAB_IDS.map(id => ({ id: id as ViewMode, ...all[id] }));
  }, [procedureListName]);

  const navItems = useMemo((): NavItem[] => [
    ...BASE_NAV_ITEMS_LEFT,
    { id: 'pac',    label: preOpModuleName,   icon: HeartPulse,   section: 'Surgical' },
    { id: 'otlist', label: procedureListName, icon: ClipboardList, section: 'Surgical' },
    ...BASE_NAV_ITEMS_RIGHT,
  ], [preOpModuleName, procedureListName]);

  const viewMeta = useMemo(() => ({
    dashboard:    { title: 'Ward Dashboard',        description: 'Managing active In-Patients' },
    pending:      { title: 'Pending List',           description: 'Active patients awaiting procedure (Pre-op)' },
    master:       { title: 'Master Patient List',    description: 'Complete registry of Active and Discharged patients' },
    radiology:    { title: 'Radiology',              description: 'Upload and view X-Rays, CTs and MRI scans' },
    labs:         { title: 'Clinical Lab Trends',    description: 'Track lab results and inflammatory markers' },
    team:         { title: 'Team Settings',          description: 'Manage access controls and team permissions' },
    rounds:       { title: 'Daily Rounds',           description: 'Daily checklist, status updates and orders' },
    pac:          { title: preOpModuleName,           description: 'Pre-operative clearance and fitness assessment' },
    preop:        { title: 'Pre-Op Preparation',     description: 'Pre-Operative Preparation Checklists for Scheduled Cases' },
    otlist:       { title: procedureListName,         description: 'Manage scheduled procedures and surgery lists' },
    patient:      { title: 'Patient Detail',          description: 'Comprehensive patient overview' },
    discharge:    { title: 'Discharge',               description: 'Discharge summaries for all discharged patients' },
    wenthome:     { title: 'Went Home',              description: 'Patients sent home temporarily — not formally discharged' },
    'round-mode': { title: 'Ward Rounds',             description: 'Bedside round mode — swipe through patients' },
    audit:        { title: 'Audit Log',               description: 'System audit trail — all actions logged by user and time' },
    settings:     { title: 'Configuration',            description: 'Hospital settings, department presets, wards, units and lab types' },
  }), [preOpModuleName, procedureListName]);

  // Resolve disclaimer acceptance for the current user: localStorage fast-path,
  // otherwise the server audit table. Re-runs when the signed-in user changes so a
  // different user on a shared device is still prompted. Fails safe (shows it).
  useEffect(() => {
    if (!isAuthenticated || !user?.id) {
      setDisclaimerOk(hasAcceptedDisclaimer() ? true : null);
      checkedDisclaimerFor.current = null;
      return;
    }
    if (checkedDisclaimerFor.current === user.id) return;
    if (hasAcceptedDisclaimer()) {
      checkedDisclaimerFor.current = user.id;
      setDisclaimerOk(true);
      return;
    }
    let cancelled = false;
    let done = false;
    const finish = (accepted: boolean) => {
      if (cancelled || done) return;
      done = true;
      checkedDisclaimerFor.current = user.id;
      if (accepted) markDisclaimerAccepted();
      setDisclaimerOk(accepted);
    };
    setDisclaimerOk(null); // undetermined → show a loader, never flash the disclaimer
    // Fail-safe: on flaky ward Wi-Fi, don't hang on the loader — show the disclaimer.
    const timeout = setTimeout(() => finish(false), 4000);
    hasAcceptedDisclaimerRemote().then(accepted => { clearTimeout(timeout); finish(accepted); });
    return () => { cancelled = true; clearTimeout(timeout); };
  }, [isAuthenticated, user?.id]);

  // "Add to Home Screen" is offered only by PwaInstallBanner; its step-by-step
  // iPhone guide opens from the banner (src/features/install/installPrompt.ts).

  // Modal State (kept local since it's UI-only)
  const [isAddPatientModalOpen, setIsAddPatientModalOpen] = useState(false);
  const [editingPatient, setEditingPatient] = useState<Patient | null>(null);
  const [addModalSource, setAddModalSource] = useState<AdmissionSource | undefined>();
  // When adding from an admission list of a specific date, DOA defaults to
  // that date rather than today.
  const [addModalDoa, setAddModalDoa] = useState<string | undefined>();

  // While a new patient is being sent the form must stay: if the IP number turns
  // out to be used, everything typed is still there (audit F2). This also covers
  // the Android back button.
  const admittingRef = useRef(false);
  const closePatientModal = useCallback(() => {
    if (!admittingRef.current) setIsAddPatientModalOpen(false);
  }, []);

  const handleSavePatient = useCallback((patient: Patient, openedAs?: Patient): void | Promise<AdmitResult> => {
    if (editingPatient) {
      updatePatient(patient, { startedFrom: openedAs ?? editingPatient });
      setEditingPatient(null);
      setIsAddPatientModalOpen(false);
      return undefined;
    }
    admittingRef.current = true;
    return addPatient(patient).finally(() => { admittingRef.current = false; });
  }, [editingPatient, updatePatient, addPatient]);

  const openAddModal = useCallback((source?: AdmissionSource, doa?: string) => {
    setEditingPatient(null);
    setAddModalSource(source);
    setAddModalDoa(doa);
    setIsAddPatientModalOpen(true);
    setIsMobileMenuOpen(false);
  }, []);

  const openEditModal = useCallback((patient: Patient) => {
    setEditingPatient(patient);
    setIsAddPatientModalOpen(true);
    setIsMobileMenuOpen(false);
  }, []);

  // An admin-only screen opened by address (#/settings) by another role: the
  // ward is shown instead. Everything drawn below uses `view`, so the title,
  // the menu highlight and the screen always agree.
  const view = canOpenView(user, currentView) ? currentView : 'dashboard';
  const inRoundMode = view === 'round-mode';
  const meta = viewMeta[view as keyof typeof viewMeta] ?? viewMeta.dashboard;

  // Patient quick-view sheet is open when a list view carries a patient id.
  const isPatientSheetOpen = !!navParams.id && SHEET_LIST_VIEWS.includes(currentView);

  // Next/Previous-patient navigation while viewing a patient's detail from
  // Admission List — pages through that same admission day's cohort without
  // returning to the list first. Derived from the viewed patient's own `doa`
  // (not AdmissionList's local selectedDate state, which App.tsx has no
  // access to) via the shared getAdmissionDayCohort helper, so the two can't
  // silently compute a different "day's list" from each other.
  const admissionCohort = useMemo(() => {
    if (currentView !== 'admissions' || !navParams.id) return null;
    const viewed = patients.find(p => p.ipNo === navParams.id);
    if (!viewed) return null;
    return getAdmissionDayCohort(patients, viewed.doa, user?.unit);
  }, [currentView, navParams.id, patients, user?.unit]);

  const admissionCohortIndex = admissionCohort?.findIndex(p => p.ipNo === navParams.id) ?? -1;
  const onPrevAdmissionPatient = admissionCohort && admissionCohortIndex > 0
    ? () => { const p = admissionCohort[admissionCohortIndex - 1]; setLastViewedPatient(p.ipNo); navigateTo('admissions', { id: p.ipNo }); }
    : undefined;
  const onNextAdmissionPatient = admissionCohort && admissionCohortIndex >= 0 && admissionCohortIndex < admissionCohort.length - 1
    ? () => { const p = admissionCohort[admissionCohortIndex + 1]; setLastViewedPatient(p.ipNo); navigateTo('admissions', { id: p.ipNo }); }
    : undefined;

  // ─── Per-view scroll restoration ───
  // Residents scroll long ward lists; opening a patient and coming back must
  // land on the same row. The hook records each view's offset and restores it
  // on return (handling both the <main> scroller on desktop and the
  // window-virtualized list on mobile). See hooks/useScrollRestoration.ts.
  const mainRef = useRef<HTMLElement>(null);
  const getScrollEl = useCallback(() => mainRef.current, []);
  useScrollRestoration({ key: currentView, ready: !isLoadingPatients, getScrollElement: getScrollEl });
  // On return to a list view, briefly highlight the row of the patient just viewed.
  const highlightIpNo = useReturnHighlight(!isLoadingPatients);

  const { waiting: waitingClashes, open: openClash, decideLater, reopen: reopenClash } = useClashQuestions();

  // ─── Capacitor native hooks ───
  useEffect(() => {
    // Set status bar to light text on dark background (matches dark header)
    StatusBar.setStyle({ style: StatusBarStyle.Light }).catch(() => {/* web — no-op */});
    StatusBar.setBackgroundColor({ color: '#1e293b' }).catch(() => {/* web — no-op */}); // Slate 800

    // Android hardware back button handler
    const subscription = CapApp.addListener('backButton', () => {
      // Priority: close overlays first (highest → lowest), then navigate, then exit
      if (openClash) {
        decideLater(); // decides nothing: the question stays on the phone
        return;
      }
      // Lightbox (fullscreen X-ray/report viewer) manages its own open/close
      // state wherever it's rendered from (Radiology panel, full Radiology
      // screen, Admission List) — this bridge is the only way the handler
      // below can know one is open. Without it, pressing back while viewing
      // an image fell through to "navigate to dashboard" instead of just
      // closing the viewer.
      if (closeActiveLightbox()) {
        return;
      }
      if (isMobileMenuOpen) {
        setIsMobileMenuOpen(false);
        return;
      }
      if (isAddPatientModalOpen) {
        closePatientModal();
        return;
      }
      if (isPatientSheetOpen) {
        navigateTo(currentView); // clear the patient id from the hash → close sheet
        return;
      }
      if (currentView !== 'dashboard') {
        navigateTo('dashboard');
        return;
      }
      // On dashboard root — confirm exit
      if (window.confirm('Exit MediWard?')) {
        CapApp.exitApp();
      }
    });

    return () => {
      subscription.then(h => h.remove()).catch(() => {});
    };
  }, [openClash, decideLater, isMobileMenuOpen, isAddPatientModalOpen, isPatientSheetOpen, currentView, setIsMobileMenuOpen, navigateTo]);

  // Group nav items by section — filter Team Settings to admin only
  const navSections = useMemo(() => {
    const sections: Record<string, NavItem[]> = {};
    navItems
      .filter(item => canOpenView(user, item.id))
      .forEach(item => {
        if (!sections[item.section]) sections[item.section] = [];
        sections[item.section].push(item);
      });
    return sections;
  }, [user, navItems]);

  // ─── Auth Guard ───
  // Password reset email link — show the reset form regardless of auth state
  if (isRecoveryMode) {
    return (
      <>
        <ResetPasswordPage onDone={() => { window.location.hash = ''; window.location.reload(); }} />
        <ToastContainer />
      </>
    );
  }

  // Lock screen — shown when the device was idle/hidden for >60 s on a shared tablet
  if (isAuthenticated && isLocked) {
    return (
      <>
        <LockScreen
          userName={user?.name ?? ''}
          onUnlock={async (password) => {
            const result = await verifyPassword(password);
            if (result.success) unlock();
            return result;
          }}
          onLogout={logout}
          onAutoBiometric={unlockWithBiometric}
        />
        <BiometricEnrollmentOffer />
      </>
    );
  }

  if (!isAuthenticated) {
    if (showPrivacy) {
      return <LegalPage type="privacy" onBack={() => { setShowPrivacy(false); window.location.hash = ''; }} />;
    }
    if (showTerms) {
      return <LegalPage type="terms" onBack={() => { setShowTerms(false); window.location.hash = ''; }} />;
    }
    if (!showLogin) {
      return (
        <LandingPage
          onSignIn={() => { setShowLogin(true); window.location.hash = '#/login'; }}
          onPrivacy={() => { setShowPrivacy(true); window.location.hash = '#/privacy'; }}
          onTerms={() => { setShowTerms(true); window.location.hash = '#/terms'; }}
        />
      );
    }
    return (
      <>
        <LoginPage
          onPrivacy={() => {
            setShowPrivacy(true);
            window.location.hash = '#/privacy';
          }}
          onTerms={() => {
            setShowTerms(true);
            window.location.hash = '#/terms';
          }}
        />
        {/* Why the app signed you out is said here, or nowhere. */}
        <ToastContainer />
      </>
    );
  }

  // ─── Clinical Disclaimer (once per user, per doc version) ───
  if (disclaimerOk !== true) {
    if (disclaimerOk === null) {
      // Still checking whether this user has already accepted — avoid a flash.
      return (
        <>
          <div className="min-h-[100dvh] flex items-center justify-center bg-slate-50">
            <Loader2 className="w-6 h-6 animate-spin text-teal-500" />
          </div>
          <BiometricEnrollmentOffer />
        </>
      );
    }
    return (
      <>
        <ClinicalDisclaimer
          onAccept={() => { checkedDisclaimerFor.current = user?.id ?? null; setDisclaimerOk(true); }}
        />
        <BiometricEnrollmentOffer />
      </>
    );
  }

  // ─── Department Picker (superadmin must choose a department on every fresh login) ───
  if (user?.role === 'superadmin' && !selectedDepartment) {
    return (
      <>
        <DepartmentPicker
          userName={user.name}
          hospitalName={hospitalName || 'Kozhikode Medical College'}
          onSelect={(dept) => setSelectedDepartment(dept)}
        />
        <ToastContainer />
        <BiometricEnrollmentOffer />
      </>
    );
  }

  // ─── Unit Picker (admin must choose a unit on every fresh login) ───
  if (user?.role === 'admin' && !selectedUnit) {
    // Never offer placeholder units: with a cold cache the real unit list
    // (hospital_config.units) arrives async — picking a default like
    // "Unit 1" would filter every patient out.
    if (isLoadingConfig) {
      return (
        <>
          <div className="min-h-screen bg-slate-900 flex flex-col items-center justify-center gap-3 text-slate-300">
            <Loader2 className="w-8 h-8 animate-spin text-teal-400" />
            <p className="text-sm">Loading your department…</p>
          </div>
          <BiometricEnrollmentOffer />
        </>
      );
    }
    const deptLabel = department || 'Dept. of Orthopaedics';
    return (
      <>
        <UnitPicker
          userName={user.name}
          hospitalName={hospitalName || 'Kozhikode Medical College'}
          departmentName={deptLabel}
          units={resolvedUnits}
          unitStats={unitStats}
          onSelect={(unit) => setSelectedUnit(unit)}
        />
        <ToastContainer />
        <BiometricEnrollmentOffer />
      </>
    );
  }

  // ─── Super Admin ───
  if (user?.role === 'superadmin' && superAdminMode) {
    return (
      <>
        <SuperAdminPanel
          onSwitchToApp={() => setSuperAdminMode(false)}
          onViewWorkspace={(id, name) => { setViewingHospital(id, name); setSuperAdminMode(false); }}
        />
        <BiometricEnrollmentOffer />
      </>
    );
  }

  // ─── Render View ───
  const renderView = () => {
    switch (view) {
      case 'discharge':
        return <DischargeSummaryView />;
      case 'round-mode':
        return <RoundMode />;
      case 'audit':
        return <AuditLogViewer />;
      case 'settings':
        return <AdminSettings />;
      case 'status':
        return <StatusPage onBack={() => navigateTo('settings')} />;
      case 'patient':
        return <PatientDetail />;
      case 'radiology':
        return (
          <RadiologyComparator
            patients={patients}
            onAddInvestigation={can(user, 'investigations:write') ? addInvestigation : undefined}
            onDeleteInvestigation={can(user, 'investigations:write') ? deleteInvestigation : undefined}
            initialPatientId={navParams.id || ''}
          />
        );
      case 'labs':
        return <LabTrends patients={patients} onAddResult={can(user, 'labs:write') ? addLabResult : undefined} onLoadLabs={loadPatientLabs} initialPatientId={navParams.id || ''} />;
      case 'rounds':
        return <DailyRounds patients={patients} onUpdatePatient={updatePatient} onSaveRound={saveRound} />;
      case 'team':
        return <TeamManagement onOpenSuperAdmin={user?.role === 'superadmin' ? () => { setViewingHospital(null); setSuperAdminMode(true); } : undefined} />;
      case 'pac':
        // Anyone can read the worklist; the PAC panel it opens is the write area (PacSheet).
        return <PacManagement patients={patients} onUpdatePatient={updatePatient} />;
      case 'preop':
        return <PreOpPrep patients={patients} onUpdatePatient={updatePatient} />;
      case 'otlist':
        return <OTListManagement patients={patients} onUpdatePatient={updatePatient} />;
      case 'admissions':
        return (
          <AdmissionList
            onAddPatient={can(user, 'patient:add') ? (src, doa) => openAddModal(src, doa) : undefined}
            onEditPatient={can(user, 'patient:edit') ? openEditModal : undefined}
            onDeletePatient={can(user, 'patient:delete') ? (p) => deletePatient(p.ipNo) : undefined}
            onViewPatient={(ipNo: string) => { setLastViewedPatient(ipNo); navigateTo(currentView, { id: ipNo }); }}
          />
        );
      default:
        if (isLoadingPatients) return <WardSkeleton />;
        return (
          <WardDashboard
            patients={patients}
            viewMode={view === 'dashboard' ? 'home' : view as 'pending' | 'master' | 'wenthome'}
            // Wrapped: the ward's buttons call this as a click handler, and
            // openAddModal's first argument would otherwise receive the event.
            onAddPatient={can(user, 'patient:add') ? () => openAddModal() : undefined}
            onEditPatient={can(user, 'patient:edit') ? openEditModal : undefined}
            onViewPatient={(ipNo: string) => { setLastViewedPatient(ipNo); navigateTo(view, { id: ipNo }); }}
            highlightIpNo={highlightIpNo}
            onStartRounds={() => navigateTo('round-mode')}
            onAddLab={can(user, 'labs:write') ? async (ipNo, type, value, date, sampleTime) => {
              addLabResult(ipNo, { id: crypto.randomUUID(), date, type, value, sampleTime });
            } : undefined}
            onAssignDate={can(user, 'patient:edit') ? (ipNo, plannedDos) => {
              const patient = patients.find(p => p.ipNo === ipNo);
              if (patient) updatePatient({ ...patient, plannedDos });
            } : undefined}
            onClearDate={can(user, 'patient:edit') ? (ipNo) => {
              const patient = patients.find(p => p.ipNo === ipNo);
              if (patient) updatePatient({ ...patient, plannedDos: undefined });
            } : undefined}
            hasMore={hasMore}
            isLoadingMore={isLoadingMore}
            onLoadMore={loadMorePatients}
          />
        );
    }
  };

  return (
    <div
      className="min-h-[100dvh] bg-gradient-to-br from-slate-50 via-blue-50/30 to-slate-100 flex flex-col md:flex-row"
      /* Round Mode has no tab bar (see below), so everything placed above the
         tab bar (the Done bar, content padding) drops to the bottom edge. */
      style={inRoundMode ? ({ '--bottom-nav-height': '0px' } as React.CSSProperties) : undefined}
    >
      <style>{`
        :root {
          --bottom-nav-height: 60px;
          --safe-area-top: env(safe-area-inset-top, 0px);
          --safe-area-bottom: env(safe-area-inset-bottom, 0px);
          /* --install-banner-height: set by PwaInstallBanner while it shows. */
          --content-bottom-pad: calc(var(--bottom-nav-height) + var(--safe-area-bottom) + var(--install-banner-height, 0px) + 24px);
          --fab-bottom: calc(var(--bottom-nav-height) + var(--safe-area-bottom) + var(--install-banner-height, 0px) + 16px);
        }
        .glass-effect { background: rgba(255,255,255,0.7); backdrop-filter: blur(10px); -webkit-backdrop-filter: blur(10px); }
        @keyframes fadeIn { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: translateY(0); } }
        @keyframes slideInRight { from { opacity: 0; transform: translateX(24px); } to { opacity: 1; transform: translateX(0); } }
        .content-fade-in { animation: fadeIn 0.3s ease-out; }
        .content-slide-in { animation: slideInRight 0.25s ease-out; }
        /* Horizontal scroll fade indicator */
        .scroll-x-hint { -webkit-mask-image: linear-gradient(to right, black 85%, transparent 100%); mask-image: linear-gradient(to right, black 85%, transparent 100%); }
        /* WKWebView: prevent sidebar jitter during momentum scroll on iOS — scoped to aside only */
        aside.sticky { -webkit-transform: translateZ(0); transform: translateZ(0); will-change: transform; }
        /* Print: hide chrome, expand content */
        @media print {
          nav, header, aside, .md\\:hidden, [data-no-print] { display: none !important; }
          main { height: auto !important; overflow: visible !important; padding: 0 !important; }
          body { background: white !important; }
          .shadow-md, .shadow-lg, .shadow-xl { box-shadow: none !important; }
        }
      `}</style>
      <NetworkBanner />
      <OfflineBanner />

      {/* ─── Mobile Header ─── */}
      <header className="md:hidden bg-slate-900 text-white sticky top-0 z-50">
        {/* Safe-area spacer: fills the status-bar height on notched / display-cutout phones.
            On Android with no notch env(safe-area-inset-top) = 0 so this div collapses to zero. */}
        <div style={{ height: 'env(safe-area-inset-top)' }} />
        <div className="px-4 py-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Stethoscope className="w-5 h-5 text-teal-400 shrink-0" />
            <div className="min-w-0">
              <span className="font-bold block leading-none">MediWard</span>
              <span className="text-[10px] text-slate-400 truncate block leading-none mt-0.5">{meta.title}</span>
            </div>
          </div>
          <div className="flex items-center gap-1">
            <GlobalSearch />
            {CLINICAL_ASSISTANT_ENABLED && <AssistantButton tone="dark" onClick={openAssistant} />}
            <NotificationCenter />
            <button onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)} className="p-2 hover:bg-slate-800 rounded-lg" aria-label={isMobileMenuOpen ? "Close menu" : "Open menu"}>
              {isMobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>
      </header>

      {/* ─── Sidebar ─── */}
      <aside className={`
        fixed md:sticky top-0 left-0 h-screen w-72 bg-slate-900 z-[60]
        transform transition-transform duration-300 ease-out
        ${isMobileMenuOpen ? 'translate-x-0' : '-translate-x-full md:translate-x-0'}
        flex flex-col overflow-hidden
      `}>
        {/* Logo */}
        <div className="p-6 shrink-0">
          <div className="flex items-center gap-3">
            <div className="bg-gradient-to-br from-teal-500 to-teal-700 p-2.5 rounded-xl shadow-lg shadow-teal-900/40">
              <Stethoscope className="w-6 h-6 text-white" />
            </div>
            <div>
              <h1 className="font-bold text-white text-xl tracking-tight">MediWard</h1>
              <p className="text-[10px] text-slate-500 tracking-wider uppercase truncate max-w-[148px]" title={department}>{department || 'Clinical Suite'}</p>
            </div>
          </div>
        </div>

        {/* User Badge */}
        {user && (
          <div className="mx-4 mb-2 px-3 py-2 bg-slate-800/60 rounded-lg border border-slate-700/50">
            <p className="text-xs font-semibold text-white truncate">{user.name}</p>
            <p className="text-[10px] text-slate-400 capitalize">{user.role}</p>
          </div>
        )}

        {/* Workspace selector — shows chosen department/unit with a "Change" button */}
        {user?.role === 'superadmin' && selectedDepartment && (
          <div className="mx-4 mb-4 px-3 py-2 bg-teal-900/30 rounded-lg border border-teal-700/30 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-[10px] text-teal-400 uppercase tracking-wider font-semibold">Department</p>
              <p className="text-xs text-teal-200 capitalize truncate">{selectedDepartment}</p>
            </div>
            <button
              onClick={() => clearWorkspaceSelection()}
              className="text-[10px] text-teal-400 hover:text-teal-200 font-semibold shrink-0 px-2 py-1 bg-teal-800/40 hover:bg-teal-700/50 rounded transition-colors"
            >
              Change
            </button>
          </div>
        )}
        {user?.role === 'admin' && selectedUnit && (
          <div className="mx-4 mb-4 px-3 py-2 bg-teal-900/30 rounded-lg border border-teal-700/30 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-[10px] text-teal-400 uppercase tracking-wider font-semibold">Unit</p>
              <p className="text-xs text-teal-200 truncate">
                {selectedUnit === 'all' ? 'All Units' : `Unit ${selectedUnit}`}
              </p>
            </div>
            <button
              onClick={() => clearWorkspaceSelection()}
              className="text-[10px] text-teal-400 hover:text-teal-200 font-semibold shrink-0 px-2 py-1 bg-teal-800/40 hover:bg-teal-700/50 rounded transition-colors"
            >
              Change
            </button>
          </div>
        )}

        {/* Navigation */}
        <nav className="flex-1 overflow-y-auto px-4 space-y-1">
          {Object.entries(navSections).map(([section, items]) => (
            <React.Fragment key={section}>
              <div className="text-[10px] font-semibold text-slate-500 uppercase tracking-widest mb-2 px-4 mt-5 flex items-center gap-2">
                <div className="h-px flex-1 bg-slate-800"></div>
                <span>{section}</span>
                <div className="h-px flex-1 bg-slate-800"></div>
              </div>
              {items.map(item => (
                <button
                  key={item.id}
                  onClick={() => { navigateTo(item.id); setIsMobileMenuOpen(false); }}
                  className={`w-full flex items-center gap-3 px-4 py-2.5 rounded-xl transition-all group ${
                    view === item.id
                      ? 'bg-teal-600/10 border border-teal-500/20 text-teal-400 border-l-2 border-l-teal-500'
                      : 'text-slate-400 hover:bg-slate-800/50 hover:text-white border border-transparent'
                  }`}
                >
                  <item.icon className="w-5 h-5 transition-transform group-hover:scale-110" />
                  <span className="font-medium text-sm">{item.label}</span>
                  {view === item.id && (
                    <div className="ml-auto w-1.5 h-1.5 bg-teal-400 rounded-full"></div>
                  )}
                </button>
              ))}
            </React.Fragment>
          ))}

          {/* Logout */}
          <div className="pt-3 mt-3 border-t border-slate-800/50 space-y-1">
            {user?.role === 'superadmin' && (
              <button
                onClick={() => { setViewingHospital(null); setSuperAdminMode(true); }}
                className="w-full flex items-center gap-3 px-4 py-2.5 rounded-xl bg-purple-900/30 text-purple-300 hover:bg-purple-800/40 hover:text-purple-200 transition-all group border border-purple-700/30"
              >
                <Shield className="w-5 h-5 shrink-0 transition-transform group-hover:scale-110" />
                <span className="font-semibold text-sm">Super Admin Console</span>
              </button>
            )}
            <button
              onClick={logout}
              className="w-full flex items-center gap-3 px-4 py-2.5 rounded-xl text-slate-400 hover:bg-red-900/20 hover:text-red-400 transition-all group"
            >
              <LogOut className="w-5 h-5 transition-transform group-hover:scale-110" />
              <span className="font-medium text-sm">Log Out</span>
            </button>
          </div>
        </nav>

        {/* Footer - Supabase sync indicator */}
        <div className="p-4 shrink-0 border-t border-slate-800/50">
          <div className="bg-slate-800/50 rounded-lg p-3 border border-slate-700/50">
            <div className="flex items-center gap-2 text-xs text-slate-400 mb-1">
              <div className={`w-2 h-2 rounded-full ${
                realtimeStatus === 'connected' ? 'bg-green-500 animate-pulse' :
                realtimeStatus === 'reconnecting' ? 'bg-amber-500 animate-pulse' :
                'bg-red-500'
              }`}></div>
              <span className="font-medium">
                {realtimeStatus === 'connected' ? 'Synced to Cloud' :
                 realtimeStatus === 'reconnecting' ? 'Reconnecting…' :
                 'Disconnected'}
              </span>
            </div>
            <p className="text-[10px] text-slate-500 leading-relaxed">
              Supabase · Real-time sync · Session expires in 8 hours.
            </p>
          </div>
        </div>
      </aside>

      {/* ─── Main Content ─── */}
      <main
        ref={mainRef}
        className="flex-1 p-3 sm:p-4 md:p-8 md:h-screen overflow-y-auto min-w-0"
        style={{ height: 'calc(100svh - 56px - var(--safe-area-top, env(safe-area-inset-top, 0px)))' }}
      >
        <div className="max-w-7xl mx-auto" style={{ paddingBottom: 'var(--content-bottom-pad)' }}>
          <OtherUsersPendingNotice />
          <HeldAdmissionsNotice />
          <ClashNotice waiting={waitingClashes} onOpen={reopenClash} />

          {/* ─── Superadmin: Viewing another hospital banner ─── */}
          {user?.role === 'superadmin' && viewingHospitalId && (
            <div className="mb-6 bg-purple-50 border border-purple-200 rounded-xl px-4 py-3 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-purple-700 text-sm font-medium">
                <Shield className="w-4 h-4 shrink-0" />
                <span>
                  Viewing workspace: <span className="font-bold">{viewingHospitalName}</span>
                  {user.viewOnly && <span className="block text-xs">View only. Patients and OT lists can't be changed from here.</span>}
                </span>
              </div>
              <button
                onClick={() => { setViewingHospital(null); setSuperAdminMode(true); }}
                className="text-xs text-purple-600 hover:text-purple-800 font-bold px-3 py-1 bg-purple-100 hover:bg-purple-200 rounded-lg transition-colors"
              >
                ← Back to Console
              </button>
            </div>
          )}

          {/* Header — desktop only (mobile uses top app bar) */}
          <header className="hidden md:block mb-8">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="text-xl sm:text-2xl md:text-3xl font-bold text-ink tracking-tight mb-1">
                  {meta.title}
                </h2>
                <p className="text-ink-muted text-sm">{meta.description}</p>
              </div>
              <div className="flex items-center gap-2">
                <GlobalSearch />
                {CLINICAL_ASSISTANT_ENABLED && <AssistantButton tone="light" onClick={openAssistant} />}
                <NotificationCenter />
              </div>
            </div>
            <div className="flex items-center gap-2 text-sm text-ink-muted">
              <Home className="w-4 h-4" />
              <span>/</span>
              <span className="text-teal-600 font-medium">{meta.title}</span>
            </div>
          </header>

          {/* View Content */}
          <div className={`${!isTransitioning
            ? (currentView === 'patient' || currentView === 'round-mode' ? 'content-slide-in' : 'content-fade-in')
            : 'opacity-0'} transition-opacity duration-200`}>
            <ErrorBoundary>
              <Suspense fallback={<ViewLoader />}>
                {renderView()}
              </Suspense>
            </ErrorBoundary>
          </div>
        </div>
      </main>

      {/* ─── Add/Edit Patient Modal ─── */}
      <Suspense fallback={null}>
        <AddPatientModal
          isOpen={isAddPatientModalOpen}
          onClose={closePatientModal}
          onSave={handleSavePatient}
          initialData={editingPatient}
          defaultAdmissionSource={editingPatient ? undefined : addModalSource}
          defaultDoa={editingPatient ? undefined : addModalDoa}
          viewingUnit={
            editingPatient ? undefined
            : ((user?.role === 'admin' || user?.role === 'superadmin') && selectedUnit && selectedUnit !== 'all') ? selectedUnit
            : undefined
          }
        />
      </Suspense>

      {/* ─── Patient Quick-View Sheet ─── */}
      <Suspense fallback={null}>
        <PatientSheet
          open={isPatientSheetOpen}
          patientId={navParams.id || undefined}
          onClose={() => navigateTo(currentView)}
          onPrevPatient={onPrevAdmissionPatient}
          onNextPatient={onNextAdmissionPatient}
        />
      </Suspense>

      {/* ─── AI Assistant ─── */}
      {/* Opened from the header button. Its code is downloaded on first use,
          not on every page load. Switched off for now (utils/features.ts). */}
      {CLINICAL_ASSISTANT_ENABLED && assistantUsed && (
        <ErrorBoundary fallbackMessage="AI Assistant encountered an error.">
          <Suspense fallback={null}>
            <AiClinicalAssistant patients={patients} open={assistantOpen} onClose={() => setAssistantOpen(false)} />
          </Suspense>
        </ErrorBoundary>
      )}

      {/* ─── Mobile Menu Overlay ─── */}
      {isMobileMenuOpen && (
        <div
          className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 md:hidden"
          onClick={() => setIsMobileMenuOpen(false)}
        />
      )}

      {/* ─── Mobile Bottom Tab Bar ─── */}
      <PwaInstallBanner />

      {/* Hidden in Round Mode: the round has its own bottom bar (Done · next),
          and a stray tap on a tab used to leave the round mid-note. The ✕ at
          the top of Round Mode still exits. */}
      {!inRoundMode && (
      <nav aria-label="Main navigation" className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-surface-card border-t border-line shadow-[0_-4px_20px_rgba(0,0,0,0.06)]" style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}>
        <div className="grid grid-cols-5">
          {mobileTabs.map(tab => (
            <button
              key={tab.id}
              aria-current={view === tab.id ? 'page' : undefined}
              onClick={() => { navigateTo(tab.id); setIsMobileMenuOpen(false); }}
              className={`relative min-h-[60px] flex flex-col items-center justify-center gap-0.5 py-1.5 transition-colors ${
                view === tab.id ? 'text-accent-fg' : 'text-ink-muted active:text-ink'
              }`}
            >
              {view === tab.id && (
                <span className="absolute top-0 left-1/4 right-1/4 h-0.5 bg-accent rounded-full" />
              )}
              <tab.icon className="w-5 h-5" />
              {/* Hospitals name some modules themselves ("Procedure List",
                  "Pre-op Clearance"): wrap onto two lines before cutting. */}
              <span className="text-[10px] font-semibold leading-3 text-center line-clamp-2 break-words max-w-full px-0.5">{tab.label}</span>
            </button>
          ))}
          <button
            onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
            aria-expanded={isMobileMenuOpen}
            aria-haspopup="menu"
            className={`relative min-h-[60px] flex flex-col items-center justify-center gap-0.5 py-1.5 transition-colors ${
              isMobileMenuOpen ? 'text-accent-fg' : 'text-ink-muted active:text-ink'
            }`}
          >
            {isMobileMenuOpen && (
              <span className="absolute top-0 left-1/4 right-1/4 h-0.5 bg-accent rounded-full" />
            )}
            <Menu className="w-5 h-5" />
            <span className="text-[10px] font-semibold leading-3">More</span>
          </button>
        </div>
      </nav>
      )}

      {/* ─── Two people changed the same thing ─── */}
      {openClash && (
        <ClashDialog
          key={openClash.id}
          clash={openClash}
          onSave={choices => answerQuestion(openClash, choices)}
          onLater={decideLater}
        />
      )}

      {/* ─── SW Update Banner ─── */}
      <SwUpdateBanner />

      {/* ─── Toast Notifications ─── */}
      <ToastContainer />

      {/* ─── Biometric Enrollment Offer (post-login, one-time) ─── */}
      <BiometricEnrollmentOffer />
    </div>
  );
};

export default App;
