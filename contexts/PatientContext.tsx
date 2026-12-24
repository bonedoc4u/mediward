/**
 * PatientContext.tsx
 * Owns all patient state: loading, CRUD, realtime sync, and offline queue.
 * Isolated so patient-list updates don't re-render auth or nav consumers.
 *
 * Cache-first loading strategy:
 *  1. Read localStorage cache synchronously → patients visible immediately
 *  2. Fetch from Supabase in background → overwrite cache on success
 *  3. Supabase failure → keep showing cached data with isStale=true banner
 *     instead of a blank screen
 *
 * Realtime: exponential-backoff reconnection on CHANNEL_ERROR / TIMED_OUT.
 */

import React, {
  createContext, useContext, useState, useEffect, useLayoutEffect,
  useCallback, useMemo, useRef,
} from 'react';

// Simple debounce utility — avoids serialising the full patient array on every realtime event
function debounce<T extends (...args: Parameters<T>) => void>(fn: T, ms: number): T {
  let timer: ReturnType<typeof setTimeout>;
  return ((...args: Parameters<T>) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), ms);
  }) as T;
}
import { Patient, LabResult, Investigation, DailyRound, VitalSigns } from '../types';
import { enrichPatientData, buildSurgeryUpdate } from '../utils/calculations';
import { resolveEffectiveUnit } from '../utils/effectiveUnit';
import { mergePatientLists, patientsInScope, scopeKey, PatientListScope } from '../utils/patientListScope';
import { applyPatientInsert, applyPatientUpdate, removePatientsFromList } from '../utils/patientRealtime';
import { sanitizeInput } from '../utils/sanitize';
import { logAuditEvent } from '../services/auditLog';
import {
  fetchActivePatients, fetchActivePatientsPage, fetchAllPatients,
  upsertPatient, removePatient, PATIENT_PAGE_SIZE,
  fetchPatientById, renamePatientIpNo as renamePatientIpNoService,
  describePatientChange,
} from '../services/patientService';
import { insertLab } from '../services/labsService';
import { usePatientLabs } from '../src/features/labs/usePatientLabs';
import { insertImaging, deleteImaging } from '../services/imagingService';
import { saveRoundChecked, roundToRow, type RoundNoteStamp } from '../services/roundsService';
import { insertVital } from '../services/vitalsService';
import { enqueue, getRetryableQueue, getQueue, getDeadLetterQueue, getHeldOps, isAdmissionWaiting, describeOp, setQueueOwner, type QueuedOp } from '../services/syncQueue';
import { replayAdmission } from '../src/features/admission/replayAdmission';
import { sendAdmission } from '../src/features/admission/sendAdmission';
import { isSameAdmission, numberTakenMessage, takenOnThisPhone, type AdmitResult } from '../src/features/admission/admission';
import { mergeHeldAdmission, renumberHeldAdmission } from '../services/heldAdmissions';
import { isAdmissionOp, opPatientNumber } from '../services/queuedAdmission';
import { drainQueue, replaySimpleOp, isSimpleOp, isAuthError, isRoleRefusal } from '../services/syncReplay';
import { can, canChangePatient, isOrdersOnlyChange, ORDER_COLUMNS, deniedMessage, PERMISSION_DENIED_MESSAGE } from '../utils/permissions';
import { queuePatientSave, readQueuedPatientSave } from '../services/patientSaveQueue';
import {
  resolveSaveConflict, patientGoneError, patientGoneMessage, saveUnreachableMessage, shouldRefreshOnResume,
} from '../utils/saveConflict';
import {
  registerServiceWorker,
  checkAndNotifyAlerts,
  clearShownAlerts,
} from '../services/pushNotifications';
import {
  saveActiveCache, loadActiveCache,
  saveAllCache, loadAllCache,
} from '../services/patientCache';
import { supabase } from '../lib/supabase';
import { toast } from '../utils/toast';
import { hapticSuccess } from '../utils/capacitorInit';
import { useAuth } from './AuthContext';
import { useQueueRetry } from '../hooks/useQueueRetry';

/** Where a round is after saveRound(). See PatientContextType.saveRound. */
export type RoundSaveResult =
  | { status: 'saved' }
  | { status: 'queued' }
  /** Not saved and not kept: this user may not write rounds here. */
  | { status: 'refused' }
  | { status: 'conflict'; server: RoundNoteStamp };

// ─── Context Shape ───
export interface ConcurrentEditConflict {
  localPatient: Patient;
  remotePatient: Patient;
}

export type FullListStatus = 'loading' | 'ready' | 'failed';

interface PatientContextType {
  patients: Patient[];
  isLoadingPatients: boolean;
  /** True when patients are being served from cache (Supabase fetch pending or failed). */
  isStale: boolean;
  /** ISO timestamp of the cached data currently being shown, or null when fresh. */
  cacheTimestamp: string | null;
  /** True when more active patients exist on the server beyond the current page. */
  hasMore: boolean;
  /** True while loadMorePatients() is in flight. */
  isLoadingMore: boolean;
  /** Fetch the next page of active patients and append to the current list. */
  loadMorePatients: () => Promise<void>;
  /** The full list (every admitted and discharged patient of this scope).
   *  Until 'ready', the list on screen may be missing patients. */
  fullListStatus: FullListStatus;
  /** Ask for the full list, now and after every reload of this scope. Never
   *  rejects: the outcome shows in `fullListStatus`. Call again to retry. */
  loadAllPatients: () => Promise<void>;
  /** `quiet` skips the "<name> updated" toast (Round Mode ticks orders many times per patient). Failures are always shown. */
  updatePatient: (patient: Patient, opts?: { quiet?: boolean }) => void;
  /** Records a new (possibly second) surgery: archives the current procedure/dos
   *  into priorSurgeries (if one exists), sets the new ones as current, clears
   *  plannedDos. No-op if the patient isn't found. */
  addSurgery: (ipNo: string, newProcedure: string, newDos: string) => void;
  /** Sends a new patient and waits for the server. Only 'saved' and 'queued' keep the patient. */
  addPatient: (patient: Patient) => Promise<AdmitResult>;
  /** Send a held new patient, and all recorded for them, under another number. Returns why not, or null. */
  sendHeldAdmission: (id: string, ipNo: string) => string | null;
  /** The held patient is the one who has the number: send what was recorded to that record. */
  mergeHeldIntoExisting: (id: string) => void;
  deletePatient: (ipNo: string) => void;
  /** Corrects a patient's IP number after the fact (e.g. a typo caught after
   *  admission). Unlike other mutations, this awaits the server result before
   *  touching local state — a duplicate/permission failure must not appear
   *  to succeed. Throws with a user-displayable message on failure. Returns
   *  the patient's new `version` — callers holding their own snapshot of the
   *  patient (e.g. an open edit form) MUST apply it before their next save,
   *  or that save will be misreported as a conflict with another user. */
  renamePatientIpNo: (oldIpNo: string, newIpNo: string) => Promise<number | undefined>;
  addLabResult: (patientId: string, result: LabResult) => void;
  /** Fetch one patient's lab results now (opening a patient, or "Try again").
   *  Never rejects: the outcome shows in the patient's `labsStatus`. */
  loadPatientLabs: (ipNo: string) => Promise<void>;
  addInvestigation: (patientId: string, inv: Investigation) => void;
  deleteInvestigation: (patientId: string, invId: string) => void;
  getPatient: (ipNo: string) => Patient | undefined;
  /** Emergency (break-glass) lookup of a patient outside the caller's normal
   *  unit scope — hospital-scoped only (never crosses hospital_id, the real
   *  tenant boundary), logs a distinct justified audit entry, and does NOT
   *  merge the result into `patients` state so it never leaks into ward
   *  views/counts. Returns null if no patient with that IP number exists in
   *  this hospital. */
  fetchEmergencyPatient: (ipNo: string, reason: string) => Promise<Patient | null>;
  /** Persist a daily round note to the normalized rounds table + update local state. */
  /**
   * Save one day's round. Never rejects. Resolves with where the round is now:
   *  - saved:    the server has confirmed it;
   *  - queued:   kept on the phone, to be sent later;
   *  - conflict: NOT saved — someone else changed the note after `baseNoteAt`.
   *              `server` is their note; the caller must let the doctor choose.
   * `baseNoteAt` is the round_note_at the writer started from (null = there
   * was no note). `quiet` suppresses the "kept on this phone" toast for
   * screens that show the save state themselves (Round Mode).
   */
  saveRound: (
    patientIpNo: string, round: DailyRound, opts?: { quiet?: boolean; baseNoteAt?: string | null },
  ) => Promise<RoundSaveResult>;
  /** Insert a new vitals observation to the normalized table + update local state. */
  addVitalSign: (patientIpNo: string, vital: Omit<VitalSigns, 'id'>) => Promise<void>;
  /** Non-null when a concurrent edit conflict needs user resolution. */
  concurrentEditConflict: ConcurrentEditConflict | null;
  /** Resolve a concurrent edit: 'local' force-saves the user's version, 'remote' discards it. */
  resolveConcurrentEdit: (choice: 'local' | 'remote') => void;
  /** Realtime connection status for UI indicators. */
  realtimeStatus: 'connected' | 'reconnecting' | 'disconnected';
  /** Force an immediate reconnect — useful for the manual Retry button in RoundMode. */
  forceReconnect: () => void;
  /** True if any operation failed due to JWT expiry. */
  sessionExpired: boolean;
}

interface FullList { scope: string; status: FullListStatus }

const PatientContext = createContext<PatientContextType | null>(null);

export function usePatients(): PatientContextType {
  const ctx = useContext(PatientContext);
  if (!ctx) throw new Error('usePatients must be used within PatientProvider');
  return ctx;
}

// ─── Provider ───
export const PatientProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user } = useAuth();

  // ─── Cache-first initialization ───
  // Read the cache synchronously during render so the first paint shows real data,
  // not a loading spinner. localStorage reads are ~0.1 ms — safe to call in state
  // initializers without any noticeable cost.
  // hospitalId used for cache scoping — available synchronously from localStorage-backed auth
  const _initHid = user?.hospitalId ?? '';

  const [patients, _setPatients] = useState<Patient[]>(() => {
    const cached = loadActiveCache(_initHid);
    return cached ? enrichPatientData(cached.patients) : [];
  });

  // Wrapper that guarantees no duplicate ipNo entries survive in state.
  // All realtime/fetch/optimistic paths funnel through here, so a race
  // between cache load + initial fetch + realtime INSERT can never accumulate
  // duplicates in the patients array (last entry for a given ipNo wins).
  const setPatients = useCallback(
    (updater: Patient[] | ((prev: Patient[]) => Patient[])) => {
      _setPatients(prev => {
        const next = typeof updater === 'function' ? updater(prev) : updater;
        if (next === prev) return prev;
        const seen = new Map<string, Patient>();
        for (const p of next) seen.set(p.ipNo, p);
        return seen.size === next.length ? next : [...seen.values()];
      });
    },
    [],
  );

  // Show spinner only when there is no cache to fall back on.
  const [isLoadingPatients, setIsLoadingPatients] = useState(() => !loadActiveCache(_initHid));

  // isStale = we are serving cached data; cleared once fresh data arrives.
  const [isStale, setIsStale] = useState(() => !!loadActiveCache(_initHid));

  // ISO timestamp of the cache currently on screen (shown in the banner).
  const [cacheTimestamp, setCacheTimestamp] = useState<string | null>(
    () => loadActiveCache(_initHid)?.cachedAt ?? null,
  );

  // Realtime connection status for the sidebar indicator (Bug #15)
  const [realtimeStatus, setRealtimeStatus] = useState<'connected' | 'reconnecting' | 'disconnected'>('disconnected');

  // Track if any operation failed due to session expiry (Bug #10)
  const [sessionExpired, setSessionExpired] = useState(false);

  // Which scope (user + hospital + unit) the full list was asked for, and how
  // that went. A status for another scope never counts for the current one.
  const [fullList, setFullListState] = useState<FullList | null>(null);
  const fullListRef = useRef<FullList | null>(null);
  const setFullList = useCallback((next: FullList | null) => {
    fullListRef.current = next;
    setFullListState(next);
  }, []);

  // ─── Concurrent edit conflict state ───
  const [concurrentEditConflict, setConcurrentEditConflict] = useState<ConcurrentEditConflict | null>(null);

  // ─── Pagination state ───
  const [currentPage, setCurrentPage] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);

  const { viewingHospitalId: openedHospitalId, selectedUnit } = useAuth();

  // The access rules let a superadmin read every hospital, so for them the
  // list must always name one: the opened hospital, else their own. Without
  // it other hospitals' patients sat in their own ward list, open to edits
  // that would be stamped with the wrong hospital (audit F1). Everyone else
  // can only ever read their own hospital, and needs no filter.
  const viewingHospitalId = openedHospitalId ?? (user?.role === 'superadmin' ? user.hospitalId : null);

  // Effective hospitalId for cache scoping: superadmin viewing another hospital uses their target.
  const effectiveHospitalId = viewingHospitalId ?? user?.hospitalId ?? '';

  // Lab results live beside the list, not in it (see usePatientLabs).
  // `patientsWithLabs` is what every screen gets.
  const {
    patientsWithLabs, load: loadPatientLabs, reload: reloadLabs,
    add: addShownLab, saved: labSaved, queued: labQueued, forget: forgetLabs,
  } = usePatientLabs(patients, user?.id, effectiveHospitalId);

  // Alerts already on this device's screen belong to one hospital. On a
  // hospital switch, close the other hospitals' alerts; on sign-out (or any
  // expiry that clears the user), close them all, so the next user of a
  // shared ward phone never sees them on the lock screen.
  useEffect(() => {
    void clearShownAlerts(user ? effectiveHospitalId : undefined);
  }, [user?.id, effectiveHospitalId]);

  // For admins, the unit picker result overrides user.unit (which is null for admin = all units).
  // 'all' → no filter; a specific unit string → filter to that unit.
  const effectiveUnit = resolveEffectiveUnit(user?.role, selectedUnit, user?.unit);

  const userId = user?.id;
  const listScope = useMemo<PatientListScope>(() => ({
    userId, hospitalId: effectiveHospitalId, viewingHospitalId: viewingHospitalId ?? undefined, unit: effectiveUnit,
  }), [userId, effectiveHospitalId, viewingHospitalId, effectiveUnit]);
  const scope = scopeKey(listScope);

  // Debounced cache write — reduced to 300ms so a backgrounded/killed app loses
  // at most 300ms of realtime events rather than 2000ms.
   
  const debouncedSaveActiveCache = useCallback(
    debounce((pts: Patient[], hid: string) => saveActiveCache(pts, hid), 300),
    [],
  );

  // Flush the cache immediately when the app is backgrounded (visibilitychange)
  // so Android/iOS process-kill doesn't lose the debounce window.
  const latestPatientsRef  = useRef<Patient[]>([]);
  const latestHospitalRef  = useRef<string>('');
  useEffect(() => { latestPatientsRef.current  = patients;           }, [patients]);
  useEffect(() => { latestHospitalRef.current  = effectiveHospitalId; }, [effectiveHospitalId]);

  useEffect(() => {
    const flush = () => {
      if (document.visibilityState === 'hidden' && latestPatientsRef.current.length > 0) {
        saveActiveCache(latestPatientsRef.current, latestHospitalRef.current);
      }
    };
    document.addEventListener('visibilitychange', flush);
    return () => document.removeEventListener('visibilitychange', flush);
  }, []);

  // Ref so the online-reconnect handler (useEffect with [] deps) always reads
  // the latest hospitalId even if it changed after the effect was registered.
  const hospitalIdRef = useRef<string | undefined>(viewingHospitalId ?? undefined);
  useEffect(() => { hospitalIdRef.current = viewingHospitalId ?? undefined; }, [viewingHospitalId]);

  // Track the effective unit in a ref so the realtime handler (which runs inside
  // the channel effect with [] deps) can always read the latest value.
  const effectiveUnitRef = useRef<string | undefined>(effectiveUnit);
  useEffect(() => { effectiveUnitRef.current = effectiveUnit; }, [effectiveUnit]);

  // When the list last came from the server, and how to reload it. Returning
  // to the app reloads a stale list (shouldRefreshOnResume): live updates do
  // not carry deletions, so without this a phone left open kept removed
  // patients for hours (11 Dec 2026). refreshListRef is filled in below,
  // next to loadAllPatients.
  const lastListLoadRef = useRef<number | null>(null);
  const refreshListRef = useRef<() => Promise<boolean>>(async () => false);

  // Every request for the list takes a number here, and its answer is used only
  // if no newer request was made since. Without this, a slow answer for all
  // units could replace the unit an admin has picked in the meantime.
  // The other half of the rule: within one scope, a smaller request must not
  // cancel a full one for good. So the full list is loaded only from
  // fetchFullList, after the first page, and every reload checks
  // wantedFullScopeRef.
  const patientsFetchGenerationRef = useRef(0);
  // The scope whose first page has come back (or failed), and the scope a
  // screen has asked the full list for.
  const firstPageScopeRef = useRef('');
  const wantedFullScopeRef = useRef('');

  // The scope on screen right now, for work that finishes later.
  const currentScopeRef = useRef(scope);
  useEffect(() => { currentScopeRef.current = scope; }, [scope]);

  const alertsReadyRef = useRef<Promise<void> | null>(null);

  /**
   * Alert for the critical ones among patients that JUST came from the server.
   * Every load and live update must pass through here, never a copy saved on
   * the phone. Each alert shows once a day, so checking again is harmless.
   * Alerts only if already allowed: permission is asked only from the
   * notification panel's "Turn on" button, never on load.
   */
  const alertForFresh = useCallback(async (fresh: Patient[]) => {
    await (alertsReadyRef.current ??= registerServiceWorker()); // phones show alerts through it
    // Signed out, or another unit or hospital chosen since: not theirs to see.
    if (!scope || currentScopeRef.current !== scope) return;
    await checkAndNotifyAlerts(patientsInScope(fresh, listScope), listScope.hospitalId);
  }, [scope, listScope]);
  // For the live-update handler, which outlives a change of unit.
  const alertForFreshRef = useRef(alertForFresh);
  useEffect(() => { alertForFreshRef.current = alertForFresh; }, [alertForFresh]);

  /** Add the full list saved on this phone behind what is already shown. */
  const showSavedFullList = useCallback((): boolean => {
    const saved = loadAllCache(listScope.hospitalId);
    if (!saved) return false;
    setPatients(prev => mergePatientLists(
      patientsInScope(prev, listScope), enrichPatientData(patientsInScope(saved.patients, listScope)),
    ));
    setIsStale(true);
    setCacheTimestamp(saved.cachedAt);
    return true;
  }, [listScope, setPatients]);

  /** Load every patient of the current scope. Resolves true once shown. */
  const fetchFullList = useCallback(async (): Promise<boolean> => {
    const generation = ++patientsFetchGenerationRef.current;
    // A complete list stays complete while it is refreshed.
    const alreadyReady = fullListRef.current?.scope === scope && fullListRef.current.status === 'ready';
    if (!alreadyReady) setFullList({ scope, status: 'loading' });
    try {
      const data = await fetchAllPatients(listScope.unit, listScope.viewingHospitalId);
      if (generation !== patientsFetchGenerationRef.current) return false; // superseded
      const enriched = enrichPatientData(data);
      setPatients(enriched);
      reloadLabs(enriched);
      saveAllCache(data, listScope.hospitalId);
      void alertForFresh(enriched);
      setHasMore(false); // there is nothing left to load
      setIsStale(false);
      setCacheTimestamp(null);
      setFullList({ scope, status: 'ready' });
      lastListLoadRef.current = Date.now();
      return true;
    } catch (err) {
      if (generation !== patientsFetchGenerationRef.current) return false; // superseded
      console.error('[Patients] Failed to load the full list:', err);
      if (!alreadyReady) setFullList({ scope, status: 'failed' });
      return false;
    }
  }, [listScope, scope, setFullList, setPatients, reloadLabs, alertForFresh]);

  // ─── Background Fetch — paginated (cache-first then network) ───
  // Runs once per scope: at start-up, after sign-in, and when the unit or
  // hospital changes. The quick first page comes first. As soon as it is in (or
  // has failed) the rest follows: the full list if the screen needs it,
  // otherwise every other admitted patient. Rounds, PAC, Labs and the alerts
  // must never miss somebody for being admitted longer ago than 50 others.
  useEffect(() => {
    firstPageScopeRef.current = '';
    setFullList(null);
    // Don't fetch until the user is authenticated — the pre-login Supabase query
    // runs unauthenticated (no JWT) so RLS returns nothing, wasting a round-trip
    // and hiding the spinner before real data can arrive.
    if (!scope) {
      setIsLoadingPatients(false);
      return;
    }
    let left = false; // this scope is no longer the current one
    let moreAdmitted = false;

    // If there's no cached data at all, show the skeleton while the first
    // authenticated fetch is in flight (e.g. fresh device after login).
    if (!loadActiveCache(effectiveHospitalId)) {
      setIsLoadingPatients(true);
    }

    const generation = ++patientsFetchGenerationRef.current;
    const savedShown = wantedFullScopeRef.current === scope && showSavedFullList();

    fetchActivePatientsPage(effectiveUnit, 0, PATIENT_PAGE_SIZE, viewingHospitalId ?? undefined)
      .then(({ patients: data, hasMore: more }) => {
        if (generation !== patientsFetchGenerationRef.current) return; // superseded
        const enriched = enrichPatientData(data);
        setPatients(prev => savedShown ? mergePatientLists(enriched, prev) : enriched);
        moreAdmitted = more;
        setHasMore(more);
        setCurrentPage(0);
        saveActiveCache(data, effectiveHospitalId);       // update cache with fresh data
        if (!savedShown) {
          setIsStale(false);
          setCacheTimestamp(null);
        }
        lastListLoadRef.current = Date.now();
        void alertForFresh(enriched);
      })
      .catch(err => {
        console.error('[Patients] Failed to load from Supabase — serving cache:', err);
        // isStale remains true; patients already set from cache above.
        // If there was no cache, patients is [] and isLoadingPatients will
        // become false showing an empty (but not broken) dashboard.
      })
      .finally(() => {
        if (left) return;
        setIsLoadingPatients(false);
        firstPageScopeRef.current = scope;
        if (wantedFullScopeRef.current === scope) {
          if (fullListRef.current?.scope !== scope) void fetchFullList();
        } else if (moreAdmitted) {
          const loading = refreshListRef.current();
          const request = patientsFetchGenerationRef.current;
          void loading.then(loaded => {
            // Superseded by a newer request: that one reports for itself.
            if (loaded || left || request !== patientsFetchGenerationRef.current) return;
            toast.warning(
              `Only the newest ${PATIENT_PAGE_SIZE} patients could be loaded. Others are missing from this list. Check the connection and refresh.`,
              'patients-incomplete',
            );
          });
        }
      });
    return () => { left = true; };
    // `scope` names everything the functions used here depend on.
  }, [scope]);

  // ─── Offline Sync Queue — whose changes are these? (audit DATA-05) ───
  // Unsent changes belong to the doctor who made them. This effect MUST stay
  // above the one below that starts a replay on sign-in: effects run in the
  // order they are written, and the replay must already see the new owner.
  // Another user's waiting changes are shown by <OtherUsersPendingNotice />.
  const queueOwnerId = user?.id;
  const queueOwnerName = user?.name;
  useEffect(() => {
    setQueueOwner(queueOwnerId ? { id: queueOwnerId, name: queueOwnerName } : null);
  }, [queueOwnerId, queueOwnerName]);

  // ─── Offline Sync Queue — replay on reconnect ───
  // Ref so the handler always reads the current user without a stale closure
  const userRef = useRef(user);
  useEffect(() => {
    const wasNull = !userRef.current;
    userRef.current = user;
    // If user just became available (login completed after mount), kick off a sync
    // that was skipped on mount due to the "no user yet" guard.
    if (wasNull && user) {
      handleOnlineRef.current();
    }
  }, [user]);

  // Keep a ref so the visibilitychange and startup handlers always call the
  // latest version without stale closures (the effect deps array stays []).
  const handleOnlineRef = useRef<() => Promise<void>>(async () => {});
  // The same sync without the "Syncing…" / "couldn't sync" notices, for retries
  // nobody asked for (the timer below, live updates reconnecting).
  const quietSyncRef = useRef<() => Promise<void>>(async () => {});
  // Show the DLQ alert at most once per session so it doesn't re-fire on every tab-focus.
  const dlqAlertedRef = useRef(false);

  useEffect(() => {
    const sync = async (quiet: boolean) => {
      if (!navigator.onLine) return;
      // Don't attempt sync before the user session is loaded — hospitalId would
      // be undefined, causing every queued op to fail immediately.
      if (!userRef.current) return;

      // Only replay ops whose backoff window has elapsed
      const queue = getRetryableQueue();

      // Show DLQ alert once per session, regardless of whether there are pending ops.
      // Nothing is removed from it here. "Duplicate" entries used to be deleted
      // unread as false alarms, and a refused lab result went with them (audit
      // F8). A new patient that had already landed never gets this far:
      // executeOp below counts it as saved.
      const dlq = getDeadLetterQueue();
      if (dlq.length > 0 && !dlqAlertedRef.current) {
        dlqAlertedRef.current = true;
        const concurrentCount = dlq.filter(d => d.reason?.includes('CONCURRENT_EDIT')).length;
        const otherCount = dlq.length - concurrentCount;
        if (concurrentCount > 0 && otherCount === 0) {
          // All failures are concurrent-edit — not a data-loss situation, just stale offline edits
          toast.warning(
            `${concurrentCount} offline edit${concurrentCount > 1 ? 's were' : ' was'} overridden by changes made on another device. Go to Settings → Advanced to review.`,
          );
        } else {
          // Build a user-friendly reason: strip technical prefixes and translate
          // common machine strings into plain language.
          const rawReason = dlq[0]?.reason ?? '';
          const isGenericMaxAttempts = /^max_attempts_exceeded\s*\(/i.test(rawReason);
          const friendlyReason = isGenericMaxAttempts
            ? 'connection was too weak to sync'
            : rawReason
                .replace(/^max_attempts_exceeded:\s*/i, '')
                .replace(/^patient_gone:\s*/i, '')
                .replace(/CONCURRENT_EDIT:\S+/g, 'record modified on another device')
                .replace(/\[object Object\]/g, 'server error')
                .replace(/^.*(duplicate key|unique constraint).*$/i, 'the server already has a matching entry')
                .slice(0, 80);
          const detail = friendlyReason ? ` — ${friendlyReason}` : '';
          // Name only the signed-in user's own changes: on a shared phone the
          // list also holds other people's.
          const mine = dlq.filter(d => d.userId === userRef.current?.id).map(describeOp).filter(Boolean);
          const names = mine.length ? ` (${mine.slice(0, 3).join('; ')}${mine.length > 3 ? '; …' : ''})` : '';
          toast.error(
            `⚠️ ${dlq.length} offline change${dlq.length > 1 ? 's' : ''} could not be saved${names}${detail}. Go to Settings → Advanced to review.`,
          );
        }
      }

      if (queue.length === 0) return;

      if (!quiet) toast.info(`Syncing ${queue.length} offline change${queue.length > 1 ? 's' : ''}…`);

      // Sends one queued change. MUST throw unless the server confirmed it —
      // drainQueue() removes a change from the phone only when this resolves.
      const executeOp = async (op: QueuedOp): Promise<void> => {
        if (op.type === 'upsert_patient') {
          // `onlyColumns` is set for an orders-only save: send just those columns.
          const { patient: qp, onlyColumns } = readQueuedPatientSave(op.payload);
          // Patch hospitalId in case the op was queued before this fix landed
          // (pre-fix ops have hospitalId = undefined, causing the re-insert to fail again).
          const withHid: Patient = qp.hospitalId
            ? qp
            : { ...qp, hospitalId: userRef.current?.hospitalId };
          if (isAdmissionOp(op)) {
            const version = await replayAdmission(withHid, !!op.edited, userRef.current?.unit);
            // Without the version the next edit would be sent as a new patient again.
            setPatients(prev => prev.map(p => (p.ipNo === withHid.ipNo && p.version == null ? { ...p, version } : p)));
            if (userRef.current) {
              logAuditEvent(userRef.current.id, userRef.current.name, 'CREATE', 'patient', withHid.ipNo,
                `Admitted: ${withHid.name} to Bed ${withHid.bed}`);
            }
            return;
          }
          try {
            await upsertPatient(withHid, false, onlyColumns);
          } catch (qErr) {
            // CONCURRENT_EDIT in queue: another device updated the record while we were offline.
            // Auto-resolve: if no meaningful field changed, adopt the remote timestamp and retry.
            // This prevents 5× pointless retries → DLQ for a trivially resolvable conflict.
            if (qErr instanceof Error && qErr.message.startsWith('CONCURRENT_EDIT:')) {
              const outcome = await resolveSaveConflict(
                withHid, () => fetchPatientById(withHid.ipNo, withHid.hospitalId ?? undefined), onlyColumns,
              );
              if (outcome.kind === 'retry') {
                await upsertPatient({ ...withHid, version: outcome.remote.version, updatedAt: outcome.remote.updatedAt }, false, onlyColumns);
              } else if (outcome.kind === 'conflict') {
                throw new Error(
                  `${withHid.name || withHid.ipNo}: offline edit not applied — record was changed on another device.`,
                );
              } else if (outcome.kind === 'gone') {
                // Removed or erased since: set aside at once (dead-letter queue), no retries.
                throw patientGoneError(withHid.name || withHid.ipNo);
              } else {
                // Could not check: keep it queued without using up a retry.
                throw new Error('network request failed: could not check the record before saving');
              }
            } else {
              throw qErr;
            }
          }
        } else if (op.type === 'insert_lab') {
          const { patientId, hospitalId: labHid, result } = op.payload as { patientId: string; hospitalId?: string; result: LabResult };
          await insertLab(patientId, result, labHid);
          labSaved(patientId, result);
        } else if (op.type === 'insert_imaging') {
          const { patientId, hospitalId: imgHid, inv } = op.payload as { patientId: string; hospitalId?: string; inv: Investigation };
          // Patch hospitalId in case the op was queued before hospitalId was populated
          const resolvedImgHid = imgHid ?? userRef.current?.hospitalId;
          await insertImaging(patientId, inv, resolvedImgHid);
        } else if (op.type === 'delete_imaging') {
          await deleteImaging(op.payload as string);
        } else if (isSimpleOp(op.type)) {
          // Round notes, vitals, nursing notes, medication records. These
          // used to be awaited without checking the answer, so a refused or
          // failed request was deleted from the queue as if it had saved.
          await replaySimpleOp(op);
        } else {
          // A change type this version does not know. Never delete it
          // silently — let it fail into the dead-letter queue where it shows.
          throw new Error(`Unknown queued change type "${op.type}"`);
        }
      };

      const result = await drainQueue(executeOp);

      if (result.stoppedBy === 'auth') {
        // Auth errors (expired JWT, invalid token) will never succeed on retry.
        // The remaining changes stay queued for the next sign-in.
        setSessionExpired(true);
        toast.error('Session expired — please log out and log in again to save offline changes.');
      }
      for (const { opType, label, reason } of result.dropped) {
        const what = opType === 'upsert_patient'
          ? `Patient record${label ? ` for ${label}` : ''}`
          : opType === 'insert_lab' && label
            ? `Lab result (${label})`
            : 'An offline change';
        toast.error(reason === 'role'
          ? `${what} was not saved: ${PERMISSION_DENIED_MESSAGE} It is kept under Settings → Advanced.`
          : reason === 'gone'
            ? `${what} was not saved: the patient is no longer in MediWard (removed). It is kept under Settings → Advanced.`
            : `${what} could not be saved after repeated attempts. Please re-enter the data.`);
      }

      // A new patient whose number is someone else's (audit F2). From here on the
      // number means the other patient, so nothing of ours may show under it.
      for (const { ipNo, name } of result.held) {
        setPatients(prev => prev.filter(p => p.ipNo !== ipNo || p.version != null));
        forgetLabs(ipNo);
        toast.error(`${name} is not admitted yet: IP number ${ipNo} is already used. Give the right number at the top of the screen.`);
      }

      // A result the server refused is no longer on its way: show what is stored.
      if (result.dropped.some(d => d.opType === 'insert_lab')) reloadLabs(patientsRef.current);

      // Use getQueue() (all ops) not getRetryableQueue() (only due ops) so backoff ops are counted
      const remaining = getQueue().length;
      if (remaining === 0) {
        // Only when this replay saved something and set nothing aside: "all
        // synced" next to a "was not saved" message contradicts it. (Two
        // replays can overlap at start-up; the second one saves nothing.)
        if (result.synced > 0 && result.dropped.length === 0 && result.held.length === 0) toast.success('All offline changes synced');
        if (await refreshListRef.current()) {
          // Notify other open tabs that a sync just completed
          try {
            bc?.postMessage({ type: 'SYNC_COMPLETE', hospitalId: hospitalIdRef.current });
          } catch { /* BroadcastChannel not supported (iOS 14-) */ }
        }
      } else if (!quiet) {
        toast.warning(`${remaining} change${remaining > 1 ? 's' : ''} couldn't sync. Will retry later.`);
      }
    };

    const handleOnline = () => sync(false);
    handleOnlineRef.current = handleOnline;
    quietSyncRef.current = () => sync(true);

    // Also sync when app returns to foreground (covers the case where the
    // device was already online — the 'online' event never fires then).
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        // Checked before the sync: unsent changes reload the list themselves
        // once sent, and reloading first would hide them.
        const refresh = shouldRefreshOnResume(lastListLoadRef.current, Date.now(), getQueue().length);
        handleOnlineRef.current();
        if (refresh) void refreshListRef.current();
      }
    };

    window.addEventListener('online', handleOnline);
    document.addEventListener('visibilitychange', handleVisibility);

    // Attempt sync immediately on mount in case ops were queued in a prior
    // session while the device was online (e.g. a transient Supabase error).
    handleOnline();

    return () => {
      window.removeEventListener('online', handleOnline);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, []);

  // Retry what is waiting even when no event says the connection is back.
  useQueueRetry(() => { void quietSyncRef.current(); });

  // ─── BroadcastChannel: sync across tabs on the same device ───
  // When one tab successfully syncs (comes back online), notify other open
  // tabs so they also re-fetch fresh data instead of showing stale cache.
  const bc = useMemo(() => {
    try { return new BroadcastChannel('mediward_patient_sync'); }
    catch { return null; } // BroadcastChannel not available (some older Safari)
  }, []);

  useEffect(() => {
    if (!bc) return;
    const handler = (e: MessageEvent) => {
      if (
        e.data?.type === 'SYNC_COMPLETE' &&
        e.data?.hospitalId === (hospitalIdRef.current ?? effectiveHospitalId)
      ) {
        // Another tab synced — quietly refresh this tab's patient list.
        void refreshListRef.current();
      }
    };
    bc.addEventListener('message', handler);
    return () => { bc.removeEventListener('message', handler); bc.close(); };
  }, [bc]);

  // ─── Supabase Realtime with Exponential-Backoff Reconnection ───
  const channelRef    = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const connectRef    = useRef<(() => void) | null>(null);
  const clearTimerRef = useRef<(() => void) | null>(null);

  const forceReconnect = useCallback(() => {
    // Tear down existing channel + cancel pending retry timer, then reconnect now.
    clearTimerRef.current?.();
    if (channelRef.current) {
      supabase.removeChannel(channelRef.current);
      channelRef.current = null;
    }
    connectRef.current?.();
  }, []);

  useEffect(() => {
    let destroyed = false;
    let retryTimer: ReturnType<typeof setTimeout>;
    let retryDelay = 2000;

    clearTimerRef.current = () => clearTimeout(retryTimer);

    const connect = () => {
      // Refuse to open an unscoped realtime channel — without a hospital_id
      // filter, every patient INSERT/UPDATE across ALL hospitals would be
      // broadcast to this subscriber, breaking tenant isolation.
      if (!effectiveHospitalId) return;

      const hospitalFilter = `hospital_id=eq.${effectiveHospitalId}`;

      const ch = supabase
        .channel(`patients-realtime-${Date.now()}`)
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'patients', filter: hospitalFilter },
          async (payload) => {
            // PHI-safe realtime (Task 5):
            // We only read non-PHI fields (ip_no, unit) from the payload to
            // decide what to do, then fetch the full row via SELECT which is
            // RLS-protected. This prevents PHI leakage even if the realtime
            // channel were misconfigured or Supabase Realtime auth is bypassed.
            // Only INSERT and UPDATE arrive: deletion events are switched off in
            // the database (they bypass access rules). See utils/patientRealtime.ts.
            if (payload.eventType !== 'INSERT' && payload.eventType !== 'UPDATE') return;
            const ipNo    = (payload.new as { ip_no?: string })?.ip_no;
            const rowUnit = (payload.new as { unit?: string })?.unit;
            if (!ipNo) return;
            // patients.ip_no is the primary key; REPLICA IDENTITY DEFAULT means
            // an UPDATE that changes it carries the OLD ip_no in payload.old.
            const oldIpNo = payload.eventType === 'UPDATE'
              ? (payload.old as { ip_no?: string } | null)?.ip_no
              : undefined;

            const commit = (change: (prev: Patient[]) => Patient[] | null, enrich: boolean) =>
              setPatients(prev => {
                const changed = change(prev);
                if (!changed) return prev;
                const next = enrich ? enrichPatientData(changed) : changed;
                debouncedSaveActiveCache(next, effectiveHospitalId);
                return next;
              });
            // An UPDATE that leaves the patient invisible here (removed, moved
            // to another unit, or no longer readable) takes it off this list.
            const dropIfUpdate = () => {
              if (payload.eventType === 'UPDATE') commit(prev => removePatientsFromList(prev, [ipNo, oldIpNo]), false);
            };

            // Client-side unit filter (belt-and-suspenders — DB filter is primary)
            const activeUnit = effectiveUnitRef.current;
            if (activeUnit && rowUnit && rowUnit !== activeUnit) { dropIfUpdate(); return; }

            // Fetch full row through RLS — ensures we can only see authorised data.
            // null: soft-deleted, or RLS hides it (wrong hospital or unit).
            const fresh = await fetchPatientById(ipNo, hospitalIdRef.current ?? undefined);
            if (!fresh) { dropIfUpdate(); return; }

            if (payload.eventType === 'INSERT') commit(prev => applyPatientInsert(prev, fresh), true);
            else commit(prev => applyPatientUpdate(prev, fresh, oldIpNo), true);
            void alertForFreshRef.current(enrichPatientData([fresh]));
          },
        )
        .subscribe((status) => {
          if (status === 'SUBSCRIBED') {
            retryDelay = 2000; // reset backoff on success
            setRealtimeStatus('connected');
            toast.dismiss('rt-conn'); // clear any "connection lost" banner
            // Live updates got through, so the server is reachable: send what
            // is waiting on this phone now. The phone may never have gone
            // "offline" (ward Wi-Fi without internet), so no 'online' event comes.
            void quietSyncRef.current();
          }
          if ((status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') && !destroyed) {
            setRealtimeStatus('reconnecting');
            toast.warning('Realtime connection lost — reconnecting…', 'rt-conn');
            supabase.removeChannel(ch);
            channelRef.current = null;
            retryTimer = setTimeout(() => {
              if (!destroyed) connect();
            }, retryDelay);
            retryDelay = Math.min(retryDelay * 2, 30_000);
          }
        });

      channelRef.current = ch;
    };

    connectRef.current = connect;
    connect();

    return () => {
      destroyed = true;
      clearTimeout(retryTimer);
      if (channelRef.current) {
        supabase.removeChannel(channelRef.current);
        channelRef.current = null;
      }
      setRealtimeStatus('disconnected');
    };
  // Re-subscribe whenever the effective hospital changes (superadmin hospital switch)
  }, [effectiveHospitalId]);

  // ─── Load More (next page of active patients) ───
  const loadMorePatients = useCallback(async () => {
    if (!hasMore || isLoadingMore) return;
    setIsLoadingMore(true);
    const generation = patientsFetchGenerationRef.current;
    try {
      const nextPage = currentPage + 1;
      const { patients: data, hasMore: more } = await fetchActivePatientsPage(
        effectiveUnit, nextPage, PATIENT_PAGE_SIZE, viewingHospitalId ?? undefined,
      );
      // The list was reloaded or changed unit since: this page belongs to the old one.
      if (generation !== patientsFetchGenerationRef.current) return;
      const enriched = enrichPatientData(data);
      void alertForFresh(enriched);
      setPatients(prev => {
        // Deduplicate in case a realtime event already added some rows
        const existingIds = new Set(prev.map(p => p.ipNo));
        const newOnes = enriched.filter(p => !existingIds.has(p.ipNo));
        const combined = [...prev, ...newOnes];
        saveActiveCache(combined, effectiveHospitalId);
        return combined;
      });
      setHasMore(more);
      setCurrentPage(nextPage);
    } catch (err) {
      console.error('[Patients] loadMorePatients failed:', err);
      toast.error('Failed to load more patients.');
    } finally {
      setIsLoadingMore(false);
    }
  }, [hasMore, isLoadingMore, currentPage, effectiveUnit, viewingHospitalId, alertForFresh]);

  // ─── Load All Patients (for the screens that need every patient) ───
  // Changes identity only with the scope, so UIContext asks again exactly when
  // the user, hospital or unit changes.
  const loadAllPatients = useCallback(async () => {
    wantedFullScopeRef.current = scope;
    // First page still to come: it starts the full load itself when it is in.
    // Starting here as well would let the two cancel each other.
    if (!scope || firstPageScopeRef.current !== scope) return;
    const current = fullListRef.current;
    if (current?.scope === scope && current.status !== 'failed') return;
    showSavedFullList();
    await fetchFullList();
  }, [scope, showSavedFullList, fetchFullList]);

  // Reload the list as it is scoped now: everything when a screen asked for the
  // full list, otherwise every active patient. Used when the app returns to the
  // front with a stale list, when a save finds its patient gone, and after
  // offline changes were sent (from this tab or another). True once shown.
  const refreshPatientList = useCallback(async (): Promise<boolean> => {
    if (!scope || !navigator.onLine) return false;
    if (wantedFullScopeRef.current === scope) return fetchFullList();
    const generation = ++patientsFetchGenerationRef.current;
    try {
      const data = await fetchActivePatients(listScope.unit, listScope.viewingHospitalId);
      if (generation !== patientsFetchGenerationRef.current) return false; // superseded
      const enriched = enrichPatientData(data);
      setPatients(enriched);
      reloadLabs(enriched);
      saveActiveCache(data, listScope.hospitalId);
      void alertForFresh(enriched);
      setHasMore(false); // every active patient is loaded now
      setIsStale(false);
      setCacheTimestamp(null);
      lastListLoadRef.current = Date.now();
      return true;
    } catch {
      return false; // Offline or refused: keep showing what this phone has.
    }
  }, [scope, listScope, fetchFullList, setPatients, reloadLabs, alertForFresh]);
  useEffect(() => { refreshListRef.current = refreshPatientList; }, [refreshPatientList]);

  // ─── Patient CRUD ───

  // Every successful save MUST refresh the cached patient's version — the DB
  // bumps `version` on every UPDATE via trigger, and upsertPatient's optimistic
  // lock compares against this cached value. Skipping this step means the NEXT
  // save (even seconds later, same user, same session) compares against a
  // stale version and gets misreported as a peer conflict against no one.
  const applyServerVersion = useCallback((ipNo: string, version: number | undefined) => {
    if (version == null) return;
    setPatients(prev => {
      const next = prev.map(p => p.ipNo === ipNo ? { ...p, version } : p);
      saveActiveCache(next, effectiveHospitalId);
      return next;
    });
  }, [effectiveHospitalId]);

  // ─── Role limits (audit SEC-06) ───
  // Every save below first asks the role table. The database enforces the
  // same table; these checks only spare the user a save that would be refused.
  // They read userRef, not `user`: several of these callbacks have fixed
  // dependency lists and would otherwise keep the user from the first render.
  // Updated before the screen is painted, not after: the role check in
  // updatePatient compares against this, and a tap in the gap found no record
  // (canChangePatient then has nothing to compare with).
  const patientsRef = useRef(patients);
  useLayoutEffect(() => { patientsRef.current = patients; }, [patients]);

  const refuse = useCallback((): false => {
    toast.error(deniedMessage(userRef.current));
    return false;
  }, []);

  /** The database refused a save because of the role: say so and show what the server really holds. */
  const revertAfterRefusal = useCallback((ipNo: string) => {
    toast.error(PERMISSION_DENIED_MESSAGE);
    fetchPatientById(ipNo, user?.hospitalId)
      .then(remote => setPatients(prev => enrichPatientData(
        remote ? prev.map(p => (p.ipNo === ipNo ? remote : p)) : prev.filter(p => p.ipNo !== ipNo),
      )))
      .catch(() => { /* offline: the next refresh corrects the list */ });
  }, [user?.hospitalId]);

  const updatePatient = useCallback((updatedPatient: Patient, opts?: { quiet?: boolean }) => {
    const before = patientsRef.current.find(p => p.ipNo === updatedPatient.ipNo);
    const change = describePatientChange(before, updatedPatient);
    if (!canChangePatient(userRef.current, change)) { refuse(); return; }
    // Orders are stored inside the patient record. When nothing but the orders
    // changed, only that column is sent: a user who may write orders but not
    // edit the patient must not send the other columns at all.
    const only = isOrdersOnlyChange(change) ? ORDER_COLUMNS : undefined;
    // Sanitize user-editable text fields (same protection as addPatient)
    const sanitized = {
      ...updatedPatient,
      name:      sanitizeInput(updatedPatient.name),
      diagnosis: sanitizeInput(updatedPatient.diagnosis),
      procedure: updatedPatient.procedure ? sanitizeInput(updatedPatient.procedure) : undefined,
    };
    setPatients(prev => {
      const next = enrichPatientData(
        prev.map(p => p.ipNo === sanitized.ipNo ? sanitized : p),
      );
      saveActiveCache(next, effectiveHospitalId);
      return next;
    });
    const isDischarge = sanitized.patientStatus === 'Discharged';
    if (isAdmissionWaiting(sanitized.ipNo)) {
      // Not on the server yet: the change joins the waiting admission.
      queuePatientSave(sanitized, only);
      if (!opts?.quiet) toast.warning('Saved locally — will sync when online.');
      return;
    }
    upsertPatient(sanitized, false, only)
      .then(newVersion => {
        applyServerVersion(sanitized.ipNo, newVersion);
        if (!opts?.quiet) toast.success(`${sanitized.name} updated`);
        if (isDischarge) hapticSuccess();
      })
      .catch(err => {
        console.error('[Patients] updatePatient failed:', err);
        if (err instanceof Error && err.message.startsWith('CONCURRENT_EDIT:')) {
          // Read the record as it is now to find out what the refusal means
          // (utils/saveConflict.ts). It used to say "modified by another user"
          // for every cause, including a patient that no longer exists.
          void resolveSaveConflict(
            sanitized, () => fetchPatientById(sanitized.ipNo, user?.hospitalId), only,
          ).then(outcome => {
            if (outcome.kind === 'gone') {
              setPatients(prev => {
                const next = removePatientsFromList(prev, [sanitized.ipNo]);
                if (!next) return prev;
                saveActiveCache(next, effectiveHospitalId);
                return next;
              });
              toast.error(patientGoneMessage(sanitized.name));
              void refreshListRef.current();
              return;
            }
            if (outcome.kind === 'unreachable') {
              // Kept on the phone. The replay checks the record again before
              // saving, so this can never overwrite someone else's change.
              queuePatientSave(sanitized, only);
              toast.warning(saveUnreachableMessage(sanitized.name));
              return;
            }
            const { remote } = outcome;
            if (outcome.kind === 'retry') {
              // Only the version/timestamp diverged (e.g. our own prior save on this
              // patient bumped it and our cache was never refreshed). Re-save with the
              // server's version so the conditional check passes.
              upsertPatient({ ...sanitized, version: remote.version, updatedAt: remote.updatedAt }, false, only)
                .then(newVersion => {
                  applyServerVersion(sanitized.ipNo, newVersion);
                  if (!opts?.quiet) toast.success(`${sanitized.name} updated`);
                  if (isDischarge) hapticSuccess();
                })
                .catch(() => {
                  // Enqueue with the remote's version so the next replay passes the conditional check
                  queuePatientSave({ ...sanitized, version: remote.version, updatedAt: remote.updatedAt }, only);
                  toast.warning('Saved locally — will sync when online.');
                });
              return;
            }
            // Real conflict — show the dialog so the user can decide
            setConcurrentEditConflict({ localPatient: sanitized, remotePatient: remote });
          });
          return; // do NOT enqueue a stale overwrite
        }
        if (isRoleRefusal(err)) {
          revertAfterRefusal(sanitized.ipNo);
          return; // do NOT enqueue: the answer would be the same every time
        }
        if (isAuthError(err)) {
          setSessionExpired(true);
          // Enqueue so the edit is not silently lost — will replay with a fresh session
          // after the user logs back in.
          queuePatientSave(sanitized, only);
          toast.error('Session expired — log in again. Your edit is saved locally and will sync after login.');
          return;
        }
        queuePatientSave(sanitized, only);
        toast.warning('Saved locally — will sync when online.');
      });
    if (user) {
      logAuditEvent(user.id, user.name, 'UPDATE', 'patient', sanitized.ipNo,
        `Updated: ${sanitized.name} (Bed ${sanitized.bed})`);
    }
  }, [user, applyServerVersion, refuse, revertAfterRefusal]);

  const addSurgery = useCallback((ipNo: string, newProcedure: string, newDos: string) => {
    const patient = patients.find(p => p.ipNo === ipNo);
    if (!patient) return;
    updatePatient({ ...patient, ...buildSurgeryUpdate(patient, newProcedure, newDos) });
  }, [patients, updatePatient]);

  const addPatient = useCallback(async (patient: Patient): Promise<AdmitResult> => {
    if (!can(userRef.current, 'patient:add')) {
      refuse();
      return { status: 'refused', message: deniedMessage(userRef.current) };
    }
    const p = {
      ...patient,
      // Always stamp the current user's hospitalId so the row reaches Supabase
      // with the correct tenant — without this, the insert has hospital_id = NULL
      // and the patient is invisible to every user (admin's fetch filters by hospitalId).
      hospitalId: patient.hospitalId ?? user?.hospitalId,
      name:      sanitizeInput(patient.name),
      diagnosis: sanitizeInput(patient.diagnosis),
      procedure: patient.procedure ? sanitizeInput(patient.procedure) : undefined,
    };
    // What waits on this phone under the number belongs to someone else.
    const waiting = [...getQueue(), ...getHeldOps()].map(opPatientNumber);
    if (waiting.includes(p.ipNo)) {
      return { status: 'taken', message: numberTakenMessage(p.ipNo, takenOnThisPhone(p.ipNo, patientsRef.current, waiting, user?.unit)) };
    }
    let result = await sendAdmission(p, user?.unit);
    if (result.status === 'queued') {
      // The server gave no answer; the list on this phone may know the number.
      const listed = patientsRef.current.find(pt => pt.ipNo === p.ipNo);
      if (listed && isSameAdmission(p, listed)) result = { status: 'saved', patient: listed };
      else if (listed) return { status: 'taken', message: numberTakenMessage(p.ipNo, takenOnThisPhone(p.ipNo, [listed], [], user?.unit)) };
    }
    // Not saved: the form stays open and says why. The patient is not put on
    // the list, and the activity log does not say "Admitted" (audit F2).
    if (result.status === 'taken') return result;
    if (result.status === 'refused') { toast.error(result.message); return result; }

    // A live update may have listed the patient already, hence the filter.
    const listed = result.status === 'saved' ? result.patient : p;
    setPatients(prev => {
      const next = enrichPatientData([listed, ...prev.filter(pt => pt.ipNo !== p.ipNo)]);
      saveActiveCache(next, effectiveHospitalId);
      return next;
    });
    if (result.status === 'queued') {
      enqueue('upsert_patient', p);
      if (result.reason === 'auth') {
        setSessionExpired(true);
        toast.error('Session expired — log in again. Patient saved locally and will sync after login.');
      } else {
        toast.warning('Saved locally — will sync when online.');
      }
      return result;
    }
    toast.success(`${p.name} admitted to Bed ${p.bed}`);
    hapticSuccess();
    if (user) {
      logAuditEvent(user.id, user.name, 'CREATE', 'patient', p.ipNo,
        `Admitted: ${p.name} to Bed ${p.bed}`);
    }
    return result;
  }, [user, refuse, effectiveHospitalId]);

  const sendHeldAdmission = useCallback((id: string, ipNo: string): string | null => {
    const others = getHeldOps().filter(op => op.id !== id && op.heldFor !== id);
    const waiting = [...getQueue(), ...others].map(opPatientNumber);
    const holder = takenOnThisPhone(ipNo, patientsRef.current, waiting, userRef.current?.unit);
    if (holder) return `IP number ${ipNo} is also used, by ${holder.label}.`;
    const patient = renumberHeldAdmission(id, ipNo);
    if (!patient) return null;
    setPatients(prev => enrichPatientData([patient, ...prev.filter(p => p.ipNo !== ipNo)]));
    void handleOnlineRef.current();
    return null;
  }, []);

  const mergeHeldIntoExisting = useCallback((id: string) => {
    mergeHeldAdmission(id);
    void handleOnlineRef.current();
  }, []);

  const deletePatient = useCallback((ipNo: string) => {
    if (!can(userRef.current, 'patient:delete')) { refuse(); return; }
    const p = patients.find(pt => pt.ipNo === ipNo);
    // Deliberately NOT optimistic. This used to take the patient off the ward
    // list first and only show a message if the server refused — the patient
    // then stayed hidden although still admitted. A patient leaves the list
    // only after the server has confirmed the removal.
    removePatient(ipNo)
      .then(() => {
        setPatients(prev => {
          const next = prev.filter(pt => pt.ipNo !== ipNo);
          saveActiveCache(next, effectiveHospitalId);
          return next;
        });
        if (p) toast.success(`${p.name} removed`);
        if (user && p) {
          logAuditEvent(user.id, user.name, 'DELETE', 'patient', ipNo, `Removed: ${p.name}`);
        }
      })
      .catch(err => {
        console.error('[Patients] deletePatient failed:', err);
        toast.error(`${p?.name ?? 'Patient'} was NOT removed. Check your connection and try again.`);
      });
  }, [user, patients, effectiveHospitalId]);

  const renamePatientIpNo = useCallback(async (oldIpNo: string, newIpNo: string) => {
    if (!can(userRef.current, 'patient:edit')) throw new Error(deniedMessage(userRef.current));
    // Await the server result first — a duplicate/permission failure must
    // reject cleanly, not appear to have applied. The RPC logs its own audit
    // entry server-side (atomic with the rename), so no client-side
    // logAuditEvent call here — that would double-log.
    const newVersion = await renamePatientIpNoService(oldIpNo, newIpNo);
    setPatients(prev => {
      const next = enrichPatientData(
        prev.map(p => p.ipNo === oldIpNo ? { ...p, ipNo: newIpNo, version: newVersion ?? p.version } : p),
      );
      saveActiveCache(next, effectiveHospitalId);
      return next;
    });
    // The caller (e.g. AddPatientModal, still holding a pre-rename snapshot
    // in its own local state) MUST apply this too — otherwise its next Save
    // sends the stale version and gets a false "modified by another user"
    // conflict, since the DB's version was just bumped by this rename.
    return newVersion;
  }, [effectiveHospitalId]);

  const addLabResult = useCallback((patientId: string, result: LabResult) => {
    if (!can(userRef.current, 'labs:write')) { refuse(); return; }
    addShownLab(patientId, result);
    insertLab(patientId, result, user?.hospitalId)
      .then(() => labSaved(patientId, result))
      .catch(err => {
        console.error('[Patients] addLabResult sync failed:', err);
        // The name goes with it so that a later refusal can say whose result it was.
        const patientName = patientsRef.current.find(p => p.ipNo === patientId)?.name;
        enqueue('insert_lab', { patientId, patientName, hospitalId: user?.hospitalId, result });
        labQueued(result.id);
        toast.warning('Lab result kept on this phone — it will be sent when the connection returns.');
      });
    if (user) {
      logAuditEvent(user.id, user.name, 'CREATE', 'lab_result', patientId,
        `Added ${result.type}: ${result.value} on ${result.date}`);
    }
  }, [user]);

  const addInvestigation = useCallback((patientId: string, inv: Investigation) => {
    if (!can(userRef.current, 'investigations:write')) { refuse(); return; }
    setPatients(prev => {
      const next = prev.map(p =>
        p.ipNo !== patientId ? p : { ...p, investigations: [inv, ...p.investigations] },
      );
      saveActiveCache(next, effectiveHospitalId);
      return next;
    });
    insertImaging(patientId, inv, user?.hospitalId).catch(err => {
      console.error('[Patients] addInvestigation sync failed:', err);
      enqueue('insert_imaging', { patientId, hospitalId: user?.hospitalId, inv });
    });
    if (user) {
      logAuditEvent(user.id, user.name, 'CREATE', 'investigation', patientId,
        `Uploaded ${inv.type} for patient ${patientId}`);
    }
  }, [user]);

  const deleteInvestigation = useCallback((patientId: string, invId: string) => {
    if (!can(userRef.current, 'investigations:write')) { refuse(); return; }
    setPatients(prev => {
      const next = prev.map(p =>
        p.ipNo !== patientId ? p
          : { ...p, investigations: p.investigations.filter(inv => inv.id !== invId) },
      );
      saveActiveCache(next, effectiveHospitalId);
      return next;
    });
    deleteImaging(invId).catch(err => {
      console.error('[Patients] deleteInvestigation sync failed:', err);
      enqueue('delete_imaging', invId);
    });
  }, []);

  const saveRound = useCallback((
    patientIpNo: string, round: DailyRound, opts?: { quiet?: boolean; baseNoteAt?: string | null },
  ): Promise<RoundSaveResult> => {
    if (!can(userRef.current, 'rounds:write')) { refuse(); return Promise.resolve({ status: 'refused' }); }
    // Merge into the same day's round instead of replacing it: a save that
    // only carries orders must not drop the note (and its author/time) from
    // the screen. `patch` is applied on top of whatever is there now.
    const mergeLocal = (patch: Partial<DailyRound>) => setPatients(prev => {
      const next = prev.map(p => {
        if (p.ipNo !== patientIpNo) return p;
        const sameDay = p.dailyRounds.find(r => r.date === round.date);
        const others = p.dailyRounds.filter(r => r.date !== round.date);
        return { ...p, dailyRounds: [{ ...sameDay, ...round, ...patch }, ...others] };
      });
      saveActiveCache(next, effectiveHospitalId);
      return next;
    });
    const asPatch = (stamp: RoundNoteStamp): Partial<DailyRound> =>
      ({ roundNote: stamp.roundNote, roundNoteBy: stamp.roundNoteBy, roundNoteAt: stamp.roundNoteAt });

    // Optimistic local update. Only the keys this save actually sets.
    const sent: Partial<DailyRound> = { ...round };
    if (round.roundNote === undefined) delete sent.roundNote;
    mergeLocal(sent);

    if (user) {
      logAuditEvent(user.id, user.name, 'CREATE', 'round', patientIpNo,
        `Round note saved for ${round.date}`);
    }

    const baseNoteAt = opts?.baseNoteAt ?? null;
    return saveRoundChecked(patientIpNo, user?.hospitalId, round, baseNoteAt)
      .then((outcome): RoundSaveResult => {
        if (outcome.status === 'conflict') {
          // Nothing was written. Show THEIR note as the stored one — ours is
          // still in the caller's hands (and in its draft) until the doctor decides.
          mergeLocal(asPatch(outcome.server));
          return { status: 'conflict', server: outcome.server };
        }
        // Show the author and time the database recorded, not a local guess.
        mergeLocal(asPatch(outcome.stamp));
        return { status: 'saved' };
      })
      .catch((err): RoundSaveResult => {
        console.error('[Patients] saveRound sync failed:', err);
        // Queue exactly once, whatever the reason — including an expired
        // sign-in, so the round is sent after the next login. The base stamp
        // travels with it so the later send is still checked for a conflict.
        enqueue('upsert_round', roundToRow(patientIpNo, user?.hospitalId, round, baseNoteAt));
        if (isAuthError(err)) {
          setSessionExpired(true);
          toast.error('Session expired — log in again. Your round is kept on this phone and will be sent after login.');
        } else if (!opts?.quiet) {
          // A warning, not an error: nothing is lost, it is waiting to be sent.
          toast.warning('Round kept on this phone — it will be sent when the connection returns.');
        }
        return { status: 'queued' };
      });
  }, [user, effectiveHospitalId]);

  const addVitalSign = useCallback(async (patientIpNo: string, vital: Omit<VitalSigns, 'id'>) => {
    if (!can(userRef.current, 'charting:write')) { refuse(); return; }
    try {
      // Write to normalized table first so we get the server-generated UUID
      const created = await insertVital(patientIpNo, user?.hospitalId, vital);
      // Optimistic local update
      setPatients(prev => {
        const next = prev.map(p =>
          p.ipNo !== patientIpNo ? p
            : { ...p, vitals: [created, ...(p.vitals ?? [])] },
        );
        saveActiveCache(next, effectiveHospitalId);
        return next;
      });
    } catch (err) {
      console.error('[Patients] addVitalSign sync failed:', err);
      // Enqueue for offline retry (matches addLabResult pattern)
      enqueue('insert_vital', {
        patient_ip_no: patientIpNo,
        hospital_id: user?.hospitalId ?? null,
        ...vital,
      });
      // Optimistic local update with a temporary ID so the UI isn't blank
      const tempVital = { ...vital, id: `temp-${Date.now()}` } as VitalSigns;
      setPatients(prev => {
        const next = prev.map(p =>
          p.ipNo !== patientIpNo ? p
            : { ...p, vitals: [tempVital, ...(p.vitals ?? [])] },
        );
        saveActiveCache(next, effectiveHospitalId);
        return next;
      });
      toast.warning('Vitals saved locally — will sync when online.');
    }
    if (user) {
      logAuditEvent(user.id, user.name, 'CREATE', 'vital', patientIpNo,
        `Vitals recorded at ${vital.timestamp}`);
    }
  }, [user]);

  const getPatient = useCallback((ipNo: string) =>
    patientsWithLabs.find(p => p.ipNo === ipNo),
  [patientsWithLabs]);

  // Emergency (break-glass) lookup — see PatientContextType's doc comment.
  const fetchEmergencyPatient = useCallback(async (ipNo: string, reason: string): Promise<Patient | null> => {
    const found = await fetchPatientById(ipNo, user?.hospitalId);
    if (found && user) {
      logAuditEvent(
        user.id, user.name, 'VIEW', 'patient', found.ipNo,
        `EMERGENCY ACCESS (reason: ${reason}): viewed ${found.name}, outside home unit "${user.unit ?? 'none'}" (patient unit: "${found.unit ?? 'none'}")`,
      );
    }
    return found;
  }, [user]);

  const resolveConcurrentEdit = useCallback((choice: 'local' | 'remote') => {
    if (!concurrentEditConflict) return;
    const { localPatient, remotePatient } = concurrentEditConflict;
    setConcurrentEditConflict(null);

    if (choice === 'local') {
      // Force-save: unconditional UPDATE (forceUpdate=true bypasses the updated_at match)
      const forced = localPatient;
      upsertPatient(forced, true)
        .then(async () => {
          toast.success(`${forced.name} saved (overwrite).`);
          // Re-fetch to restore the server's version/updated_at, preventing
          // subsequent saves from comparing against a stale lock value (Bug #3 fix)
          try {
            const refreshed = await fetchPatientById(forced.ipNo, user?.hospitalId);
            if (refreshed) {
              setPatients(prev => {
                const next = enrichPatientData(
                  prev.map(p => p.ipNo === refreshed.ipNo ? refreshed : p),
                );
                saveActiveCache(next, effectiveHospitalId);
                return next;
              });
            }
          } catch { /* non-blocking — local state will still work */ }
        })
        .catch(err => {
          if (err instanceof Error && err.message.startsWith('FORCE_SAVE_BLOCKED:')) {
            // RLS rejected the write (e.g. session no longer resolves to a hospital) —
            // nothing was saved. Say so plainly instead of the generic retry message,
            // since "try again" won't help without a fresh login.
            toast.error(`${forced.name} was NOT saved — your session may have expired. Log out and back in, then retry.`);
            return;
          }
          toast.error('Force-save failed. Please try again.');
        });
    } else {
      // Keep remote: update local state to the server's version
      setPatients(prev => {
        const next = enrichPatientData(
          prev.map(p => p.ipNo === remotePatient.ipNo ? remotePatient : p),
        );
        saveActiveCache(next, effectiveHospitalId);
        return next;
      });
      toast.success(`Showing latest version of ${remotePatient.name}.`);
    }
  }, [concurrentEditConflict, user?.hospitalId]);

  const fullListStatus: FullListStatus = fullList?.scope === scope ? fullList.status : 'loading';

  const value = useMemo<PatientContextType>(() => ({
    patients: patientsWithLabs,
    isLoadingPatients,
    isStale,
    cacheTimestamp,
    hasMore,
    isLoadingMore,
    loadMorePatients,
    fullListStatus,
    loadAllPatients,
    updatePatient,
    addSurgery,
    addPatient,
    sendHeldAdmission,
    mergeHeldIntoExisting,
    deletePatient,
    renamePatientIpNo,
    addLabResult,
    loadPatientLabs,
    addInvestigation,
    deleteInvestigation,
    getPatient,
    fetchEmergencyPatient,
    saveRound,
    addVitalSign,
    concurrentEditConflict,
    resolveConcurrentEdit,
    realtimeStatus,
    forceReconnect,
    sessionExpired,
  }), [
    patientsWithLabs, isLoadingPatients, isStale, cacheTimestamp,
    hasMore, isLoadingMore, loadMorePatients,
    fullListStatus, loadAllPatients, updatePatient, addSurgery, addPatient, sendHeldAdmission, mergeHeldIntoExisting, deletePatient,
    renamePatientIpNo, addLabResult, loadPatientLabs, addInvestigation, deleteInvestigation, getPatient,
    fetchEmergencyPatient, saveRound, addVitalSign, concurrentEditConflict, resolveConcurrentEdit,
    realtimeStatus, forceReconnect, sessionExpired,
  ]);

  return <PatientContext.Provider value={value}>{children}</PatientContext.Provider>;
};
