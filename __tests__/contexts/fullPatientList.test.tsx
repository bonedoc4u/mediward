/**
 * Regression: opening or refreshing the app on a screen that needs every
 * patient (Discharge, dashboard…) showed only the first page of admitted
 * patients. The first-page request, sent last, cancelled the full one and
 * nothing asked again. Also covers what the "newest request wins" rule is for:
 * an admin's unit choice must never be replaced by a wider, older answer.
 * Uses the real UIProvider and PatientProvider together: the fault was in how
 * they interact, so mocking either one hides it.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, act, waitFor } from '@testing-library/react';
import { AuthUser, Patient, PatientStatus, PacStatus, Gender } from '../../types';

const mocks = vi.hoisted(() => ({ page: vi.fn(), all: vi.fn(), active: vi.fn(), upsert: vi.fn() }));
const auth = vi.hoisted(() => ({
  user: null as Partial<AuthUser> | null, viewingHospitalId: null as string | null, selectedUnit: null as string | null,
}));

vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ ...auth }) }));
vi.mock('../../lib/supabase', () => {
  const channel: Record<string, unknown> = {};
  channel.on = () => channel;
  channel.subscribe = () => channel;
  return { supabase: { channel: () => channel, removeChannel: vi.fn(), from: vi.fn() } };
});
vi.mock('../../services/patientService', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/patientService')>()),
  fetchActivePatientsPage: mocks.page, fetchActivePatients: mocks.active,
  fetchAllPatients: mocks.all, upsertPatient: mocks.upsert,
}));
vi.mock('../../services/labsService', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/labsService')>()),
  fetchLabsForPatients: vi.fn().mockResolvedValue({}),
}));
vi.mock('../../services/auditLog', () => ({ logAuditEvent: vi.fn() }));
vi.mock('../../services/pushNotifications', () => ({
  registerServiceWorker: vi.fn().mockResolvedValue(undefined),
  checkAndNotifyAlerts: vi.fn(),
  clearShownAlerts: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../../utils/toast', () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn(), dismiss: vi.fn() },
}));
vi.mock('../../utils/capacitorInit', () => ({ hapticSuccess: vi.fn() }));

import { PatientProvider, usePatients } from '../../contexts/PatientContext';
import { UIProvider, useUI } from '../../contexts/UIContext';
import { clearMainQueue, enqueue } from '../../services/syncQueue';
import { saveAllCache } from '../../services/patientCache';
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
let ui!: ReturnType<typeof useUI>;
const Harness: React.FC = () => { api = usePatients(); ui = useUI(); return null; };
const tree = () => <PatientProvider><UIProvider><Harness /></UIProvider></PatientProvider>;
const open = (hash: string) => { window.location.hash = hash; return render(tree()); };
const settle = () => act(async () => { await new Promise(r => setTimeout(r, 30)); });
const admitted = () => api.patients.filter(p => p.patientStatus !== PatientStatus.Discharged).length;
const discharged = () => api.patients.filter(p => p.patientStatus === PatientStatus.Discharged).length;
const units = () => [...new Set(api.patients.map(p => p.unit))].sort();
const resident = { id: 'u-1', name: 'Test Resident', role: 'resident' as const, hospitalId: 'h-1' };
const admin = { ...resident, role: 'admin' as const };
const wakePhone = async () => {
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + LIST_REFRESH_AFTER_MS + 1000);
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  await settle();
};
const originalHash = window.location.hash;

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  clearMainQueue();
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
  mocks.upsert.mockResolvedValue(2);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); window.location.hash = originalHash; });

describe('the full patient list is loaded however the screen was opened', () => {
  it.each(['discharge', 'master', 'dashboard'])('opening the app directly on #/%s', async (view) => {
    open(`#/${view}`);
    await waitFor(() => expect(discharged()).toBe(2));
    expect(admitted()).toBe(60);
    expect(api.fullListStatus).toBe('ready');
    expect(api.hasMore).toBe(false);
  });

  it('changing the address by hand', async () => {
    open('#/rounds');
    await settle();
    expect(mocks.all).not.toHaveBeenCalled();
    await act(async () => { window.location.hash = '#/discharge'; });
    await waitFor(() => expect(discharged()).toBe(2));
  });

  it('signing in on a screen that needs it', async () => {
    auth.user = null;
    const view = open('#/dashboard');
    await settle();
    auth.user = resident;
    view.rerender(tree());
    await waitFor(() => expect(admitted()).toBe(60));
  });

  it('the side menu still works, and asks once', async () => {
    open('#/rounds');
    await settle();
    act(() => ui.navigateTo('discharge'));
    await waitFor(() => expect(discharged()).toBe(2));
    act(() => ui.navigateTo('dashboard'));
    await settle();
    expect(mocks.all).toHaveBeenCalledTimes(1);
  });

  it('is still complete after offline changes are sent', async () => {
    open('#/discharge');
    await waitFor(() => expect(discharged()).toBe(2));
    enqueue('upsert_patient', { patient: ADMITTED[0] });
    await act(async () => { window.dispatchEvent(new Event('online')); });
    await settle();
    expect(mocks.upsert).toHaveBeenCalled();
    expect(discharged()).toBe(2);
  });
});

describe('a full list that could not be loaded', () => {
  it('says so, and can be tried again', async () => {
    mocks.all.mockRejectedValueOnce(new Error('Failed to fetch'));
    open('#/discharge');
    await waitFor(() => expect(api.fullListStatus).toBe('failed'));
    await act(async () => { await api.loadAllPatients(); });
    expect(api.fullListStatus).toBe('ready');
    expect(discharged()).toBe(2);
  });

  it('shows the copy saved on the phone, for the chosen unit only', async () => {
    saveAllCache([...ADMITTED, ...GONE], 'h-1');
    Object.assign(auth, { user: admin, selectedUnit: 'OT1' });
    mocks.page.mockRejectedValue(new Error('Failed to fetch'));
    mocks.all.mockRejectedValue(new Error('Failed to fetch'));
    open('#/discharge');
    await waitFor(() => expect(api.fullListStatus).toBe('failed'));
    expect(discharged()).toBe(1);
    expect(units()).toEqual(['OT1']);
    expect(api.isStale).toBe(true);
  });
});

describe("an admin's unit choice", () => {
  it('is not replaced by a wider full list that answers late', async () => {
    let answerWide!: (list: Patient[]) => void;
    mocks.all.mockImplementationOnce(() => new Promise<Patient[]>(r => { answerWide = r; }));
    auth.user = admin;
    const view = open('#/discharge');
    await waitFor(() => expect(mocks.all).toHaveBeenCalledTimes(1));
    auth.selectedUnit = 'OT1';
    view.rerender(tree());
    await waitFor(() => expect(discharged()).toBe(1));
    await act(async () => { answerWide([...ADMITTED, ...GONE]); });
    expect(units()).toEqual(['OT1']);
    expect(discharged()).toBe(1);
  });

  it('is not widened by a "Load more" that answers late', async () => {
    Object.assign(auth, { user: admin, selectedUnit: 'all' });
    // Every admitted patient is loaded by itself now; the button is left for when that fails.
    mocks.active.mockRejectedValue(new Error('Failed to fetch'));
    const view = open('#/rounds');
    await waitFor(() => expect(api.hasMore).toBe(true));
    let answerMore!: (r: { patients: Patient[]; hasMore: boolean }) => void;
    mocks.page.mockImplementationOnce(() => new Promise(r => { answerMore = r; }));
    act(() => { void api.loadMorePatients(); });
    auth.selectedUnit = 'OT1';
    view.rerender(tree());
    await waitFor(() => expect(units()).toEqual(['OT1']));
    await act(async () => { answerMore({ patients: ADMITTED.slice(50), hasMore: false }); });
    expect(units()).toEqual(['OT1']);
  });

  it('keeps the discharged patients of that unit, also after the phone wakes', async () => {
    Object.assign(auth, { user: admin, selectedUnit: 'all' });
    const view = open('#/discharge');
    await waitFor(() => expect(discharged()).toBe(2));
    auth.selectedUnit = 'OT1';
    view.rerender(tree());
    await waitFor(() => expect(discharged()).toBe(1));
    await wakePhone();
    expect(units()).toEqual(['OT1']);
    expect(discharged()).toBe(1);
  });

  it('survives switching away and straight back', async () => {
    Object.assign(auth, { user: admin, selectedUnit: 'OT1' });
    const view = open('#/discharge');
    await waitFor(() => expect(mocks.page).toHaveBeenCalled());
    auth.selectedUnit = 'OT2'; view.rerender(tree());
    auth.selectedUnit = 'OT1'; view.rerender(tree());
    await waitFor(() => expect(api.fullListStatus).toBe('ready'));
    expect(units()).toEqual(['OT1']);
    expect(discharged()).toBe(1);
  });
});

describe('a superadmin viewing one hospital', () => {
  it('is given that hospital only, from the server and from the saved copy', async () => {
    Object.assign(auth, { user: { ...resident, role: 'superadmin' }, viewingHospitalId: 'h-2' });
    saveAllCache([make(1, 'OT1', PatientStatus.Discharged, 'h-2'), ...GONE], 'h-2');
    mocks.page.mockResolvedValue({ patients: [], hasMore: false });
    mocks.all.mockRejectedValue(new Error('Failed to fetch'));
    open('#/discharge');
    await waitFor(() => expect(api.fullListStatus).toBe('failed'));
    expect(mocks.all.mock.calls.every(call => call[1] === 'h-2')).toBe(true);
    expect(api.patients.map(p => p.hospitalId)).toEqual(['h-2']);
  });
});
