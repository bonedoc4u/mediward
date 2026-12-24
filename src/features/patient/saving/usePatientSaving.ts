/**
 * usePatientSaving — every change to a stored patient record goes through here
 * (moved out of PatientContext for audit F3). It shows the change at once,
 * sends only what was changed, one save at a time per patient, and keeps it
 * on the phone when the server cannot be reached.
 */
import { useCallback, useRef, useState, type RefObject } from 'react';
import type { AuthUser, Patient } from '../../../../types';
import { describePatientChange, fetchPatientById } from '../../../../services/patientService';
import { keepOnly, queuePatientSave, readQueuedPatientSave, waitingSave } from '../../../../services/patientSaveQueue';
import { dequeue, isAdmissionWaiting, type QueuedOp } from '../../../../services/syncQueue';
import { isAuthError, isRoleRefusal } from '../../../../services/syncReplay';
import { logAuditEvent } from '../../../../services/auditLog';
import { enrichPatientData } from '../../../../utils/calculations';
import { hapticSuccess } from '../../../../utils/capacitorInit';
import { applyPatientUpdate, removePatientsFromList } from '../../../../utils/patientRealtime';
import { canChangePatient, PERMISSION_DENIED_MESSAGE } from '../../../../utils/permissions';
import { sanitizeInput } from '../../../../utils/sanitize';
import { patientGoneError, patientGoneMessage, saveUnreachableMessage } from '../../../../utils/saveConflict';
import { toast } from '../../../../utils/toast';
import { inOrder } from './inOrder';
import { keepMine } from './mergeEdit';
import { changedColumns, markSent, unknownEdit, type PatientEdit } from './patientEdit';
import { rowOf, sendPatientEdit, type SendOutcome } from './sendPatientEdit';
import { same } from './same';
import { buildEdit, settleEdit, showEdit } from './shownEdit';

export interface UpdateOptions {
  /** Skip the "<name> updated" toast. Failures are always shown. */
  quiet?: boolean;
  /**
   * The record as it was when this person started: forms must pass the copy
   * they were opened with. Without it a colleague's change that arrived while
   * the form was open would look like something this person undid.
   */
  startedFrom?: Patient;
}

export interface ConcurrentEditConflict {
  localPatient: Patient;
  remotePatient: Patient;
}
interface OpenConflict extends ConcurrentEditConflict { edit: PatientEdit; clashes: string[] }

interface Deps {
  user: AuthUser | null;
  userRef: RefObject<AuthUser | null>;
  patientsRef: RefObject<Patient[]>;
  /** Changes the list on screen and the copy on the phone. Null = nothing to change. */
  changeList: (change: (prev: Patient[]) => Patient[] | null) => void;
  refuse: () => void;
  refreshList: () => void;
  /** Sends what is waiting on this phone. */
  sendWaiting: () => void;
  onSessionExpired: () => void;
}

const isDischarge = (p: Patient) => p.patientStatus === 'Discharged';

export function usePatientSaving({
  user, userRef, patientsRef, changeList, refuse, refreshList, sendWaiting, onSessionExpired,
}: Deps) {
  const [conflict, setConflict] = useState<OpenConflict | null>(null);
  // Our own saves, per patient: `from` → `to` with nobody else's in between. An
  // edit made while the one before it was on its way still names the old version.
  const ownVersions = useRef(new Map<string, { from: number; to: number }>());

  const changeOne = useCallback((ipNo: string, change: (p: Patient) => Patient) => {
    changeList(prev => prev.map(p => (p.ipNo === ipNo ? change(p) : p)));
  }, [changeList]);

  const settle = useCallback((ipNo: string, edit: PatientEdit, sent: Patient, result: SendOutcome & { kind: 'saved' }) => {
    const { version, record } = result;
    if (version == null) return;
    const own = ownVersions.current.get(ipNo);
    const continues = !record && own && own.to === sent.version;
    ownVersions.current.set(ipNo, { from: continues ? own.from : record ? version : sent.version ?? version, to: version });
    // Every save moves the version. A list that keeps the old one makes the
    // next save look like a colleague's change.
    changeList(prev => {
      const listed = prev.find(p => p.ipNo === ipNo);
      if (!listed || (listed.version != null && listed.version >= version)) return null;
      if (record) return applyPatientUpdate(prev, record);
      return prev.map(p => (p.ipNo === ipNo ? { ...settleEdit(p, edit), version } : p));
    });
  }, [changeList]);

  const send = useCallback(async (
    patient: Patient, edit: PatientEdit, direct: boolean, directColumns?: readonly string[] | null,
  ): Promise<SendOutcome> => {
    const own = ownVersions.current.get(patient.ipNo);
    const v = patient.version;
    const current = own && v != null && v >= own.from && v < own.to ? { ...patient, version: own.to } : patient;
    const outcome = await sendPatientEdit({
      patient: current, edit, direct, directColumns, hospitalId: userRef.current?.hospitalId,
    });
    if (outcome.kind === 'saved') settle(patient.ipNo, edit, current, outcome);
    return outcome;
  }, [settle, userRef]);

  /** The database refused a save because of the role: say so and show what the server really holds. */
  const revertAfterRefusal = useCallback((ipNo: string) => {
    toast.error(PERMISSION_DENIED_MESSAGE);
    fetchPatientById(ipNo, userRef.current?.hospitalId)
      .then(remote => changeList(prev =>
        (remote ? prev.map(p => (p.ipNo === ipNo ? remote : p)) : prev.filter(p => p.ipNo !== ipNo))))
      .catch(() => { /* offline: the next refresh corrects the list */ });
  }, [changeList, userRef]);

  const sendNow = useCallback(async (patient: Patient, edit: PatientEdit, direct: boolean, quiet?: boolean) => {
    const keep = (message: string, kept = edit) => { queuePatientSave(patient, kept, !direct); toast.warning(message); };
    // An earlier change of this patient is still here: they go together.
    if (waitingSave(patient.ipNo)) {
      keep('Saved locally — will sync when online.');
      sendWaiting();
      return;
    }
    try {
      const outcome = await send(patient, edit, direct);
      if (outcome.kind === 'saved') {
        if (!quiet) toast.success(`${patient.name} updated`);
        if (isDischarge(patient)) hapticSuccess();
      } else if (outcome.kind === 'gone') {
        changeList(prev => removePatientsFromList(prev, [patient.ipNo]));
        toast.error(patientGoneMessage(patient.name));
        refreshList();
      } else if (outcome.kind === 'unreachable') {
        // The replay reads the record again, so it cannot overwrite anyone.
        keep(saveUnreachableMessage(patient.name), markSent(edit));
      } else {
        setConflict({
          localPatient: showEdit(outcome.remote, outcome.rest), remotePatient: outcome.remote,
          edit: outcome.rest, clashes: outcome.clashes,
        });
      }
    } catch (err) {
      console.error('[Patients] updatePatient failed:', err);
      if (isRoleRefusal(err)) {
        revertAfterRefusal(patient.ipNo); // not kept: the answer would be the same every time
      } else if (isAuthError(err)) {
        onSessionExpired();
        queuePatientSave(patient, edit, !direct);
        toast.error('Session expired — log in again. Your edit is saved locally and will sync after login.');
      } else {
        // It may have arrived, with only the answer lost.
        keep('Saved locally — will sync when online.', markSent(edit));
      }
    }
  }, [send, sendWaiting, changeList, refreshList, revertAfterRefusal, onSessionExpired]);

  const updatePatient = useCallback((updated: Patient, opts?: UpdateOptions) => {
    const { ipNo } = updated;
    const listed = patientsRef.current.find(p => p.ipNo === ipNo);
    const started = opts?.startedFrom ?? listed;
    // Only what was typed now is cleaned: cleaning must not look like a change.
    const clean = (key: 'name' | 'diagnosis' | 'procedure') => {
      const text = updated[key];
      return !text || text === started?.[key] ? text : sanitizeInput(text);
    };
    const after = { ...updated, name: clean('name') ?? '', diagnosis: clean('diagnosis') ?? '', procedure: clean('procedure') || undefined };
    // Not on the list: nothing to compare with, so all of it counts as changed.
    const edit = started ? buildEdit(started, after, listed ?? started) : unknownEdit(rowOf(after));
    const [shown] = enrichPatientData([listed ? showEdit(listed, edit) : after]);
    if (!canChangePatient(userRef.current, describePatientChange(listed, shown))) { refuse(); return; }

    if (listed && changedColumns(edit).length === 0) {
      if (!opts?.quiet) toast.success(`${shown.name} updated`);
      return;
    }
    changeOne(ipNo, p => showEdit(p, edit));
    if (isAdmissionWaiting(ipNo)) {
      // Not on the server yet: the change joins the waiting admission.
      queuePatientSave(shown);
      if (!opts?.quiet) toast.warning('Saved locally — will sync when online.');
      return;
    }
    // A form opened before a colleague's change arrived: `from` is older than the version on the list.
    const direct = !listed || started === listed
      || Object.keys(edit).every(c => same(rowOf(listed)[c], edit[c].from));
    void inOrder(ipNo, () => sendNow(shown, edit, direct, opts?.quiet));
    if (user) {
      logAuditEvent(user.id, user.name, 'UPDATE', 'patient', ipNo, `Updated: ${shown.name} (Bed ${shown.bed})`);
    }
  }, [user, userRef, patientsRef, changeOne, refuse, sendNow]);

  /** Sends one waiting save. Throws unless the server confirmed it (see drainQueue). */
  const replayPatientSave = useCallback((op: QueuedOp): Promise<void> => {
    const { ipNo } = readQueuedPatientSave(op.payload).patient;
    return inOrder(ipNo, async () => {
      // Read again here: a change made meanwhile was added to it.
      const waiting = waitingSave(ipNo);
      if (!waiting || waiting.id !== op.id) return;
      const { patient: kept, edit, onlyColumns, checkFirst } = readQueuedPatientSave(waiting.payload);
      const patient = { ...kept, hospitalId: kept.hospitalId ?? userRef.current?.hospitalId };
      const who = patient.name || ipNo;
      const outcome = edit
        ? await send(patient, edit, !checkFirst).catch(err => { keepOnly(op.id, markSent(edit)); throw err; })
        : await send(patient, unknownEdit(rowOf(patient), onlyColumns), true, onlyColumns ?? null);
      if (outcome.kind === 'saved') { dequeue(op.id); return; }
      if (outcome.kind === 'gone') throw patientGoneError(who);
      if (outcome.kind === 'unreachable') throw new Error('network request failed: could not check the record before saving');
      keepOnly(op.id, outcome.rest);
      throw new Error(`${who}: offline edit not applied — record was changed on another device.`);
    });
  }, [send, userRef]);

  const resolveConcurrentEdit = useCallback((choice: 'local' | 'remote') => {
    if (!conflict) return;
    const { localPatient, remotePatient, edit, clashes } = conflict;
    const { ipNo } = remotePatient;
    setConflict(null);
    if (choice === 'local') {
      // Not blindly: if someone saves again meanwhile, the user is asked again.
      const mine = keepMine(edit, rowOf(remotePatient), clashes);
      changeOne(ipNo, p => showEdit(p, mine));
      void inOrder(ipNo, () => sendNow(localPatient, mine, true));
    } else {
      changeList(prev => applyPatientUpdate(prev, remotePatient));
      toast.success(`Showing latest version of ${remotePatient.name}.`);
    }
  }, [conflict, changeOne, changeList, sendNow]);

  return { updatePatient, replayPatientSave, revertAfterRefusal, concurrentEditConflict: conflict, resolveConcurrentEdit };
}
