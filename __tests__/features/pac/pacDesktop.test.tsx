/**
 * On a desktop the PAC panel came up from the bottom of the screen, over the
 * list, and had to be closed before choosing the next patient. It now sits
 * beside the list there; a tablet gets it from the right, a phone from below.
 */
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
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

const patient = (ipNo: string, name: string): Patient => ({
  ipNo, name, mobile: '', age: 40, gender: Gender.Male,
  ward: 'Male Ward', bed: '1', diagnosis: '# Distal radius (R)', procedure: '', dos: '',
  comorbidities: [], doa: '2026-12-01', pacStatus: PacStatus.Pending, patientStatus: PatientStatus.Fit,
  dailyRounds: [], investigations: [], labResults: [], todos: [],
});

const screenWidth = (px: number) => vi.stubGlobal('matchMedia', (q: string) => ({
  matches: px >= Number(/min-width: (\d+)px/.exec(q)?.[1] ?? Infinity),
  media: q, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {},
}));
afterEach(() => vi.unstubAllGlobals());

const show = (onUpdate = vi.fn()) => {
  render(<PacManagement patients={[patient('TEST-0001', 'Patient A'), patient('TEST-0002', 'Patient B')]} onUpdatePatient={onUpdate} />);
  return onUpdate;
};
const row = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name},`) });

describe('PAC panel placement', () => {
  it('desktop: beside the list, switching patients without closing anything', () => {
    screenWidth(1280);
    const onUpdate = show();
    expect(screen.getByText(/Choose a patient from the list/)).toBeInTheDocument();
    fireEvent.click(row('Patient A'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'PAC for Patient A' })).toBeInTheDocument();
    expect(row('Patient A')).toHaveAttribute('aria-current', 'true');

    fireEvent.click(row('Patient B'));
    const panel = screen.getByRole('region', { name: 'PAC for Patient B' });
    fireEvent.click(within(panel).getByRole('button', { name: 'Fit' }));
    expect(onUpdate).toHaveBeenCalledTimes(1);
    expect(onUpdate.mock.calls[0][0].ipNo).toBe('TEST-0002');   // the patient showing, not the first one opened
  });

  it.each([[820, 'right-0'], [390, 'bottom-0']])('at %ipx wide: a slide-over (%s)', async (px, edge) => {
    screenWidth(px);
    show();
    fireEvent.click(row('Patient A'));
    expect((await screen.findByRole('dialog')).className).toContain(edge);
  });
});
