/**
 * Labels that could be misread (interface review, 11 Dec 2026): a green "Fit"
 * chip next to "PAC Fit", bare "76"/"77" order buttons, "Admitted 32d" next
 * to "POD 32", and ISO dates ("DOS: 2026-11-10") among "10 Nov" dates.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { PatientStatus } from '../types';
import { patientStatusLabel } from '../src/features/patient/statusLabel';

const read = (f: string) => fs.readFileSync(path.resolve(__dirname, '..', f), 'utf8');

describe('patientStatusLabel', () => {
  it('shows no chip for a stable patient', () => {
    expect(patientStatusLabel(PatientStatus.Fit)).toBeNull();
    expect(patientStatusLabel(undefined)).toBeNull();
  });
  it('names the statuses that ask for attention in plain words', () => {
    expect(patientStatusLabel(PatientStatus.Review)).toBe('Needs review');
    expect(patientStatusLabel(PatientStatus.Critical)).toBe('Critical');
    expect(patientStatusLabel(PatientStatus.DischargeReady)).toBe('Discharge ready');
  });
});

describe('screen labels', () => {
  it('order shortcuts name the form, not a bare number', () => {
    const rm = read('components/RoundMode.tsx');
    expect(rm).toContain("label: 'Form 76'");
    expect(rm).toContain("label: 'Form 77'");
  });
  it('no screen shows the surgery date as a raw YYYY-MM-DD "DOS:"', () => {
    for (const f of ['components/RoundMode.tsx', 'components/WardDashboard.tsx']) {
      expect(read(f)).not.toMatch(/DOS: \{patient\.dos\}/);
    }
  });
  it('days in hospital reads as a plain number with a clear label', () => {
    const pd = read('components/PatientDetail.tsx');
    expect(pd).toContain('Days in hospital');
    expect(pd).not.toContain('{daysSinceAdmission}d<');
  });
});
