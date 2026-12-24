/**
 * patientSaveQueue.ts
 * Puts a patient save into the offline queue. The queue keeps ONE save per
 * patient: a new one is added to the waiting one (see combineSaves).
 */
import type { Patient } from '../types';
import type { PatientEdit } from '../src/features/patient/saving/patientEdit';
import { combineSaves, type QueuedPatientSave } from '../src/features/patient/saving/queuedSave';
import { enqueue, getQueue, rewriteQueue, type QueuedOp } from './syncQueue';

/** The save waiting for this patient, if any. */
export function waitingSave(ipNo: string): QueuedOp | undefined {
  return getQueue().find(op => op.type === 'upsert_patient' && (op.payload as Patient | undefined)?.ipNo === ipNo);
}

/** Leave out `edit` only for a patient the server does not have yet: that one is sent whole. */
export function queuePatientSave(patient: Patient, edit?: PatientEdit, checkFirst?: boolean): void {
  const save: QueuedPatientSave = { ...patient, ...(edit ? { edit } : {}), ...(checkFirst ? { checkFirst } : {}) };
  const waiting = waitingSave(patient.ipNo);
  enqueue('upsert_patient', waiting ? combineSaves(waiting.payload as QueuedPatientSave, save) : save);
}

/** Part of a waiting save has arrived: keep only the rest. */
export function keepOnly(id: string, edit: PatientEdit): void {
  rewriteQueue(ops => ops.map(op =>
    op.id === id ? { ...op, payload: { ...(op.payload as QueuedPatientSave), edit, checkFirst: true } } : op));
}

/** Splits a queued save back into the patient and what is to be sent. */
export function readQueuedPatientSave(payload: unknown): {
  patient: Patient; edit?: PatientEdit; onlyColumns?: readonly string[]; checkFirst: boolean;
} {
  const { edit, onlyColumns, checkFirst, ...patient } = payload as QueuedPatientSave;
  return { patient: patient as Patient, edit, onlyColumns, checkFirst: !!checkFirst };
}
