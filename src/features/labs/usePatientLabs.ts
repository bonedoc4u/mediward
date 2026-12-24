/**
 * usePatientLabs — the lab results on this phone, kept apart from the patient
 * list (audit F4).
 *
 * The list query does not carry labs, to stay fast. Labs used to be stored
 * inside the listed patients all the same, so every reload of the list wiped
 * them. Here nothing that replaces the list can touch them: `withLabs` puts
 * them back on whatever list is current.
 *
 * Each patient also gets a `labsStatus`, so no screen has to guess whether an
 * empty list means "none" or "not loaded".
 *
 * Results not yet confirmed by the server are laid over every load, so they
 * stay visible until they are sent.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { LabResult, Patient } from '../../../types';
import { fetchLabsForPatients } from '../../../services/labsService';
import { loadLabsCache, saveLabsCache } from '../../../services/patientCache';
import { getQueue } from '../../../services/syncQueue';

interface Entry { results: LabResult[]; status: NonNullable<Patient['labsStatus']> }
type Entries = Record<string, Entry>;
interface OwnResult { ipNo: string; result: LabResult; savedAt?: number }

export const LABS_RETRY_MS = 30_000;
const NONE: Entries = {};

const isActive = (p: Patient) => p.patientStatus !== 'Discharged';

function merge(base: LabResult[], extra: LabResult[]): LabResult[] {
  const have = new Set(base.map(r => r.id));
  const added = extra.filter(r => !have.has(r.id));
  return added.length ? [...base, ...added] : base;
}

function fromCache(hospitalId: string): Entries {
  const cached = loadLabsCache(hospitalId) ?? {};
  return Object.fromEntries(Object.entries(cached).map(([ip, results]) => [ip, { results, status: 'loading' as const }]));
}

export function usePatientLabs(patients: Patient[], userId: string | undefined, hospitalId: string) {
  // Labs belong to one user in one hospital; a change of either starts empty.
  const scope = userId ? `${userId}|${hospitalId}` : '';
  const [store, setStore] = useState(() => ({ scope, hospitalId, entries: scope ? fromCache(hospitalId) : NONE }));
  const entries = store.scope === scope ? store.entries : NONE;

  const scopeRef = useRef({ scope, hospitalId });
  const asked = useRef(new Set<string>());
  const inFlight = useRef(new Set<string>());
  /** Results entered or sent here, with a counter that orders saves and loads. */
  const own = useRef(new Map<string, OwnResult>());
  const clock = useRef(0);

  if (scopeRef.current.scope !== scope) {
    scopeRef.current = { scope, hospitalId };
    asked.current = new Set();
    inFlight.current = new Set();
    own.current = new Map();
  }
  useEffect(() => {
    setStore(s => s.scope === scope ? s : { scope, hospitalId, entries: scope ? fromCache(hospitalId) : NONE });
  }, [scope, hospitalId]);

  const update = useCallback((forScope: string, change: (e: Entries) => Entries) => {
    setStore(s => {
      if (forScope !== scopeRef.current.scope) return s;
      const base = s.scope === forScope ? s.entries : fromCache(scopeRef.current.hospitalId);
      return { ...scopeRef.current, entries: change(base) };
    });
  }, []);

  /** This patient's results the server may not have returned to a load started at `since`. */
  const unsent = useCallback((ipNo: string, since: number): LabResult[] => [
    ...getQueue()
      .filter(op => op.type === 'insert_lab')
      .map(op => op.payload as { patientId: string; result: LabResult })
      .filter(p => p.patientId === ipNo).map(p => p.result),
    ...[...own.current.values()]
      .filter(o => o.ipNo === ipNo && (o.savedAt === undefined || o.savedAt > since)).map(o => o.result),
  ], []);

  const load = useCallback(async (wanted: string[]): Promise<void> => {
    const { scope: s, hospitalId: hid } = scopeRef.current;
    const busy = inFlight.current;
    const ipNos = wanted.filter(ip => !busy.has(ip));
    if (!s || ipNos.length === 0) return;
    ipNos.forEach(ip => { busy.add(ip); asked.current.add(ip); });
    const since = ++clock.current;

    // Results already shown as complete stay so while they are refreshed.
    update(s, e => ({ ...e, ...Object.fromEntries(ipNos.map(ip => [
      ip, e[ip]?.status === 'ready' ? e[ip] : { results: e[ip]?.results ?? [], status: 'loading' as const },
    ])) }));
    try {
      const fetched = await fetchLabsForPatients(ipNos, hid || undefined);
      update(s, e => ({ ...e, ...Object.fromEntries(ipNos.map(ip => [
        ip, { results: merge(fetched[ip] ?? [], unsent(ip, since)), status: 'ready' as const },
      ])) }));
    } catch (err) {
      console.error('[Labs] load failed:', err);
      update(s, e => ({ ...e, ...Object.fromEntries(ipNos.map(ip => [
        ip, { results: merge(e[ip]?.results ?? [], unsent(ip, since)), status: 'failed' as const },
      ])) }));
    } finally {
      ipNos.forEach(ip => busy.delete(ip));
    }
  }, [update, unsent]);

  // Every admitted patient on the list gets their labs, however they got there.
  useEffect(() => {
    void load(patients.filter(p => isActive(p) && !asked.current.has(p.ipNo)).map(p => p.ipNo));
  }, [patients, scope, load]);

  // Try failed loads again: at once when the connection returns, else on a timer.
  const failedRef = useRef<string[]>([]);
  failedRef.current = Object.keys(entries).filter(ip => entries[ip].status === 'failed');
  useEffect(() => {
    const retry = () => {
      if (navigator.onLine && document.visibilityState === 'visible') void load(failedRef.current);
    };
    window.addEventListener('online', retry);
    const timer = setInterval(retry, LABS_RETRY_MS);
    return () => { window.removeEventListener('online', retry); clearInterval(timer); };
  }, [load]);

  useEffect(() => {
    if (!store.scope || store.entries === NONE) return;
    saveLabsCache(Object.fromEntries(Object.entries(store.entries).map(([ip, e]) => [ip, e.results])), store.hospitalId);
  }, [store]);

  /** Fetch fresh labs for the admitted patients of a list that was just reloaded. */
  const reload = useCallback((list: Patient[]) => { void load(list.filter(isActive).map(p => p.ipNo)); }, [load]);

  /** Show a result entered here at once, before the server has it. */
  const add = useCallback((ipNo: string, result: LabResult) => {
    own.current.set(result.id, { ipNo, result });
    update(scopeRef.current.scope, e => ({
      ...e, [ipNo]: { results: merge(e[ipNo]?.results ?? [], [result]), status: e[ipNo]?.status ?? 'loading' },
    }));
    if (!asked.current.has(ipNo)) void load([ipNo]);
  }, [update, load]);

  /** The server has this result: from now on a load must return it itself. */
  const saved = useCallback((ipNo: string, result: LabResult) => {
    own.current.set(result.id, { ipNo, result, savedAt: ++clock.current });
  }, []);

  /** This result is in the offline queue now, which `unsent` reads. */
  const queued = useCallback((resultId: string) => { own.current.delete(resultId); }, []);

  /** This number is someone else's: drop what was shown under it, so it is loaded afresh. */
  const forget = useCallback((ipNo: string) => {
    asked.current.delete(ipNo);
    for (const [id, o] of own.current) if (o.ipNo === ipNo) own.current.delete(id);
    update(scopeRef.current.scope, e => Object.fromEntries(Object.entries(e).filter(([ip]) => ip !== ipNo)));
  }, [update]);

  // Same patient + same labs → same object, so unrelated cards do not redraw.
  const memo = useRef(new WeakMap<Patient, { entry: Entry | undefined; merged: Patient }>());
  const withLabs = useMemo(() => patients.map(p => {
    const entry = entries[p.ipNo];
    const known = memo.current.get(p);
    if (known && known.entry === entry) return known.merged;
    const merged: Patient = { ...p, labResults: entry?.results ?? [], labsStatus: entry?.status ?? 'loading' };
    memo.current.set(p, { entry, merged });
    return merged;
  }), [patients, entries]);

  const loadOne = useCallback((ipNo: string) => load([ipNo]), [load]);

  return { patientsWithLabs: withLabs, load: loadOne, reload, add, saved, queued, forget };
}
