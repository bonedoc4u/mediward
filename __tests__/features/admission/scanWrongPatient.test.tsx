/** Audit CLIN-309: a scanned slip could put one patient's details into another's record. */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest';
import { render, act, fireEvent, screen } from '@testing-library/react';
import { Gender, PacStatus, PatientStatus, type Patient } from '../../../types';

const h = vi.hoisted(() => ({ invoke: vi.fn(), rename: vi.fn() }));
vi.mock('../../../contexts/AppContext', () => ({
  useConfig: () => ({ wards: [{ name: 'Ortho A', active: true, sortOrder: 1, unit: [], isIcu: false }], unitOptions: ['OR1'] }),
  useAuth: () => ({ user: { id: 'u1', name: 'Test Doc', role: 'resident', unit: 'OR1', hospitalId: 'h1' } }),
  usePatients: () => ({ renamePatientIpNo: h.rename, patients: [] }),
}));
vi.mock('../../../hooks/useComorbidityPresets', () => ({ useComorbidityPresets: () => ({ comorbidityMap: [], saveComorbidityMap: vi.fn() }) }));
vi.mock('../../../lib/supabase', () => ({ supabase: { functions: { invoke: h.invoke } } }));
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => false } }));

import AddPatientModal from '../../../components/AddPatientModal';

// jsdom never loads a picture: say at once that it is small enough.
class FakeImage { onload?: () => void; width = 10; height = 10; set src(_: string) { setTimeout(() => this.onload?.(), 0); } }
vi.stubGlobal('Image', FakeImage);
afterAll(() => { vi.unstubAllGlobals(); });

const patient = (over: Partial<Patient>): Patient => ({
  ipNo: '11111', name: 'Patient Alpha', bed: '1', ward: 'Ortho A', unit: 'OR1', age: 40, gender: Gender.Male, mobile: '',
  diagnosis: 'Fake diagnosis A', comorbidities: ['HTN'], doa: '2026-12-01', procedure: 'Fake procedure A',
  pacStatus: PacStatus.Fit, patientStatus: PatientStatus.Fit, dailyRounds: [], investigations: [], labResults: [], todos: [],
  version: 3, ...over,
} as Patient);
const ALPHA = patient({});
const GAMMA = patient({ ipNo: '33333', name: 'Patient Gamma', version: 8 });

const slip = (over = {}) => ({ data: { ip_number: '22222', patient_name: 'Patient Beta', age: '60', gender: 'Female', diagnosis: 'Fake diagnosis B', comorbidities: [], ...over }, error: null });
const FIRST = { ip_number: '10001', patient_name: 'Patient First' };

const props = { onClose: vi.fn(), onSave: vi.fn() };
const field = (label: RegExp) =>
  screen.getAllByText(label).find(n => n.tagName === 'LABEL')!.parentElement!.querySelector('input, textarea') as HTMLInputElement;
const type = (label: RegExp, value: string) => act(() => { fireEvent.change(field(label), { target: { value } }); });
const click = (name: RegExp) => act(async () => { fireEvent.click(screen.getByRole('button', { name })); });
const settle = () => act(async () => { await new Promise(r => setTimeout(r, 60)); });
const fileInput = () => document.querySelector<HTMLInputElement>('input[type=file]')!;
const pick = async () => {
  act(() => { fireEvent.change(fileInput(), { target: { files: [new File(['x'], 'slip.jpg', { type: 'image/jpeg' })] } }); });
  await settle();
};
/** Answers the consent question (SEC-108), then picks a photo. */
const photo = async () => {
  if (!screen.queryByRole('dialog', { name: 'Does the patient agree?' })) await click(/scan slip/i);
  await click(/^Yes, they agreed/);
  await pick();
};

beforeEach(() => {
  sessionStorage.clear();
  vi.clearAllMocks();
  h.invoke.mockResolvedValue(slip());
  Element.prototype.scrollIntoView = vi.fn();
});

describe('Edit stays with the patient it was opened for', () => {
  it('has no Scan button and nothing that takes a photo', () => {
    render(<AddPatientModal isOpen {...props} initialData={ALPHA} />);
    expect(screen.queryByRole('button', { name: /scan/i })).toBeNull();
    expect(fileInput()).toBeNull();
  });

  it('a scan still being read when its form closes never lands in the next one', async () => {
    let answer!: (v: unknown) => void;
    h.invoke.mockReturnValue(new Promise(r => { answer = r; }));
    const { rerender } = render(<AddPatientModal isOpen {...props} initialData={null} />);
    await photo();
    expect(h.invoke).toHaveBeenCalledTimes(1);
    rerender(<AddPatientModal isOpen={false} {...props} initialData={null} />);
    rerender(<AddPatientModal isOpen {...props} initialData={ALPHA} />);
    await act(async () => { answer(slip()); });
    await settle();
    expect(field(/IP Number/).value).toBe('11111');
    await click(/Patient Details/);
    expect(field(/Patient Name/).value).toBe('Patient Alpha');
  });

  it('"Fix IP number" renames this patient, and the save then goes to the new number', async () => {
    h.rename.mockResolvedValue(4);
    render(<AddPatientModal isOpen {...props} initialData={ALPHA} />);
    await click(/^Fix IP number/);
    act(() => { fireEvent.change(screen.getByPlaceholderText('New IP number'), { target: { value: '11112' } }); });
    await click(/Confirm change/);
    expect(h.rename).toHaveBeenCalledWith('11111', '11112');
    await click(/^Status & Plan/);
    await click(/Update Patient/);
    const [saved, openedAs] = props.onSave.mock.calls[0];
    expect(saved).toMatchObject({ ipNo: '11112', version: 4, name: 'Patient Alpha' });
    expect(openedAs).toMatchObject({ ipNo: '11112', version: 4 });
  });

  it('a half-typed new number does not carry over to the next patient', async () => {
    const { rerender } = render(<AddPatientModal isOpen {...props} initialData={ALPHA} />);
    await click(/^Fix IP number/);
    act(() => { fireEvent.change(screen.getByPlaceholderText('New IP number'), { target: { value: '11112' } }); });
    rerender(<AddPatientModal isOpen={false} {...props} initialData={null} />);
    rerender(<AddPatientModal isOpen {...props} initialData={GAMMA} />);
    expect(screen.queryByPlaceholderText('New IP number')).toBeNull();
  });

  it('a rename that is answered late does not renumber the next patient on screen', async () => {
    let done!: (v: number) => void;
    h.rename.mockReturnValue(new Promise(r => { done = r; }));
    const { rerender } = render(<AddPatientModal isOpen {...props} initialData={ALPHA} />);
    await click(/^Fix IP number/);
    act(() => { fireEvent.change(screen.getByPlaceholderText('New IP number'), { target: { value: '11112' } }); });
    await click(/Confirm change/);
    rerender(<AddPatientModal isOpen={false} {...props} initialData={null} />);
    rerender(<AddPatientModal isOpen {...props} initialData={GAMMA} />);
    await act(async () => { done(4); });
    expect(field(/IP Number/).value).toBe('33333');
    await click(/^Status & Plan/);
    await click(/Update Patient/);
    expect(props.onSave.mock.calls[0][0]).toMatchObject({ ipNo: '33333', version: 8 });
  });
});

describe('A second slip while admitting', () => {
  async function firstPatient() {
    render(<AddPatientModal isOpen {...props} initialData={null} />);
    type(/Bed No/, '7');
    h.invoke.mockResolvedValue(slip(FIRST));
    await photo(); // the form is empty but for the bed: nothing is asked
    await click(/^next/i);
    await click(/^next/i);
    type(/^Procedure$/, 'Fake procedure of First');
    act(() => { fireEvent.click(screen.getByRole('radio', { name: 'No known allergies' })); });
    h.invoke.mockResolvedValue(slip());
  }
  const lastStep = async () => { await click(/^next/i); await click(/^next/i); };

  it('is not asked about when only the bed was typed', async () => {
    render(<AddPatientModal isOpen {...props} initialData={null} />);
    type(/Bed No/, '7');
    await click(/scan slip/i);
    expect(screen.queryByRole('dialog', { name: 'Same patient?' })).toBeNull();
  });

  it('different patient: nothing of the first one stays', async () => {
    await firstPatient();
    await click(/scan slip/i);
    expect(screen.getByRole('dialog', { name: 'Same patient?' })).toHaveTextContent('Patient First');
    await click(/^Different patient/);
    await photo();
    expect(field(/IP Number/).value).toBe('22222');
    expect(field(/Bed No/).value).toBe('');
    await lastStep();
    expect(field(/^Procedure$/).value).toBe('');
    expect(screen.getByRole('radio', { name: 'No known allergies' })).not.toBeChecked();
  });

  it('same patient: the procedure and allergy answer stay', async () => {
    await firstPatient();
    await click(/scan slip/i);
    await click(/^Same patient/); // agreed before the first slip: not asked again
    await pick();
    expect(field(/Bed No/).value).toBe('7');
    await lastStep();
    expect(field(/^Procedure$/).value).toBe('Fake procedure of First');
    expect(screen.getByRole('radio', { name: 'No known allergies' })).toBeChecked();
  });

  it('no photo taken: nothing is cleared, whatever was answered', async () => {
    await firstPatient();
    await click(/scan slip/i);
    await click(/^Different patient/);
    await click(/^Yes, they agreed/);
    expect(field(/^Procedure$/).value).toBe('Fake procedure of First');
    await click(/scan slip/i);
    await click(/^Cancel/);
    expect(field(/^Procedure$/).value).toBe('Fake procedure of First');
    expect(h.invoke).toHaveBeenCalledTimes(1);
  });
});
