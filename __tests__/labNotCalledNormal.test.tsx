/**
 * Regression: a haemoglobin of 4 and a glucose of 40 were labelled "NL"
 * (normal), and a falling value was coloured green as if improving. The app
 * only knows an upper limit, so it cannot call any result normal
 * (audit F5 / CLIN-301).
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Gender, PacStatus, PatientStatus, type LabTypeConfig, type Patient } from '../types';

const labTypes: LabTypeConfig[] = [
  { id: 'hb', name: 'Haemoglobin', unit: 'g/dL', alertHigh: null, category: 'Blood', sortOrder: 0, active: true },
  { id: 'fbs', name: 'FBS', unit: 'mg/dL', alertHigh: 126, category: 'Diabetes', sortOrder: 0, active: true },
];
const config = {
  labTypes, wards: [], hospitalName: 'Test Hospital', icuWardNames: new Set<string>(), customTodoShortcuts: [], comorbidities: [],
  labTypesByCategory: new Map([['Blood', [labTypes[0]]], ['Diabetes', [labTypes[1]]]]),
};
const user = { id: 'u-1', name: 'Test Resident', email: 'r@test', role: 'resident', hospitalId: 'h-1', sessionExpiry: Date.now() + 1e6 };
const state: { patients: Patient[] } = { patients: [] };

vi.doMock('../contexts/AppContext', () => ({
  useApp: () => ({
    navParams: { id: 'TEST-01' }, navigateTo: vi.fn(), patients: state.patients,
    loadPatientLabs: vi.fn(), updatePatient: vi.fn(), addSurgery: vi.fn(), deletePatient: vi.fn(), user,
  }),
  useConfig: () => config,
  usePatients: () => ({ forceReconnect: vi.fn(), patients: state.patients }),
  useAuth: () => ({ user }),
}));
vi.doMock('../contexts/ConfigContext', () => ({ useConfig: () => config }));
vi.doMock('../contexts/AuthContext', () => ({ useAuth: () => ({ user }) }));
// jsdom has no layout, so the chart never draws: keep only the line's colour.
vi.doMock('recharts', () => {
  const Pass = ({ children }: { children?: React.ReactNode }) => <>{children}</>;
  const None = () => null;
  return {
    ResponsiveContainer: Pass, AreaChart: Pass, XAxis: None, YAxis: None, Tooltip: None, ReferenceLine: None,
    Area: ({ stroke }: { stroke: string }) => <i data-testid="line" data-stroke={stroke} />,
  };
});
vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} disconnect() {} });
for (const m of ['ComorbiditiesSection', 'DemographicsSection', 'SurgicalHistorySection', 'FractureClassificationSection', 'RadiologyPanel']) {
  vi.doMock(`../components/patient/${m}`, () => ({ default: () => null }));
}
const { default: LabTrends } = await import('../components/LabTrends');
const { default: PatientDetail } = await import('../components/PatientDetail');

const withLabs = (...labs: [type: string, date: string, value: number][]): Patient => ({
  ipNo: 'TEST-01', name: 'Patient A', mobile: '', age: 68, gender: Gender.Female, ward: 'Female Ward', bed: '04',
  diagnosis: '# NOF', comorbidities: [], doa: '2026-11-10', hospitalId: 'h-1', version: 1, procedure: '',
  pacStatus: PacStatus.Pending, patientStatus: PatientStatus.Fit, dailyRounds: [], investigations: [], todos: [],
  labResults: labs.map(([type, date, value], i) => ({ id: String(i), type, date, value })),
});

const screens = {
  'Lab Trends': (p: Patient) => render(<LabTrends patients={[p]} initialPatientId={p.ipNo} />),
  'patient page': (p: Patient) => { state.patients = [p]; return render(<PatientDetail />); },
};
/** Every element using the "normal" (green) colour inside the lab display. */
const green = (root: HTMLElement) => [...root.querySelectorAll('[class*="vital-normal"], [data-stroke*="vital-normal"]')];
const labArea = (root: HTMLElement) => screen.queryByText('Lab Summary')?.parentElement ?? root;

describe.each(Object.entries(screens))('%s: no result is called normal', (_name, show) => {
  it('very low values carry no "NL" and no green', () => {
    const { container } = show(withLabs(['Haemoglobin', '2026-11-10', 11], ['Haemoglobin', '2026-11-12', 4], ['FBS', '2026-11-12', 40]));
    expect(screen.getByText('4')).toBeTruthy();
    expect(screen.getByText('40')).toBeTruthy();
    expect(screen.queryByText('NL')).toBeNull();
    expect(green(labArea(container))).toEqual([]);
  });

  it('arrows show direction only, not good or bad', () => {
    const { container } = show(withLabs(
      ['Haemoglobin', '2026-11-10', 11], ['Haemoglobin', '2026-11-12', 4],
      ['FBS', '2026-11-10', 90], ['FBS', '2026-11-12', 110]));
    const falling = screen.getByLabelText('Lower than the previous result');
    const rising = screen.getByLabelText('Higher than the previous result');
    expect(falling.getAttribute('class')).toMatch(/trending-down/);
    expect(rising.getAttribute('class')).toMatch(/trending-up/);
    expect(labArea(container).querySelector('[class*="vital-"]')).toBeNull();
  });

  it('a value above its limit is still red', () => {
    show(withLabs(['FBS', '2026-11-12', 200]));
    expect(screen.getByText('200').className).toMatch(/vital-critical/);
  });
});

describe('Lab Trends says what was checked', () => {
  it('HIGH stays, and each card names its limit or the lack of one', () => {
    screens['Lab Trends'](withLabs(['FBS', '2026-11-10', 150], ['FBS', '2026-11-12', 200], ['Haemoglobin', '2026-11-12', 4]));
    expect(screen.getByText('HIGH')).toBeTruthy();
    expect(screen.getByTestId('line').dataset.stroke).toMatch(/vital-critical/);
    expect(screen.getByText('High above 126 mg/dL. Low values not checked.')).toBeTruthy();
    expect(screen.getByText('No limits set. Results are not checked.')).toBeTruthy();
  });
});
