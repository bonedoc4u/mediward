/**
 * Regression (11 Dec 2026): a Date of Surgery set by mistake could not be
 * cleared. The DOS sheet in patient details had only "Confirm Date", and
 * phone date pickers cannot empty the box. Now the sheet offers
 * "Clear date", which asks for confirmation before clearing.
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { Patient, PatientStatus, PacStatus, Gender } from '../../../types';
import DateBottomSheet from '../../../components/ui/DateBottomSheet';
import { withSurgeryDate, withoutSurgeryDate } from '../../../src/features/patient/surgeryDate';
import { enrichPatientData } from '../../../utils/calculations';
import { patientToRow } from '../../../services/patientService';

const patient: Patient = {
  ipNo: 'TEST-01', name: 'Patient A', mobile: '', age: 68, gender: Gender.Female, ward: 'Female Ward', bed: '04',
  diagnosis: '# NOF', comorbidities: [], doa: '2026-11-10', dos: '2026-11-12', hospitalId: 'h-1', version: 1,
  procedure: 'Hemiarthroplasty',
  pacStatus: PacStatus.Fit, patientStatus: PatientStatus.Fit,
  dailyRounds: [], investigations: [], labResults: [], todos: [],
};

describe('DateBottomSheet — Clear date', () => {
  const open = (props: Partial<React.ComponentProps<typeof DateBottomSheet>> = {}) => {
    const onClear = vi.fn(); const onClose = vi.fn(); const onSave = vi.fn();
    render(<DateBottomSheet label="Date of Surgery" value="2026-11-12" onSave={onSave} onClose={onClose} onClear={onClear}
      clearConfirm="Clear the date of surgery?" {...props} />);
    return { onClear, onClose, onSave };
  };

  it('clears only after "Yes, clear"', () => {
    const { onClear, onClose, onSave } = open();
    fireEvent.click(screen.getByRole('button', { name: 'Clear date' }));
    expect(onClear).not.toHaveBeenCalled();
    expect(screen.getByText('Clear the date of surgery?')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Yes, clear' }));
    expect(onClear).toHaveBeenCalledTimes(1);
    expect(onSave).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it('"Cancel" keeps the date', () => {
    const { onClear } = open();
    fireEvent.click(screen.getByRole('button', { name: 'Clear date' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClear).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Clear date' })).toBeTruthy();
  });

  it('is not offered when no date is set, or when the screen does not ask for it', () => {
    open({ value: '' });
    expect(screen.queryByRole('button', { name: 'Clear date' })).toBeNull();
  });

  it('is not offered without onClear (e.g. Date of Admission)', () => {
    open({ onClear: undefined });
    expect(screen.queryByRole('button', { name: 'Clear date' })).toBeNull();
  });
});

describe('withoutSurgeryDate — what clearing saves', () => {
  it('removes only the DOS; DOA and procedure stay', () => {
    const cleared = withoutSurgeryDate(patient);
    expect(cleared.dos).toBeUndefined();
    expect(cleared.doa).toBe('2026-11-10');
    expect(cleared.procedure).toBe('Hemiarthroplasty');
  });

  it('is saved to the database as an empty DOS', () => {
    expect(patientToRow(withoutSurgeryDate(patient)).dos).toBeNull();
  });

  it('stops the post-op day count', () => {
    expect(enrichPatientData([patient])[0].pod).toBeDefined();
    expect(enrichPatientData([withoutSurgeryDate(patient)])[0].pod).toBeUndefined();
  });

  it('setting a DOS still ends the planned stage (unchanged behaviour)', () => {
    const set = withSurgeryDate({ ...patient, dos: undefined, plannedDos: '2026-11-20' }, '2026-11-12');
    expect(set.dos).toBe('2026-11-12');
    expect(set.plannedDos).toBeUndefined();
  });
});
