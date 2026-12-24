/** Audit F2: the admission form closed before the server had answered, so a refused patient had to be typed again. */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, act, fireEvent, screen } from '@testing-library/react';
import type { AdmitResult } from '../../../src/features/admission/admission';
import type { Patient } from '../../../types';

vi.mock('../../../contexts/AppContext', () => ({
  useConfig: () => ({ wards: [{ name: 'Ortho A', active: true, sortOrder: 1, unit: [], isIcu: false }], unitOptions: ['OR1'] }),
  useAuth: () => ({ user: { id: 'u1', name: 'Test Doc', role: 'resident', unit: 'OR1', hospitalId: 'h1' } }),
  usePatients: () => ({ renamePatientIpNo: vi.fn() }),
}));
vi.mock('../../../hooks/useComorbidityPresets', () => ({ useComorbidityPresets: () => ({ comorbidityMap: [], saveComorbidityMap: vi.fn() }) }));
vi.mock('../../../lib/supabase', () => ({ supabase: { functions: { invoke: vi.fn() } } }));
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => false } }));

import AddPatientModal from '../../../components/AddPatientModal';

const click = (name: RegExp) => act(async () => { fireEvent.click(screen.getByRole('button', { name })); });
const field = (label: RegExp) =>
  screen.getAllByText(label).find(n => n.tagName === 'LABEL')!.parentElement!.querySelector('input, textarea') as HTMLInputElement;
const type = (label: RegExp, value: string) => act(() => { fireEvent.change(field(label), { target: { value } }); });

let answer!: (r: AdmitResult) => void;
const onSave = vi.fn((_p: Patient) => new Promise<AdmitResult>(resolve => { answer = resolve; }));
const onClose = vi.fn();
const TAKEN: AdmitResult = { status: 'taken', message: 'Not saved: IP number 10001 is already used in MediWard.' };

async function admitOnce() {
  render(<AddPatientModal isOpen onClose={onClose} onSave={onSave} initialData={null} />);
  type(/IP Number/, '10001');
  await click(/next/i);
  type(/Patient Name/, 'New Person'); type(/Age/, '40'); type(/Diagnosis/, 'Fake diagnosis');
  await click(/next/i);
  act(() => { fireEvent.click(screen.getByRole('radio', { name: 'Not asked yet' })); });
  await click(/admit patient/i);
  await click(/consent obtained/i);
}

beforeEach(() => { sessionStorage.clear(); vi.clearAllMocks(); Element.prototype.scrollIntoView = vi.fn(); });

describe('Admit New Patient waits for the server', () => {
  it('shows "Saving…" and stays open until the answer comes', async () => {
    await admitOnce();
    expect(screen.getByText('Saving…', { selector: 'button' })).toBeDisabled();
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => { answer({ status: 'saved', patient: onSave.mock.calls[0][0] }); });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('keeps everything typed when the number is used, and the corrected number is sent without asking consent again', async () => {
    await admitOnce();
    await act(async () => { answer(TAKEN); });
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('already used');
    expect(field(/IP Number/).value).toBe('10001');           // back where the number is
    type(/IP Number/, '202610001');
    await click(/next/i);
    expect(field(/Patient Name/).value).toBe('New Person');
    await click(/next/i);
    await click(/admit patient/i);
    expect(onSave).toHaveBeenCalledTimes(2);
    const [first, second] = onSave.mock.calls.map(c => c[0]);
    expect(second).toEqual({ ...first, ipNo: '202610001' });  // same consent moment too
  });

  it('closes when the patient is kept on the phone', async () => {
    await admitOnce();
    await act(async () => { answer({ status: 'queued', reason: 'network' }); });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
