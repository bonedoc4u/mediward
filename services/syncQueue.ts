/**
 * syncQueue.ts
 * Write-ahead queue for offline-first operation.
 *
 * Guarantees:
 *  - Operations replay in insertion order (seq field).
 *  - upsert_patient is deduplicated per ipNo — one save per patient.
 *  - Failed ops are retried with exponential backoff (2^attempt seconds).
 *  - After MAX_ATTEMPTS, the op is dropped and incrementAttempts() returns
 *    { dropped: true } so the caller can surface a user-facing error.
 *  - Every op belongs to the user who made it (userId). Replay, counts and
 *    deduplication only see the signed-in user's ops. Another user's ops stay
 *    on the phone, untouched, until that user signs in here again.
 *  - What was recorded for a new patient waits for that admission. If the IP
 *    number is someone else's, both are held (see heldAdmissions.ts): kept on
 *    the phone, but left out of every list of changes to send.
 *
 * Storage strategy (iOS WKWebView fix):
 *  - @capacitor/preferences (UserDefaults on iOS) is the durable store.
 *    Unlike WKWebView localStorage, UserDefaults is NOT evicted under OS
 *    memory pressure — offline writes survive app backgrounding on iOS.
 *  - localStorage is kept as a synchronous read-cache and web fallback.
 *  - On startup, `initSyncQueue()` loads from Preferences if available,
 *    seeds localStorage, then all subsequent reads use the in-memory cache.
 *  - All writes go to both stores (Preferences async, localStorage sync).
 */

import { Preferences } from '@capacitor/preferences';
import { changesFor, isAdmissionOp, opPatientNumber } from './queuedAdmission';
import { combineSaves, type QueuedPatientSave } from '../src/features/patient/saving/queuedSave';

export type QueuedOpType =
  | 'upsert_patient'
  | 'insert_lab'
  | 'insert_imaging'
  | 'delete_imaging'
  | 'upsert_round'
  | 'insert_vital'
  | 'insert_nursing_note'
  | 'record_med_administration';

export interface QueuedOp {
  id: string;
  seq: number;
  type: QueuedOpType;
  payload: unknown;
  queuedAt: string;
  attempts: number;
  nextRetryAt?: string;
  /** Who made this change. Missing only on ops queued before owners existed. */
  userId?: string;
  /** That user's display name, so the next person can be told whose changes wait. */
  userName?: string;
  /** The payload was changed after it was first queued (it may already have been sent once). */
  edited?: boolean;
  /** A new patient whose IP number is someone else's; `holder` says whose, if this user may see it. */
  held?: { holder?: { label: string; visible: boolean } };
  /** Recorded for a held new patient: the id of that admission. */
  heldFor?: string;
  /** Someone else changed the same thing: waits for this user's choice (see clashStore.ts). */
  asking?: { server: Record<string, unknown>; groups: string[] };
}

export interface QueueOwner {
  id: string;
  name?: string;
}

const QUEUE_KEY = 'mediward_sync_queue';
const SEQ_KEY   = 'mediward_sync_seq';
const DLQ_KEY   = 'mediward_sync_dlq';
const MAX_ATTEMPTS = 5;
const MAX_QUEUE_SIZE = 500;

// ─── Dead-letter queue entry ─────────────────────────────────────────────────
export interface DeadLetterOp extends QueuedOp {
  failedAt: string;
  reason: string;
  /** Set aside together with this admission, and retried together with it. */
  setAsideWith?: string;
}

// ─── In-memory cache (authoritative for synchronous reads) ───────────────────
let _cache: QueuedOp[] = [];
let _dlq: DeadLetterOp[] = [];
let _seq = 0;
let _initialized = false;

// ─── Owner (audit DATA-05) ───────────────────────────────────────────────────
// The queue used to belong to nobody: doctor A's unsent changes were sent
// under whoever signed in next on the same phone.
let _owner: QueueOwner | null = null;
// A save that fails just after sign-out (e.g. inactivity logout mid-request)
// is still that user's change, so the last owner is remembered for stamping.
let _lastOwner: QueueOwner | null = null;

const _isMine = (op: QueuedOp): boolean => (op.userId ?? null) === (_owner?.id ?? null);
const _isHeld = (op: QueuedOp): boolean => !!op.held || !!op.heldFor || !!op.asking;

/**
 * Tell the queue who is signed in (null = nobody). Call on every sign-in and
 * sign-out, before any replay.
 *
 * Ops with no owner (queued by a version before owners existed) are adopted
 * by the first user who signs in. That is what the old code did for every op;
 * here it happens once, so no queued change is lost by the upgrade.
 */
export function setQueueOwner(owner: QueueOwner | null): void {
  _owner = owner;
  if (!owner) return;
  _lastOwner = owner;
  if (_cache.some(op => !op.userId)) {
    _persist(_cache.map(op => (op.userId ? op : { ...op, userId: owner.id, userName: owner.name })));
  }
}

/** Unsent changes on this phone that belong to someone other than the signed-in user. */
export function getOtherUsersPending(): { count: number; names: string[] } {
  if (!_owner) return { count: 0, names: [] };
  const others = _cache.filter(op => !_isMine(op));
  const names = [...new Set(others.map(op => op.userName).filter((n): n is string => !!n))];
  return { count: others.length, names };
}

// ─── Async initialisation — call once at app startup ─────────────────────────
/**
 * Loads the queue from @capacitor/preferences (durable on iOS) if available,
 * falling back to localStorage. Call this before the first enqueue/getQueue.
 * Safe to call multiple times — subsequent calls are no-ops.
 */
export async function initSyncQueue(): Promise<void> {
  if (_initialized) return;
  _initialized = true;

  try {
    // Try Capacitor Preferences first (survives iOS memory pressure)
    const { value: qRaw } = await Preferences.get({ key: QUEUE_KEY });
    const { value: sRaw } = await Preferences.get({ key: SEQ_KEY });
    const { value: dRaw } = await Preferences.get({ key: DLQ_KEY });

    if (qRaw) {
      _cache = (JSON.parse(qRaw) as QueuedOp[]).sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
      _seq = sRaw ? parseInt(sRaw, 10) : (_cache[_cache.length - 1]?.seq ?? 0);
      _dlq = dRaw ? (JSON.parse(dRaw) as DeadLetterOp[]) : [];
      // Mirror into localStorage for synchronous read-cache
      _lsSet(QUEUE_KEY, qRaw);
      _lsSet(SEQ_KEY, String(_seq));
      if (dRaw) _lsSet(DLQ_KEY, dRaw);
      return;
    }
  } catch { /* Capacitor not available on web — fall through */ }

  // localStorage fallback (web / Capacitor not present)
  try {
    const qRaw = localStorage.getItem(QUEUE_KEY) || '[]';
    _cache = (JSON.parse(qRaw) as QueuedOp[]).sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
    const sRaw = localStorage.getItem(SEQ_KEY);
    _seq = sRaw ? parseInt(sRaw, 10) : (_cache[_cache.length - 1]?.seq ?? 0);
    const dRaw = localStorage.getItem(DLQ_KEY);
    _dlq = dRaw ? (JSON.parse(dRaw) as DeadLetterOp[]) : [];
  } catch {
    _cache = [];
    _dlq = [];
    _seq = 0;
  }
}

// ─── Internal helpers ─────────────────────────────────────────────────────────
function _lsSet(key: string, value: string): void {
  try { localStorage.setItem(key, value); } catch { /* quota exceeded */ }
}

function _nextSeq(): number {
  _seq += 1;
  _lsSet(SEQ_KEY, String(_seq));
  Preferences.set({ key: SEQ_KEY, value: String(_seq) }).catch(() => {});
  return _seq;
}

function _persist(queue: QueuedOp[]): void {
  _cache = queue;
  const serialized = JSON.stringify(queue);
  _lsSet(QUEUE_KEY, serialized);
  Preferences.set({ key: QUEUE_KEY, value: serialized }).catch(() => {});
  _notify();
}

function _persistDlq(dlq: DeadLetterOp[]): void {
  _dlq = dlq;
  const serialized = JSON.stringify(dlq);
  _lsSet(DLQ_KEY, serialized);
  Preferences.set({ key: DLQ_KEY, value: serialized }).catch(() => {});
  _notify();
}

// ─── Change listeners ────────────────────────────────────────────────────────
// Screens that show "kept on this phone" must learn when the change leaves
// the phone. Without this, Round Mode kept saying "Kept on this phone" after
// the note had been sent in the background (iPhone check, 11 Dec 2026).
const _listeners = new Set<() => void>();

function _notify(): void {
  for (const listener of [..._listeners]) {
    try { listener(); } catch (err) { console.error('[SyncQueue] change listener failed:', err); }
  }
}

/** Call `listener` after every change to the queue or the dead-letter queue. Returns the unsubscribe. */
export function onQueueChange(listener: () => void): () => void {
  _listeners.add(listener);
  return () => { _listeners.delete(listener); };
}

// ─── Public API (synchronous — uses in-memory cache) ─────────────────────────

export function enqueue(type: QueuedOpType, payload: unknown, asking?: QueuedOp['asking']): void {
  _enqueueFor(_owner ?? _lastOwner, type, payload, asking);
}

function _enqueueFor(owner: QueueOwner | null, type: QueuedOpType, payload: unknown, asking?: QueuedOp['asking']): void {
  const queue = [..._cache];
  const ownerId = owner?.id;

  // Deduplication: for upsert_patient, replace existing queued op for same patient
  if (type === 'upsert_patient' && !asking && payload && typeof payload === 'object') {
    const ipNo = (payload as Record<string, unknown>).ipNo as string | undefined;
    if (ipNo) {
      const idx = queue.findIndex(
        // Only replace this user's own queued save — never another user's.
        op => op.type === 'upsert_patient' && op.userId === ownerId && !_isHeld(op) &&
              (op.payload as Record<string, unknown>)?.ipNo === ipNo,
      );
      if (idx !== -1) {
        queue[idx] = { ...queue[idx], payload, attempts: 0, nextRetryAt: undefined, edited: true };
        _persist(queue);
        return;
      }
    }
  }

  // Deduplication: for insert_lab, only the very same entry (same id). Two
  // results of one test on one day are two results: matching on test and day
  // here made a second Hb overwrite the first (audit F8).
  if (type === 'insert_lab') {
    const idOf = (p: unknown) => (p as { result?: { id?: string } } | undefined)?.result?.id;
    const id = idOf(payload);
    const idx = id ? queue.findIndex(op => op.type === 'insert_lab' && op.userId === ownerId && idOf(op.payload) === id) : -1;
    if (idx !== -1) {
      queue[idx] = { ...queue[idx], payload, attempts: 0, nextRetryAt: undefined };
      _persist(queue);
      return;
    }
  }

  // Size cap: if at limit, move oldest non-upsert_patient op to DLQ to make room
  if (queue.length >= MAX_QUEUE_SIZE) {
    // Sort non-critical ops by queuedAt to evict the oldest one first
    const sorted = [...queue].sort((a, b) => new Date(a.queuedAt).getTime() - new Date(b.queuedAt).getTime());
    const oldest = sorted.find(op => op.type !== 'upsert_patient' && !_isHeld(op)) ?? queue[0];
    const evictIdx = queue.findIndex(op => op.id === oldest.id);
    const target = oldest;
    _persistDlq([..._dlq, { ...target, failedAt: new Date().toISOString(), reason: 'queue_full' }]);
    queue.splice(evictIdx !== -1 ? evictIdx : 0, 1);
  }

  queue.push({
    id:       crypto.randomUUID(),
    seq:      _nextSeq(),
    type,
    payload,
    queuedAt: new Date().toISOString(),
    attempts: 0,
    ...(asking ? { asking } : {}),
    ...(owner ? { userId: owner.id, userName: owner.name } : {}),
  });
  _persist(queue);
}

/** The signed-in user's ops, sorted by seq, filtered to those due for retry. */
export function getRetryableQueue(): QueuedOp[] {
  const now = Date.now();
  return getQueue()
    .filter(op => !op.nextRetryAt || new Date(op.nextRetryAt).getTime() <= now);
}

/** The signed-in user's ops, including those still waiting for a retry, but not the held ones. */
export function getQueue(): QueuedOp[] {
  return _cache.filter(op => _isMine(op) && !_isHeld(op)).sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
}

/** The signed-in user's held ops: new patients whose number is used, and what was recorded for them. */
export function getHeldOps(): QueuedOp[] {
  return _cache.filter(op => _isMine(op) && (!!op.held || !!op.heldFor));
}

/** The signed-in user's edits that wait for a choice. */
export function getAskingOps(): QueuedOp[] {
  return _cache.filter(op => _isMine(op) && !!op.asking);
}

/** Change the stored queue in one step. For heldAdmissions.ts; screens use the functions here. */
export function rewriteQueue(change: (ops: QueuedOp[]) => QueuedOp[]): void {
  _persist(change([..._cache]));
}

/** Is this patient's admission still waiting on this phone? Then the server does not know them yet. */
export function isAdmissionWaiting(ipNo: string): boolean {
  return getQueue().some(op => isAdmissionOp(op) && opPatientNumber(op) === ipNo);
}

/**
 * Call before writing anything under a patient's number. While the admission
 * is still on this phone that number may be another patient's, so nothing may
 * be written under it (audit DATA-203). Callers queue the change or show this.
 */
export function assertAdmitted(ipNo: string): void {
  if (isAdmissionWaiting(ipNo)) {
    throw new Error('This patient\'s admission has not been sent yet. Try again when the connection is back.');
  }
}

export function dequeue(id: string): void {
  _persist(_cache.filter(op => op.id !== id));
}

/** What a change is about, in words a doctor can act on: the patient, or "patient: Hb 4 on 2026-12-23". */
export function describeOp(op: Pick<QueuedOp, 'type' | 'payload'>): string | undefined {
  if (op.type === 'upsert_patient') {
    const p = op.payload as Record<string, unknown> | undefined;
    return (p?.name as string) ?? (p?.ipNo as string);
  }
  if (op.type === 'insert_lab') {
    const p = op.payload as {
      patientId?: string; patientName?: string;
      result?: { type?: string; value?: number; date?: string; sampleTime?: string };
    } | undefined;
    if (!p?.result?.type) return undefined;
    const { type, value, date, sampleTime } = p.result;
    return `${p.patientName ?? `IP ${p.patientId}`}: ${type} ${value} on ${[date, sampleTime].filter(Boolean).join(' ')}`;
  }
  return undefined;
}

/**
 * Move one op to the dead-letter queue. A new patient takes along everything
 * recorded for them: sent alone, it would be refused, or land on whoever
 * really has the number.
 */
function _setAside(op: QueuedOp, reason: string): void {
  const failedAt = new Date().toISOString();
  const along = isAdmissionOp(op) ? changesFor(op, _cache.filter(o => !_isHeld(o))) : [];
  _persistDlq([
    ..._dlq, { ...op, failedAt, reason },
    ...along.map(o => ({ ...o, failedAt, reason: 'the patient was not admitted', setAsideWith: op.id })),
  ]);
  const gone = new Set([op.id, ...along.map(o => o.id)]);
  _persist(_cache.filter(o => !gone.has(o.id)));
}

export function incrementAttempts(id: string, error?: unknown): { dropped: boolean; opType?: QueuedOpType; label?: string } {
  const q = [..._cache];
  const op = q.find(o => o.id === id);
  if (!op) return { dropped: false };

  const newAttempts = op.attempts + 1;

  if (newAttempts > MAX_ATTEMPTS) {
    const label = describeOp(op);
    // Move to dead-letter queue instead of silently dropping
    const errMsg = error instanceof Error ? error.message : (error ? String(error) : '');
    const reason = errMsg ? `max_attempts_exceeded: ${errMsg}` : `max_attempts_exceeded (${MAX_ATTEMPTS})`;
    _setAside(op, reason);
    return { dropped: true, opType: op.type, label };
  }

  const backoffMs = Math.pow(2, newAttempts) * 1000;
  const nextRetryAt = new Date(Date.now() + backoffMs).toISOString();

  _persist(q.map(o =>
    o.id === id ? { ...o, attempts: newAttempts, nextRetryAt } : o
  ));
  return { dropped: false };
}

/**
 * Move one op to the dead-letter queue now, without using up its retries.
 * For refusals that can never succeed on a retry (e.g. the user's role).
 */
export function moveToDeadLetter(id: string, reason: string): { opType: QueuedOpType; label?: string } | null {
  const op = _cache.find(o => o.id === id);
  if (!op) return null;
  const label = describeOp(op);
  _setAside(op, reason);
  return { opType: op.type, label };
}

/** How many unsent changes the signed-in user has (held ones have their own notice). */
export function getQueueSize(): number {
  return getQueue().length;
}

// ─── Dead-letter queue API ────────────────────────────────────────────────────

/** Returns all ops that permanently failed (max retries exceeded or queue full). */
export function getDeadLetterQueue(): DeadLetterOp[] {
  return [..._dlq];
}

/** Clears the dead-letter queue (admin "acknowledge & clear" action). */
export function clearDeadLetterQueue(): void {
  _persistDlq([]);
}

/** Remove a single entry from the dead-letter queue by id. */
export function removeFromDeadLetterQueue(id: string): void {
  _persistDlq(_dlq.filter(o => o.id !== id));
}

/** Clears all pending ops from the main queue — every user's (admin tool). */
export function clearMainQueue(): void {
  _persist([]);
}

/** Removes one user's changes from this phone: a removed staff member's, which the server would refuse. */
export function forgetChangesOf(userId: string): void {
  _persist(_cache.filter(op => op.userId !== userId));
  _persistDlq(_dlq.filter(op => op.userId !== userId));
}

/** Returns the number of ops on this phone — every user's (admin tool). */
export function getMainQueueSize(): number {
  return _cache.length;
}

/**
 * Retry a DLQ op by re-enqueuing it and removing it from the DLQ. An
 * admission and what was set aside with it always go back together.
 */
export function retryDeadLetterOp(id: string): void {
  const op = _dlq.find(o => o.id === id);
  if (!op) return;
  const admission = op.setAsideWith ? _dlq.find(o => o.id === op.setAsideWith) : op;
  const group = admission
    ? [admission, ..._dlq.filter(o => o.setAsideWith === admission.id)]
    : [op];
  const ids = new Set(group.map(o => o.id));
  _persistDlq(_dlq.filter(o => !ids.has(o.id)));
  // Keep the original owner: an admin pressing Retry must not become the author.
  for (const o of group) {
    // A newer save of the same patient may be waiting: add it to this older one, never lose it.
    const newer = o.type === 'upsert_patient' && _cache.find(w =>
      w.type === 'upsert_patient' && w.userId === o.userId && !_isHeld(w) && opPatientNumber(w) === opPatientNumber(o));
    const payload = newer ? combineSaves(o.payload as QueuedPatientSave, newer.payload as QueuedPatientSave) : o.payload;
    _enqueueFor(o.userId ? { id: o.userId, name: o.userName } : (_owner ?? _lastOwner), o.type, payload);
  }
}
