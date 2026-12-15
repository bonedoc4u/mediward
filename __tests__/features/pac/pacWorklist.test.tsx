/**
 * The PAC worklist ("Pre-op Clearance").
 * Before: one tall card per patient with the whole flowchart open, sorted by
 * bed, no OT date, no summary of what was outstanding; 16px tick boxes and a
 * requirement delete button that only showed on mouse hover; a clearance
 * branch deleted with no confirmation; and the "all cleared → PAC Fit" rule
 * copied into both this screen and Round Mode.
 */
import React from 'react';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { Patient, PatientStatus, PacStatus, Gender, PacFlowData } from '../../../types';
import { applyPacFlowChange, pacOutstanding, pacWorklist, isPacUrgent } from '../../../src/features/pac/pacRules';

vi.mock('../../../contexts/AppContext', () => ({
  useAuth: () => ({ user: { id: 'u1', name: 'Test Resident', role: 'resident' } }),
}));
vi.mock('../../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1', name: 'Test Resident', email: 'r@test', role: 'resident', hospitalId: 'h-1', sessionExpiry: Date.now() + 1e6 } }),
}));
vi.mock('../../../services/auditLog', () => ({ logAuditEvent: vi.fn() }));

const patient = (over: Partial<Patient> = {}): Patient => ({
  ipNo: 'TEST-0001', name: 'Patient A', mobile: '', age: 40, gender: Gender.Male,
  ward: 'Male Ward', bed: '1', diagnosis: '# Distal radius (R)', procedure: '', dos: '',
  comorbidities: [], doa: '2026-12-01', pacStatus: PacStatus.Pending, patientStatus: PatientStatus.Fit,
  dailyRounds: [], investigations: [], labResults: [], todos: [], ...over,
});
const flow = (over: Partial<PacFlowData> = {}): PacFlowData => ({ seenByAnaesthesia: true, branches: [], ...over });
const branch = (label: string, isDone: boolean, items: { label: string; isDone: boolean }[] = []) =>
  ({ id: `b-${label}`, label, isDone, items: items.map((i, n) => ({ id: `i-${label}-${n}`, ...i })) });

describe('applyPacFlowChange (one rule for the PAC screen and Round Mode)', () => {
  it('sets PAC Fit when anaesthesia has seen and every clearance is done', () => {
    const p = applyPacFlowChange(patient(), flow({ branches: [branch('Medicine', true)] }));
    expect(p.pacStatus).toBe(PacStatus.Fit);
  });
  it('goes back to Pending when a cleared item is undone', () => {
    const p = applyPacFlowChange(patient({ pacStatus: PacStatus.Fit }), flow({ branches: [branch('Medicine', false)] }));
    expect(p.pacStatus).toBe(PacStatus.Pending);
  });
  it('leaves Review and Unfit alone (set by hand)', () => {
    expect(applyPacFlowChange(patient({ pacStatus: PacStatus.Unfit }), flow({ branches: [branch('Medicine', false)] })).pacStatus).toBe(PacStatus.Unfit);
  });
  it('Round Mode uses the shared rule, not its own copy', () => {
    const src = fs.readFileSync(path.resolve(__dirname, '../../../components/RoundMode.tsx'), 'utf8');
    expect(src).toContain('applyPacFlowChange(patient, updated)');
    expect(src).not.toMatch(/branches\.every\(b => b\.isDone\)/);
  });
});

describe('the worklist order and summary', () => {
  const a = patient({ ipNo: 'A', name: 'No date', bed: '3' });
  const b = patient({ ipNo: 'B', name: 'Later', bed: '1', plannedDos: '2026-12-20' });
  const c = patient({ ipNo: 'C', name: 'Soonest pending', bed: '5', plannedDos: '2026-12-16' });
  const d = patient({ ipNo: 'D', name: 'Soonest unfit', bed: '9', plannedDos: '2026-12-16', pacStatus: PacStatus.Unfit });
  const e = patient({ ipNo: 'E', name: 'Fit', plannedDos: '2026-12-16', pacStatus: PacStatus.Fit });
  const operated = patient({ ipNo: 'F', dos: '2026-12-10' });
  const conservative = patient({ ipNo: 'G', management: 'conservative' });

  it('soonest OT first, least ready first within a day, no date last; Fit apart; operated and conservative out', () => {
    const { waiting, cleared } = pacWorklist([a, b, c, d, e, operated, conservative]);
    expect(waiting.map(p => p.ipNo)).toEqual(['D', 'C', 'B', 'A']);
    expect(cleared.map(p => p.ipNo)).toEqual(['E']);
  });
  it('says what is still outstanding', () => {
    expect(pacOutstanding(patient())).toEqual(['Not seen by anaesthesia yet']);
    expect(pacOutstanding(patient({ pacFlow: flow({ branches: [branch('Cardiology', false), branch('Medicine', true)] }) }))).toEqual(['Cardiology']);
  });
  it('flags a not-fit patient whose OT is tomorrow or sooner', () => {
    expect(isPacUrgent(c, '2026-12-16')).toBe(true);
    expect(isPacUrgent(b, '2026-12-16')).toBe(false);
    expect(isPacUrgent(e, '2026-12-16')).toBe(false);
  });
});

describe('the worklist screen', () => {
  it('shows one line per patient and opens the PAC panel on tap', async () => {
    const { default: PacManagement } = await import('../../../components/PacManagement');
    render(<PacManagement patients={[patient({ name: 'Patient N', plannedDos: '2099-01-01' })]} onUpdatePatient={() => {}} />);
    const list = screen.getByRole('list', { name: 'Waiting for PAC' });
    fireEvent.click(within(list).getByRole('button', { name: /^Patient N,/ }));
    const panel = await screen.findByRole('dialog');
    expect(within(panel).getByRole('group', { name: 'PAC status' })).toBeInTheDocument();
    expect(screen.queryByText('Anaesthesia Clearance Dashboard')).not.toBeInTheDocument();   // the old instruction block
  });
});

describe('the flowchart on a phone', () => {
  const withBranch = patient({ pacFlow: flow({ branches: [branch('Cardiology', false, [{ label: 'Echo', isDone: false }])] }) });

  it('has 44px tick rows and a requirement delete button that is always there', async () => {
    const { default: PacFlowChart } = await import('../../../components/PacFlowChart');
    render(<PacFlowChart pacFlow={withBranch.pacFlow} onChange={() => {}} patientIpNo="TEST-0001" />);
    expect(screen.getByRole('checkbox', { name: 'Echo' }).className).toContain('min-h-11');
    const del = screen.getByRole('button', { name: 'Remove Echo' });
    expect(del.className).toContain('w-11');
    expect(del.className).not.toMatch(/opacity-0/);
    expect(screen.getByRole('button', { name: 'Mark cleared' }).className).toContain('min-h-11');
  });

  it('asks before removing a whole clearance', async () => {
    const { default: PacFlowChart } = await import('../../../components/PacFlowChart');
    const onChange = vi.fn();
    render(<PacFlowChart pacFlow={withBranch.pacFlow} onChange={onChange} patientIpNo="TEST-0001" />);
    fireEvent.click(screen.getByRole('button', { name: 'Remove Cardiology' }));
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByText('Remove this clearance?')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ branches: [] }));
  });
});
