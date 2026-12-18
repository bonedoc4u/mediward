/**
 * The Edit Patient form can set the PAC status too. Fit chosen there for a
 * patient already ticked as seen, with no clearances, was also turned back
 * into Pending by the database (see pacFitStays.test.tsx).
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, fireEvent, screen, within } from '@testing-library/react';
import { Patient, PatientStatus, PacStatus, Gender } from '../../../types';

vi.mock('../../../contexts/AppContext', () => ({
  useConfig: () => ({ wards: [{ name: 'Ortho A', active: true, sortOrder: 1, unit: [], isIcu: false }], unitOptions: ['OR1'] }),
  useAuth: () => ({ user: { id: 'u1', name: 'Test Doc', role: 'resident', unit: 'OR1', hospitalId: 'h1' } }),
  usePatients: () => ({ renamePatientIpNo: vi.fn().mockResolvedValue(undefined) }),
}));
vi.mock('../../../hooks/useComorbidityPresets', () => ({
  useComorbidityPresets: () => ({ comorbidityMap: {}, saveComorbidityMap: vi.fn() }),
}));
vi.mock('../../../lib/supabase', () => ({ supabase: { functions: { invoke: vi.fn() } } }));
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => false } }));

import AddPatientModal from '../../../components/AddPatientModal';

const seen: Patient = {
  ipNo: 'TEST-0001', name: 'Patient A', mobile: '', age: 40, gender: Gender.Male,
  ward: 'Ortho A', bed: '1', diagnosis: '# Distal radius (R)', procedure: '', dos: '',
  comorbidities: [], doa: '2026-12-01', pacStatus: PacStatus.Pending, patientStatus: PatientStatus.Fit,
  dailyRounds: [], investigations: [], labResults: [], todos: [],
  pacFlow: { seenByAnaesthesia: true, branches: [] },
};

beforeEach(() => {
  sessionStorage.clear();
  Element.prototype.scrollIntoView = vi.fn(); // jsdom lacks it
});

const openLastStep = (onSave: (p: Patient) => void) => {
  render(<AddPatientModal isOpen onClose={() => {}} onSave={onSave} initialData={seen} />);
  for (let i = 0; i < 2; i++) {
    const next = screen.queryByRole('button', { name: /next/i });
    if (next) fireEvent.click(next);
  }
};
const submit = () => fireEvent.submit(document.querySelector('[data-modal="add-patient"] form')!);

describe('PAC status in the Edit Patient form', () => {
  it('saves a Fit the database keeps', () => {
    const onSave = vi.fn();
    openLastStep(onSave);
    fireEvent.click(screen.getByRole('button', { name: /PAC (Pending|Review)/ }));
    fireEvent.click(within(screen.getByRole('listbox')).getByText('PAC Fit'));
    submit();
    const saved = onSave.mock.calls[0][0] as Patient;
    expect(saved.pacStatus).toBe(PacStatus.Fit);
    expect(saved.pacFlow?.seenByAnaesthesia ?? false).toBe(false);   // "seen, no clearances, Fit" is what the database undoes
  });

  it('shows an older "Pending but seen" record as Review, and saves it unchanged if not touched', () => {
    const onSave = vi.fn();
    openLastStep(onSave);
    expect(screen.getByRole('button', { name: 'PAC Review' })).toBeInTheDocument();
    submit();
    const saved = onSave.mock.calls[0][0] as Patient;
    expect(saved.pacStatus).toBe(PacStatus.Pending);
    expect(saved.pacFlow).toEqual(seen.pacFlow);
  });

  it('offers Pending, Review and Fit, not Unfit', () => {
    openLastStep(vi.fn());
    fireEvent.click(screen.getByRole('button', { name: 'PAC Review' }));
    const list = within(screen.getByRole('listbox'));
    expect(list.getByText('PAC Pending')).toBeInTheDocument();
    expect(list.queryByText('PAC Unfit')).not.toBeInTheDocument();
  });
});
