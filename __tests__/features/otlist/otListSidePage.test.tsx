/**
 * Audit F10 (CLIN-303): a left fracture reached the OT list with a blank side,
 * and neither the screen nor the printed lists had a place for it. This goes
 * the whole way, on the real page: fracture record → row → saved → printed.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { Gender, PacStatus, PatientStatus, type Patient } from '../../../types';

const h = vi.hoisted(() => ({ entries: [] as Record<string, unknown>[], update: vi.fn(), table: vi.fn(), sheet: vi.fn() }));

vi.mock('../../../services/otListService', () => ({
  fetchOTList: async (_h: string, _u: string, otType: string) => ({
    list: { id: 'l1', surgeon: '', surgeonUnit: 'OR1', otTime: '8.00AM', version: 1 },
    entries: otType === 'Major' ? h.entries : [],
  }),
  updateOTListEntry: h.update, upsertOTListMeta: vi.fn(), insertOTListEntry: vi.fn(), deleteOTListEntry: vi.fn(), reorderOTListEntries: vi.fn(),
}));
const user = vi.hoisted(() => ({ id: 'u-1', name: 'R', role: 'resident', unit: 'OR1', hospitalId: 'h-1' }));
vi.mock('../../../contexts/AuthContext', () => ({ useAuth: () => ({ user, selectedUnit: 'OR1' }) }));
const config = vi.hoisted(() => ({ unitChiefs: {}, hospitalName: 'H', department: 'D', weekendDuty: {} }));
vi.mock('../../../contexts/AppContext', () => ({ useConfig: () => config }));
vi.mock('jspdf', () => ({
  default: function () { return { setFont() {}, setFontSize() {}, text() {}, save() {}, internal: { pageSize: { getWidth: () => 297 } } }; },
}));
vi.mock('jspdf-autotable', () => ({ default: h.table }));
vi.mock('xlsx-js-style', async () => {
  const actual = await vi.importActual<{ default: object }>('xlsx-js-style');
  return { ...actual.default, writeFile: h.sheet };
});

import OTListManagement from '../../../components/OTListManagement';

const patient = {
  ipNo: 'TEST-1', name: 'Patient A', mobile: '', age: 40, gender: Gender.Male, ward: 'Ward 1', bed: '1', unit: 'OR1',
  diagnosis: 'NOF fracture', comorbidities: [], doa: '2026-12-01', pacStatus: PacStatus.Pending, patientStatus: PatientStatus.Fit,
  dailyRounds: [], investigations: [], labResults: [], todos: [], fractures: [{ id: 'f', region: 'nof', side: 'left', classifications: [] }],
} as Patient;
const entry = (over = {}) => ({
  id: 'r1', otListId: 'l1', version: 1, sequence: 1, ipNo: 'TEST-1', name: 'Patient A', age: '40', gender: 'M', ward: '1', unit: 'OR1',
  diagnosis: 'NOF fracture', procedure: 'DHS', side: '', anesthesia: '', cArm: 'No', implants: '', remarks: '', category: 'TABLE 1', otType: 'Major', ...over,
});
const open = async () => {
  render(<OTListManagement patients={[patient]} onUpdatePatient={() => {}} />);
  await screen.findByDisplayValue('TEST-1');
};
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));

beforeEach(() => {
  h.entries = [entry()];
  [h.update, h.table, h.sheet].forEach(f => f.mockReset());
  h.update.mockImplementation(async (id: string, version: number, changes: object) => ({ ...entry(), ...changes, id, version: version + 1 }));
});

describe('a left fracture on the OT list', () => {
  it('shows the blank side, offers the fracture record, saves it and prints it', async () => {
    await open();
    expect(screen.getByRole('columnheader', { name: 'Side' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Choose side' })).toBeInTheDocument();
    click(/Fracture record: Left/);
    await waitFor(() => expect(h.update).toHaveBeenCalledWith('r1', 1, { side: 'Left' }), { timeout: 2000 });

    click('Export PDF');
    const [head, line] = h.table.mock.calls[0][1].body;
    expect(line[head.findIndex((c: { content?: string }) => c.content === 'SIDE')]).toBe('LEFT');
    expect(line).toHaveLength(head.length);
    click('Export Excel');
    const sheet = Object.values(h.sheet.mock.calls[0][0].Sheets)[0] as Record<string, { v: unknown }>;
    expect([sheet.I5.v, sheet.I6.v]).toEqual(['SIDE', 'LEFT']);
  });

  it.each(['Export PDF', 'Export Excel'])('%s: a blank side stops it and names the patient', async button => {
    await open();
    click(button);
    const dialog = screen.getByRole('dialog', { name: 'Side of operation missing' });
    expect(dialog).toHaveTextContent('Patient A, TABLE 1');
    expect(within(dialog).queryByRole('button', { name: 'Print anyway' })).toBeNull();
    click('Go back to the list');
    expect(h.table).not.toHaveBeenCalled();
    expect(h.sheet).not.toHaveBeenCalled();
  });

  it('the wrong side warns on the row, and asks before printing', async () => {
    h.entries = [entry({ side: 'Right' })];
    await open();
    expect(screen.getByText('Fracture record says left')).toBeInTheDocument();
    click('Export PDF');
    expect(screen.getByRole('dialog', { name: 'Check the side of operation' })).toHaveTextContent('Right chosen. Fracture record says left.');
    expect(h.table).not.toHaveBeenCalled();
    click('Print anyway');
    expect(h.table).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('another IP number on the row clears the side, on screen and in what is saved', async () => {
    h.entries = [entry({ side: 'Left' })];
    await open();
    fireEvent.change(screen.getByDisplayValue('TEST-1'), { target: { value: 'TEST-2' } });
    expect(screen.getByRole('button', { name: 'Choose side' })).toBeInTheDocument();
    await waitFor(() => expect(h.update).toHaveBeenCalledWith('r1', 1, { ipNo: 'TEST-2', side: '' }), { timeout: 2000 });
  });
});
