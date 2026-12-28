/**
 * syncReplay.ts
 * Replays the offline write-ahead queue (see syncQueue.ts) when the network returns.
 *
 * The one rule this file exists to enforce: a queued change leaves the phone
 * ONLY after the server has confirmed it.
 *
 * Why this needs saying: supabase-js does not throw when a request fails. It
 * resolves with `{ error }` — for a refused write (RLS, expired sign-in, bad
 * data) and also for a request that never reached the server (status 0,
 * "TypeError: Failed to fetch"). Code that only `await`s the call therefore
 * sees every failure as success. The replay loop used to do exactly that for
 * round notes, vitals, nursing notes and medication records, then deleted its
 * only copy and showed "All offline changes synced".
 */

import { supabase } from '../lib/supabase';
import {
  QueuedOp, QueuedOpType, getQueue, getRetryableQueue, dequeue, incrementAttempts, moveToDeadLetter,
} from './syncQueue';
import { changesFor, isAdmissionOp } from './queuedAdmission';
import { holdAdmission, NumberTakenError } from './heldAdmissions';
import { saveRoundChecked, toColumns, type RoundRowWrite } from './roundsService';
import { clearDraftIfSent, combineNotes } from '../src/features/rounds/roundNotes';
import { isPatientGoneError } from '../utils/saveConflict';
import { isHospitalPaused } from '../src/features/auth/staffStatus';
import { ClashError, turnIntoQuestion } from '../src/features/patient/clash/clashStore';

/** Returns true when the error indicates an expired/invalid JWT session. */
export function isAuthError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  return msg.includes('jwt') || msg.includes('expired') || msg.includes('unauthorized') || msg.includes('pgrst301');
}

/**
 * Returns true when the request never reached the server (no connection,
 * captive portal, DNS failure). The wording differs per browser engine:
 * Chrome/Android WebView "Failed to fetch", Safari/iOS "Load failed",
 * Firefox "NetworkError when attempting to fetch resource".
 */
export function isNetworkError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  return msg.includes('failed to fetch')
    || msg.includes('load failed')
    || msg.includes('networkerror')
    || msg.includes('network request failed');
}

/**
 * Returns true when the database refused the write because of the user's
 * ROLE. The role rules in the database raise an error that starts with
 * ROLE_FORBIDDEN; sending the same change again cannot succeed.
 *
 * A plain "row-level security" refusal is deliberately NOT counted: that one
 * also happens for a stale session (no hospital resolved), which a new
 * sign-in cures. Those keep the normal retry path.
 */
export function isRoleRefusal(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String((err as { message?: unknown } | null)?.message ?? err);
  return msg.toLowerCase().includes('role_forbidden');
}

/** Queue op types that are a single insert/upsert into one table. */
const SIMPLE_OP_TYPES = [
  'upsert_round', 'insert_vital', 'insert_nursing_note', 'record_med_administration',
] as const;
export type SimpleOpType = typeof SIMPLE_OP_TYPES[number];

export function isSimpleOp(type: QueuedOpType): type is SimpleOpType {
  return (SIMPLE_OP_TYPES as readonly string[]).includes(type);
}

/**
 * Send one queued round.
 *
 * Orders only (no round_note): a plain upsert of the columns, as before.
 *
 * With a note: through the same checked save as a live save. If a colleague
 * changed the note while this one waited on the phone, BOTH are kept — theirs
 * first, then ours — because nobody is looking at the screen during a replay
 * and neither text may be dropped. The combined text is saved against their
 * version, so a third writer in between is still detected (then this throws
 * and the change stays queued).
 */
async function replayRound(row: RoundRowWrite): Promise<void> {
  if (row.round_note === undefined) {
    const { error } = await supabase.from('rounds').upsert(toColumns(row), { onConflict: 'patient_ip_no,date' });
    if (error) throw new Error(`upsert_round: ${error.message}`);
    return;
  }

  const round = { date: row.date, note: row.note, todos: row.todos, roundNote: row.round_note };
  const hospitalId = row.hospital_id ?? undefined;

  const first = await saveRoundChecked(row.patient_ip_no, hospitalId, round, row.base_note_at ?? null);
  if (first.status === 'saved') {
    clearDraftIfSent(row.date, row.patient_ip_no, row.round_note);
    return;
  }

  const both = { ...round, roundNote: combineNotes(first.server.roundNote, row.round_note) };
  const second = await saveRoundChecked(row.patient_ip_no, hospitalId, both, first.server.roundNoteAt ?? null);
  if (second.status === 'conflict') {
    throw new Error('upsert_round: the note changed again while merging — will retry');
  }
  // Our text is on the server (inside the combined note): the phone's copy can go.
  clearDraftIfSent(row.date, row.patient_ip_no, row.round_note);
}

/**
 * Send one queued round note / vital / nursing note / medication record.
 * Resolves only when the server accepted the write; throws otherwise, so the
 * caller keeps the change in the queue.
 */
export async function replaySimpleOp(op: QueuedOp): Promise<void> {
  const payload = op.payload as Record<string, unknown>;
  let error: { message: string } | null;

  switch (op.type) {
    case 'upsert_round':
      await replayRound(payload as unknown as RoundRowWrite);
      return;
    case 'insert_vital':
      ({ error } = await supabase.from('patient_vitals').insert(payload));
      break;
    case 'insert_nursing_note':
      ({ error } = await supabase.from('nursing_notes').insert(payload));
      break;
    case 'record_med_administration':
      ({ error } = await supabase.from('med_administrations').insert(payload));
      break;
    default:
      throw new Error(`replaySimpleOp: unsupported op type "${op.type}"`);
  }

  if (error) throw new Error(`${op.type}: ${error.message}`);
}

export interface DrainResult {
  /** Changes the server confirmed; these were removed from the queue. */
  synced: number;
  /**
   * Why the drain stopped before the end of the queue, if it did:
   *  - 'auth'    — sign-in expired; nothing more can succeed until the user signs in again.
   *  - 'network' — a request never reached the server; the rest would fail the same way.
   *  - 'paused'  — the hospital's access is paused; everything waits until it is active again.
   */
  stoppedBy: 'auth' | 'network' | 'paused' | null;
  /**
   * Changes now in the dead-letter queue: refused more than MAX_ATTEMPTS
   * times, refused once because of the user's role (`reason: 'role'`), or
   * written for a patient that no longer exists (`reason: 'gone'`).
   */
  dropped: Array<{ opType?: QueuedOpType; label?: string; reason?: 'role' | 'gone' }>;
  /** New patients whose IP number is someone else's: held with everything recorded for them. */
  held: Array<{ ipNo: string; name: string }>;
  /** Edits of something a colleague changed too: kept until the user chooses. */
  asked: number;
}

/** Changes for a new patient wait until that patient is on the server. */
function mustWait(op: QueuedOp, queue: readonly QueuedOp[]): boolean {
  return queue.some(a => isAdmissionOp(a) && changesFor(a, queue).some(o => o.id === op.id));
}

/**
 * Replay every due change in order. `execute` must throw unless the server
 * confirmed the change.
 *
 *  - confirmed            → removed from the queue
 *  - sign-in expired      → kept, drain stops (retrying cannot help)
 *  - network unreachable  → kept WITHOUT using up a retry attempt, drain stops.
 *                           A dead connection says nothing about the change
 *                           itself, so it must never push it towards the
 *                           dead-letter queue.
 *  - hospital paused      → kept WITHOUT using up a retry, drain stops. Asked
 *                           first: a paused hospital's deletes "succeed"
 *                           without deleting, and its saves look like a
 *                           wrong role or a missing patient.
 *  - refused for the role → straight to the dead-letter queue. The answer
 *                           will be the same every time, so no retries.
 *  - patient no longer    → straight to the dead-letter queue too: it was
 *    exists                 removed or erased (11 Dec 2026), so no retries.
 *  - IP number is someone  → held on the phone, with everything recorded for
 *    else's                 that patient, until the user gives the right number.
 *  - both people changed → becomes a question to the user, who sees both
 *    the same thing         values. Kept on the phone until answered.
 *  - refused by server    → kept with backoff; after MAX_ATTEMPTS it moves to
 *                           the dead-letter queue (still on the phone, shown
 *                           in Settings → Advanced) and is reported in `dropped`.
 *
 * Only one replay runs at a time (see `drainQueue` below).
 */
async function runDrain(execute: (op: QueuedOp) => Promise<void>): Promise<DrainResult> {
  const result: DrainResult = { synced: 0, stoppedBy: null, dropped: [], held: [], asked: 0 };

  const due = getRetryableQueue();
  if (due.length > 0 && await isHospitalPaused()) return { ...result, stoppedBy: 'paused' };

  for (const op of due) {
    // Held, or set aside with its admission, since this list was made.
    const queue = getQueue();
    if (!queue.some(o => o.id === op.id) || mustWait(op, queue)) continue;
    try {
      await execute(op);
      dequeue(op.id);
      result.synced += 1;
    } catch (err) {
      if (err instanceof ClashError) {
        turnIntoQuestion(op.id, err.found);
        result.asked += 1;
        continue;
      }
      console.error(`[SyncQueue] op ${op.type} failed:`, err);
      if (isAuthError(err)) {
        result.stoppedBy = 'auth';
        break;
      }
      if (isNetworkError(err)) {
        result.stoppedBy = 'network';
        break;
      }
      if (await isHospitalPaused()) { // paused since the drain began
        result.stoppedBy = 'paused';
        break;
      }
      if (err instanceof NumberTakenError) {
        const held = holdAdmission(op.id, err.holder);
        if (held) result.held.push(held);
        continue;
      }
      if (isRoleRefusal(err)) {
        const moved = moveToDeadLetter(op.id, 'role_forbidden: the signed-in role may not make this change');
        if (moved) result.dropped.push({ ...moved, reason: 'role' });
        continue;
      }
      if (isPatientGoneError(err)) {
        const moved = moveToDeadLetter(op.id, 'patient_gone: the patient is no longer in MediWard');
        if (moved) result.dropped.push({ ...moved, reason: 'gone' });
        continue;
      }
      const { dropped, opType, label } = incrementAttempts(op.id, err);
      if (dropped) result.dropped.push({ opType, label });
    }
  }

  return result;
}

type Execute = (op: QueuedOp) => Promise<void>;

/** The replay now sending, if any. */
let running: Promise<DrainResult> | null = null;
/** The one replay waiting to start when `running` ends, if any. */
let followUp: Promise<DrainResult> | null = null;
/** The `execute` the follow-up uses: the most recent caller's. */
let followUpExecute: Execute | null = null;

/**
 * Replay the queue — but never two replays at once (11 Dec 2026).
 *
 * Several things ask for a replay: app start, sign-in completing, the
 * `online` event, returning to the app. Two replays running side by side read
 * the same queue and sent the same change twice, so a vital, lab, imaging
 * result, nursing note or medication record could be saved twice.
 *
 * A replay asked for while one is running is not dropped: it runs ONCE, right
 * after the current one ends, and picks up anything queued in the meantime.
 * Every caller in that window shares that one follow-up run and its result.
 */
export function drainQueue(execute: Execute): Promise<DrainResult> {
  if (!running) {
    running = runDrain(execute).finally(() => { running = null; });
    return running;
  }
  followUpExecute = execute;
  if (!followUp) {
    followUp = running
      .catch(() => { /* the earlier caller sees its own failure */ })
      .then(() => {
        const next = followUpExecute as Execute;
        followUp = null;
        followUpExecute = null;
        return drainQueue(next);
      });
  }
  return followUp;
}
