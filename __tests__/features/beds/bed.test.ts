import { describe, it, expect } from 'vitest';
import { holdersOf, isSameBed, parseBed } from '../../../src/features/beds/bed';
import { PatientStatus } from '../../../types';

const at = (bed: string, ward = 'Ortho A') => ({ bed, ward });

describe('the same bed, written differently', () => {
  it.each([['4', '04'], ['4', 'F-04'], ['f-4', 'F-04'], ['12A', '12 a'], ['Bed 7', '7'], ['VB1', 'VB-1'], ['VB 01', 'vb1'], ['A1', ' a1 '], ['1-A5', 'A5']])(
    '%s and %s', (a, b) => { expect(isSameBed(at(a), at(b))).toBe(true); expect(isSameBed(at(b), at(a))).toBe(true); });
  it('ward names are compared without case and extra spaces', () => {
    expect(isSameBed(at('4', 'Ortho A'), at('4', ' ortho  a'))).toBe(true);
  });
});

describe('different beds', () => {
  it.each([['A-4', 'B-4'], ['A1', 'B1'], ['VB1', '1'], ['VB-1', 'F-1'], ['1', '11'], ['10', '1'], ['12A', '12B'], ['12 A', 'A']])(
    '%s and %s', (a, b) => expect(isSameBed(at(a), at(b))).toBe(false));
  it('the same number in another ward', () => expect(isSameBed(at('4'), at('4', 'Ortho B'))).toBe(false));
});

it.each(['', '  ', '-', 'VB', 'vb', 'V-B', undefined])('%s names no bed and never clashes', text => {
  expect(parseBed(text)).toBeNull();
});

describe('holdersOf', () => {
  const p = (ipNo: string, patientStatus: PatientStatus) => ({ ipNo, patientStatus, ...at('4') });
  it('leaves out the patient, and those who left', () => {
    const list = [
      p('ME', PatientStatus.Fit), p('GONE', PatientStatus.Discharged), p('HOME', PatientStatus.WentHome),
      p('READY', PatientStatus.DischargeReady), p('ILL', PatientStatus.Critical),
    ];
    expect(holdersOf({ ipNo: 'ME', ...at('04') }, list).map(x => x.ipNo)).toEqual(['READY', 'ILL']);
  });
});
