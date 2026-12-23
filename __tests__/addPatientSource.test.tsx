/**
 * Regression: every ward-screen "Add patient" button passed its click event
 * to openAddModal(source?, doa?) as `source` (App.tsx wired the function in
 * directly). The event became the new patient's admissionSource, so:
 *   - the save could not be serialised and never reached the database
 *     (the offline queue failed the same way, so nothing was kept), and
 *   - opening the patient crashed the app (React cannot draw an event).
 * Found by the iPhone WebKit smoke test (e2e/smoke.spec.ts, PR #129).
 *
 * The form must only start from a real admission source ('OPD' / 'Casualty')
 * and drop anything else.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, act, fireEvent, screen } from '@testing-library/react';
import type { AdmissionSource, Patient } from '../types';

vi.mock('../contexts/AppContext', () => ({
  useConfig: () => ({
    wards: [{ name: 'Ortho A', active: true, sortOrder: 1, unit: [], isIcu: false }],
    unitOptions: ['OR1', 'OR2'],
  }),
  useAuth: () => ({
    user: { id: 'u1', name: 'Test Doc', role: 'resident', unit: 'OR2', hospitalId: 'h1' },
  }),
  usePatients: () => ({
    renamePatientIpNo: vi.fn().mockResolvedValue(undefined),
  }),
}));
vi.mock('../hooks/useComorbidityPresets', () => ({
  useComorbidityPresets: () => ({ comorbidityMap: {}, saveComorbidityMap: vi.fn() }),
}));
vi.mock('../lib/supabase', () => ({ supabase: { functions: { invoke: vi.fn() } } }));
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => false } }));

import AddPatientModal from '../components/AddPatientModal';

beforeEach(() => {
  sessionStorage.clear();
  vi.useFakeTimers();
  Element.prototype.scrollIntoView = vi.fn(); // jsdom lacks it
});
afterEach(() => {
  vi.useRealTimers();
});

/** Shaped like React's click event: it points back at itself, so JSON.stringify throws on it. */
function fakeClickEvent(): AdmissionSource {
  const ev: Record<string, unknown> = { type: 'click', nativeEvent: new MouseEvent('click') };
  ev.currentTarget = ev;
  return ev as unknown as AdmissionSource;
}

function fieldAfter(label: RegExp): HTMLInputElement | HTMLTextAreaElement {
  const el = screen.getAllByText(label).find(n => n.tagName === 'LABEL')!;
  return el.parentElement!.querySelector('input, textarea') as HTMLInputElement;
}

/** Fills all three steps with fake values and admits; returns what the form saved. */
function admit(defaultAdmissionSource: AdmissionSource | undefined): Patient {
  const onSave = vi.fn();
  render(
    <AddPatientModal isOpen={true} onClose={() => {}} onSave={onSave} initialData={null}
      defaultAdmissionSource={defaultAdmissionSource} />,
  );
  const next = () => act(() => { fireEvent.click(screen.getByRole('button', { name: /next/i })); });
  act(() => { fireEvent.change(fieldAfter(/IP Number/), { target: { value: 'TEST-UNIT-SRC' } }); });
  next();
  act(() => { fireEvent.change(fieldAfter(/Patient Name/), { target: { value: 'Unit Test Patient' } }); });
  act(() => { fireEvent.change(fieldAfter(/Age/), { target: { value: '40' } }); });
  act(() => { fireEvent.change(fieldAfter(/Diagnosis/), { target: { value: 'Fake diagnosis' } }); });
  next();
  act(() => { fireEvent.click(screen.getByRole('radio', { name: 'Not asked yet' })); });
  act(() => { fireEvent.click(screen.getByRole('button', { name: /admit patient/i })); });
  act(() => { fireEvent.click(screen.getByRole('button', { name: /consent obtained/i })); });
  expect(onSave).toHaveBeenCalledTimes(1);
  return onSave.mock.calls[0][0] as Patient;
}

describe('AddPatientModal — starting admission source', () => {
  it('drops a click event passed in as the source, and the patient can be saved', () => {
    const saved = admit(fakeClickEvent());
    expect(saved.admissionSource).toBeUndefined();
    expect(() => JSON.stringify(saved)).not.toThrow();
  });

  it('keeps a real source from the Admission List buttons', () => {
    expect(admit('Casualty').admissionSource).toBe('Casualty');
  });

  it('leaves the source empty when none is given', () => {
    expect(admit(undefined).admissionSource).toBeUndefined();
  });
});
