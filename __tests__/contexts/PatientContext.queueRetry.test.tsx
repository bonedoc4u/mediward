/**
 * Regression (iPhone check, 11 Dec 2026): a round note saved while the server
 * could not be reached stayed on the phone after the server came back, until
 * the app was reopened. The phone never went "offline" (ward Wi-Fi without
 * internet), so no 'online' event came, and nothing else retried.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import { Patient, PatientStatus, PacStatus, Gender } from '../../types';

const mocks = vi.hoisted(() => ({
  saveRoundChecked: vi.fn(),
  fetchActivePatientsPage: vi.fn(),
  onSubscribe: null as null | ((status: string) => void),
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn(), dismiss: vi.fn() },
}));

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'u-1', name: 'Test Resident', email: 'r@test', role: 'resident', hospitalId: 'h-1', sessionExpiry: Date.now() + 1e6 },
    viewingHospitalId: null,
    selectedUnit: null,
  }),
}));
vi.mock('../../lib/supabase', () => {
  const channel: Record<string, unknown> = {};
  channel.on = () => channel;
  channel.subscribe = (cb: (status: string) => void) => { mocks.onSubscribe = cb; return channel; };
  return { supabase: { channel: () => channel, removeChannel: vi.fn(), from: vi.fn() } };
});
vi.mock('../../services/patientService', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/patientService')>()),
  fetchActivePatientsPage: mocks.fetchActivePatientsPage,
  fetchActivePatients: vi.fn().mockResolvedValue([]),
  fetchAllPatients: vi.fn().mockResolvedValue([]),
}));
vi.mock('../../services/roundsService', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/roundsService')>()),
  saveRoundChecked: mocks.saveRoundChecked,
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
import { getQueue, clearMainQueue, clearDeadLetterQueue } from '../../services/syncQueue';
import { QUEUE_RETRY_MS, shouldRetryQueue } from '../../hooks/useQueueRetry';

const DATE = '2026-12-11';
const STAMP = { roundNote: 'Offline check.', roundNoteBy: 'Test Resident', roundNoteAt: '2026-12-11T04:11:00Z' };
const patient: Patient = {
  ipNo: 'TEST-0015', name: 'Fake Patient', mobile: '', age: 50, gender: Gender.Male, ward: 'E2E Ward A', bed: '12',
  diagnosis: 'Fake diagnosis', comorbidities: [], doa: '2026-12-09', hospitalId: 'h-1', version: 1,
  pacStatus: PacStatus.Fit, patientStatus: PatientStatus.Fit,
  dailyRounds: [], investigations: [], labResults: [], todos: [],
};

let api!: ReturnType<typeof usePatients>;
const Harness: React.FC = () => { api = usePatients(); return <p data-testid="n">{api.patients.length}</p>; };

const unreachable = () => new Error('upsertRound(TEST-0015): TypeError: Failed to fetch');

/** Server unreachable while the phone stays online: the note is queued. */
async function saveWhileServerUnreachable() {
  mocks.fetchActivePatientsPage.mockResolvedValue({ patients: [patient], hasMore: false });
  render(<PatientProvider><Harness /></PatientProvider>);
  await screen.findByText('1');
  mocks.saveRoundChecked.mockRejectedValue(unreachable());
  await act(async () => { await api.saveRound('TEST-0015', { date: DATE, note: '', todos: [], roundNote: 'Offline check.' }); });
  expect(getQueue()).toHaveLength(1);
  mocks.saveRoundChecked.mockClear();
  vi.clearAllMocks();
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.clearAllMocks();
  localStorage.clear();
  clearMainQueue();
  clearDeadLetterQueue();
  mocks.onSubscribe = null;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); });

describe('PatientContext — changes waiting on the phone are retried without an "online" event', () => {
  it('sends a queued round note by itself once the server is back', async () => {
    await saveWhileServerUnreachable();

    mocks.saveRoundChecked.mockResolvedValue({ status: 'saved', stamp: STAMP });   // server back; phone never went offline
    await act(async () => { await vi.advanceTimersByTimeAsync(QUEUE_RETRY_MS); });

    expect(mocks.saveRoundChecked).toHaveBeenCalledTimes(1);
    expect(getQueue()).toHaveLength(0);
    expect(mocks.toast.success).toHaveBeenCalledWith('All offline changes synced');
  });

  it('keeps trying quietly while the server is still unreachable — no notice every 30 seconds', async () => {
    await saveWhileServerUnreachable();

    await act(async () => { await vi.advanceTimersByTimeAsync(QUEUE_RETRY_MS * 2); });

    expect(mocks.saveRoundChecked).toHaveBeenCalledTimes(2);
    expect(getQueue()).toHaveLength(1);
    expect(mocks.toast.info).not.toHaveBeenCalled();
    expect(mocks.toast.warning).not.toHaveBeenCalled();
  });

  it('sends at once when live updates reconnect', async () => {
    await saveWhileServerUnreachable();
    mocks.saveRoundChecked.mockResolvedValue({ status: 'saved', stamp: STAMP });

    await act(async () => { mocks.onSubscribe?.('SUBSCRIBED'); });

    expect(mocks.saveRoundChecked).toHaveBeenCalledTimes(1);
    expect(getQueue()).toHaveLength(0);
  });

  it('does nothing when nothing is waiting', async () => {
    mocks.fetchActivePatientsPage.mockResolvedValue({ patients: [patient], hasMore: false });
    render(<PatientProvider><Harness /></PatientProvider>);
    await screen.findByText('1');

    await act(async () => { await vi.advanceTimersByTimeAsync(QUEUE_RETRY_MS * 2); });

    expect(mocks.saveRoundChecked).not.toHaveBeenCalled();
  });
});

describe('shouldRetryQueue', () => {
  it('only while on screen, online and something is due', () => {
    expect(shouldRetryQueue({ visible: true, online: true, due: 1 })).toBe(true);
    expect(shouldRetryQueue({ visible: false, online: true, due: 1 })).toBe(false);
    expect(shouldRetryQueue({ visible: true, online: false, due: 1 })).toBe(false);
    expect(shouldRetryQueue({ visible: true, online: true, due: 0 })).toBe(false);
  });
});
