import { describe, it, expect } from 'vitest';
import { checkSides, printedSide, sideDisagreements, suggestedSide } from '../../../src/features/otlist/side';
import type { Fracture, Patient } from '../../../types';
import type { OTPatient } from '../../../utils/otListTypes';

const row = (over: Partial<OTPatient> = {}): OTPatient => ({
  id: 'r1', sequence: 1, ipNo: 'TEST-1', name: 'Patient A', age: '40', gender: 'M', ward: '1', unit: 'OR1',
  diagnosis: '', procedure: '', side: '', anesthesia: '', cArm: 'No', implants: '', remarks: '', category: 'TABLE 1', otType: 'Major', ...over,
});
const withFractures = (...sides: Fracture['side'][]) =>
  [{ ipNo: 'TEST-1', name: 'Patient A', fractures: sides.map((side, i) => ({ id: String(i), region: 'nof', side, classifications: [] })) }] as unknown as Patient[];

describe('suggestedSide', () => {
  it.each([
    [['left'], 'Left'], [['right', 'right'], 'Right'], [['bilateral'], 'Both'],
    [['left', 'right'], null], [['left', undefined], null], [[], null],
  ] as [Fracture['side'][], string | null][])('fractures %j → %s', (sides, side) => {
    expect(suggestedSide(row(), withFractures(...sides))).toBe(side);
  });
  it('nothing is suggested for a row that may be somebody else', () => {
    expect(suggestedSide(row({ name: 'Patient B' }), withFractures('left'))).toBeNull();
  });
});

describe('sideDisagreements', () => {
  const says = (side: string, over: Partial<OTPatient>, patients: Patient[] = []) => sideDisagreements(row({ side, ...over }), patients);

  it.each(['Right DHS', 'DHS (R)', 'DHS Rt femur', 'RT DHS'])('Left chosen, operation "%s"', procedure => {
    expect(says('Left', { procedure })).toEqual(['Operation says right']);
  });
  it.each(['Left DHS', 'DHS (L)', 'DHS lt. femur', 'DHS', 'Plating both bones'])('Left chosen, operation "%s": no warning', procedure => {
    expect(says('Left', { procedure })).toEqual([]);
  });
  it('the operation names both sides, one is chosen', () => {
    expect(says('Left', { procedure: 'Bilateral TKR' })).toEqual(['Operation says left and right']);
    expect(says('Left', { procedure: 'Left nail, right K-wire removal' })).toEqual(['Operation says left and right']);
    expect(says('Both', { procedure: 'B/L TKR' })).toEqual([]);
  });
  it('the diagnosis and fractures may also speak of a side not being operated on', () => {
    expect(says('Left', { diagnosis: 'Left femur and right tibia fracture' }, withFractures('left', 'right'))).toEqual([]);
    expect(says('Right', { diagnosis: 'Left femur fracture' }, withFractures('left'))).toEqual(['Diagnosis says left', 'Fracture record says left']);
    expect(says('Both', {}, withFractures('left'))).toEqual(['Fracture record says left']);
    expect(says('Not applicable', { procedure: 'Left DHS' })).toEqual(['Operation says left']);
  });
  it('a fracture without a side proves nothing', () => {
    expect(says('Right', {}, withFractures('left', undefined))).toEqual([]);
  });
});

describe('checkSides', () => {
  it('names the patients without a side, and those where the record differs', () => {
    const check = checkSides([row(), row({ id: 'r2', name: 'Patient C', side: 'Left', procedure: 'Right DHS' }), row({ id: 'r3', side: 'Not applicable' }), row({ id: 'r4', name: '' })], []);
    expect(check.missing.map(p => p.who)).toEqual(['Patient A, TABLE 1', 'Row without a name, TABLE 1']);
    expect(check.differing).toEqual([{ id: 'r2', who: 'Patient C, TABLE 1', detail: 'Left chosen. Operation says right.' }]);
  });
  it('a stored value that is no known side counts as blank', () => {
    expect(checkSides([row({ side: 'L?' })], []).missing).toHaveLength(1);
    expect(printedSide(row({ side: 'L?' }))).toBe('NOT RECORDED');
  });
});
