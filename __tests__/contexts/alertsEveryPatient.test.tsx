/**
 * Regression: critical alerts were checked once, on the 50 newest admitted
 * patients. An older patient, or one who became critical while the app was
 * open, never raised one. The same cut-off hid admitted patients from Daily
 * Rounds, PAC and Labs, with nothing on screen to say so.
 * Uses the real providers and the real alert check.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, act, waitFor } from '@testing-library/react';
import { AuthUser, Patient, PatientStatus, PacStatus, Gender } from '../../types';

type LiveUpdate = (payload: { eventType: string; new: object; old: object }) => Promise<void>;
const mocks = vi.hoisted(() => ({
  page: vi.fn(), all: vi.fn(), active: vi.fn(), byId: vi.fn(),
  live: null as unknown,
}));
const auth = vi.hoisted(() => ({
  user: null as Partial<AuthUser> | null, viewingHospitalId: null as string | null, selectedUnit: null as string | null,
}));

vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ ...auth }) }));
vi.mock('../../lib/supabase', () => {
  const channel: Record<string, unknown> = {};
  channel.on = (_event: string, _filter: object, handler: unknown) => { mocks.live = handler; return channel; };
  channel.subscribe = () => channel;
  return { supabase: { channel: () => channel, removeChannel: vi.fn(), from: vi.fn() } };
});
vi.mock('../../services/patientService', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/patientService')>()),
  fetchActivePatientsPage: mocks.page, fetchActivePatients: mocks.active,
  fetchAllPatients: mocks.all, fetchPatientById: mocks.byId,
}));
vi.mock('../../services/labsService', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/labsService')>()),
  fetchLabsForPatients: vi.fn().mockResolvedValue({}),
}));
vi.mock('../../services/auditLog', () => ({ logAuditEvent: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn(), dismiss: vi.fn() }));
vi.mock('../../utils/toast', () => ({ toast }));
vi.mock('../../utils/capacitorInit', () => ({ hapticSuccess: vi.fn() }));

import { PatientProvider, usePatients } from '../../contexts/PatientContext';
import { UIProvider } from '../../contexts/UIContext';
import { clearMainQueue } from '../../services/syncQueue';
import { saveAllCache } from '../../services/patientCache';
import { checkAndNotifyAlerts } from '../../services/pushNotifications';
import { todayYmd } from '../../utils/dates';
import { LIST_REFRESH_AFTER_MS } from '../../utils/saveConflict';

const make = (n: number, unit: string, patientStatus = PatientStatus.Fit, hospitalId = 'h-1'): Patient => ({
  ipNo: `TEST-${n}`, name: `Patient ${n}`, mobile: '', age: 50, gender: Gender.Male, ward: 'Male Ward', bed: '1',
  diagnosis: 'Test', comorbidities: [], doa: '2026-12-20', hospitalId, version: 1, unit,
  pacStatus: PacStatus.Fit, patientStatus, dailyRounds: [], investigations: [], labResults: [], todos: [],
});
const ADMITTED = Array.from({ length: 60 }, (_, i) => make(i, i % 2 ? 'OT1' : 'OT2'));
const GONE = [make(900, 'OT1', PatientStatus.Discharged), make(901, 'OT2', PatientStatus.Discharged)];
const inUnit = (list: Patient[], unit?: string) => list.filter(p => !unit || p.unit === unit);

let api!: ReturnType<typeof usePatients>;
const Harness: React.FC = () => { api = usePatients(); return null; };
const tree = () => <PatientProvider><UIProvider><Harness /></UIProvider></PatientProvider>;
const open = (hash: string) => { window.location.hash = hash; return render(tree()); };
const settle = () => act(async () => { await new Promise(r => setTimeout(r, 30)); });
const admitted = () => api.patients.filter(p => p.patientStatus !== PatientStatus.Discharged).length;
const resident = { id: 'u-1', name: 'Test Resident', role: 'resident' as const, hospitalId: 'h-1' };
const admin = { ...resident, role: 'admin' as const };
const wakePhone = async () => {
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + LIST_REFRESH_AFTER_MS + 1000);
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  await settle();
};

let shown: string[] = [];
class FakeNotification {
  static permission = 'granted';
  constructor(title: string) { shown.push(title); }
}
const critical = (p: Patient): Patient => ({
  ...p, bed: `C-${p.ipNo}`, procedure: 'ORIF', plannedDos: todayYmd(), pacStatus: PacStatus.Pending,
});
/** From now on the server has these patients as critical. */
const makeCritical = (...ipNos: string[]) => {
  const list = [...ADMITTED, ...GONE].map(p => ipNos.includes(p.ipNo) ? critical(p) : p);
  const now = list.filter(p => p.patientStatus !== PatientStatus.Discharged);
  mocks.page.mockImplementation(async (unit?: string) => (
    { patients: inUnit(now, unit).slice(0, 50), hasMore: inUnit(now, unit).length > 50 }));
  mocks.active.mockImplementation(async (unit?: string) => inUnit(now, unit));
  mocks.all.mockImplementation(async (unit?: string) => inUnit(list, unit));
};
const alertFor = (ipNo: string) => `⚠️ Male Ward · Bed C-${ipNo}`;
const liveUpdate = async (row: Patient) => {
  mocks.byId.mockResolvedValue(row);
  await act(async () => {
    await (mocks.live as LiveUpdate)({ eventType: 'UPDATE', new: { ip_no: row.ipNo, unit: row.unit }, old: {} });
  });
  await settle();
};
const originalHash = window.location.hash;

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  clearMainQueue();
  shown = [];
  vi.stubGlobal('Notification', FakeNotification);
  Object.assign(auth, { user: resident, viewingHospitalId: null, selectedUnit: null });
  mocks.page.mockImplementation(async (unit?: string) => {
    const list = inUnit(ADMITTED, unit);
    return { patients: list.slice(0, 50), hasMore: list.length > 50 };
  });
  mocks.active.mockImplementation(async (unit?: string) => inUnit(ADMITTED, unit));
  mocks.all.mockImplementation(async (unit?: string) => {
    // The database gives signed-out visitors no access to patients.
    if (!auth.user) throw new Error('permission denied for table patients');
    return inUnit([...ADMITTED, ...GONE], unit);
  });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); window.location.hash = originalHash; });

describe('every admitted patient is loaded, whichever screen is open', () => {
  it.each(['rounds', 'round-mode', 'pac', 'labs'])('#/%s', async (view) => {
    open(`#/${view}`);
    await waitFor(() => expect(admitted()).toBe(60));
    expect(api.hasMore).toBe(false);
  });

  it('asks only once when the first page already holds everyone', async () => {
    mocks.page.mockResolvedValue({ patients: ADMITTED.slice(0, 20), hasMore: false });
    open('#/rounds');
    await settle();
    expect(mocks.active).not.toHaveBeenCalled();
  });

  it('says so when the rest could not be loaded', async () => {
    mocks.active.mockRejectedValue(new Error('Failed to fetch'));
    open('#/rounds');
    await waitFor(() => expect(toast.warning).toHaveBeenCalledWith(expect.stringContaining('newest 50'), expect.anything()));
    expect(admitted()).toBe(50);
  });
});

describe('critical alerts', () => {
  it.each(['dashboard', 'rounds'])('cover patients beyond the first 50, once each (#/%s)', async (view) => {
    makeCritical('TEST-2', 'TEST-55');
    open(`#/${view}`);
    await waitFor(() => expect(admitted()).toBe(60));
    await settle();
    expect([...shown].sort()).toEqual([alertFor('TEST-2'), alertFor('TEST-55')]);
  });

  it('a patient who became critical before the phone woke', async () => {
    open('#/rounds');
    await waitFor(() => expect(admitted()).toBe(60));
    expect(shown).toEqual([]);
    makeCritical('TEST-55');
    await wakePhone();
    expect(shown).toEqual([alertFor('TEST-55')]);
  });

  it('a patient who becomes critical while the app is open, once', async () => {
    open('#/rounds');
    await waitFor(() => expect(admitted()).toBe(60));
    await liveUpdate(critical(ADMITTED[55]));
    await liveUpdate(critical(ADMITTED[55]));
    expect(shown).toEqual([alertFor('TEST-55')]);
  });

  it('never for a discharged patient', async () => {
    makeCritical('TEST-900');
    open('#/discharge');
    await waitFor(() => expect(api.fullListStatus).toBe('ready'));
    await checkAndNotifyAlerts([critical(GONE[0])], 'h-1');
    expect(shown).toEqual([]);
  });

  it('never from the old copy saved on the phone', async () => {
    saveAllCache([critical(ADMITTED[55])], 'h-1');
    mocks.page.mockRejectedValue(new Error('Failed to fetch'));
    mocks.all.mockRejectedValue(new Error('Failed to fetch'));
    open('#/dashboard');
    await waitFor(() => expect(api.fullListStatus).toBe('failed'));
    expect(admitted()).toBe(1);
    expect(shown).toEqual([]);
  });

  it('only for the unit an admin has chosen', async () => {
    Object.assign(auth, { user: admin, selectedUnit: 'OT2' });
    makeCritical('TEST-2', 'TEST-55'); // OT2, OT1
    open('#/dashboard');
    await waitFor(() => expect(api.fullListStatus).toBe('ready'));
    await liveUpdate(critical(ADMITTED[53])); // OT1
    expect(shown).toEqual([alertFor('TEST-2')]);
  });

  it('not for a unit, or after a sign-out, that came while the patient was being fetched', async () => {
    auth.user = admin;
    const view = open('#/dashboard');
    await waitFor(() => expect(api.fullListStatus).toBe('ready'));
    let answer!: (p: Patient) => void;
    mocks.byId.mockImplementation(() => new Promise<Patient>(r => { answer = r; }));
    const send = () => { void (mocks.live as LiveUpdate)({ eventType: 'UPDATE', new: { ip_no: 'TEST-55', unit: 'OT1' }, old: {} }); };
    send();
    auth.selectedUnit = 'OT2'; view.rerender(tree());
    await act(async () => { answer(critical(ADMITTED[55])); });
    await settle();
    auth.selectedUnit = 'OT1'; view.rerender(tree());
    await settle();
    send();
    auth.user = null; view.rerender(tree());
    await act(async () => { answer(critical(ADMITTED[55])); });
    await settle();
    expect(shown).toEqual([]);
  });

  it("never for another hospital's patient", async () => {
    mocks.page.mockResolvedValue({ patients: [], hasMore: false });
    mocks.all.mockResolvedValue([critical(make(1, 'OT1', PatientStatus.Fit, 'h-2'))]);
    open('#/dashboard');
    await waitFor(() => expect(api.fullListStatus).toBe('ready'));
    await settle();
    expect(shown).toEqual([]);
  });
});
