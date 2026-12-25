/**
 * Audit F3: a late save erased a colleague's work. These tests drive the real
 * save code against a small stand-in for the server that, like the database,
 * accepts a save only for the version it holds.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, act } from '@testing-library/react';
import { Patient, PatientStatus, PacStatus, Gender } from '../../types';

const server = vi.hoisted(() => ({
  row: {} as Record<string, unknown>, online: true, delay: 0, lateAnswer: false,
  sent: [] as string[][],
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn(), dismiss: vi.fn() }));

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'u-1', name: 'A', email: 'a@test', role: 'resident', hospitalId: 'h-1', sessionExpiry: Date.now() + 1e6 },
    viewingHospitalId: null, selectedUnit: 'all',
  }),
}));
vi.mock('../../lib/supabase', () => {
  const channel: Record<string, unknown> = {};
  channel.on = () => channel; channel.subscribe = () => channel;
  return { supabase: { channel: () => channel, removeChannel: vi.fn(), from: vi.fn() } };
});
vi.mock('../../services/patientService', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../services/patientService')>();
  const answer = async () => {
    await new Promise(r => setTimeout(r, server.delay));
    if (!server.online) throw new Error('TypeError: Failed to fetch');
  };
  const read = () => real.parsePatientRow({ ...server.row });
  return {
    ...real,
    fetchActivePatientsPage: async () => { await answer(); return { patients: [read()], hasMore: false }; },
    fetchActivePatients: async () => { await answer(); return [read()]; },
    fetchAllPatients: async () => { await answer(); return [read()]; },
    fetchPatientById: async () => { await answer(); return read(); },
    upsertPatient: async (p: Patient, _force: boolean, columns?: string[]) => {
      await answer();
      if (p.version !== server.row.version) throw new Error(`CONCURRENT_EDIT:${p.ipNo}`);
      const row = real.patientToRow(p) as Record<string, unknown>;
      server.sent.push(columns ?? Object.keys(row));
      for (const c of columns ?? Object.keys(row)) server.row[c] = row[c];
      server.row.version = (server.row.version as number) + 1;
      if (server.lateAnswer) { server.lateAnswer = false; throw new Error('TypeError: Failed to fetch'); }
      return server.row.version;
    },
  };
});
vi.mock('../../services/labsService', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/labsService')>()),
  fetchLabsForPatients: vi.fn().mockResolvedValue({}),
}));
vi.mock('../../services/auditLog', () => ({ logAuditEvent: vi.fn() }));
vi.mock('../../services/pushNotifications', () => ({
  registerServiceWorker: vi.fn().mockResolvedValue(undefined), checkAndNotifyAlerts: vi.fn(),
  clearShownAlerts: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../../utils/toast', () => ({ toast }));
vi.mock('../../utils/capacitorInit', () => ({ hapticSuccess: vi.fn() }));

import { PatientProvider, usePatients } from '../../contexts/PatientContext';
import { patientToRow } from '../../services/patientService';
import { getClashes, type Choice } from '../../src/features/patient/clash/clashStore';
import { clearMainQueue, clearDeadLetterQueue, enqueue, getQueue, setQueueOwner } from '../../services/syncQueue';

const start = {
  ipNo: 'TEST-01', name: 'Fake Patient', mobile: '9000000000', age: 50, gender: Gender.Male, ward: 'Male Ward', bed: '01',
  diagnosis: '# NOF right', comorbidities: [], drugAllergies: [], doa: '2026-12-20', hospitalId: 'h-1',
  pacStatus: PacStatus.Pending, patientStatus: PatientStatus.Fit, dailyRounds: [], investigations: [], labResults: [],
  todos: [{ id: 't1', task: 'Check Hb', isDone: false }],
} as unknown as Patient;

let ctx: ReturnType<typeof usePatients>;
const Harness: React.FC = () => { ctx = usePatients(); return <p data-testid="ready">{ctx.patients.length}</p>; };
const mine = () => ctx.patients[0];
const order = (id: string) => ({ id, task: `Order ${id}`, isDone: false });
const edit = (change: Partial<Patient>, startedFrom?: Patient) =>
  ctx.updatePatient({ ...(startedFrom ?? mine()), ...change }, { quiet: true, ...(startedFrom ? { startedFrom } : {}) });
const addOrder = (id: string) => edit({ todos: [...mine().todos, order(id)] });
/** A colleague on another phone. */
const colleague = (change: Record<string, unknown>) => { Object.assign(server.row, change); server.row.version = (server.row.version as number) + 1; };
const orders = () => (server.row.todos as { id: string; isDone: boolean }[]).map(t => t.id + (t.isDone ? '✓' : ''));
const settled = () => act(async () => { await new Promise(r => setTimeout(r, 60 + server.delay * 8)); });
const reconnect = async () => { server.online = true; await act(async () => { window.dispatchEvent(new Event('online')); }); await settled(); };

beforeEach(async () => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  localStorage.clear(); clearMainQueue(); clearDeadLetterQueue(); setQueueOwner(null);
  Object.assign(server, { row: { ...patientToRow(start), version: 5, updated_at: 'x' }, online: true, delay: 0, lateAnswer: false, sent: [] });
  render(<PatientProvider><Harness /></PatientProvider>);
  await waitFor(() => expect(screen.getByTestId('ready')).toHaveTextContent('1'));
  await settled();
});

describe('one phone offline', () => {
  it("both orders are kept (it used to replace the colleague's)", async () => {
    server.online = false;
    colleague({ todos: [...start.todos, { id: 'B', task: 'Withhold anticoagulant', isDone: false }] });
    await act(async () => addOrder('A'));
    await settled();
    expect(getQueue()).toHaveLength(1);
    await reconnect();
    expect(orders()).toEqual(['t1', 'B', 'A']);
    expect(getQueue()).toHaveLength(0);
    expect(toast.success).toHaveBeenCalledWith('All offline changes synced');
  });

  it('a changed mobile number leaves the new allergy, PAC steps and summary alone', async () => {
    server.online = false;
    colleague({ drug_allergies: ['Penicillin'], pac_checklist: [{ id: '1', task: 'ECG', isDone: true }], discharge_summary: { advice: 'Rest' }, comorbidities: ['DM'] });
    await act(async () => edit({ mobile: '9111111111' }));
    await settled();
    await reconnect();
    expect(server.row).toMatchObject({ mobile: '9111111111', drug_allergies: ['Penicillin'], discharge_summary: { advice: 'Rest' }, comorbidities: ['DM'] });
    expect(server.sent).toEqual([['mobile']]);
    expect(mine().drugAllergies).toEqual(['Penicillin']);
  });

  it('several edits while offline all arrive, beside the colleague\'s', async () => {
    server.online = false;
    colleague({ bed: '09' });
    await act(async () => edit({ mobile: '9111111111' })); await settled();
    await act(async () => addOrder('A')); await settled();
    await act(async () => edit({ diagnosis: 'New diagnosis' })); await settled();
    expect(getQueue()).toHaveLength(1);
    await reconnect();
    expect(server.row).toMatchObject({ mobile: '9111111111', bed: '09', diagnosis: 'New diagnosis' });
    expect(orders()).toEqual(['t1', 'A']);
  });

  it('a save whose answer was lost is not a clash with itself', async () => {
    server.lateAnswer = true;                       // it arrived, but this phone was not told
    await act(async () => edit({ diagnosis: 'First' })); await settled();
    await act(async () => edit({ diagnosis: 'First, corrected' })); await settled();
    await reconnect();
    expect(server.row.diagnosis).toBe('First, corrected');
    expect(getQueue()).toHaveLength(0);
  });

  it('a whole record kept by the old version of the app erases nothing', async () => {
    colleague({ discharge_summary: { advice: 'Rest' }, todos: [...start.todos, order('B')] });
    setQueueOwner({ id: 'u-1' });
    enqueue('upsert_patient', { ...start, version: 5, todos: [...start.todos, order('A')] });
    await reconnect();
    expect(server.row.discharge_summary).toEqual({ advice: 'Rest' });
    expect(orders()).toEqual(['t1', 'B', 'A']);
    expect(getQueue()).toHaveLength(0);
    expect(getClashes()[0].groups).toEqual(['discharge']);   // asked; nobody's work was overwritten
    await answer('theirs');
    expect(getClashes()).toEqual([]);
    expect(server.row.discharge_summary).toEqual({ advice: 'Rest' });
  });
});

describe('both online', () => {
  it('orders added at the same moment are both kept', async () => {
    server.delay = 10;
    for (let i = 0; i < 5; i++) {
      await act(async () => { addOrder(`A${i}`); });
      colleague({ todos: [...(server.row.todos as []), order(`B${i}`)] });
      await settled();
    }
    expect(orders().sort()).toEqual(['A0', 'A1', 'A2', 'A3', 'A4', 'B0', 'B1', 'B2', 'B3', 'B4', 't1']);
  });

  it('quick taps by one person do not clash with each other', async () => {
    server.delay = 10;
    await act(async () => edit({ diagnosis: 'One' }));
    await act(async () => edit({ diagnosis: 'Two' }));
    await act(async () => addOrder('A'));
    await act(async () => edit({ bed: '02' }));
    await settled(); await settled();
    expect(server.row).toMatchObject({ diagnosis: 'Two', bed: '02' });
    expect(orders()).toEqual(['t1', 'A']);
    expect(server.sent).toEqual([['diagnosis'], ['diagnosis'], ['todos'], ['bed']]);
    expect(getClashes()).toEqual([]);
    expect(mine()).toMatchObject({ diagnosis: 'Two', bed: '02', version: 9 });
  });

  it('a form left open while a colleague saved changes only what was typed', async () => {
    const opened = mine();
    colleague({ bed: '09', drug_allergies: ['Penicillin'] });
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await act(async () => edit({ mobile: '9111111111' }, opened));
    await settled();
    expect(server.row).toMatchObject({ mobile: '9111111111', bed: '09', drug_allergies: ['Penicillin'] });
  });

  it('an edit begun from another patient is refused, not written here (audit CLIN-309)', async () => {
    const opened = { ...mine(), ipNo: 'OTHER-1' };
    await act(async () => ctx.updatePatient({ ...mine(), diagnosis: 'Of the other patient' }, { startedFrom: opened }));
    await settled();
    expect(server.sent).toEqual([]);
    expect(getQueue()).toHaveLength(0);
    expect(mine().diagnosis).toBe(start.diagnosis);
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('Not saved'));
  });
});

const answer = async (choice: Choice) => {
  await act(async () => { const [c] = getClashes(); ctx.answerQuestion(c, Object.fromEntries(c.groups.map(g => [g, choice]))); });
  await settled();
};

describe('both changed the same thing', () => {
  const clash = async () => {
    colleague({ diagnosis: 'Theirs', bed: '09' });
    await act(async () => edit({ diagnosis: 'Mine', mobile: '9111111111', todos: [...mine().todos, order('A')] }));
    await settled();
  };

  it('asks, and meanwhile shows and keeps what is stored', async () => {
    await clash();
    expect(server.row).toMatchObject({ diagnosis: 'Theirs', mobile: '9000000000' });
    expect(orders()).toEqual(['t1', 'A']);          // a new order does not wait for the answer
    expect(mine()).toMatchObject({ diagnosis: 'Theirs', bed: '09' });
    expect(getClashes()).toMatchObject([{ groups: ['diagnosis'] }]);
    expect(getQueue()).toHaveLength(0);             // it is not retried, and cannot end in the failed list
  });

  it.each([['mine', 'Mine'], ['theirs', 'Theirs']] as const)('"%s" decides only the diagnosis', async (choice, diagnosis) => {
    await clash();
    await answer(choice);
    expect(server.row).toMatchObject({ diagnosis, mobile: '9111111111', bed: '09' });
    expect(mine()).toMatchObject({ diagnosis, mobile: '9111111111', bed: '09' });
    expect(getClashes()).toEqual([]);
  });

  it('answered without signal: the choice waits and is sent later', async () => {
    await clash();
    server.online = false;
    await answer('mine');
    expect(getQueue()).toHaveLength(1);
    await reconnect();
    expect(server.row.diagnosis).toBe('Mine');
  });

  it('asks again if someone saved between the question and the answer', async () => {
    await clash();
    colleague({ diagnosis: 'Third' });
    await answer('mine');
    expect(server.row.diagnosis).toBe('Third');
    expect(getClashes()).toMatchObject([{ server: { diagnosis: 'Third' } }]);
  });

  it('other edits of the patient go through while the question waits', async () => {
    await clash();
    await act(async () => edit({ comorbidities: ['DM'] })); await settled();
    expect(server.row.comorbidities).toEqual(['DM']);
    expect(getClashes()).toHaveLength(1);
  });

  it('an edit made offline becomes a question, without "all synced"', async () => {
    server.online = false;
    colleague({ diagnosis: 'Theirs' });
    await act(async () => edit({ diagnosis: 'Mine' })); await settled();
    await reconnect();
    expect(server.row.diagnosis).toBe('Theirs');
    expect(getClashes()).toHaveLength(1);
    expect(getQueue()).toHaveLength(0);
    expect(toast.success).not.toHaveBeenCalledWith('All offline changes synced');
  });

  it('is asked only of the person who made the change', async () => {
    await clash();
    setQueueOwner({ id: 'u-2' });
    expect(getClashes()).toEqual([]);
    setQueueOwner({ id: 'u-1' });
    expect(getClashes()).toHaveLength(1);
  });
});
