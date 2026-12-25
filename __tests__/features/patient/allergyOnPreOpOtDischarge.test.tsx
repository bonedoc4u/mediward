/** CLIN-304: allergies were missing on the pre-op card, the OT list and the discharge summary, and on what they print. */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { DndContext } from '@dnd-kit/core';
import { Gender, PacStatus, Patient, PatientStatus } from '../../../types';

const h = vi.hoisted(() => ({
  app: {} as Record<string, unknown>, printed: [] as string[], table: vi.fn(), sheet: vi.fn(),
}));
vi.mock('../../../contexts/AppContext', () => {
  const config = { hospitalName: 'Test Hospital', department: 'Ortho', medications: [], preOpChecklistTemplate: ['Consent', 'Inj. Cefuroxime'] };
  return { useApp: () => h.app, useConfig: () => config, usePatients: () => ({ patients: [] }), useAuth: () => ({ user: null }) };
});
vi.mock('../../../contexts/ConfigContext', () => ({ useConfig: () => ({ preOpChecklistTemplate: ['Consent', 'Inj. Cefuroxime'] }) }));
vi.mock('../../../src/features/permissions/WriteArea', () => ({ default: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock('jspdf', () => {
  const jsPDF = function () {
    return new Proxy({}, {
      get: (_t, key) => {
        if (key === 'internal') return { pageSize: { getWidth: () => 210, getHeight: () => 297 } };
        if (key === 'splitTextToSize') return (s: string) => [s];
        if (key === 'text') return (s: string | string[]) => { h.printed.push(...[s].flat()); };
        return () => undefined;
      },
    });
  };
  return { jsPDF, default: jsPDF };
});
vi.mock('jspdf-autotable', () => ({ default: h.table }));
vi.mock('xlsx-js-style', async () => {
  const actual = await vi.importActual<{ default: object }>('xlsx-js-style');
  return { ...actual.default, writeFile: h.sheet };
});

import PreOpPrep from '../../../components/PreOpPrep';
import PendingSurgeryPanel from '../../../components/otlist/PendingSurgeryPanel';
import OTListTable from '../../../components/otlist/OTListTable';
import DischargeSummaryView from '../../../components/DischargeSummary';
import { exportOTListToExcel, exportOTListToPDF } from '../../../utils/otListExport';
import { OT_ALLERGY_UNKNOWN, otRowPatient } from '../../../utils/otListAllergy';
import { ALLERGY_NOT_PRINTABLE, allergyPrintText } from '../../../src/features/patient/allergyPrint';
import type { OTPatient } from '../../../utils/otListTypes';
import { localYmd } from '../../../utils/dates';

const tomorrow = (() => { const d = new Date(); d.setDate(d.getDate() + 1); return localYmd(d); })();
const patient = (over: Partial<Patient> = {}): Patient => ({
  ipNo: 'TEST-1', name: 'Patient A', mobile: '', age: 40, gender: Gender.Male, ward: 'Ward 1', bed: '1',
  diagnosis: 'Fake fracture', comorbidities: [], doa: '2026-12-01', pacStatus: PacStatus.Pending,
  patientStatus: PatientStatus.Fit, dailyRounds: [], investigations: [], labResults: [], todos: [], ...over,
});
const row = (over: Partial<OTPatient> = {}): OTPatient => ({
  id: 'r1', sequence: 1, ipNo: 'TEST-1', name: 'Patient A', age: '40', gender: 'M', ward: '1', unit: 'OR1',
  diagnosis: 'Fake fracture', procedure: '', side: '', anesthesia: '', cArm: 'No', implants: '', remarks: '',
  category: 'TABLE 1', otType: 'Major', ...over,
});
const ANSWERS: [string, Partial<Patient>][] = [
  ['Allergy: Penicillin, Sulfa', { drugAllergies: ['Penicillin', 'Sulfa'] }],
  ['No known drug allergies', { drugAllergies: [], noKnownAllergies: true }],
  ['Allergies not recorded', { drugAllergies: [] }],
];
const meta = { hospitalName: 'H', department: 'D', selectedDate: '2026-12-24', surgeon: '', surgeonUnit: '', otTime: '' };

beforeEach(() => { h.printed.length = 0; h.table.mockClear(); h.sheet.mockClear(); });

describe.each(ANSWERS)('"%s"', (words, over) => {
  const p = patient(over);

  it('is above the checklist on the pre-op card', () => {
    render(<PreOpPrep patients={[{ ...p, plannedDos: tomorrow }]} onUpdatePatient={() => {}} />);
    const note = screen.getByText(words);
    expect(note.compareDocumentPosition(screen.getByText('Inj. Cefuroxime'))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('is on an unscheduled patient', () => {
    render(<PreOpPrep patients={[p]} onUpdatePatient={() => {}} />);
    expect(screen.getByText(words)).toBeInTheDocument();
  });

  it('is on a pending surgery card and an OT list row', () => {
    const { unmount } = render(<DndContext><PendingSurgeryPanel pendingPatients={[p]} onAssign={() => {}} /></DndContext>);
    expect(screen.getByText(words)).toBeInTheDocument();
    unmount();
    render(
      <DndContext>
        <OTListTable patients={[p]} activeTab="Major" groupedItems={{ 'TABLE 1': [row()] }} onUpdateEntry={() => {}} onRemove={() => {}} dragOverCategory={null} />
      </DndContext>,
    );
    expect(within(screen.getByDisplayValue('Patient A').closest('td')!).getByText(words)).toBeInTheDocument();
  });

  it('is printed under the name in the OT list PDF and Excel file', () => {
    exportOTListToPDF([row()], [p], 'Major', meta);
    expect(h.table.mock.calls[0][1].body[1]).toContain(`Patient A\n${words}`);
    expect(h.table.mock.calls[0][1].rowPageBreak).toBe('avoid'); // a row is never split over two pages
    exportOTListToExcel([row()], [p], 'Major', meta);
    const sheet = Object.values(h.sheet.mock.calls[0][0].Sheets)[0] as Record<string, { v: unknown }>;
    expect(sheet.E6.v).toBe(`Patient A\n${words}`);
  });

  it('is on the discharge screen twice (top and by the medicines), and printed right above the medicines', () => {
    h.app = {
      patients: [{ ...p, patientStatus: PatientStatus.Discharged, dod: '2026-12-20' }],
      navParams: { id: 'TEST-1' }, navigateTo: vi.fn(), updatePatient: vi.fn(),
    };
    render(<DischargeSummaryView />);
    expect(screen.getAllByText(words)).toHaveLength(2);
    fireEvent.change(screen.getByRole('textbox', { name: 'Condition at Discharge' }), { target: { value: 'Stable' } }); // no PDF without it
    fireEvent.click(screen.getByRole('button', { name: /pdf/i }));
    const at = h.printed.indexOf('DRUG ALLERGIES');
    expect(at).toBeGreaterThan(-1);
    expect(h.printed.slice(at, at + 3)).toEqual(['DRUG ALLERGIES', words, 'DISCHARGE MEDICATIONS']);
  });
});

describe('an OT row that may not be this patient', () => {
  const record = patient({ noKnownAllergies: true });
  it.each([
    ['no IP number', { ipNo: '' }],
    ['an unknown IP number', { ipNo: 'TEST-9' }],
    ['the IP number of someone else', { name: 'Patient B' }],
    ['no name', { name: '' }],
  ])('%s: says to check, never "none known"', (_label, over) => {
    exportOTListToPDF([row(over)], [record], 'Major', meta);
    expect(h.table.mock.calls[0][1].body[1][4]).toContain(OT_ALLERGY_UNKNOWN);
  });
  it('spacing, dots and capitals in the name do not matter', () => {
    expect(otRowPatient(row({ ipNo: ' TEST-1 ', name: 'PATIENT  A.' }), [record])).toBe(record);
  });
  it('shows an allergy added after the row was made', () => {
    exportOTListToPDF([row({ remarks: '' })], [patient({ drugAllergies: ['Latex'] })], 'Major', meta);
    expect(h.table.mock.calls[0][1].body[1][4]).toBe('Patient A\nAllergy: Latex');
  });
});

describe('letters a PDF cannot print', () => {
  it.each(['β-lactams', 'പെനിസിലിൻ'])('%s is not printed as wrong characters', a => {
    expect(allergyPrintText({ drugAllergies: [a] })).toBe(ALLERGY_NOT_PRINTABLE);
  });
  it('ordinary text is printed as it is', () => {
    expect(allergyPrintText({ drugAllergies: ['Co-trimoxazole (rash)'] })).toBe('Allergy: Co-trimoxazole (rash)');
  });
});
