/**
 * The three-way allergy answer (audit F6): has allergies / no known allergies /
 * not recorded. An empty list used to mean all three, and most screens then
 * showed nothing. "None known" may only ever come from someone choosing it.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, act, fireEvent, screen } from '@testing-library/react';
import type { Patient } from '../../../types';

vi.mock('../../../contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u-1', role: 'resident', hospitalId: 'h-1' } }) }));
vi.mock('../../../contexts/AppContext', () => ({
  useConfig: () => ({
    wards: [{ name: 'Ortho A', active: true, sortOrder: 1, unit: [], isIcu: false }],
    unitOptions: ['OR1', 'OR2'], icuWardNames: new Set<string>(),
  }),
  useAuth: () => ({ user: { id: 'u1', name: 'Test Doc', role: 'resident', unit: 'OR2', hospitalId: 'h1' } }),
  usePatients: () => ({ renamePatientIpNo: vi.fn() }),
}));
vi.mock('../../../hooks/useComorbidityPresets', () => ({
  useComorbidityPresets: () => ({ comorbidityMap: [], saveComorbidityMap: vi.fn() }),
}));
vi.mock('../../../lib/supabase', () => ({ supabase: { functions: { invoke: vi.fn() } } }));
vi.mock('jspdf', () => ({ jsPDF: vi.fn() }));
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => false } }));

import AddPatientModal from '../../../components/AddPatientModal';
import ConcurrentEditModal from '../../../components/ConcurrentEditModal';
import ComorbiditiesSection from '../../../components/patient/ComorbiditiesSection';
import StickyPatientHeader from '../../../components/patient/StickyPatientHeader';
import PatientCard from '../../../src/features/ward/PatientCard';
import DailyRounds from '../../../components/DailyRounds';
import CompactPatientRow from '../../../src/features/ward/CompactPatientRow';
import { patientToRow, parsePatientRow } from '../../../services/patientService';
import { resolveSaveConflict } from '../../../utils/saveConflict';

const base = {
  ipNo: 'TEST-2', name: 'Existing Patient', mobile: '', age: 60, gender: 'Male', ward: 'Ortho A', bed: '7',
  diagnosis: 'Fake diagnosis', comorbidities: [], drugAllergies: [], noKnownAllergies: false, doa: '2026-07-01',
  pacStatus: 'PAC Pending', patientStatus: 'Fit', dailyRounds: [], investigations: [], labResults: [], todos: [],
} as unknown as Patient;
const p = (extra: Partial<Patient> = {}): Patient => ({ ...base, ...extra });

beforeEach(() => { sessionStorage.clear(); vi.useFakeTimers(); Element.prototype.scrollIntoView = vi.fn(); });
afterEach(() => { vi.useRealTimers(); });

const click = (name: RegExp) => act(() => { fireEvent.click(screen.getByRole('button', { name })); });
const radio = (name: RegExp) => screen.getByRole('radio', { name }) as HTMLInputElement;
const choose = (name: RegExp) => act(() => { fireEvent.click(radio(name)); });
const type = (el: Element, value: string) => act(() => { fireEvent.change(el, { target: { value } }); });
const box = () => screen.getByPlaceholderText(/allergy/i);
function fieldAfter(label: RegExp): Element {
  return screen.getAllByText(label).find(n => n.tagName === 'LABEL')!.parentElement!.querySelector('input, textarea')!;
}
function fillToStep3() {
  type(fieldAfter(/IP Number/), 'TEST-1');
  click(/next/i);
  type(fieldAfter(/Patient Name/), 'Unit Test Patient');
  type(fieldAfter(/Age/), '40');
  type(fieldAfter(/Diagnosis/), 'Fake diagnosis');
  click(/next/i);
}
function openNew() {
  const onSave = vi.fn();
  const view = render(<AddPatientModal isOpen onClose={() => {}} onSave={onSave} initialData={null} />);
  return { onSave, view };
}
const saved = (fn: ReturnType<typeof vi.fn>) => {
  const { drugAllergies, noKnownAllergies } = fn.mock.calls[0][0] as Patient;
  return { list: drugAllergies, none: noKnownAllergies };
};
const admit = () => { click(/admit patient/i); click(/consent obtained/i); };

describe('admitting a patient', () => {
  it('nothing is chosen for you, and saving without an answer is stopped', () => {
    const { onSave } = openNew();
    fillToStep3();
    for (const r of screen.getAllByRole('radio')) expect((r as HTMLInputElement).checked).toBe(false);
    click(/admit patient/i);
    expect(screen.getByText(/choose an answer for drug allergies/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /consent obtained/i })).toBeNull();
    expect(onSave).not.toHaveBeenCalled();
  });

  it('"No known allergies" is saved as an answer', () => {
    const { onSave } = openNew();
    fillToStep3();
    choose(/no known allergies/i);
    admit();
    expect(saved(onSave)).toEqual({ list: [], none: true });
  });

  it('"Not asked yet" lets the patient in without claiming anything', () => {
    const { onSave } = openNew();
    fillToStep3();
    choose(/not asked yet/i);
    admit();
    expect(saved(onSave)).toEqual({ list: [], none: false });
  });

  it('"Has allergies" needs at least one', () => {
    const { onSave } = openNew();
    fillToStep3();
    choose(/has allergies/i);
    click(/admit patient/i);
    expect(screen.getByText(/type the allergy/i)).toBeInTheDocument();
    type(box(), 'Penicillin');
    admit();
    expect(saved(onSave)).toEqual({ list: ['Penicillin'], none: false });
  });

  it('an allergy already entered cannot be thrown away by changing the answer', () => {
    openNew();
    fillToStep3();
    choose(/has allergies/i);
    type(box(), 'Penicillin');
    expect(radio(/no known allergies/i).disabled).toBe(true);
    click(/add allergy/i);
    expect(radio(/not asked yet/i).disabled).toBe(true);
    click(/remove penicillin/i);
    expect(radio(/no known allergies/i).disabled).toBe(false);
  });

  it('the answer comes back with an unfinished draft', () => {
    const { view } = openNew();
    fillToStep3();
    choose(/no known allergies/i);
    act(() => { vi.advanceTimersByTime(600); });
    view.unmount();
    openNew();
    expect(radio(/no known allergies/i).checked).toBe(true);
  });

  it('a draft from the previous app version keeps its allergies', () => {
    const { view } = openNew();
    fillToStep3();
    act(() => { vi.advanceTimersByTime(600); });
    view.unmount();
    const key = Object.keys(sessionStorage).find(k => sessionStorage.getItem(k)!.includes('formData'))!;
    const { allergy: _new, ...old } = JSON.parse(sessionStorage.getItem(key)!);
    sessionStorage.setItem(key, JSON.stringify({ ...old, drugAllergies: ['Sulfa'], customAllergyInput: 'Penicillin' }));
    const { onSave } = openNew();
    admit();
    expect(saved(onSave)).toEqual({ list: ['Sulfa', 'Penicillin'], none: false });
  });

  it("one patient's answer never carries over to the next", () => {
    const form = (open: boolean, q: Patient | null) =>
      <AddPatientModal isOpen={open} onClose={() => {}} onSave={() => {}} initialData={q} />;
    const { rerender } = render(form(true, p({ noKnownAllergies: true })));
    rerender(form(false, null));
    rerender(form(true, null));
    fillToStep3();
    expect(radio(/no known allergies/i).checked).toBe(false);
  });
});

describe('editing an existing patient', () => {
  it('an unrecorded answer does not block other changes', () => {
    const onSave = vi.fn();
    render(<AddPatientModal isOpen onClose={() => {}} onSave={onSave} initialData={p()} />);
    click(/next/i); click(/next/i);
    expect(radio(/not asked yet/i).checked).toBe(true);
    click(/update patient/i);
    expect(saved(onSave)).toEqual({ list: [], none: false });
  });

  it('keeps "none known" when something else is edited', () => {
    const onSave = vi.fn();
    render(<AddPatientModal isOpen onClose={() => {}} onSave={onSave} initialData={p({ noKnownAllergies: true })} />);
    click(/next/i); click(/next/i);
    click(/update patient/i);
    expect(saved(onSave)).toEqual({ list: [], none: true });
  });

  it('the patient page can record "none known", and shows it', () => {
    const onUpdate = vi.fn();
    const { rerender } = render(<ComorbiditiesSection patient={p()} canEdit onUpdate={onUpdate} />);
    expect(screen.getByText('Allergies not recorded')).toBeInTheDocument();
    click(/edit comorbidities/i);
    choose(/no known allergies/i);
    click(/^save$/i);
    expect(saved(onUpdate)).toEqual({ list: [], none: true });
    rerender(<ComorbiditiesSection patient={p({ noKnownAllergies: true })} canEdit onUpdate={onUpdate} />);
    expect(screen.getByText('No known drug allergies')).toBeInTheDocument();
  });

  it('the patient page starts from the record as it is now, not as it was first opened', () => {
    const onUpdate = vi.fn();
    const { rerender } = render(<ComorbiditiesSection patient={p()} canEdit onUpdate={onUpdate} />);
    rerender(<ComorbiditiesSection patient={p({ drugAllergies: ['Penicillin'] })} canEdit onUpdate={onUpdate} />);
    click(/edit comorbidities/i);
    click(/^save$/i);
    expect(saved(onUpdate).list).toEqual(['Penicillin']);
  });

  it('refuses to save over an allergy a colleague added meanwhile', () => {
    const onUpdate = vi.fn();
    const { rerender } = render(<ComorbiditiesSection patient={p()} canEdit onUpdate={onUpdate} />);
    click(/edit comorbidities/i);
    choose(/no known allergies/i);
    rerender(<ComorbiditiesSection patient={p({ drugAllergies: ['Penicillin'] })} canEdit onUpdate={onUpdate} />);
    click(/^save$/i);
    expect(onUpdate).not.toHaveBeenCalled();
    expect(screen.getByText(/someone else changed the allergies/i)).toBeInTheDocument();
  });
});

describe('what every screen shows', () => {
  const status = { bg: 'x', text: 'x', dot: 'x' };
  const screens: [string, (q: Patient) => React.ReactElement][] = [
    ['ward card', q => <PatientCard patient={q} today="2026-12-23" />],
    ['compact row', q => <CompactPatientRow patient={q} today="2026-12-23" />],
    ['daily rounds', q => <DailyRounds patients={[q]} onUpdatePatient={() => {}} />],
    ['sticky header', q => <StickyPatientHeader patient={q} statusLabel="Fit" statusColor={status} visible />],
  ];
  it.each(screens)('%s: the three answers read differently', (_name, el) => {
    const { rerender } = render(el(p({ drugAllergies: ['Penicillin', ' '] })));
    expect(screen.getByText('Allergy: Penicillin')).toBeInTheDocument();
    rerender(el(p({ noKnownAllergies: true })));
    expect(screen.getByText('No known drug allergies')).toBeInTheDocument();
    rerender(el(p()));
    expect(screen.getByText('Allergies not recorded')).toBeInTheDocument();
  });

  it('a patient cached by the previous app version reads "not recorded", never "none"', () => {
    render(<PatientCard patient={p({ drugAllergies: undefined, noKnownAllergies: undefined })} today="2026-12-23" />);
    expect(screen.getByText('Allergies not recorded')).toBeInTheDocument();
  });

  it('a listed allergy wins over "none known"', () => {
    render(<PatientCard patient={p({ drugAllergies: ['Penicillin'], noKnownAllergies: true })} today="2026-12-23" />);
    expect(screen.getByText('Allergy: Penicillin')).toBeInTheDocument();
    expect(screen.queryByText(/no known/i)).toBeNull();
  });
});

describe('saving and loading', () => {
  it('the answer is stored and read back', () => {
    expect(patientToRow(p({ noKnownAllergies: true })).no_known_allergies).toBe(true);
    expect(patientToRow(p({ noKnownAllergies: undefined })).no_known_allergies).toBe(false);
    expect(patientToRow(p({ noKnownAllergies: true, drugAllergies: ['Penicillin'] })).no_known_allergies).toBe(false);
    expect(parsePatientRow({ ...patientToRow(p({ noKnownAllergies: true })) }).noKnownAllergies).toBe(true);
  });
});

describe('a phone with old data', () => {
  const decide = async (local: Patient, remote: Patient, only?: string[]) =>
    (await resolveSaveConflict(local, async () => remote, only)).kind;

  it('asks before removing an allergy added elsewhere (audit F3)', async () => {
    expect(await decide(p({ noKnownAllergies: true }), p({ drugAllergies: ['Penicillin'] }))).toBe('conflict');
    expect(await decide(p({ drugAllergies: ['Sulfa'] }), p({ drugAllergies: ['Penicillin'] }))).toBe('conflict');
  });

  it('never holds back a newly added allergy', async () => {
    expect(await decide(p({ drugAllergies: ['Penicillin'] }), p())).toBe('retry');
    expect(await decide(p({ drugAllergies: ['Penicillin'] }), p({ noKnownAllergies: true }))).toBe('retry');
    expect(await decide(p({ drugAllergies: ['penicillin', 'Sulfa'] }), p({ drugAllergies: ['Penicillin'] }))).toBe('retry');
  });

  it('an orders-only save is not affected', async () => {
    expect(await decide(p(), p({ drugAllergies: ['Penicillin'] }), ['todos'])).toBe('retry');
  });

  it('the window names the allergy that would be lost', () => {
    render(<ConcurrentEditModal onResolve={() => {}} conflict={{
      localPatient: p({ noKnownAllergies: true }), remotePatient: p({ drugAllergies: ['Penicillin'] }),
    }} />);
    expect(screen.getByText('No known drug allergies')).toBeInTheDocument();
    expect(screen.getByText('Allergy: Penicillin')).toBeInTheDocument();
  });
});
