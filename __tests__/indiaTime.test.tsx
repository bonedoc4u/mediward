/**
 * Audit DATA-208: forms suggested UTC, 5½ hours behind India, so a death at
 * 02:00 was suggested as the evening before. Runs in India time everywhere.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { Gender, PacStatus, PatientStatus, type Patient } from '../types';

process.env.TZ = 'Asia/Kolkata';

const h = vi.hoisted(() => ({ app: {} as Record<string, unknown>, fluids: [] as unknown[], notes: [] as unknown[] }));
const add = vi.hoisted(() => ({ fluid: vi.fn(), blood: vi.fn(), wound: vi.fn() }));
vi.mock('../contexts/AppContext', () => ({
  useApp: () => h.app, usePatients: () => ({ patients: [] }),
  useConfig: () => ({ hospitalName: 'Test Hospital', department: 'Ortho', medications: [], showNews2: false }),
  useAuth: () => ({ user: { id: 'u1', name: 'Test Nurse', hospitalId: 'h1' }, viewingHospitalId: null }),
}));
vi.mock('../contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u1', name: 'Test Nurse', hospitalId: 'h1' }, viewingHospitalId: null }) }));
vi.mock('../utils/toast', () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() } }));
vi.mock('../services/pushNotifications', () => ({ showCriticalAlert: vi.fn() }));
vi.mock('../services/auditLog', () => ({ logAuditEvent: vi.fn() }));
vi.mock('../services/intakeOutputService', () => ({ fetchIntakeOutput: async () => h.fluids, addIntakeOutputEntry: add.fluid, deleteIntakeOutputEntry: vi.fn() }));
vi.mock('../services/bloodTransfusionService', () => ({ fetchBloodTransfusions: async () => [], addBloodTransfusion: add.blood, deleteBloodTransfusion: vi.fn() }));
vi.mock('../services/woundCareService', () => ({ fetchWoundCare: async () => [], addWoundCare: add.wound, deleteWoundCare: vi.fn() }));
vi.mock('../services/nursingNotesService', () => ({ fetchNursingNotes: async () => h.notes, addNursingNote: vi.fn() }));

import DischargeSummaryView from '../components/DischargeSummary';
import IntakeOutput from '../components/IntakeOutput';
import BloodTransfusion from '../components/BloodTransfusion';
import WoundCare from '../components/WoundCare';
import NursingNotes from '../components/NursingNotes';
import VitalsWidget from '../components/VitalsWidget';

const clock = (time: string) => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(`${time}+05:30`)); };
const box = (type: string) => document.querySelector<HTMLInputElement>(`input[type="${type}"]`)!;
const click = (name: RegExp) => act(async () => { fireEvent.click(screen.getAllByRole('button', { name })[0]); });
const show = (ui: React.ReactElement) => act(async () => { render(ui); });

const patient = (over: Partial<Patient> = {}): Patient => ({
  ipNo: 'TEST-1', name: 'Patient A', mobile: '', age: 40, gender: Gender.Male, ward: 'Ward 1', bed: '1',
  diagnosis: 'Fake fracture', comorbidities: [], doa: '2026-12-20', pacStatus: PacStatus.Pending,
  patientStatus: PatientStatus.Fit, dailyRounds: [], investigations: [], labResults: [], todos: [], ...over,
});
const updatePatient = vi.fn();
async function openForm(tab: RegExp, p = patient()) {
  h.app = { patients: [p], updatePatient, navigateTo: vi.fn(), navParams: { id: p.ipNo } };
  await show(<DischargeSummaryView />);
  await click(tab);
}
const typeDeath = (value: string) => act(() => { fireEvent.change(box('datetime-local'), { target: { value } }); });

beforeEach(() => { vi.clearAllMocks(); h.fluids = []; h.notes = []; });
afterEach(() => { vi.useRealTimers(); });

it('runs in India time', () => { expect(new Date(2026, 0, 1).getTimezoneOffset()).toBe(-330); });

describe('Death summary', () => {
  it('suggests no time, and cannot be saved without one', async () => {
    clock('2026-12-23T02:00:00');
    await openForm(/^Death Summary/);
    expect(box('datetime-local').value).toBe('');
    await click(/^Save Death Summary/);
    expect(screen.getByRole('alert')).toHaveTextContent('Enter the date and time of death.');
    expect(updatePatient).not.toHaveBeenCalled();
  });

  it.each([
    ['2026-12-23T02:01', 'in the future'],
    ['2026-12-19T23:59', 'before the date of admission'],
  ])('refuses %s: %s', async (time, why) => {
    clock('2026-12-23T02:00:00');
    await openForm(/^Death Summary/);
    typeDeath(time);
    await click(/^Save Death Summary/);
    expect(screen.getByRole('alert')).toHaveTextContent(why);
    expect(updatePatient).not.toHaveBeenCalled();
  });

  it('asks with the name and time first, then stores the day of death as the discharge date', async () => {
    clock('2026-12-23T02:00:00');
    await openForm(/^Death Summary/);
    typeDeath('2026-12-23T01:45');
    await click(/^Save Death Summary/);
    const question = screen.getByRole('dialog', { name: 'Is this time of death correct?' });
    expect(question).toHaveTextContent('Patient A');
    expect(question).toHaveTextContent(/23 Dec 2026, 1:45 am/i);
    expect(question).toHaveTextContent('discharged list');
    await click(/^Go back/);
    expect(updatePatient).not.toHaveBeenCalled();
    await click(/^Save Death Summary/);
    await click(/^Yes, save/);
    expect(updatePatient.mock.calls[0][0]).toMatchObject({
      dod: '2026-12-23', patientStatus: PatientStatus.Discharged, deathSummary: { dateTimeOfDeath: '2026-12-23T01:45' },
    });
  });
});

it.each(['2026-12-23T02:00', '2026-12-23T05:29', '2026-12-23T05:31', '2026-12-23T15:00'])('DAMA at %s suggests that time', async now => {
  clock(`${now}:00`);
  await openForm(/^DAMA/);
  expect(box('datetime-local').value).toBe(now);
});

describe('before 05:30, today is today', () => {
  beforeEach(() => clock('2026-12-23T02:00:00'));

  it('blood transfusion', async () => {
    await show(<BloodTransfusion patientIpNo="TEST-1" />); await click(/add/i);
    expect(box('date').value).toBe('2026-12-23');
  });

  it('wound care', async () => {
    await show(<WoundCare patientIpNo="TEST-1" />); await click(/add/i);
    expect(box('date').value).toBe('2026-12-23');
  });

  it('fluid balance suggests now, counted from when the form is opened', async () => {
    await show(<IntakeOutput patientIpNo="TEST-1" />);
    clock('2026-12-23T02:20:00');
    await click(/add entry/i);
    expect(box('datetime-local').value).toBe('2026-12-23T02:20');
  });

  it('fluid balance adds up midnight to midnight', async () => {
    const entry = (id: string, at: string, amountMl: number) => ({ id, patientIpNo: 'TEST-1', type: 'intake', category: 'Oral', amountMl, recordedAt: new Date(`${at}+05:30`).toISOString() });
    h.fluids = [entry('c', '2026-12-23T06:00:00', 300), entry('b', '2026-12-23T00:10:00', 200), entry('a', '2026-12-22T23:50:00', 100)];
    await show(<IntakeOutput patientIpNo="TEST-1" />);
    expect(screen.getByText('500 mL in')).toBeInTheDocument();
    expect(screen.getByText('100 mL in')).toBeInTheDocument();
  });

  it('nursing notes are listed under their own day', async () => {
    h.notes = [{ id: 'n', patientIpNo: 'TEST-1', shift: 'Night', note: 'Fake note', createdAt: '2026-12-22T20:30:00+00:00' }];
    await show(<NursingNotes patientIpNo="TEST-1" hospitalId="h1" />);
    expect(screen.getByText('2026-12-23')).toBeInTheDocument();
  });
});

describe('Vital signs: shown and stored as the same moment', () => {
  const save = async (typed?: string) => {
    clock('2026-12-23T02:00:00');
    const onAdd = vi.fn().mockResolvedValue(undefined);
    await show(<VitalsWidget vitals={[]} onAdd={onAdd} patientIpNo="TEST-1" />);
    await click(/Record/);
    expect(box('datetime-local').value).toBe('2026-12-23T02:00');
    if (typed) typeDeath(typed);
    await click(/^Save$/);
    return onAdd.mock.calls[0][0].timestamp;
  };
  it('left as suggested', async () => { expect(await save()).toBe('2026-12-22T20:30:00.000Z'); });
  it('typed', async () => { expect(await save('2026-12-23T01:00')).toBe('2026-12-22T19:30:00.000Z'); });
});
