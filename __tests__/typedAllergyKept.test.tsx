/**
 * Regression: text typed in an allergy (or comorbidity) box was thrown away
 * unless Enter or "+" was used before saving. The patient was admitted with no
 * allergy recorded and no warning (audit F6 / CLIN-302).
 *
 * Saving the typed text makes a second fault dangerous: text left in the box
 * stayed there for the next patient. Both are covered here.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, act, fireEvent, screen } from '@testing-library/react';
import type { Patient } from '../types';

vi.mock('../contexts/AppContext', () => ({
  useConfig: () => ({
    wards: [{ name: 'Ortho A', active: true, sortOrder: 1, unit: [], isIcu: false }],
    unitOptions: ['OR1', 'OR2'],
  }),
  useAuth: () => ({
    user: { id: 'u1', name: 'Test Doc', role: 'resident', unit: 'OR2', hospitalId: 'h1' },
  }),
  usePatients: () => ({ renamePatientIpNo: vi.fn().mockResolvedValue(undefined) }),
}));
vi.mock('../hooks/useComorbidityPresets', () => ({
  useComorbidityPresets: () => ({ comorbidityMap: [{ short: 'DM', full: 'Diabetes' }], saveComorbidityMap: vi.fn() }),
}));
vi.mock('../lib/supabase', () => ({ supabase: { functions: { invoke: vi.fn() } } }));
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => false } }));

import AddPatientModal from '../components/AddPatientModal';
import ComorbiditiesSection from '../components/patient/ComorbiditiesSection';

beforeEach(() => {
  sessionStorage.clear();
  vi.useFakeTimers();
  Element.prototype.scrollIntoView = vi.fn(); // jsdom lacks it
});
afterEach(() => { vi.useRealTimers(); });

const click = (name: RegExp) => act(() => { fireEvent.click(screen.getByRole('button', { name })); });
const type = (el: Element, value: string) => act(() => { fireEvent.change(el, { target: { value } }); });
function fieldAfter(label: RegExp): Element {
  const el = screen.getAllByText(label).find(n => n.tagName === 'LABEL')!;
  return el.parentElement!.querySelector('input, textarea')!;
}
const allergyBox = () => screen.getByPlaceholderText(/allergy/i) as HTMLInputElement;
const answer = (name: string) => act(() => { fireEvent.click(screen.getByRole('radio', { name })); });
const saved = (onSave: ReturnType<typeof vi.fn>) => onSave.mock.calls[0][0] as Patient;

function fillSteps1And2() {
  type(fieldAfter(/IP Number/), 'TEST-1');
  click(/next/i);
  type(fieldAfter(/Patient Name/), 'Unit Test Patient');
  type(fieldAfter(/Age/), '40');
  type(fieldAfter(/Diagnosis/), 'Fake diagnosis');
}
const existing = {
  ipNo: 'TEST-2', name: 'Existing Patient', mobile: '', age: 60, gender: 'Male',
  ward: 'Ortho A', bed: '7', diagnosis: 'Fake diagnosis', comorbidities: ['Asthma'],
  drugAllergies: ['Penicillin'], doa: '2026-07-01', pacStatus: 'PAC Pending',
  patientStatus: 'Fit', dailyRounds: [], investigations: [], labResults: [], todos: [],
} as unknown as Patient;

describe('Add Patient form: typed text is saved', () => {
  function admitWith(allergy: string) {
    const onSave = vi.fn();
    render(<AddPatientModal isOpen onClose={() => {}} onSave={onSave} initialData={null} />);
    fillSteps1And2();
    click(/next/i);
    answer('Has allergies');
    type(allergyBox(), allergy);
    return onSave;
  }

  it('admits with an allergy that was typed but not entered', () => {
    const onSave = admitWith('  Penicillin ');
    click(/admit patient/i);
    click(/consent obtained/i);
    expect(saved(onSave).drugAllergies).toEqual(['Penicillin']);
  });

  it('has an Add button, so Enter is not needed', () => {
    admitWith('Penicillin');
    click(/add allergy/i);
    expect(screen.getByRole('button', { name: 'Remove Penicillin' })).toBeTruthy();
    expect(allergyBox().value).toBe('');
  });

  it('a box with only spaces is not an allergy, and is not accepted as one', () => {
    const onSave = admitWith('   ');
    click(/admit patient/i);
    expect(screen.getByText(/type the allergy/i)).toBeTruthy();
    expect(onSave).not.toHaveBeenCalled();
  });

  it('editing keeps the old allergy, adds the typed one, and ignores a repeat', () => {
    for (const [typed, expected] of [['Sulfa', ['Penicillin', 'Sulfa']], ['penicillin', ['Penicillin']]] as const) {
      const onSave = vi.fn();
      const view = render(<AddPatientModal isOpen onClose={() => {}} onSave={onSave} initialData={existing} />);
      click(/next/i);
      click(/next/i);
      type(allergyBox(), typed);
      click(/update patient/i);
      expect(saved(onSave).drugAllergies).toEqual(expected);
      view.unmount();
    }
  });

  it('a typed comorbidity is saved, and is shown when the list is hidden', () => {
    const onSave = vi.fn();
    render(<AddPatientModal isOpen onClose={() => {}} onSave={onSave} initialData={null} />);
    fillSteps1And2();
    click(/\+ add$/i);
    type(screen.getByPlaceholderText(/custom/i), 'Gout');
    click(/hide list/i);
    expect(screen.getByRole('button', { name: 'Remove Gout' })).toBeTruthy();
    click(/\+ add$/i);
    type(screen.getByPlaceholderText(/custom/i), 'Asthma');
    click(/next/i);
    answer('Not asked yet');
    click(/admit patient/i);
    click(/consent obtained/i);
    expect(saved(onSave).comorbidities).toEqual(['Gout', 'Asthma']);
  });

  it('text left in the box never reaches the next patient', () => {
    const onSave = vi.fn();
    const form = (open: boolean, p: Patient | null) =>
      <AddPatientModal isOpen={open} onClose={() => {}} onSave={onSave} initialData={p} />;
    const { rerender } = render(form(true, existing));
    click(/next/i);
    click(/next/i);
    type(allergyBox(), 'Sulfa');
    rerender(form(false, null));
    rerender(form(true, null));
    fillSteps1And2();
    click(/next/i);
    answer('Has allergies');
    expect(allergyBox().value).toBe('');
    answer('Not asked yet');
    click(/admit patient/i);
    click(/consent obtained/i);
    expect(saved(onSave).drugAllergies).toEqual([]);
  });

  it('unfinished text comes back with the draft after a reload', () => {
    const onSave = vi.fn();
    const form = <AddPatientModal isOpen onClose={() => {}} onSave={onSave} initialData={null} />;
    const first = render(form);
    fillSteps1And2();
    click(/next/i);
    answer('Has allergies');
    type(allergyBox(), 'Penicillin');
    act(() => { vi.advanceTimersByTime(600); });
    first.unmount(); // a reload does not run the close-wipe
    render(form);
    expect(allergyBox().value).toBe('Penicillin');
  });
});

describe('Patient page: typed text is saved', () => {
  function edit() {
    const onUpdate = vi.fn();
    const view = render(<ComorbiditiesSection patient={existing} canEdit onUpdate={onUpdate} />);
    click(/edit comorbidities/i);
    return { onUpdate, view };
  }

  it('Save keeps typed allergy and comorbidity text', () => {
    const { onUpdate } = edit();
    type(allergyBox(), 'Sulfa');
    type(screen.getByPlaceholderText(/custom comorbidity/i), 'Gout');
    click(/^save$/i);
    expect(onUpdate.mock.calls[0][0]).toMatchObject({ drugAllergies: ['Penicillin', 'Sulfa'], comorbidities: ['Asthma', 'Gout'] });
  });

  it('tapping a preset does not lose the text typed beside it', () => {
    const { onUpdate } = edit();
    type(screen.getByPlaceholderText(/custom comorbidity/i), 'Gout');
    act(() => { fireEvent.click(screen.getByTitle('Diabetes')); });
    click(/^save$/i);
    expect(onUpdate.mock.calls[0][0].comorbidities).toEqual(['Asthma', 'Diabetes', 'Gout']);
  });

  it('Cancel forgets the text', () => {
    const { onUpdate } = edit();
    type(allergyBox(), 'Sulfa');
    click(/^cancel$/i);
    click(/edit comorbidities/i);
    expect(allergyBox().value).toBe('');
    expect(onUpdate).not.toHaveBeenCalled();
  });

  it('moving to another patient forgets the text', () => {
    const { view } = edit();
    type(allergyBox(), 'Sulfa');
    view.rerender(<ComorbiditiesSection patient={{ ...existing, ipNo: 'TEST-3' }} canEdit onUpdate={() => {}} />);
    expect(allergyBox().value).toBe('');
  });
});
