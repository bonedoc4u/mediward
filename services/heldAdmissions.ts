/**
 * heldAdmissions.ts — new patients recorded without signal whose IP number
 * turned out to be someone else's (audit F2 / DATA-203).
 *
 * The replay used to take "number already used" as "already saved" and
 * deleted the admission; labs and notes recorded for that patient were then
 * sent to whoever has the number. Now both stay on the phone, together, until
 * the user gives the right number or says it is the same patient.
 */
import type { Patient } from '../types';
import type { NumberHolder } from '../src/features/admission/admission';
import { clearDraftIfSent, moveDrafts } from '../src/features/rounds/roundNotes';
import { getHeldOps, getQueue, rewriteQueue, type QueuedOp } from './syncQueue';
import { changesFor, isAdmissionOp, opPatientNumber, withPatientNumber } from './queuedAdmission';

/** Thrown by the replay when a queued new patient's IP number belongs to someone else. */
export class NumberTakenError extends Error {
  constructor(readonly holder?: NumberHolder) {
    super('NUMBER_TAKEN: the IP number belongs to another patient');
  }
}

export interface HeldAdmission {
  id: string;
  patient: Patient;
  /** Who has the number, if this user may see it. */
  holder?: NumberHolder;
  /** Labs, notes, … recorded for this patient and waiting with them. */
  waiting: number;
}

/** Drafts of a held patient are kept under this instead of the disputed number. */
const draftOwner = (id: string) => `held-${id}`;

export function getHeldAdmissions(): HeldAdmission[] {
  const ops = getHeldOps();
  return ops.filter(op => op.held).map(op => ({
    id: op.id,
    patient: op.payload as Patient,
    holder: op.held?.holder,
    waiting: ops.filter(o => o.heldFor === op.id).length,
  }));
}

/** Hold a new patient and everything recorded for them. Returns who, or null if it left the queue meanwhile. */
export function holdAdmission(id: string, holder?: NumberHolder): { ipNo: string; name: string } | null {
  const queue = getQueue();
  const admission = queue.find(op => op.id === id && isAdmissionOp(op));
  if (!admission) return null;
  const { ipNo, name } = admission.payload as Patient;
  const along = changesFor(admission, queue);
  // The number belongs to someone else's record from here on, so no draft
  // written for this patient may show up there.
  for (const op of along) {
    const row = op.payload as { date?: string; round_note?: string };
    if (op.type === 'upsert_round' && row.date && row.round_note !== undefined) clearDraftIfSent(row.date, ipNo, row.round_note);
  }
  moveDrafts(ipNo, draftOwner(id));
  const ids = new Set(along.map(op => op.id));
  rewriteQueue(ops => ops.map(op =>
    op.id === id ? { ...op, held: { holder } } : ids.has(op.id) ? { ...op, heldFor: id } : op));
  return { ipNo, name };
}

const free = (op: QueuedOp): QueuedOp => ({ ...op, held: undefined, heldFor: undefined, attempts: 0, nextRetryAt: undefined });

/** Give a held patient, and everything recorded for them, another number. The next replay sends them. */
export function renumberHeldAdmission(id: string, ipNo: string): Patient | null {
  const admission = getHeldOps().find(op => op.id === id && op.held);
  if (!admission) return null;
  rewriteQueue(ops => ops.map(op =>
    op.id === id || op.heldFor === id ? withPatientNumber(free(op), ipNo) : op));
  moveDrafts(draftOwner(id), ipNo);
  return { ...(admission.payload as Patient), ipNo };
}

/**
 * The user confirmed that the held patient IS the one who has the number (two
 * people admitted the same patient). The second admission is dropped; what was
 * recorded goes to the existing record.
 */
export function mergeHeldAdmission(id: string): void {
  const admission = getHeldOps().find(op => op.id === id && op.held);
  if (!admission) return;
  const ipNo = opPatientNumber(admission);
  rewriteQueue(ops => ops.filter(op => op.id !== id).map(op => (op.heldFor === id ? free(op) : op)));
  if (ipNo) moveDrafts(draftOwner(id), ipNo);
}
