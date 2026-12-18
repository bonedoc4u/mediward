/**
 * What the PAC statuses mean, everywhere in the app:
 *   Pending: PAC has not seen the patient yet
 *   Review:  seen, and advised things to do before surgery
 *   Fit:     fit, at the first visit or after review
 * Before, Daily Rounds showed Review and Unfit in green as "PAC cleared", and
 * the "surgery today / tomorrow" alert skipped them and any planned OT date.
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { Patient, PatientStatus, PacStatus, Gender, PacFlowBranch } from '../../../types';
import { pacStage, isAwaitingPac, isPacNotFit, getTriagePriority } from '../../../utils/calculations';
import { getSmartAlerts } from '../../../utils/smartAlerts';
import { localYmd } from '../../../utils/dates';
import { applyPacFlowChange, pacStatusBlock, withPacStatus } from '../../../src/features/pac/pacRules';

vi.mock('../../../contexts/AppContext', () => ({
  useAuth: () => ({ user: { id: 'u1', name: 'Test Resident', role: 'resident' } }),
}));
vi.mock('../../../services/auditLog', () => ({ logAuditEvent: vi.fn() }));

import PacEditor from '../../../src/features/pac/PacEditor';

const today = localYmd(new Date());
const tomorrow = localYmd(new Date(Date.now() + 86_400_000));
const b = (label: string, isDone: boolean): PacFlowBranch => ({ id: label, label, isDone, items: [] });
const flow = (...branches: PacFlowBranch[]) => ({ seenByAnaesthesia: true, branches });
const patient = (over: Partial<Patient> = {}): Patient => ({
  ipNo: 'TEST-0001', name: 'Patient A', mobile: '', age: 40, gender: Gender.Male,
  ward: 'Male Ward', bed: '1', diagnosis: '# Distal radius (R)', procedure: '', dos: '',
  comorbidities: [], doa: '2026-12-01', pacStatus: PacStatus.Pending, patientStatus: PatientStatus.Fit,
  dailyRounds: [], investigations: [], labResults: [], todos: [], ...over,
});

/** What validate_pac_flow() (supabase/migrations, baseline) makes of a save. */
const afterDatabaseRule = (p: Patient): PacStatus => {
  if (!p.pacFlow?.seenByAnaesthesia) return p.pacStatus;
  if (p.pacFlow.branches.length > 0 && p.pacFlow.branches.every(x => x.isDone)) return PacStatus.Fit;
  return p.pacStatus === PacStatus.Fit ? PacStatus.Pending : p.pacStatus;
};

describe('pacStage', () => {
  it('Pending means not seen; an older "Pending but seen" record is in Review', () => {
    expect(pacStage(patient())).toBe(PacStatus.Pending);
    expect(pacStage(patient({ pacFlow: flow() }))).toBe(PacStatus.Review);
    expect(pacStage(patient({ pacFlow: flow(b('Echo', false)) }))).toBe(PacStatus.Review);
  });
  it('Review is no longer "waiting for PAC", but still not fit and still urgent', () => {
    const review = patient({ pacStatus: PacStatus.Review });
    expect(isAwaitingPac(review)).toBe(false);
    expect(isPacNotFit(review)).toBe(true);
    expect(getTriagePriority(review)).toBe(3);
  });
});

describe('the status follows the advice', () => {
  it('adding advice → Review, clearing all of it → Fit, reopening → Review', () => {
    const added = applyPacFlowChange(patient(), flow(b('Echo', false)));
    expect(added.pacStatus).toBe(PacStatus.Review);
    const done = applyPacFlowChange(added, flow(b('Echo', true)));
    expect(done.pacStatus).toBe(PacStatus.Fit);
    expect(applyPacFlowChange(done, flow(b('Echo', false))).pacStatus).toBe(PacStatus.Review);
  });
  it('removing the last advice keeps the status', () => {
    const review = patient({ pacStatus: PacStatus.Review, pacFlow: flow(b('Echo', false)) });
    expect(applyPacFlowChange(review, flow()).pacStatus).toBe(PacStatus.Review);
  });
});

describe('a status set by hand', () => {
  const none = patient();
  const open = patient({ pacStatus: PacStatus.Review, pacFlow: flow(b('Echo', true), b('Cardiology', false)) });
  const done = patient({ pacStatus: PacStatus.Fit, pacFlow: flow(b('Echo', true)) });

  it('cannot contradict the advice', () => {
    expect(pacStatusBlock(open, PacStatus.Fit)).toContain('Still open: Cardiology');
    expect(pacStatusBlock(open, PacStatus.Pending)).toContain('already advised');
    expect(pacStatusBlock(done, PacStatus.Review)).toContain('makes the patient Fit');
  });
  it('every status the app allows is one the database keeps', () => {
    for (const p of [none, open, done, patient({ pacFlow: flow() })])
      for (const s of [PacStatus.Pending, PacStatus.Review, PacStatus.Fit])
        if (!pacStatusBlock(p, s)) {
          const saved = withPacStatus(p, s);
          expect(afterDatabaseRule(saved)).toBe(s);
          expect(pacStage(saved)).toBe(s);
        }
  });
});

describe('PacEditor', () => {
  it('offers Pending, Review and Fit, without Unfit or a separate "seen" button', () => {
    render(<PacEditor patient={patient()} onChange={() => {}} />);
    expect(screen.getByRole('button', { name: 'Pending' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Review' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Fit' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Unfit' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /seen by anaesthesia/i })).not.toBeInTheDocument();
  });
  it('tapping Fit with advice still open says what to do and saves nothing', () => {
    const onChange = vi.fn();
    render(<PacEditor patient={patient({ pacStatus: PacStatus.Review, pacFlow: flow(b('Cardiology', false)) })} onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'Fit' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Still open: Cardiology');
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('surgery today / tomorrow alert', () => {
  const texts = (p: Patient) => getSmartAlerts(p).map(a => a.message).join(' ');
  it.each([PacStatus.Pending, PacStatus.Review, PacStatus.Unfit])('warns for %s', pacStatus => {
    expect(texts(patient({ dos: today, pacStatus }))).toContain('TODAY');
    expect(texts(patient({ dos: tomorrow, pacStatus }))).toContain('tomorrow');
  });
  it('uses the planned OT date, and stays quiet for Fit', () => {
    expect(texts(patient({ plannedDos: tomorrow }))).toContain('tomorrow');
    expect(texts(patient({ plannedDos: tomorrow, pacStatus: PacStatus.Fit }))).not.toContain('tomorrow');
  });
});
