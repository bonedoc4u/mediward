/** CLIN-304, second part: the PAC screen, referral letter, ward list, shift handover and Daily Rounds PDFs showed no allergies. */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { Gender, PacStatus, Patient, PatientStatus } from '../../../types';

const h = vi.hoisted(() => ({ printed: [] as { s: string; y: number; page: number }[], page: 1, table: vi.fn() }));
vi.mock('../../../contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u-1', role: 'resident', hospitalId: 'h-1' } }) }));
vi.mock('../../../contexts/AppContext', () => ({
  useConfig: () => ({ wards: [{ name: 'Ward 1', active: true, sortOrder: 1 }], icuWardNames: new Set<string>() }),
}));
vi.mock('../../../src/features/permissions/WriteArea', () => ({ default: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock('../../../src/features/pac/PacEditor', () => ({ default: () => null }));
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => false } }));
vi.mock('jspdf', () => ({
  jsPDF: function () {
    h.page = 1;
    let pages = 1;
    const doc: object = new Proxy({}, {
      get: (_t, key) => {
        if (key === 'internal') return { pageSize: { getWidth: () => 210, getHeight: () => 297 } };
        if (key === 'splitTextToSize') return (s: string) => s.split('\n');
        if (key === 'getNumberOfPages') return () => pages;
        if (key === 'addPage') return () => { h.page = ++pages; return doc; };
        if (key === 'setPage') return (n: number) => { h.page = n; return doc; };
        if (key === 'text') return (s: string | string[], _x: number, y: number) => {
          [s].flat().forEach(line => h.printed.push({ s: line, y, page: h.page }));
          return doc;
        };
        return () => doc;
      },
    });
    return doc;
  },
}));
vi.mock('jspdf-autotable', () => ({ default: h.table }));

import PacRow from '../../../src/features/pac/PacRow';
import PacPanel from '../../../src/features/pac/PacPanel';
import ReferralLetter from '../../../components/ReferralLetter';
import DailyRounds from '../../../components/DailyRounds';
import { exportWardListPDF } from '../../../utils/exportWardList';
import { buildShiftSnapshot, exportShiftHandoverPDF } from '../../../utils/shiftHandover';

const TODAY = '2026-12-23';
const patient = (over: Partial<Patient> = {}): Patient => ({
  ipNo: 'TEST-1', name: 'Patient A', mobile: '', age: 40, gender: Gender.Male, ward: 'Ward 1', bed: '1',
  diagnosis: 'Fake fracture', comorbidities: [], doa: '2026-12-01', pacStatus: PacStatus.Pending,
  patientStatus: PatientStatus.Fit, dailyRounds: [], investigations: [], labResults: [], todos: [], ...over,
});
const ANSWERS: [string, Partial<Patient>][] = [
  ['Allergy: Penicillin, Sulfa', { drugAllergies: ['Penicillin', 'Sulfa'] }],
  ['No known drug allergies', { drugAllergies: [], noKnownAllergies: true }],
  ['Allergies not recorded', { drugAllergies: [] }],
];
const lines = () => h.printed.map(p => p.s.trim());

beforeEach(() => { h.printed.length = 0; h.table.mockClear(); });

describe.each(ANSWERS)('"%s"', (words, over) => {
  const p = patient(over);

  it('is on the PAC list, for screen readers too, and in the PAC panel', () => {
    const { unmount } = render(<PacRow patient={p} today={TODAY} tomorrow="2026-12-24" onOpen={() => {}} />);
    expect(screen.getByText(words)).toBeInTheDocument();
    expect(screen.getByRole('button').getAttribute('aria-label')).toContain(words);
    unmount();
    render(<PacPanel patient={p} otText="" onUpdatePatient={() => {}} />);
    expect(screen.getByText(words)).toBeInTheDocument();
  });

  it('is in the referral letter even when the summary is cleared', async () => {
    render(<ReferralLetter patient={p} hospitalName="H" referringDoctor="D" onClose={() => {}} />);
    expect(screen.getByText(words)).toBeInTheDocument();
    fireEvent.change(screen.getByDisplayValue(/Fake fracture/), { target: { value: '' } });
    fireEvent.change(screen.getByPlaceholderText('e.g. Cardiology'), { target: { value: 'X' } });
    fireEvent.change(screen.getByPlaceholderText(/Specific reason/), { target: { value: 'X' } });
    fireEvent.click(screen.getByRole('button', { name: /download/i }));
    await waitFor(() => expect(lines()).toContain(words));
  });

  it('is in the ward list and shift handover PDFs', async () => {
    await exportWardListPDF({ sections: [{ name: 'Ward 1', patients: [p] }], scopeLabel: 'All' });
    expect(h.table.mock.calls[0][1].body[0][1]).toContain(words);
    expect(h.table.mock.calls[0][1].rowPageBreak).toBe('avoid'); // a row is never split over two pages
    h.printed.length = 0;
    await exportShiftHandoverPDF(buildShiftSnapshot([p], TODAY), TODAY);
    expect(lines()).toContain(words);
  });

  it('is in the Daily Rounds PDFs, for all patients and for one', () => {
    render(<DailyRounds patients={[p]} onUpdatePatient={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: /export all pdf/i }));
    expect(lines()).toContain(words);
    h.printed.length = 0;
    const one = document.querySelectorAll<HTMLButtonElement>('button[title*="PDF" i], button[title*="Share" i]');
    fireEvent.click(one[one.length - 1] ?? screen.getByRole('button', { name: /share/i }));
    expect(lines()).toContain(words);
  });
});

it('a long shift handover goes on to more pages, never off the bottom or over the footer', async () => {
  const many = Array.from({ length: 60 }, (_, i) =>
    patient({ ipNo: `T${i}`, name: `Patient ${i}`, plannedDos: TODAY, drugAllergies: ['Penicillin'] }));
  await exportShiftHandoverPDF(buildShiftSnapshot(many, TODAY), TODAY);
  const body = h.printed.filter(p => !p.s.startsWith('MediWard'));
  expect(Math.max(...body.map(p => p.y))).toBeLessThanOrEqual(297 - 18);
  many.forEach(p => expect(body.filter(l => l.s.includes(`${p.name}  Bed`))).toHaveLength(2)); // surgeries and PAC pending
  expect(h.printed.filter(p => p.s.startsWith('MediWard'))).toHaveLength(Math.max(...body.map(p => p.page)));
});
