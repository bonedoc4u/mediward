/**
 * Regression (audit F4 / F8): every reload of the patient list wiped the lab
 * results off the phone, because the list query does not carry them; a second
 * result of the same test on one day replaced the first while offline; and a
 * refused result was deleted from the phone without a word.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, act, waitFor } from '@testing-library/react';
import { Patient, PatientStatus, PacStatus, Gender, LabResult } from '../../types';

const mocks = vi.hoisted(() => ({
  fetchActivePatientsPage: vi.fn(),
  fetchAllPatients: vi.fn(),
  fetchActivePatients: vi.fn(),
  fetchLabsForPatients: vi.fn(),
  insertLab: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn(), dismiss: vi.fn() },
}));
const auth = vi.hoisted(() => ({
  user: { id: 'u-1', name: 'Test Resident', email: 'r@test', role: 'resident', hospitalId: 'h-1', sessionExpiry: Date.now() + 1e6 },
  viewingHospitalId: null as string | null,
}));

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: auth.user, viewingHospitalId: auth.viewingHospitalId, selectedUnit: null }),
}));
vi.mock('../../lib/supabase', () => {
  const channel: Record<string, unknown> = {};
  channel.on = () => channel;
  channel.subscribe = () => channel;
  return { supabase: { channel: () => channel, removeChannel: vi.fn(), from: vi.fn() } };
});
vi.mock('../../services/patientService', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/patientService')>()),
  fetchActivePatientsPage: mocks.fetchActivePatientsPage,
  fetchActivePatients: mocks.fetchActivePatients,
  fetchAllPatients: mocks.fetchAllPatients,
}));
vi.mock('../../services/labsService', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/labsService')>()),
  insertLab: mocks.insertLab, fetchLabsForPatients: mocks.fetchLabsForPatients,
}));
vi.mock('../../services/auditLog', () => ({ logAuditEvent: vi.fn() }));
vi.mock('../../services/pushNotifications', () => ({
  registerServiceWorker: vi.fn().mockResolvedValue(undefined),
  requestNotificationPermission: vi.fn().mockResolvedValue(false),
  checkAndNotifyAlerts: vi.fn(),
  clearShownAlerts: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../../utils/toast', () => ({ toast: mocks.toast }));
vi.mock('../../utils/capacitorInit', () => ({ hapticSuccess: vi.fn() }));

import { PatientProvider, usePatients } from '../../contexts/PatientContext';
import { getLabTrend, generateNotifications } from '../../utils/calculations';
import { getQueue, getDeadLetterQueue, clearMainQueue, clearDeadLetterQueue, enqueue, moveToDeadLetter } from '../../services/syncQueue';

const listed: Patient = {
  ipNo: 'TEST-01', name: 'Patient A', mobile: '', age: 50, gender: Gender.Male, ward: 'Male Ward', bed: '01',
  diagnosis: '# NOF right', comorbidities: ['DM'], doa: '2026-12-20', hospitalId: 'h-1', version: 1,
  pacStatus: PacStatus.Fit, patientStatus: PatientStatus.Fit,
  dailyRounds: [], investigations: [], labResults: [], todos: [],
};
const hb = (id: string, value: number, sampleTime?: string): LabResult =>
  ({ id, date: '2026-12-23', type: 'Hb', value, ...(sampleTime ? { sampleTime } : {}) });

let api!: ReturnType<typeof usePatients>;
const Harness: React.FC = () => {
  api = usePatients();
  return <p data-testid="labs">{api.patients[0]?.labResults.map(r => r.value).join(',')}</p>;
};
const shown = () => screen.getByTestId('labs').textContent;
const open = async () => {
  const view = render(<PatientProvider><Harness /></PatientProvider>);
  await waitFor(() => expect(api.patients).toHaveLength(1));
  return view;
};
const offline = () => mocks.insertLab.mockRejectedValue(new Error('insertLab: TypeError: Failed to fetch'));

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  clearMainQueue();
  clearDeadLetterQueue();
  auth.viewingHospitalId = null;
  mocks.fetchActivePatientsPage.mockResolvedValue({ patients: [listed], hasMore: false });
  mocks.fetchActivePatients.mockResolvedValue([listed]);
  mocks.fetchAllPatients.mockResolvedValue([listed]);
  mocks.fetchLabsForPatients.mockResolvedValue({ 'TEST-01': [hb('a', 11, '08:00')] });
  mocks.insertLab.mockResolvedValue(undefined);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('lab results on the phone', () => {
  it('are loaded with the list and are still there after the list is reloaded', async () => {
    await open();
    await waitFor(() => expect(shown()).toBe('11'));
    await act(async () => { await api.loadAllPatients(); });
    await waitFor(() => expect(shown()).toBe('11'));
  });

  it('are asked for in the hospital being viewed only', async () => {
    auth.viewingHospitalId = 'h-2';
    await open();
    await waitFor(() => expect(mocks.fetchLabsForPatients).toHaveBeenCalled());
    for (const call of mocks.fetchLabsForPatients.mock.calls) expect(call[1]).toBe('h-2');
  });

  it('never show one hospital the results loaded for another', async () => {
    const view = await open();
    await waitFor(() => expect(shown()).toBe('11'));
    mocks.fetchLabsForPatients.mockReturnValue(new Promise(() => {}));
    auth.viewingHospitalId = 'h-2';
    view.rerender(<PatientProvider><Harness /></PatientProvider>);
    await waitFor(() => expect(shown()).toBe(''));
  });

  it('a failed load is marked as failed, raises no "overdue" reminder, and recovers', async () => {
    mocks.fetchLabsForPatients.mockRejectedValueOnce(new Error('Failed to fetch'));
    await open();
    await waitFor(() => expect(api.patients[0].labsStatus).toBe('failed'));
    expect(generateNotifications(api.patients).filter(n => n.category === 'lab')).toEqual([]);

    mocks.fetchLabsForPatients.mockResolvedValue({});
    await act(async () => { await api.loadPatientLabs('TEST-01'); });
    expect(api.patients[0].labsStatus).toBe('ready');
    expect(generateNotifications(api.patients).filter(n => n.category === 'lab')).toHaveLength(1);
  });

  it('survive an app restart without a connection', async () => {
    const first = await open();
    await waitFor(() => expect(shown()).toBe('11'));
    first.unmount();
    mocks.fetchActivePatientsPage.mockRejectedValue(new Error('Failed to fetch'));
    mocks.fetchLabsForPatients.mockRejectedValue(new Error('Failed to fetch'));
    await open();
    await waitFor(() => expect(api.patients[0].labsStatus).toBe('failed'));
    expect(shown()).toBe('11');
  });
});

describe('two results of one test on the same day', () => {
  it('offline: both are kept, both survive a reload, and the later one is the latest', async () => {
    mocks.fetchLabsForPatients.mockResolvedValue({});
    await open();
    offline();
    await act(async () => { api.addLabResult('TEST-01', hb('a', 11, '08:00')); });
    await act(async () => { api.addLabResult('TEST-01', hb('b', 4, '16:30')); });

    expect(getQueue().filter(op => op.type === 'insert_lab')).toHaveLength(2);
    await act(async () => { await api.loadAllPatients(); });
    await act(async () => { await api.loadPatientLabs('TEST-01'); });
    expect(shown()).toBe('11,4');
    expect(getLabTrend(api.patients[0].labResults, 'Hb')).toMatchObject({ latest: 4, previous: 11, trend: 'down' });
  });

  it('a result saved while a slower load was on its way is not lost', async () => {
    let answer!: (labs: Record<string, LabResult[]>) => void;
    mocks.fetchLabsForPatients.mockReturnValue(new Promise(r => { answer = r; }));
    await open();
    await act(async () => { api.addLabResult('TEST-01', hb('b', 4, '16:30')); });
    await act(async () => { answer({ 'TEST-01': [hb('a', 11, '08:00')] }); });
    expect(shown()).toBe('11,4');
  });
});

describe('a result the server refused', () => {
  const failed = { patientId: 'TEST-01', patientName: 'Patient A', hospitalId: 'h-1', result: hb('b', 4) };

  it('stays in the failed list instead of being deleted as a "duplicate"', async () => {
    enqueue('insert_lab', failed);
    moveToDeadLetter(getQueue()[0].id, 'max_attempts_exceeded: insertLab: duplicate key value violates unique constraint "x"');
    await open();
    expect(getDeadLetterQueue()).toHaveLength(1);
  });

  it('is named: patient, test and value', async () => {
    await open();
    mocks.insertLab.mockRejectedValue(new Error('insertLab: ROLE_FORBIDDEN: role nurse may not write to labs'));
    enqueue('insert_lab', failed);
    await act(async () => { window.dispatchEvent(new Event('online')); });
    await waitFor(() => expect(mocks.toast.error).toHaveBeenCalled());
    expect(mocks.toast.error.mock.calls.flat().join(' ')).toMatch(/Patient A.*Hb 4/);
  });
});
