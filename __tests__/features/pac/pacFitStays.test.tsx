/**
 * Bug: tapping Fit for a patient with no clearances listed (fit at the first
 * PAC visit) went back to Pending. The app saved "seen, no clearances, Fit",
 * which the database trigger validate_pac_flow() rewrites to Pending.
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { Patient, PatientStatus, PacStatus, Gender } from '../../../types';
import { withPacStatus } from '../../../src/features/pac/pacRules';

vi.mock('../../../contexts/AppContext', () => ({
  useAuth: () => ({ user: { id: 'u1', name: 'Test Resident', role: 'resident' } }),
}));
vi.mock('../../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1', name: 'Test Resident', email: 'r@test', role: 'resident', hospitalId: 'h-1', sessionExpiry: Date.now() + 1e6 } }),
}));
vi.mock('../../../services/auditLog', () => ({ logAuditEvent: vi.fn() }));

import PacManagement from '../../../components/PacManagement';

/** What validate_pac_flow() (supabase/migrations, baseline) makes of a save. */
const afterDatabaseRule = (p: Patient): PacStatus => {
  const flow = p.pacFlow;
  if (!flow?.seenByAnaesthesia) return p.pacStatus;
  if (flow.branches.length > 0 && flow.branches.every(b => b.isDone)) return PacStatus.Fit;
  return p.pacStatus === PacStatus.Fit ? PacStatus.Pending : p.pacStatus;
};

const patient = (over: Partial<Patient> = {}): Patient => ({
  ipNo: 'TEST-0001', name: 'Patient A', mobile: '', age: 40, gender: Gender.Male,
  ward: 'Male Ward', bed: '1', diagnosis: '# Distal radius (R)', procedure: '', dos: '',
  comorbidities: [], doa: '2026-12-01', pacStatus: PacStatus.Pending, patientStatus: PatientStatus.Fit,
  dailyRounds: [], investigations: [], labResults: [], todos: [], plannedDos: '2099-01-01', ...over,
});

describe('Fit set by hand stays Fit after the database rule', () => {
  it.each([
    ['never seen before', patient()],
    ['already ticked as seen', patient({ pacFlow: { seenByAnaesthesia: true, branches: [] } })],
    ['coming from Review', patient({ pacStatus: PacStatus.Review, pacFlow: { seenByAnaesthesia: true, branches: [] } })],
  ])('%s', (_name, p) => {
    expect(afterDatabaseRule(withPacStatus(p, PacStatus.Fit))).toBe(PacStatus.Fit);
  });

  it('keeps the clearances already listed', () => {
    const branches = [{ id: 'b', label: 'Cardiology', isDone: true, items: [] }];
    const p = withPacStatus(patient({ pacFlow: { seenByAnaesthesia: true, branches } }), PacStatus.Fit);
    expect(p.pacFlow?.branches).toEqual(branches);
    expect(afterDatabaseRule(p)).toBe(PacStatus.Fit);
  });

  it('the panel saves a Fit the database keeps', async () => {
    const onUpdate = vi.fn();
    render(<PacManagement patients={[patient()]} onUpdatePatient={onUpdate} />);
    fireEvent.click(screen.getByRole('button', { name: /^Patient A,/ }));
    const panel = await screen.findByRole('dialog');
    fireEvent.click(within(panel).getByRole('button', { name: 'Fit' }));
    expect(afterDatabaseRule(onUpdate.mock.calls[0][0])).toBe(PacStatus.Fit);
  });
});
