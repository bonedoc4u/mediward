/**
 * Audit F2 / DATA-203: a patient admitted without signal, whose IP number was
 * already used, was deleted from the phone as "already saved". The labs and
 * notes recorded for them were then sent to the patient who has the number.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Patient } from '../../../types';

const mocks = vi.hoisted(() => ({ upsertPatient: vi.fn(), fetchPatientById: vi.fn() }));
vi.mock('../../../lib/supabase', () => ({ supabase: {} }));
vi.mock('../../../services/patientService', () => mocks);

import {
  clearDeadLetterQueue, clearMainQueue, enqueue, getDeadLetterQueue, getHeldOps, getQueue, retryDeadLetterOp, setQueueOwner,
  assertAdmitted, type QueuedOp,
} from '../../../services/syncQueue';
import { drainQueue } from '../../../services/syncReplay';
import { isAdmissionOp } from '../../../services/queuedAdmission';
import { getHeldAdmissions, mergeHeldAdmission, renumberHeldAdmission } from '../../../services/heldAdmissions';
import { replayAdmission } from '../../../src/features/admission/replayAdmission';
import { loadDraft, saveDraft } from '../../../src/features/rounds/roundNotes';

const NEW = {
  ipNo: '10001', name: 'New Person', age: 40, ward: 'Ortho A', bed: '1', diagnosis: 'x', hospitalId: 'h-1',
  consentGivenAt: '2026-12-23T08:00:00.123Z',
} as Patient;
const HOLDER = { ...NEW, name: 'Holder Person', version: 4, consentGivenAt: '2026-01-01T00:00:00Z' } as Patient;
const duplicate = new Error('duplicate key value violates unique constraint "patients_pkey"');
const DAY = '2026-12-23';

const sent: Array<[string, string]> = [];
const numberOf = (op: QueuedOp) => {
  const p = op.payload as Record<string, string>;
  return p.ipNo ?? p.patientId ?? p.patient_ip_no ?? String(op.payload);
};
const execute = async (op: QueuedOp) => {
  if (isAdmissionOp(op)) await replayAdmission(op.payload as Patient, !!op.edited);
  sent.push([op.type, numberOf(op)]);
};
const rows = () => getQueue().map(op => [op.type, numberOf(op)]);

/** Admission plus a lab, an image (added and removed), vitals and a round note. */
function recordOffline() {
  enqueue('upsert_patient', NEW);
  enqueue('insert_lab', { patientId: '10001', result: { id: 'lab-1' } });
  enqueue('insert_imaging', { patientId: '10001', inv: { id: 'img-1' } });
  enqueue('delete_imaging', 'img-1');
  enqueue('insert_vital', { patient_ip_no: '10001' });
  enqueue('upsert_round', { patient_ip_no: '10001', date: DAY, round_note: 'note for new person' });
  enqueue('insert_lab', { patientId: '77', result: { id: 'lab-2' } }); // someone else altogether
}

beforeEach(() => {
  vi.clearAllMocks(); vi.spyOn(console, 'error').mockImplementation(() => {});
  localStorage.clear(); clearMainQueue(); clearDeadLetterQueue(); sent.length = 0;
  setQueueOwner({ id: 'u-1' });
});

describe('the number is someone else\'s', () => {
  beforeEach(() => { mocks.upsertPatient.mockRejectedValue(duplicate); mocks.fetchPatientById.mockResolvedValue(HOLDER); });

  it('keeps the admission and everything recorded for it; nothing reaches the other patient', async () => {
    recordOffline();
    const result = await drainQueue(execute);
    expect(sent).toEqual([['insert_lab', '77']]);
    expect(result.held).toEqual([{ ipNo: '10001', name: 'New Person' }]);
    expect(getHeldAdmissions()).toMatchObject([{ waiting: 5, holder: { visible: true, label: expect.stringContaining('Holder Person') } }]);
    await drainQueue(execute);                                   // later replays leave it alone
    expect(sent).toHaveLength(1);
  });

  it('is also held when the other record cannot be seen', async () => {
    mocks.fetchPatientById.mockResolvedValue(null);
    recordOffline();
    await drainQueue(execute);
    expect(getHeldAdmissions()).toMatchObject([{ waiting: 5, holder: undefined }]);
  });

  it('sends it all under the right number, admission first', async () => {
    recordOffline();
    await drainQueue(execute);
    sent.length = 0;
    mocks.upsertPatient.mockResolvedValue(1);
    renumberHeldAdmission(getHeldAdmissions()[0].id, '202610001');
    await drainQueue(execute);
    expect(sent).toEqual([
      ['upsert_patient', '202610001'], ['insert_lab', '202610001'], ['insert_imaging', '202610001'], ['delete_imaging', 'img-1'],
      ['insert_vital', '202610001'], ['upsert_round', '202610001'],
    ]);
    expect(getHeldOps()).toHaveLength(0);
  });

  it('same patient after all: drops the second admission, sends the rest to that record', async () => {
    recordOffline();
    await drainQueue(execute);
    sent.length = 0;
    mergeHeldAdmission(getHeldAdmissions()[0].id);
    await drainQueue(execute);
    expect(sent.map(s => s[0])).toEqual(['insert_lab', 'insert_imaging', 'delete_imaging', 'insert_vital', 'upsert_round']);
    expect(mocks.upsertPatient).toHaveBeenCalledTimes(1);
  });

  it('later work on the other patient is separate from what is held', async () => {
    recordOffline();
    await drainQueue(execute);
    enqueue('upsert_patient', { ...HOLDER, diagnosis: 'edited' });  // must not replace the held admission
    enqueue('insert_lab', { patientId: '10001', result: { id: 'lab-3' } });
    expect(rows()).toEqual([['upsert_patient', '10001'], ['insert_lab', '10001']]);
    expect(getHeldAdmissions()[0].patient.name).toBe('New Person');
    renumberHeldAdmission(getHeldAdmissions()[0].id, '5');
    expect(rows().filter(r => r[1] === '10001')).toHaveLength(2);
  });

  it('moves unsent note drafts away from the disputed number and back with the patient', async () => {
    recordOffline();
    saveDraft(DAY, '10001', { text: 'still typing', baseNoteAt: null });
    await drainQueue(execute);
    expect(loadDraft(DAY, '10001')).toBeNull();
    renumberHeldAdmission(getHeldAdmissions()[0].id, '202610001');
    expect(loadDraft(DAY, '202610001')?.text).toBe('still typing');
  });
});

describe('the first send was saved but its answer was lost', () => {
  const landed = { ...NEW, version: 1, consentGivenAt: '2026-12-23T08:00:00.123+00:00' } as Patient;
  beforeEach(() => { mocks.fetchPatientById.mockResolvedValue(landed); });

  it('counts as saved, without a second write', async () => {
    mocks.upsertPatient.mockRejectedValue(duplicate);
    recordOffline();
    const result = await drainQueue(execute);
    expect(result).toMatchObject({ synced: 7, held: [] });
    expect(mocks.upsertPatient).toHaveBeenCalledTimes(1);
  });

  it('still sends what was changed on the phone since', async () => {
    mocks.upsertPatient.mockRejectedValueOnce(duplicate).mockResolvedValue(2);
    enqueue('upsert_patient', NEW);
    enqueue('upsert_patient', { ...NEW, diagnosis: 'corrected' });
    await drainQueue(execute);
    expect(mocks.upsertPatient).toHaveBeenLastCalledWith(expect.objectContaining({ diagnosis: 'corrected', version: 1 }));
  });
});

describe('an admission that has not gone through yet', () => {
  it('holds back the labs and notes when the server fails, and refuses direct writes under the number', async () => {
    mocks.upsertPatient.mockRejectedValue(new Error('internal server error'));
    recordOffline();
    await drainQueue(execute);
    expect(sent).toEqual([['insert_lab', '77']]);
    expect(getQueue()).toHaveLength(6);
    expect(() => assertAdmitted('10001')).toThrow(/has not been sent yet/);
    expect(() => assertAdmitted('77')).not.toThrow();
  });

  it('is not judged when the record cannot be read', async () => {
    mocks.upsertPatient.mockRejectedValue(duplicate);
    mocks.fetchPatientById.mockRejectedValue(new Error('TypeError: Failed to fetch'));
    recordOffline();
    expect((await drainQueue(execute)).stoppedBy).toBe('network');
    expect(getQueue()).toHaveLength(7);
    expect(getHeldOps()).toHaveLength(0);
  });

  it('refused for the role: its labs and notes are set aside with it and retried with it', async () => {
    mocks.upsertPatient.mockRejectedValue(new Error('ROLE_FORBIDDEN'));
    recordOffline();
    await drainQueue(execute);
    expect(sent).toEqual([['insert_lab', '77']]);
    expect(getDeadLetterQueue()).toHaveLength(6);
    retryDeadLetterOp(getDeadLetterQueue().find(o => o.type === 'insert_lab')!.id);
    expect(rows().map(r => r[0])).toEqual(['upsert_patient', 'insert_lab', 'insert_imaging', 'delete_imaging', 'insert_vital', 'upsert_round']);
    expect(getDeadLetterQueue()).toHaveLength(0);
  });
});
