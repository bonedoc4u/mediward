/**
 * Audit F2: a new patient whose IP number was already used disappeared. The
 * form had closed, the patient left the list, and when the number belonged to
 * another hospital or a removed patient no message appeared — while the
 * activity log said "Admitted".
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, act, fireEvent, screen, waitFor } from '@testing-library/react';
import { Patient, PatientStatus, PacStatus, Gender } from '../../../types';

const mocks = vi.hoisted(() => ({
  upsertPatient: vi.fn(), insertLab: vi.fn(), fetchPatientById: vi.fn(), logAuditEvent: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn(), dismiss: vi.fn() },
}));
vi.mock('../../../contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'u-1', name: 'Test Resident', email: 'r@test', role: 'resident', hospitalId: 'h-1', sessionExpiry: Date.now() + 1e6 },
    viewingHospitalId: null, selectedUnit: null,
  }),
}));
vi.mock('../../../lib/supabase', () => {
  const channel: Record<string, unknown> = {};
  channel.on = () => channel; channel.subscribe = () => channel;
  return { supabase: { channel: () => channel, removeChannel: vi.fn(), from: vi.fn() } };
});
vi.mock('../../../services/patientService', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../services/patientService')>()),
  fetchActivePatientsPage: vi.fn().mockResolvedValue({ patients: [], hasMore: false }),
  fetchActivePatients: vi.fn().mockResolvedValue([]),
  fetchAllPatients: vi.fn().mockResolvedValue([]),
  upsertPatient: mocks.upsertPatient, fetchPatientById: mocks.fetchPatientById,
}));
vi.mock('../../../services/labsService', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../services/labsService')>()),
  fetchLabsForPatients: vi.fn().mockResolvedValue({}), insertLab: async (ip: string) => { assertAdmitted(ip); return mocks.insertLab(ip); }, // as the real one does
}));
vi.mock('../../../services/auditLog', () => ({ logAuditEvent: mocks.logAuditEvent }));
vi.mock('../../../services/pushNotifications', () => ({
  registerServiceWorker: vi.fn().mockResolvedValue(undefined), requestNotificationPermission: vi.fn().mockResolvedValue(false),
  checkAndNotifyAlerts: vi.fn(), clearShownAlerts: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../../../utils/toast', () => ({ toast: mocks.toast }));
vi.mock('../../../utils/capacitorInit', () => ({ hapticSuccess: vi.fn() }));

import HeldAdmissionsNotice from '../../../src/features/admission/HeldAdmissionsNotice';
import { PatientProvider, usePatients } from '../../../contexts/PatientContext';
import { assertAdmitted, enqueue, getHeldOps, getQueue, clearMainQueue } from '../../../services/syncQueue';
import { ADMIT_TIMEOUT_MS } from '../../../src/features/admission/sendAdmission';

const patient: Patient = {
  ipNo: '10001', name: 'New Person', mobile: '', age: 50, gender: Gender.Male, ward: 'Ortho A', bed: '12',
  diagnosis: 'Fake diagnosis', comorbidities: [], doa: '2026-12-23', pacStatus: PacStatus.Pending, patientStatus: PatientStatus.Review,
  dailyRounds: [], investigations: [], labResults: [], todos: [], consentGivenAt: '2026-12-23T08:00:00.123Z',
};
const duplicate = () => new Error('upsertPatient (10001): duplicate key value violates unique constraint "patients_pkey"');

let api!: ReturnType<typeof usePatients>;
const Harness: React.FC = () => { api = usePatients(); return <p>ready</p>; };
async function admit() {
  render(<PatientProvider><Harness /></PatientProvider>);
  await waitFor(() => expect(api.isLoadingPatients).toBe(false));
  let result!: Awaited<ReturnType<typeof api.addPatient>>;
  await act(async () => { result = await api.addPatient(patient); });
  return result;
}
/** The database writes the history (SEC-106); the app must not claim an admission. */
const admittedLogged = () => mocks.logAuditEvent.mock.calls.length > 0;

beforeEach(() => {
  vi.clearAllMocks(); localStorage.clear(); clearMainQueue();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); });

describe('admitting with a number that is already used', () => {
  it('says so when the record cannot be seen (another hospital, or removed)', async () => {
    mocks.upsertPatient.mockRejectedValue(duplicate());
    mocks.fetchPatientById.mockResolvedValue(null);
    const result = await admit();
    expect(result).toMatchObject({ status: 'taken', message: expect.stringContaining('already used in MediWard') });
    expect(api.patients).toHaveLength(0);
    expect(getQueue()).toHaveLength(0);
    expect(admittedLogged()).toBe(false);
  });

  it('says who has it when that patient can be seen', async () => {
    mocks.upsertPatient.mockRejectedValue(duplicate());
    mocks.fetchPatientById.mockResolvedValue({ ...patient, name: 'Holder Person', consentGivenAt: '2026-01-01T00:00:00Z' });
    expect(await admit()).toMatchObject({ status: 'taken', message: expect.stringContaining('Holder Person') });
    expect(admittedLogged()).toBe(false);
  });

  it('counts as saved when the holder is this very admission (its first answer was lost)', async () => {
    mocks.upsertPatient.mockRejectedValue(duplicate());
    mocks.fetchPatientById.mockResolvedValue({ ...patient, version: 1, consentGivenAt: '2026-12-23T08:00:00.123+00:00' });
    expect((await admit()).status).toBe('saved');
    expect(api.patients).toHaveLength(1);
  });

  it('does not guess when it cannot check who has the number', async () => {
    mocks.upsertPatient.mockRejectedValue(duplicate());
    mocks.fetchPatientById.mockRejectedValue(new Error('TypeError: Failed to fetch'));
    expect(await admit()).toMatchObject({ status: 'refused', message: expect.stringContaining('could not check') });
  });
});

describe('admitting otherwise', () => {
  it('lists the patient once the server confirms', async () => {
    mocks.upsertPatient.mockResolvedValue(1);
    expect((await admit()).status).toBe('saved');
    expect(api.patients[0]).toMatchObject({ ipNo: '10001', version: 1, hospitalId: 'h-1' });
    expect(admittedLogged()).toBe(false);
  });

  it('keeps the patient on the phone when no answer comes in time', async () => {
    mocks.upsertPatient.mockReturnValue(new Promise(() => {}));
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<PatientProvider><Harness /></PatientProvider>);
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    let result: { status: string } | undefined;
    act(() => { void api.addPatient(patient).then(r => { result = r; }); });
    await act(async () => { await vi.advanceTimersByTimeAsync(ADMIT_TIMEOUT_MS - 100); });
    expect(result).toBeUndefined();
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(result?.status).toBe('queued');
    expect(getQueue()).toHaveLength(1);
    expect(admittedLogged()).toBe(false);
  });
});

describe('admitted without signal (audit DATA-203)', () => {
  const unreachable = () => new Error('TypeError: Failed to fetch');
  const holder: Patient = { ...patient, name: 'Holder Person', version: 3, consentGivenAt: '2026-01-01T00:00:00Z' };

  it('refuses a number the phone already knows', async () => {
    mocks.upsertPatient.mockRejectedValue(unreachable());
    mocks.insertLab.mockRejectedValue(unreachable());
    enqueue('insert_lab', { patientId: '10001', result: { id: 'x' } });
    expect((await admit()).status).toBe('taken');
    expect(mocks.upsertPatient).not.toHaveBeenCalled();
  });

  it('asks for the right number, then sends the patient and the lab there', async () => {
    mocks.upsertPatient.mockRejectedValue(unreachable());
    mocks.insertLab.mockResolvedValue(undefined);
    render(<PatientProvider><Harness /><HeldAdmissionsNotice /></PatientProvider>);
    await waitFor(() => expect(api.isLoadingPatients).toBe(false));
    await act(async () => { await api.addPatient(patient); });
    await act(async () => { api.addLabResult('10001', { id: 'l1', date: '2026-12-23', type: 'Hb', value: 9 } as never); });
    expect(getQueue()).toHaveLength(2);

    mocks.upsertPatient.mockRejectedValue(duplicate());
    mocks.fetchPatientById.mockResolvedValue(holder);
    await act(async () => { window.dispatchEvent(new Event('online')); });
    const box = await screen.findByLabelText('Right IP number');
    expect(screen.getByText(/already used by Holder Person/)).toBeInTheDocument();
    expect(getHeldOps()).toHaveLength(2);
    expect(api.patients).toHaveLength(0);
    expect(admittedLogged()).toBe(false);
    expect(mocks.toast.success).not.toHaveBeenCalled();
    expect(mocks.insertLab).not.toHaveBeenCalled();

    mocks.upsertPatient.mockResolvedValue(1);
    fireEvent.change(box, { target: { value: '202610001' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Admit' })); });
    await waitFor(() => expect(getQueue()).toHaveLength(0));
    expect(mocks.insertLab.mock.calls.map(c => c[0])).toEqual(['202610001']);
    expect(admittedLogged()).toBe(false);
    expect(screen.queryByLabelText('Right IP number')).toBeNull();
  });

  it('shows the typed allergies before "same patient" deletes the second admission', async () => {
    enqueue('upsert_patient', { ...patient, hospitalId: 'h-1', drugAllergies: ['Penicillin'] });
    mocks.upsertPatient.mockRejectedValue(duplicate());
    mocks.fetchPatientById.mockResolvedValue(holder);
    render(<PatientProvider><Harness /><HeldAdmissionsNotice /></PatientProvider>);
    fireEvent.click(await screen.findByRole('button', { name: 'It is the same patient' }));
    expect(screen.getByText(/Allergies typed here: Penicillin\./)).toBeInTheDocument();
    expect(getHeldOps()).toHaveLength(1);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Yes, same patient' })); });
    expect(getHeldOps()).toHaveLength(0);
  });
});
