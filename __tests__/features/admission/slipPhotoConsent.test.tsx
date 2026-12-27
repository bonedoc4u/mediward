/** Audit SEC-108: a slip photo went to an outside AI company before the patient was asked. */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest';
import { render, act, fireEvent, screen } from '@testing-library/react';

const h = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock('../../../contexts/AppContext', () => ({
  useConfig: () => ({ wards: [{ name: 'Ortho A', active: true, sortOrder: 1, unit: [], isIcu: false }], unitOptions: ['OR1'] }),
  useAuth: () => ({ user: { id: 'u1', name: 'Test Doc', role: 'resident', unit: 'OR1', hospitalId: 'h1' } }),
  usePatients: () => ({ renamePatientIpNo: vi.fn(), patients: [] }),
}));
vi.mock('../../../hooks/useComorbidityPresets', () => ({ useComorbidityPresets: () => ({ comorbidityMap: [], saveComorbidityMap: vi.fn() }) }));
vi.mock('../../../lib/supabase', () => ({ supabase: { functions: { invoke: h.invoke } } }));
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => false } }));

import AddPatientModal from '../../../components/AddPatientModal';

class FakeImage { onload?: () => void; width = 10; height = 10; set src(_: string) { setTimeout(() => this.onload?.(), 0); } }
vi.stubGlobal('Image', FakeImage);
afterAll(() => { vi.unstubAllGlobals(); });

const slip = (over = {}) => ({ data: { ip_number: '22222', patient_name: 'Patient Beta', age: '60', gender: 'Female', diagnosis: 'Fake diagnosis', comorbidities: ['Fake condition'], ...over }, error: null });
const refused = (status: number, body: string) => ({ data: null, error: Object.assign(new Error('Edge Function returned a non-2xx status code'), { context: new Response(body, { status }) }) });

const props = { onClose: vi.fn(), onSave: vi.fn() };
const field = (label: RegExp) =>
  screen.getAllByText(label).find(n => n.tagName === 'LABEL')!.parentElement!.querySelector('input, textarea') as HTMLInputElement;
const type = (label: RegExp, value: string) => act(() => { fireEvent.change(field(label), { target: { value } }); });
const click = (name: RegExp) => act(async () => { fireEvent.click(screen.getByRole('button', { name })); });
const fileInput = () => document.querySelector<HTMLInputElement>('input[type=file]')!;
const pick = async () => {
  act(() => { fireEvent.change(fileInput(), { target: { files: [new File(['x'], 'slip.jpg', { type: 'image/jpeg' })] } }); });
  await act(async () => { await new Promise(r => setTimeout(r, 60)); });
};
const consentQuestion = () => screen.queryByRole('dialog', { name: 'Does the patient agree?' });
const open = () => render(<AddPatientModal isOpen {...props} initialData={null} />);
const YES = /^Yes, they agreed/;
const NO = /^No, type it in/;

async function admit() {
  await click(/^next/i);
  await click(/^next/i);
  act(() => { fireEvent.click(screen.getByRole('radio', { name: 'No known allergies' })); });
  await click(/^Admit Patient/i);
}

beforeEach(() => {
  sessionStorage.clear();
  vi.clearAllMocks();
  h.invoke.mockResolvedValue(slip());
  props.onSave.mockResolvedValue(undefined);
  Element.prototype.scrollIntoView = vi.fn();
});

describe('the patient is asked before a slip photo leaves', () => {
  it('names the company, and opens no camera or file picker before Yes', async () => {
    open();
    const picker = vi.spyOn(fileInput(), 'click');
    await click(/scan slip/i);
    expect(consentQuestion()).toHaveTextContent('Anthropic, an outside AI company');
    expect(picker).not.toHaveBeenCalled();
    await click(YES);
    expect(picker).toHaveBeenCalledTimes(1);
  });

  it('a photo that arrives without a Yes is not sent', async () => {
    open();
    await pick();
    await click(/scan slip/i);
    await pick();
    expect(h.invoke).not.toHaveBeenCalled();
  });

  it('No: nothing is sent, and the patient is admitted by hand', async () => {
    open();
    await click(/scan slip/i);
    await click(NO);
    await pick();
    expect(h.invoke).not.toHaveBeenCalled();
    type(/IP Number/, '12345');
    await click(/^next/i);
    type(/Patient Name/, 'Typed Patient');
    type(/^Diagnosis/, 'Fake diagnosis');
    await click(/^next/i);
    act(() => { fireEvent.click(screen.getByRole('radio', { name: 'No known allergies' })); });
    await click(/^Admit Patient/i);
    expect(screen.getByText(/No photo of the admission slip was sent/)).toBeInTheDocument();
    await click(/Consent obtained/);
    expect(props.onSave.mock.calls[0][0]).toMatchObject({ name: 'Typed Patient', consentVersion: 'v1.1' });
  });

  it('Yes: the server is told, and the record keeps it', async () => {
    open();
    await click(/scan slip/i);
    await click(YES);
    await pick();
    expect(h.invoke.mock.calls[0][1].body).toMatchObject({ photoConsent: true });
    await admit();
    expect(screen.getByText(/agreed to a photo of the admission slip being read by Anthropic/)).toBeInTheDocument();
    await click(/Consent obtained/);
    expect(props.onSave.mock.calls[0][0]).toMatchObject({ name: 'Patient Beta', consentVersion: 'v1.1 + slip photo' });
  });
});

describe('a second photo', () => {
  async function first() {
    open();
    await click(/scan slip/i);
    await click(YES);
    await pick();
    await click(/scan slip/i);
  }

  it('same patient: not asked again', async () => {
    await first();
    await click(/^Same patient/);
    expect(consentQuestion()).toBeNull();
    await pick();
    expect(h.invoke).toHaveBeenCalledTimes(2);
  });

  it('different patient: asked again', async () => {
    await first();
    await click(/^Different patient/);
    expect(consentQuestion()).not.toBeNull();
    await pick();
    expect(h.invoke).toHaveBeenCalledTimes(1);
  });

  it('different patient who says No: nothing of the first stays, and no agreement is recorded', async () => {
    await first();
    await click(/^Different patient/);
    await click(NO);
    expect(field(/IP Number/).value).toBe('');
    type(/IP Number/, '33333');
    await click(/^next/i);
    expect(field(/Patient Name/).value).toBe('');
    expect(screen.queryByText('Fake condition')).toBeNull();
    type(/Patient Name/, 'Patient Gamma');
    type(/^Diagnosis/, 'Fake diagnosis');
    await click(/^next/i);
    act(() => { fireEvent.click(screen.getByRole('radio', { name: 'No known allergies' })); });
    await click(/^Admit Patient/i);
    await click(/Consent obtained/);
    expect(props.onSave.mock.calls[0][0]).toMatchObject({ name: 'Patient Gamma', consentVersion: 'v1.1' });
  });

  it('details typed by hand first: asked even for the same patient', async () => {
    open();
    type(/IP Number/, '12345');
    await click(/scan slip/i);
    await click(/^Same patient/);
    expect(consentQuestion()).not.toBeNull();
  });
});

describe('a refusal says why', () => {
  const scanRefused = async (answer: unknown) => {
    h.invoke.mockResolvedValue(answer);
    open();
    await click(/scan slip/i);
    await click(YES);
    await pick();
  };

  it("shows the server's words, not a status code", async () => {
    await scanRefused(refused(429, JSON.stringify({ error: 'Limit reached. Type the details by hand.' })));
    expect(screen.getByText('Limit reached. Type the details by hand.')).toBeInTheDocument();
    expect(screen.queryByText(/non-2xx/)).toBeNull();
  });

  it('has its own words when the answer is not from our server', async () => {
    await scanRefused(refused(502, '<html>Bad gateway</html>'));
    expect(screen.getByText(/could not be read\. Try again/)).toBeInTheDocument();
  });

  it('says so when it could not be sent', async () => {
    await scanRefused({ data: null, error: Object.assign(new Error('Failed to send a request'), { context: new TypeError('fetch') }) });
    expect(screen.getByText(/could not be sent/)).toBeInTheDocument();
  });
});
