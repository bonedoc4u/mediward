/**
 * Audit F9: two patients could be put in one bed with no warning. Each screen
 * that puts a patient in a bed must ask first, and save nothing until answered.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { Gender, PacStatus, PatientStatus, type Patient } from '../../../types';

const h = vi.hoisted(() => ({
  patients: [] as unknown[], rows: [] as unknown[], serverFails: false, navId: '' as string | undefined, unit: 'OR1' as string | undefined,
  hold: null as Promise<void> | null, filters: [] as unknown[][],
  updatePatient: vi.fn(), navigateTo: vi.fn(), warning: vi.fn(),
}));

vi.mock('../../../lib/supabase', () => {
  const query: Record<string, unknown> = {};
  for (const m of ['select', 'eq', 'is', 'not']) query[m] = (...args: unknown[]) => { h.filters.push([m, ...args]); return query; };
  query.limit = async () => {
    await h.hold;
    return h.serverFails ? { data: null, error: { message: 'network request failed' } } : { data: h.rows, error: null };
  };
  return { supabase: { from: () => query, rpc: async () => ({ data: null, error: null }), functions: { invoke: vi.fn() } } };
});
vi.mock('../../../utils/toast', () => ({ toast: { warning: h.warning, error: vi.fn(), success: vi.fn(), info: vi.fn() } }));
vi.mock('../../../contexts/AppContext', () => {
  const ward = (name: string, sortOrder: number) => ({ name, active: true, sortOrder, unit: [], isIcu: false });
  const config = { labTypes: [], wards: [ward('Ortho A', 1), ward('Ortho B', 2)], unitOptions: ['OR1', 'OR2'], hospitalName: 'Test Hospital', icuWardNames: new Set(), medications: [], comorbidities: [], customTodoShortcuts: [] };
  const user = () => ({ id: 'u-1', name: 'Test Resident', role: 'resident', unit: h.unit, hospitalId: 'h-1' });
  const patients = () => ({ patients: h.patients, updatePatient: h.updatePatient, renamePatientIpNo: vi.fn(), forceReconnect: vi.fn(), loadPatientLabs: vi.fn(), loadAllPatients: vi.fn(), addSurgery: vi.fn(), deletePatient: vi.fn(), fullListStatus: 'ready' });
  return {
    useConfig: () => config, useAuth: () => ({ user: user() }), usePatients: patients,
    useApp: () => ({ ...patients(), user: user(), navParams: { id: h.navId }, navigateTo: h.navigateTo }),
  };
});
vi.mock('../../../contexts/ConfigContext', async () => ({ useConfig: (await import('../../../contexts/AppContext')).useConfig }));
vi.mock('../../../contexts/AuthContext', async () => ({ useAuth: (await import('../../../contexts/AppContext')).useAuth }));
vi.mock('../../../hooks/useComorbidityPresets', () => ({ useComorbidityPresets: () => ({ comorbidityMap: {}, saveComorbidityMap: vi.fn() }) }));
vi.mock('../../../src/features/permissions/WriteArea', () => ({ default: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => false } }));
vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} disconnect() {} });
vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
Element.prototype.scrollIntoView = vi.fn();
for (const m of ['ComorbiditiesSection', 'DemographicsSection', 'SurgicalHistorySection', 'FractureClassificationSection', 'RadiologyPanel']) {
  vi.doMock(`../../../components/patient/${m}`, () => ({ default: () => null }));
}
const { default: PatientDetail } = await import('../../../components/PatientDetail');
const { default: MoveBedSheet } = await import('../../../components/patient/MoveBedSheet');
const { default: AddPatientModal } = await import('../../../components/AddPatientModal');
const { default: DischargeSummary } = await import('../../../components/DischargeSummary');

const person = (ipNo: string, name: string, more: Partial<Patient> = {}): Patient => ({
  ipNo, name, mobile: '', age: 45, gender: Gender.Male, ward: 'Ortho A', bed: '3', unit: 'OR1', hospitalId: 'h-1', version: 1,
  diagnosis: '# NOF', comorbidities: [], allergies: [], noKnownAllergies: true, doa: '2026-11-10', pacStatus: PacStatus.Fit,
  patientStatus: PatientStatus.Fit, dailyRounds: [], investigations: [], labResults: [], todos: [], ...more,
} as Patient);
const row = (p: Patient) => ({ ip_no: p.ipNo, name: p.name, age: p.age, gender: p.gender, ward: p.ward, bed: p.bed, unit: p.unit, patient_status: p.patientStatus });

const A = person('TEST-A', 'Patient A');
const HOLDER = person('TEST-B', 'Patient B', { bed: '04' });
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const taken = () => screen.findByRole('dialog', { name: /is taken/ });

beforeEach(() => {
  Object.assign(h, { patients: [A, HOLDER], rows: [row(A), row(HOLDER)], serverFails: false, navId: undefined, unit: 'OR1', hold: null, filters: [] });
  [h.updatePatient, h.navigateTo, h.warning].forEach(f => f.mockReset());
  sessionStorage.clear();
});

describe('Move bed', () => {
  const open = () => {
    const onSave = vi.fn(); const onClose = vi.fn();
    const view = render(<MoveBedSheet patient={A} wardOptions={['Ortho A', 'Ortho B']} onSave={onSave} onClose={onClose} />);
    return { onSave, onClose, ...view };
  };
  const type = (bed: string) => fireEvent.change(screen.getByRole('textbox'), { target: { value: bed } });

  it('says who has the bed, and saves nothing until answered', async () => {
    const { onSave, onClose } = open();
    type('4'); click('Confirm move');
    expect(await taken()).toHaveTextContent('Patient B, 45 M, Ortho A bed 04');
    expect(onSave).not.toHaveBeenCalled();
    click('Choose another bed');
    await waitFor(() => expect(screen.queryByText(/is taken/)).toBeNull());
    expect(onSave).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });
  it('"Use this bed anyway" saves', async () => {
    const { onSave } = open();
    type('4'); click('Confirm move');
    await taken(); click('Use this bed anyway');
    await waitFor(() => expect(onSave).toHaveBeenCalledWith('4', 'Ortho A', A));
  });
  it('a free bed is saved without a question, and only this hospital and ward are asked about', async () => {
    const { onSave } = open();
    type('9'); click('Confirm move');
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(h.filters).toContainEqual(['eq', 'hospital_id', 'h-1']);
    expect(h.filters).toContainEqual(['eq', 'ward', 'Ortho A']);
    expect(h.warning).not.toHaveBeenCalled();
  });
  it('a patient of another unit is found on the server, and not named', async () => {
    h.rows.push(row(person('TEST-C', 'Hidden Name', { bed: '7', unit: 'OR2' })));
    open(); type('7'); click('Confirm move');
    const dialog = await taken();
    expect(dialog).toHaveTextContent('a patient in unit OR2');
    expect(dialog).not.toHaveTextContent('Hidden Name');
  });
  it('without an answer from the server it goes by this phone, and says so', async () => {
    h.serverFails = true;
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { onSave } = open();
    type('4'); click('Confirm move');
    expect(await taken()).toHaveTextContent('Patient B');
    click('Choose another bed');
    await waitFor(() => expect(screen.queryByText(/is taken/)).toBeNull());
    type('7'); click('Confirm move');
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(h.warning).toHaveBeenCalledWith(expect.stringContaining('only against the patients on this phone'));
  });
  it('closed while checking: nothing is saved, and it says so', async () => {
    let answer = () => {};
    h.hold = new Promise(resolve => { answer = resolve; });
    const { onSave, unmount } = open();
    type('9'); click('Confirm move');
    unmount();
    await act(async () => { answer(); await h.hold; });
    await waitFor(() => expect(h.warning).toHaveBeenCalledWith(expect.stringContaining('Nothing was saved')));
    expect(onSave).not.toHaveBeenCalled();
  });
});

describe('Return to Ward', () => {
  it('a taken bed offers another one, then returns the patient there', async () => {
    const home = person('TEST-A', 'Patient A', { bed: '4', patientStatus: PatientStatus.WentHome });
    h.patients = [home, HOLDER]; h.navId = 'TEST-A';
    render(<PatientDetail />);
    click('Return to Ward');
    await taken(); click('Choose another bed');
    fireEvent.change(await screen.findByDisplayValue('4'), { target: { value: '9' } });
    expect(h.updatePatient).not.toHaveBeenCalled();
    click('Return to ward');
    await waitFor(() => expect(h.updatePatient).toHaveBeenCalledTimes(1));
    expect(h.updatePatient.mock.calls[0][0]).toMatchObject({ bed: '9', ward: 'Ortho A', patientStatus: PatientStatus.Review });
  });
  it('a free bed returns the patient at once', async () => {
    h.patients = [person('TEST-A', 'Patient A', { bed: '8', patientStatus: PatientStatus.WentHome })]; h.navId = 'TEST-A';
    render(<PatientDetail />);
    click('Return to Ward');
    await waitFor(() => expect(h.updatePatient).toHaveBeenCalledTimes(1));
    expect(h.updatePatient.mock.calls[0][0]).toMatchObject({ bed: '8', patientStatus: PatientStatus.Review });
  });
});

it('Readmit: a taken bed asks before the patient is back on the ward', async () => {
  h.patients = [person('TEST-A', 'Patient A', { bed: '4', patientStatus: PatientStatus.Discharged, dod: '2026-11-20' }), HOLDER];
  render(<DischargeSummary />);
  fireEvent.click(screen.getAllByRole('button', { name: /readmit/i })[0]);
  await taken();
  expect(h.updatePatient).not.toHaveBeenCalled();
  click('Use this bed anyway');
  await waitFor(() => expect(h.updatePatient).toHaveBeenCalledTimes(1));
  expect(h.updatePatient.mock.calls[0][0]).toMatchObject({ bed: '4', patientStatus: PatientStatus.Fit, dod: undefined });
});

describe('the patient form', () => {
  const field = (label: RegExp) => screen.getAllByText(label).find(n => n.tagName === 'LABEL')!.parentElement!.querySelector('input, textarea') as HTMLInputElement;
  const set = (label: RegExp, value: string) => fireEvent.change(field(label), { target: { value } });

  it('admission: asks on the first step, and stays there for another bed', async () => {
    render(<AddPatientModal isOpen onClose={vi.fn()} onSave={vi.fn()} initialData={null} />);
    set(/IP Number/, 'TEST-NEW'); set(/^Bed/, '4');
    click(/next/i);
    await taken(); click('Choose another bed');
    expect(await screen.findByRole('alert')).toHaveTextContent('Choose another bed.');
    expect(field(/^Bed/).value).toBe('4');
    set(/^Bed/, '9'); click(/next/i);
    await waitFor(() => expect(screen.getAllByText(/Patient Name/).length).toBeGreaterThan(0));
    expect(screen.queryByText(/is taken/)).toBeNull();
  });

  const save = async (change: () => void) => {
    const onSave = vi.fn();
    render(<AddPatientModal isOpen onClose={vi.fn()} onSave={onSave} initialData={{ ...HOLDER, ipNo: 'TEST-A' }} />);
    change();
    click(/next/i);
    return onSave;
  };
  it('editing: the bed was not changed → no question, even if it is shared', async () => {
    const onSave = await save(() => {});
    click(/next/i); click('Update Patient');
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(h.filters).toEqual([]);
  });
  it('editing: a changed bed that is taken asks once, not again at the end', async () => {
    h.patients = [HOLDER, person('TEST-D', 'Patient D', { bed: '6' })]; h.rows = h.patients.map(p => row(p as Patient));
    const onSave = await save(() => set(/^Bed/, '6'));
    await taken(); click('Use this bed anyway');
    await waitFor(() => expect(screen.getAllByText(/Patient Name/).length).toBeGreaterThan(0));
    click(/next/i); click('Update Patient');
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(screen.queryByText(/is taken/)).toBeNull();
  });
});
