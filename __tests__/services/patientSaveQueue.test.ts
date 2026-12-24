import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../lib/supabase', () => ({ supabase: {} }));

import {
  enqueue, getQueue, clearMainQueue, clearDeadLetterQueue, getDeadLetterQueue, moveToDeadLetter, retryDeadLetterOp,
} from '../../services/syncQueue';
import { queuePatientSave, readQueuedPatientSave } from '../../services/patientSaveQueue';
import { changedColumns, editedFields } from '../../src/features/patient/saving/patientEdit';
import type { Patient } from '../../types';

const patient = (over: Partial<Patient> = {}): Patient => ({
  ipNo: 'TEST-0001', name: 'Patient A', diagnosis: '# NOF right', todos: [], version: 3, ...over,
} as Patient);
const order = { id: 't1', task: 'X-ray', isDone: false };
const addOrder = { todos: { from: [], to: [order] } };
const newDiagnosis = { diagnosis: { from: '# NOF right', to: 'edited' } };
const waiting = () => readQueuedPatientSave(getQueue()[0].payload);

beforeEach(() => { clearMainQueue(); clearDeadLetterQueue(); });

describe('queuePatientSave', () => {
  it('remembers what was changed, apart from the patient', () => {
    queuePatientSave(patient(), addOrder);
    expect(waiting()).toEqual({ patient: patient(), edit: addOrder, onlyColumns: undefined, checkFirst: false });
  });

  // One save per patient is kept. Neither change may push the other out.
  it.each([
    ['order, then diagnosis', addOrder, newDiagnosis],
    ['diagnosis, then order', newDiagnosis, addOrder],
  ])('keeps both: %s', (_, first, second) => {
    queuePatientSave({ ...patient(), ...editedFields(first) }, first);
    queuePatientSave(patient({ version: 9 }), second);
    expect(getQueue()).toHaveLength(1);
    expect(changedColumns(waiting().edit!).sort()).toEqual(['diagnosis', 'todos']);
    expect(waiting().patient).toMatchObject({ diagnosis: 'edited', todos: [order], version: 3 });
  });

  it('a save kept by an older version of the app stays whole and gets the new change', () => {
    enqueue('upsert_patient', patient({ bed: '7' }));
    queuePatientSave(patient(), newDiagnosis);
    expect(waiting().edit).toBeUndefined();
    expect(waiting().patient).toMatchObject({ bed: '7', diagnosis: 'edited' });
  });

  it('an old orders-only save stays orders-only only while nothing else is added', () => {
    enqueue('upsert_patient', { ...patient(), onlyColumns: ['todos'] });
    queuePatientSave(patient(), addOrder);
    expect(waiting().onlyColumns).toEqual(['todos']);
    queuePatientSave(patient(), newDiagnosis);
    expect(waiting().onlyColumns).toBeUndefined();
  });

  it('retrying a change that was set aside does not push out a newer one', () => {
    queuePatientSave(patient(), newDiagnosis);
    moveToDeadLetter(getQueue()[0].id, 'test');
    queuePatientSave(patient(), addOrder);
    retryDeadLetterOp(getDeadLetterQueue()[0].id);
    expect(getQueue()).toHaveLength(1);
    expect(changedColumns(waiting().edit!).sort()).toEqual(['diagnosis', 'todos']);
  });
});
