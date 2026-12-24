/**
 * "Still waiting for PAC" (utils/calculations isAwaitingPac).
 * Bug: pacStatus is not cleared when a surgery is recorded, so an operated
 * patient kept "PAC Pending" and was counted in the ward's "PAC Pending" chip,
 * shown by its filter, coloured as PAC-urgent, and badged on the patient
 * page, whose PAC card then linked to a PAC screen that did not list them.
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Patient, PatientStatus, PacStatus, Gender } from '../types';

vi.mock('../contexts/AppContext', () => ({ usePatients: () => ({ patients: [] }) }));
import { isAwaitingPac, getTriagePriority, getTriageBorderClass } from '../utils/calculations';
import { buildShiftSnapshot } from '../utils/shiftHandover';
import PatientCard from '../src/features/ward/PatientCard';

const TODAY = '2026-12-15';
const patient = (over: Partial<Patient> = {}): Patient => ({
  ipNo: 'TEST-0001', name: 'Patient A', mobile: '', age: 40, gender: Gender.Male,
  ward: 'Male Ward', bed: '1', diagnosis: '# Neck of femur (R)', procedure: '', dos: '',
  comorbidities: [], doa: '2026-12-01', pacStatus: PacStatus.Pending, patientStatus: PatientStatus.Fit,
  dailyRounds: [], investigations: [], labResults: [], todos: [], ...over,
});

const notOperated   = patient({ ipNo: 'TEST-0002' });
const operated      = patient({ ipNo: 'TEST-0001', dos: '2026-12-11' });                          // the bug
const secondPlanned = patient({ ipNo: 'TEST-0003', dos: '2026-12-11', plannedDos: '2026-12-20' }); // further surgery
const conservative  = patient({ ipNo: 'TEST-0004', management: 'conservative' });
const cleared       = patient({ ipNo: 'TEST-0005', pacStatus: PacStatus.Fit });

describe('isAwaitingPac', () => {
  it('is true for a patient still to be operated with PAC pending', () => {
    expect(isAwaitingPac(notOperated)).toBe(true);
  });
  it('is false once the patient is operated (and nothing further planned)', () => {
    expect(isAwaitingPac(operated)).toBe(false);
  });
  it('is true again when a further surgery is planned', () => {
    expect(isAwaitingPac(secondPlanned)).toBe(true);
  });
  it('is false for conservative management and for PAC Fit', () => {
    expect(isAwaitingPac(conservative)).toBe(false);
    expect(isAwaitingPac(cleared)).toBe(false);
  });
});

describe('the ward "PAC Pending" count', () => {
  it('does not count an operated patient', () => {
    const snap = buildShiftSnapshot([notOperated, operated, secondPlanned, conservative, cleared], TODAY);
    expect(snap.pacPending.map(p => p.ipNo).sort()).toEqual(['TEST-0002', 'TEST-0003']);
  });
});

describe('PAC urgency colour and order', () => {
  it('an operated patient is not ranked or coloured as PAC-urgent', () => {
    expect(getTriagePriority(operated)).not.toBe(3);
    expect(getTriageBorderClass(operated)).not.toContain('orange');
    expect(getTriagePriority(notOperated)).toBe(3);
  });
});

describe('ward card PAC label', () => {
  it('shows no PAC label once operated', () => {
    render(<PatientCard patient={operated} today={TODAY} />);
    expect(screen.queryByText('PAC Pending')).not.toBeInTheDocument();
  });
  it('shows PAC Pending for a planned further surgery', () => {
    render(<PatientCard patient={secondPlanned} today={TODAY} />);
    expect(screen.getByText('PAC Pending')).toBeInTheDocument();
  });
});
