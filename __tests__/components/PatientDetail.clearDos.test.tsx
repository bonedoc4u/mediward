/**
 * Regression (11 Dec 2026): the Date of Surgery in patient details could not
 * be cleared. Renders the real patient screen: DOS offers "Clear date" and
 * saves an empty DOS after confirmation; Date of Admission never offers it.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { Patient, PatientStatus, PacStatus, Gender } from '../../types';

const state = vi.hoisted(() => ({ patients: [] as unknown[], updatePatient: vi.fn() }));

vi.mock('../../contexts/AppContext', () => ({
  useApp: () => ({
    navParams: { id: 'TEST-01' }, navigateTo: vi.fn(), patients: state.patients,
    loadPatientLabs: vi.fn(), updatePatient: state.updatePatient, addSurgery: vi.fn(), deletePatient: vi.fn(),
    user: { id: 'u-1', name: 'Test Resident', email: 'r@test', role: 'resident', hospitalId: 'h-1', sessionExpiry: Date.now() + 1e6 },
  }),
  useConfig: () => config,
  usePatients: () => ({ forceReconnect: vi.fn(), patients: state.patients }),
  useAuth: () => ({ user: null }),
}));
const config = vi.hoisted(() => ({ labTypes: [], wards: [], hospitalName: 'Test Hospital', icuWardNames: new Set<string>(), customTodoShortcuts: [], comorbidities: [] }));
vi.mock('../../contexts/ConfigContext', () => ({ useConfig: () => config }));
vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u-1', name: 'Test Resident', email: 'r@test', role: 'resident', hospitalId: 'h-1', sessionExpiry: Date.now() + 1e6 } }),
}));

// jsdom has no IntersectionObserver (used for the sticky header).
vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} disconnect() {} });
// The sections below are not part of this check; stub them so the test
// needs only the dates card.
for (const m of ['ComorbiditiesSection', 'DemographicsSection', 'SurgicalHistorySection', 'FractureClassificationSection', 'RadiologyPanel']) {
  vi.doMock(`../../components/patient/${m}`, () => ({ default: () => null }));
}
const { default: PatientDetail } = await import('../../components/PatientDetail');

const patient: Patient = {
  ipNo: 'TEST-01', name: 'Patient A', mobile: '', age: 68, gender: Gender.Female, ward: 'Female Ward', bed: '04',
  diagnosis: '# NOF', comorbidities: [], doa: '2026-11-10', dos: '2026-11-12', hospitalId: 'h-1', version: 1,
  procedure: 'Hemiarthroplasty',
  pacStatus: PacStatus.Fit, patientStatus: PatientStatus.Fit,
  dailyRounds: [], investigations: [], labResults: [], todos: [],
};

beforeEach(() => { state.patients = [patient]; state.updatePatient.mockReset(); });

const chip = (label: 'DOA' | 'DOS') =>
  screen.getAllByRole('button').find(b => b.textContent?.startsWith(label)) as HTMLElement;

describe('PatientDetail — clearing the Date of Surgery', () => {
  it('DOS: "Clear date" → "Yes, clear" saves an empty DOS', () => {
    render(<PatientDetail />);
    fireEvent.click(chip('DOS'));
    fireEvent.click(screen.getByRole('button', { name: 'Clear date' }));
    expect(state.updatePatient).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Yes, clear' }));

    expect(state.updatePatient).toHaveBeenCalledTimes(1);
    const saved = state.updatePatient.mock.calls[0][0] as Patient;
    expect(saved.dos).toBeUndefined();
    expect(saved.doa).toBe('2026-11-10');
  });

  it('DOA: never offers "Clear date"', () => {
    render(<PatientDetail />);
    fireEvent.click(chip('DOA'));
    expect(screen.queryByRole('button', { name: 'Clear date' })).toBeNull();
  });
});
