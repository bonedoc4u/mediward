/** Daily Rounds showed Review and Unfit in green as "PAC cleared"; only Fit is. */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Patient, PatientStatus, PacStatus, Gender } from '../../../types';

vi.mock('../../../contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u-1', role: 'resident', hospitalId: 'h-1' } }) }));
vi.mock('../../../contexts/AppContext', () => ({
  useConfig: () => ({ wards: [{ name: 'Male Ward', active: true, sortOrder: 1 }], icuWardNames: new Set<string>() }),
}));
vi.mock('jspdf', () => ({ jsPDF: vi.fn() }));

import DailyRounds from '../../../components/DailyRounds';

const show = (pacStatus: PacStatus) => {
  const patient: Patient = {
    ipNo: 'TEST-0001', name: 'Patient A', mobile: '', age: 40, gender: Gender.Male,
    ward: 'Male Ward', bed: '1', diagnosis: '# Distal radius (R)', procedure: '', dos: '',
    comorbidities: [], doa: '2026-12-01', pacStatus, patientStatus: PatientStatus.Fit,
    dailyRounds: [], investigations: [], labResults: [], todos: [],
  };
  render(<DailyRounds patients={[patient]} onUpdatePatient={() => {}} />);
};

describe('PAC in Daily Rounds', () => {
  it.each([PacStatus.Review, PacStatus.Unfit])('%s is not shown as cleared', s => {
    show(s);
    expect(screen.queryByText(/PAC cleared/)).not.toBeInTheDocument();
    expect(screen.getByText(/not cleared for surgery yet/)).toBeInTheDocument();
  });
  it('Fit is shown as cleared', () => {
    show(PacStatus.Fit);
    expect(screen.getByText(/PAC cleared/)).toBeInTheDocument();
  });
});
