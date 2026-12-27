/** Audit SEC-106, DATA-209: the history the database keeps, shown in words; removed patients come back; an order is not deleted by one tap. */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

const h = vi.hoisted(() => ({
  answers: {} as Record<string, { data?: unknown; error?: { message: string } | null }>,
  calls: [] as unknown[][],
  rpc: vi.fn(), toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));
vi.mock('../../../lib/supabase', () => ({
  supabase: {
    rpc: (...a: unknown[]) => { h.rpc(...a); return Promise.resolve({ error: null }); },
    from: (table: string) => {
      const q: object = new Proxy({}, {
        get: (_t, key: string) => key === 'then'
          ? (ok: (v: unknown) => void) => ok({ data: [], error: null, ...h.answers[table] })
          : (...args: unknown[]) => { h.calls.push([table, key, ...args]); return q; },
      });
      return q;
    },
  },
}));
vi.mock('../../../utils/toast', () => ({ toast: h.toast }));
vi.mock('../../../contexts/AuthContext', () => ({ useAuth: () => ({ user: { role: 'admin' } }) }));

import { changeLines, entryTitle, lineText } from '../../../src/features/history/describeChange';
import type { ChangeEntry } from '../../../src/features/history/historyApi';
import PatientHistory from '../../../src/features/history/PatientHistory';
import RemovedPatients from '../../../src/features/history/RemovedPatients';
import { useConfirmDeleteOrder } from '../../../src/features/rounds/useConfirmDeleteOrder';
import { fetchAuditLog, logExport } from '../../../services/auditLog';

const change = (over: Partial<ChangeEntry>): ChangeEntry =>
  ({ id: 1, at: '2026-12-25T06:00:00Z', who: 'Dr Test', action: 'UPDATE', table: 'patients', rowId: 'T1', ipNo: 'T1', changes: {}, ...over });
const words = (over: Partial<ChangeEntry>) => changeLines(change(over)).map(lineText);
const row = (id: number, over: object = {}) => ({
  id, changed_at: '2026-12-25T06:00:00Z', user_name: 'Dr Test', action: 'UPDATE', table_name: 'patients',
  row_id: 'T1', patient_ip_no: 'T1', changes: { bed: { from: '1', to: String(id) } }, ...over,
});
beforeEach(() => { h.answers = {}; h.calls.length = 0; vi.clearAllMocks(); vi.spyOn(console, 'error').mockImplementation(() => {}); });

describe('a change in words', () => {
  const order = (id: string, task: string, isDone = false) => ({ id, task, isDone });
  it('orders: deleted, added and ticked, each by name', () => {
    expect(words({ changes: { todos: {
      from: [order('1', 'Repeat Hb'), order('2', 'Remove drain')],
      to: [order('2', 'Remove drain', true), order('3', 'X-ray hip')],
    } } })).toEqual(['Orders, removed: Repeat Hb', 'Orders, added: X-ray hip', 'Orders: Remove drain, done: no → yes']);
  });
  it('plain values, emptied values, and only the changed part of a form', () => {
    expect(words({ changes: { bed: { from: 'A1', to: 'A2' }, drug_allergies: { from: ['Penicillin', 'Sulfa'], to: [] },
      discharge_summary: { from: { woundCare: 'x', restrictions: 'Old' }, to: { woundCare: 'x', restrictions: 'New' } } } }))
      .toEqual(['Bed: A1 → A2', 'Drug allergies: Penicillin, Sulfa → empty', 'Discharge summary, restrictions: Old → New']);
  });
  it('a removed and a restored patient', () => {
    expect(words({ changes: { deleted_at: { from: null, to: '2026-12-25T06:00:00Z' } } })).toEqual(['Record removed from every list']);
    expect(words({ changes: { deleted_at: { from: '2026-12-25T06:00:00Z', to: null } } })).toEqual(['Record restored']);
  });
  it('a deleted X-ray says what it was, without ids', () => {
    const e = { action: 'DELETE' as const, table: 'imaging', changes: { id: { from: 'uuid' }, type: { from: 'X-Ray' }, findings: { from: 'Fake' }, patient_ip_no: { from: 'T1' } } };
    expect(entryTitle(change(e))).toBe('X-ray or scan deleted');
    expect(words(e)).toEqual(['Type: X-Ray', 'Findings: Fake']);
  });
});

describe('history of a patient', () => {
  const open = () => render(<PatientHistory patient={{ ipNo: 'T1', name: 'Patient A' }} onClose={() => {}} />);
  it('shows who, what, and goes on from the oldest entry shown', async () => {
    h.answers.change_history = { data: Array.from({ length: 50 }, (_, i) => row(100 - i)) };
    open();
    expect(await screen.findAllByText('Patient record changed')).toHaveLength(50);
    expect(screen.getAllByText(/Dr Test/)).toHaveLength(50);
    expect(h.calls).toContainEqual(['change_history', 'eq', 'patient_ip_no', 'T1']);
    h.answers.change_history = { data: [row(7)] };
    fireEvent.click(screen.getByRole('button', { name: 'Show older changes' }));
    await waitFor(() => expect(screen.getAllByText('Patient record changed')).toHaveLength(51));
    expect(h.calls).toContainEqual(['change_history', 'lt', 'id', 51]);
    expect(screen.queryByRole('button', { name: 'Show older changes' })).toBeNull();
  });
  it('a failure is said, never shown as "no changes"', async () => {
    h.answers.change_history = { data: null, error: { message: 'offline' } };
    open();
    expect(await screen.findByRole('alert')).toHaveTextContent('could not be loaded');
    expect(screen.queryByText('No changes recorded yet.')).toBeNull();
    h.answers.change_history = { data: [] };
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('No changes recorded yet.')).toBeInTheDocument();
  });
});

describe('removed patients', () => {
  const removed = [{ ip_no: 'T1', name: 'Patient A', age: 40, ward: 'Ward 1', bed: '5', deleted_at: '2026-12-24T06:00:00Z' }];
  const restore = async () => {
    render(<RemovedPatients hospitalId="h-1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Restore Patient A' }));
    expect(h.calls.some(c => c[1] === 'update')).toBe(false); // asked first
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Restore' })); });
  };
  it('only this hospital, asks first, then takes the patient off this list', async () => {
    h.answers.patients = { data: removed };
    await restore();
    expect(h.calls).toContainEqual(['patients', 'eq', 'hospital_id', 'h-1']);
    expect(h.calls).toContainEqual(['patients', 'update', { deleted_at: null }]);
    expect(h.toast.success).toHaveBeenCalled();
    expect(screen.queryByText('Patient A')).toBeNull();
  });
  it('an update that matched nobody is not a success', async () => {
    h.answers.patients = { data: removed };
    render(<RemovedPatients hospitalId="h-1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Restore Patient A' }));
    h.answers.patients = { data: [] };
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Restore' })); });
    expect(h.toast.success).not.toHaveBeenCalled();
    expect(h.toast.error.mock.calls[0][0]).toContain('NOT restored');
    expect(screen.getByText('Patient A')).toBeInTheDocument();
  });
});

it('an order is deleted only after the question', () => {
  const onDelete = vi.fn();
  const Row: React.FC = () => {
    const { ask, dialog } = useConfirmDeleteOrder(onDelete);
    return <><button onClick={() => ask({ id: '1', task: 'Repeat Hb', isDone: false })}>bin</button>{dialog}</>;
  };
  render(<Row />);
  fireEvent.click(screen.getByText('bin'));
  expect(screen.getByText(/“Repeat Hb”/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(onDelete).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('bin'));
  fireEvent.click(screen.getByRole('button', { name: 'Delete order' }));
  expect(onDelete).toHaveBeenCalledExactlyOnceWith('1');
});

describe('activity log', () => {
  it('an export is logged with the document, without a name', () => {
    logExport('ward list PDF', { patients: 1 });
    expect(h.rpc).toHaveBeenCalledWith('insert_audit_event', { p_action: 'EXPORT', p_entity: 'patient_list', p_entity_id: '', p_details: 'Exported: ward list PDF (1 patient)' });
  });
  it('mixes sign-ins and changes by time, and never hides a failure', async () => {
    h.answers.audit_log = { data: [{ id: 'a', created_at: '2026-12-25T05:00:00Z', user_id: 'u', user_name: 'Dr Test', action: 'LOGIN', entity: 'session', entity_id: 'u', details: 'Login' }] };
    h.answers.change_history = { data: [row(2)] };
    expect((await fetchAuditLog(10)).map(e => e.details)).toEqual(['Patient record changed. Bed: 1 → 2', 'Login']);
    // A patient taken off every list counts as a deletion, though the row stays.
    h.answers.change_history = { data: [row(3, { changes: { deleted_at: { from: null, to: '2026-12-25T06:00:00Z' } } })] };
    expect((await fetchAuditLog(10))[0].action).toBe('DELETE');
    h.answers.audit_log = { data: null, error: { message: 'x' } };
    await expect(fetchAuditLog(10)).rejects.toThrow('could not be loaded');
  });
});
