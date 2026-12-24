/**
 * queuedAdmission.ts — which waiting changes belong to which patient (audit
 * F2 / DATA-203). Pure functions over the offline queue; no storage here.
 *
 * Everything recorded for a new patient who is not on the server yet carries
 * only the IP number. If that number turns out to be someone else's, sending
 * those changes would put them in the wrong patient's record. So they must be
 * recognised, wait for their admission, and move with it to the right number.
 */
import type { QueuedOp } from './syncQueue';

type Op = Pick<QueuedOp, 'type' | 'payload'>;
type Payload = Record<string, unknown>;

/** Where each kind of change keeps the patient's number. */
const NUMBER_FIELD: Partial<Record<QueuedOp['type'], string>> = {
  upsert_patient: 'ipNo',
  insert_lab: 'patientId',
  insert_imaging: 'patientId',
  upsert_round: 'patient_ip_no',
  insert_vital: 'patient_ip_no',
  insert_nursing_note: 'patient_ip_no',
  record_med_administration: 'patient_ip_no',
};

export function opPatientNumber(op: Op): string | undefined {
  const field = NUMBER_FIELD[op.type];
  return field ? (op.payload as Payload | null)?.[field] as string | undefined : undefined;
}

export function withPatientNumber<T extends Op>(op: T, ipNo: string): T {
  const field = NUMBER_FIELD[op.type];
  return field ? { ...op, payload: { ...(op.payload as Payload), [field]: ipNo } } : op;
}

/** A patient the server has never confirmed: there is no version to save against. */
export function isAdmissionOp(op: Op): boolean {
  const p = op.payload as Payload | null;
  return op.type === 'upsert_patient' && !!p && p.version == null && !p.updatedAt;
}

const imageId = (op: Op) => ((op.payload as Payload | null)?.inv as { id?: string } | undefined)?.id;

/** The other changes among `ops` that were recorded for the patient of `admission`. */
export function changesFor(admission: QueuedOp, ops: readonly QueuedOp[]): QueuedOp[] {
  const ipNo = opPatientNumber(admission);
  const mine = ops.filter(op => op.id !== admission.id && op.userId === admission.userId);
  const direct = mine.filter(op => opPatientNumber(op) === ipNo);
  // Removing an image carries only the image's own id.
  const images = new Set(direct.filter(op => op.type === 'insert_imaging').map(imageId));
  return mine.filter(op => direct.includes(op) || (op.type === 'delete_imaging' && images.has(op.payload as string)));
}
