/**
 * Regression: in Admit New Patient, tapping "Next →" on step 2 submitted the
 * form. React reused the Next <button> as the step-3 "Admit Patient" submit
 * button, switching it to type="submit" while the tap was still being handled,
 * so real browsers (WebKit and Chromium, checked) submitted the form. The
 * consent dialog opened over step 3, and "Consent obtained — proceed" admitted
 * the patient without step 3 (drug allergies, PAC status, patient status).
 * Found by the iPhone WebKit smoke test (e2e/smoke.spec.ts, PR #129).
 *
 * jsdom does not reproduce the browser's submit itself, so these tests check
 * the two things that prevent it: Next and Admit are different buttons, and
 * the form never saves before the last step.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, act, fireEvent, screen } from '@testing-library/react';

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

/** The input or textarea right after the label that contains `text`. */
function fieldAfter(label: RegExp): HTMLInputElement | HTMLTextAreaElement {
  const el = screen.getAllByText(label).find(n => n.tagName === 'LABEL')!;
  return el.parentElement!.querySelector('input, textarea') as HTMLInputElement;
}

/** Opens the form and fills steps 1 and 2 with fake values, leaving it on step 2. */
function renderOnStep2(onSave = vi.fn()) {
  render(<AddPatientModal isOpen={true} onClose={() => {}} onSave={onSave} initialData={null} />);
  act(() => { fireEvent.change(fieldAfter(/IP Number/), { target: { value: 'TEST-UNIT-1' } }); });
  act(() => { fireEvent.click(screen.getByRole('button', { name: /next/i })); });
  act(() => { fireEvent.change(fieldAfter(/Patient Name/), { target: { value: 'Unit Test Patient' } }); });
  act(() => { fireEvent.change(fieldAfter(/Age/), { target: { value: '40' } }); });
  act(() => { fireEvent.change(fieldAfter(/Diagnosis/), { target: { value: 'Fake diagnosis' } }); });
  return onSave;
}

describe('AddPatientModal — only the last step can submit', () => {
  it('"Next" on step 2 and "Admit Patient" on step 3 are different buttons', () => {
    renderOnStep2();
    const next = screen.getByRole('button', { name: /next/i });
    act(() => { fireEvent.click(next); });

    const admit = screen.getByRole('button', { name: /admit patient/i });
    // A reused button is how the browser came to submit the form on "Next".
    expect(admit).not.toBe(next);
    expect(next.isConnected).toBe(false);
    expect(next.getAttribute('type')).toBe('button');
  });

  it('a submit on step 2 neither asks for consent nor saves', () => {
    const onSave = renderOnStep2();
    const form = screen.getByRole('button', { name: /next/i }).closest('form')!;
    act(() => { fireEvent.submit(form); });

    expect(screen.queryByText('Patient Data Consent')).toBeNull();
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByText(/Patient Name/, { selector: 'label' })).toBeTruthy(); // still on step 2
  });

  it('step 3 still asks for consent before admitting', () => {
    renderOnStep2();
    act(() => { fireEvent.click(screen.getByRole('button', { name: /next/i })); });
    act(() => { fireEvent.click(screen.getByRole('radio', { name: 'Not asked yet' })); });
    act(() => { fireEvent.click(screen.getByRole('button', { name: /admit patient/i })); });

    expect(screen.getByText('Patient Data Consent')).toBeTruthy();
  });
});
