/**
 * PAC worklist details asked for after the first version:
 *  1. each line shows the diagnosis, and 4. the ward with the bed;
 *  2. "Not seen by anaesthesia yet" no longer shows next to Review / Unfit /
 *     Fit (only anaesthesia gives those), and choosing one ticks "seen";
 *  3. saves from the PAC panel are quiet: the "<name> updated" pop-up
 *     covered the bottom of the panel on every tap.
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { Patient, PatientStatus, PacStatus, Gender } from '../../../types';

vi.mock('../../../contexts/AppContext', () => ({
  useAuth: () => ({ user: { id: 'u1', name: 'Test Resident', role: 'resident' } }),
}));
vi.mock('../../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1', name: 'Test Resident', email: 'r@test', role: 'resident', hospitalId: 'h-1', sessionExpiry: Date.now() + 1e6 } }),
}));
vi.mock('../../../services/auditLog', () => ({ logAuditEvent: vi.fn() }));

import PacManagement from '../../../components/PacManagement';

const patient = (over: Partial<Patient> = {}): Patient => ({
  ipNo: 'TEST-0001', name: 'Patient A', mobile: '', age: 40, gender: Gender.Male,
  ward: 'Female Ward', bed: '10', diagnosis: '# Proximal humerus (L), 3-part', procedure: '', dos: '',
  comorbidities: [], doa: '2026-12-01', pacStatus: PacStatus.Pending, patientStatus: PatientStatus.Fit,
  dailyRounds: [], investigations: [], labResults: [], todos: [], plannedDos: '2099-01-01', ...over,
});

const line = (name = 'Patient A') =>
  within(screen.getByRole('list', { name: 'Waiting for PAC' })).getByRole('button', { name: new RegExp(`^${name},`) });

describe('PAC worklist line', () => {
  it('shows the ward and the diagnosis', () => {
    render(<PacManagement patients={[patient()]} onUpdatePatient={() => {}} />);
    expect(within(line()).getByText('Female Ward · # Proximal humerus (L), 3-part')).toBeInTheDocument();
  });

  it.each([PacStatus.Review, PacStatus.Unfit])('does not say "Not seen by anaesthesia yet" when the status is %s', status => {
    render(<PacManagement patients={[patient({ pacStatus: status })]} onUpdatePatient={() => {}} />);
    expect(within(line()).queryByText('Not seen by anaesthesia yet')).not.toBeInTheDocument();
  });

  it('still says it for a Pending patient nobody has seen', () => {
    render(<PacManagement patients={[patient()]} onUpdatePatient={() => {}} />);
    expect(within(line()).getByText('Not seen by anaesthesia yet')).toBeInTheDocument();
  });
});

describe('PAC panel', () => {
  it('choosing Review also ticks "Seen by anaesthesia", and saves quietly', async () => {
    const onUpdate = vi.fn();
    render(<PacManagement patients={[patient()]} onUpdatePatient={onUpdate} />);
    fireEvent.click(line());
    const panel = await screen.findByRole('dialog');
    fireEvent.click(within(within(panel).getByRole('group', { name: 'PAC status' })).getByRole('button', { name: 'Review' }));
    const [saved, opts] = onUpdate.mock.calls[0];
    expect(saved.pacStatus).toBe(PacStatus.Review);
    expect(saved.pacFlow?.seenByAnaesthesia).toBe(true);
    expect(opts).toEqual({ quiet: true });
  });

  it('flowchart changes save quietly too', async () => {
    const onUpdate = vi.fn();
    render(<PacManagement patients={[patient()]} onUpdatePatient={onUpdate} />);
    fireEvent.click(line());
    const panel = await screen.findByRole('dialog');
    fireEvent.click(within(panel).getByRole('button', { name: /Add what PAC advised/ }));
    fireEvent.change(within(panel).getByRole('textbox', { name: 'New clearance' }), { target: { value: 'Cardiology' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Add' }));
    expect(onUpdate.mock.calls[0][0].pacStatus).toBe(PacStatus.Review);   // advice means PAC has seen the patient
    expect(onUpdate.mock.calls[0][1]).toEqual({ quiet: true });
  });

  it('shows "Saved" once the server has the change', async () => {
    const onUpdate = vi.fn();
    const p = patient({ version: 3 });
    const { rerender } = render(<PacManagement patients={[p]} onUpdatePatient={onUpdate} />);
    fireEvent.click(line());
    const panel = await screen.findByRole('dialog');
    fireEvent.click(within(panel).getByRole('button', { name: 'Review' }));
    const sentPatient = onUpdate.mock.calls[0][0] as Patient;
    rerender(<PacManagement patients={[sentPatient]} onUpdatePatient={onUpdate} />);
    expect(within(panel).getByRole('status')).toHaveTextContent('Saving…');
    rerender(<PacManagement patients={[{ ...sentPatient, version: 4 }]} onUpdatePatient={onUpdate} />);
    expect(within(panel).getByRole('status')).toHaveTextContent('Saved ✓');
  });
});
