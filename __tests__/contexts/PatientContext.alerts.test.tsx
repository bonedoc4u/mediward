/**
 * Regression (iPhone check, 11 Dec 2026): loading the ward list asked for
 * notification permission straight after sign-in. It must never ask on load;
 * alerts are shown only if they were already allowed.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import { Patient, PatientStatus, PacStatus, Gender, DailyRound } from '../../types';

const mocks = vi.hoisted(() => ({
  saveRoundChecked: vi.fn(),
  fetchActivePatientsPage: vi.fn(),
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
  channel.subscribe = () => channel;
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
const push = vi.hoisted(() => ({
  registerServiceWorker: vi.fn().mockResolvedValue(undefined),
  requestNotificationPermission: vi.fn().mockResolvedValue(true),
  checkAndNotifyAlerts: vi.fn(),
}));
vi.mock('../../services/pushNotifications', () => push);
vi.mock('../../utils/toast', () => ({ toast: mocks.toast }));
vi.mock('../../utils/capacitorInit', () => ({ hapticSuccess: vi.fn() }));

import { PatientProvider, usePatients } from '../../contexts/PatientContext';
import { clearMainQueue, clearDeadLetterQueue } from '../../services/syncQueue';

const DATE = '2026-11-13';

const basePatient: Patient = {
  ipNo: 'TEST-01', name: 'Patient A', mobile: '', age: 68, gender: Gender.Female, ward: 'Female Ward', bed: '04',
  diagnosis: '# NOF', comorbidities: [], doa: '2026-11-10', hospitalId: 'h-1', version: 1,
  pacStatus: PacStatus.Fit, patientStatus: PatientStatus.Fit,
  dailyRounds: [], investigations: [], labResults: [], todos: [],
};

let api!: ReturnType<typeof usePatients>;
const Harness: React.FC = () => {
  api = usePatients();
  const today = api.patients[0]?.dailyRounds.find(r => r.date === DATE);
  return (
    <div>
      <p data-testid="loaded">{api.patients.length}</p>
      <p data-testid="note">{today?.roundNote ?? '(none)'}</p>
      <p data-testid="by">{today?.roundNoteBy ?? '(nobody)'}</p>
      <p data-testid="orders">{(today?.todos ?? []).map(t => t.task).join(',')}</p>
    </div>
  );
};

async function renderWard(rounds: DailyRound[] = []) {
  mocks.fetchActivePatientsPage.mockResolvedValue({ patients: [{ ...basePatient, dailyRounds: rounds }], hasMore: false });
  render(<PatientProvider><Harness /></PatientProvider>);
  await screen.findByText('1');
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  clearMainQueue();
  clearDeadLetterQueue();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('PatientContext — loading the ward list', () => {
  it('never asks for notification permission; shows alerts only if already allowed', async () => {
    await renderWard();
    await act(async () => { await Promise.resolve(); });

    expect(push.requestNotificationPermission).not.toHaveBeenCalled();
    expect(push.checkAndNotifyAlerts).toHaveBeenCalled();
  });
});
