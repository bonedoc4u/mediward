/** Audit CLIN-305: the discharge summary stated things nobody recorded: a planned operation as done, "uneventful", "afebrile", "wound healthy". */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { Gender, PacStatus, PatientStatus, type Patient } from '../../../types';

const h = vi.hoisted(() => ({ app: {} as Record<string, unknown>, printed: [] as string[], saved: vi.fn() }));
vi.mock('../../../contexts/AppContext', () => ({
  useApp: () => h.app, useConfig: () => ({ hospitalName: 'Test Hospital', department: 'Ortho', medications: [] }),
  usePatients: () => ({ patients: [] }), useAuth: () => ({ user: null }),
}));
vi.mock('jspdf', () => {
  const jsPDF = function () {
    return new Proxy({}, {
      get: (_t, key) => {
        if (key === 'internal') return { pageSize: { getWidth: () => 210, getHeight: () => 297 } };
        if (key === 'splitTextToSize') return (s: string) => s.split('\n');
        if (key === 'text') return (s: string | string[]) => { h.printed.push(...[s].flat()); };
        if (key === 'save') return h.saved;
        return () => undefined;
      },
    });
  };
  return { jsPDF, default: jsPDF };
});
import DischargeSummaryView from '../../../components/DischargeSummary';
import EmergencyPatientView from '../../../components/EmergencyPatientView';

const patient = (over: Partial<Patient> = {}): Patient => ({
  ipNo: 'TEST-1', name: 'Patient A', mobile: '', age: 40, gender: Gender.Male, ward: 'Ward 1', bed: '1',
  diagnosis: 'Fake fracture', comorbidities: [], doa: '2026-12-01', pacStatus: PacStatus.Pending, dod: '2026-12-20',
  patientStatus: PatientStatus.Discharged, dailyRounds: [], investigations: [], labResults: [], todos: [], ...over,
});
const updatePatient = vi.fn();
function open(over: Partial<Patient> = {}) {
  h.app = { patients: [patient(over)], navParams: { id: 'TEST-1' }, navigateTo: vi.fn(), updatePatient };
  render(<DischargeSummaryView />);
}
const box = (name: string | RegExp) => screen.getByRole<HTMLTextAreaElement>('textbox', { name });
const click = (name: RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const course = () => box('Hospital Course').value;
function pdf(): string {
  fireEvent.change(box('Condition at Discharge'), { target: { value: 'Walking with frame' } });
  click(/export pdf/i);
  return h.printed.join('\n');
}
beforeEach(() => { h.printed.length = 0; vi.clearAllMocks(); });

describe('operation', () => {
  it('only planned: never "performed", on screen or in the PDF', () => {
    open({ procedure: 'Fake plating', plannedDos: '2026-12-10' });
    expect(course()).toContain('Fake plating was planned; no surgery date is recorded.');
    expect(course()).not.toMatch(/performed|uneventful|conservatively/);
    const text = pdf();
    expect(text).toContain('PLANNED PROCEDURE (NO SURGERY DATE RECORDED)\nFake plating  (Planned for: 2026-12-10)');
    expect(text).not.toContain('OPERATION DONE');
  });
  it('a surgery date in the future is not "done" either', () => {
    open({ procedure: 'Fake plating', dos: '2099-01-01' });
    expect(course()).not.toContain('performed');
    expect(screen.queryByText('Procedure / Operation Done')).toBeNull();
  });
  it('done: with its date, and the earlier one too, but not "uneventful"', () => {
    open({ procedure: 'Fake nailing', dos: '2026-12-10', priorSurgeries: [{ procedure: 'Fake debridement', dos: '2026-12-03' }] });
    expect(course()).toContain('Fake debridement was performed on 2026-12-03. Fake nailing was performed on 2026-12-10.');
    expect(course()).not.toContain('uneventful');
    expect(pdf()).toContain('PROCEDURE / OPERATION DONE\nFake debridement  (Date: 2026-12-03)\nFake nailing  (Date: 2026-12-10)');
  });
  it('none: "managed conservatively" only when that was chosen', () => {
    open();
    expect(course()).not.toContain('conservatively');
    expect(box('Wound Care').value).toBe('');
  });
  it('chosen conservative management is said', () => {
    open({ management: 'conservative' });
    expect(course()).toContain('Patient was managed conservatively.');
  });
  it('the death summary follows the same rules', () => {
    open({ procedure: 'Fake plating' });
    click(/^Death Summary$/);
    expect(screen.getByDisplayValue(/Fake plating was planned; no surgery date is recorded/)).toBeInTheDocument();
    expect(screen.queryByDisplayValue(/Underwent|conservatively/)).toBeNull();
  });
});

it('the last four written round notes are used, not the copy of the diagnosis', () => {
  const day = (d: number, roundNote?: string) => ({ date: `2026-12-1${d}`, note: 'Fake fracture', todos: [], roundNote });
  open({ dailyRounds: [day(5, 'Fever 101,\nwound soaked'), day(1, 'too old'), day(2, 'two'), day(3, 'three'), day(4, 'four'), day(6), day(7, ' ')] });
  expect(course()).toContain('Round notes:\n2026-12-12: two\n2026-12-13: three\n2026-12-14: four\n2026-12-15: Fever 101, wound soaked');
  expect(course()).not.toMatch(/too old|2026-12-1[67]/);
});

describe('condition at discharge', () => {
  it('is empty, can be saved unfinished, but no PDF is made without it', () => {
    open();
    expect(box('Condition at Discharge').value).toBe('');
    click(/export pdf/i);
    expect(screen.getByRole('alert')).toHaveTextContent('Write the condition at discharge first');
    expect(h.saved).not.toHaveBeenCalled();
    click(/^save$/i);
    expect(updatePatient).toHaveBeenCalledTimes(1);
    expect(pdf()).toContain('CONDITION AT DISCHARGE\nWalking with frame');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(h.saved).toHaveBeenCalledTimes(1);
  });
});

describe('summaries saved before', () => {
  const summary = (conditionAtDischarge: string) => ({
    hospitalCourse: 'Written by hand.', conditionAtDischarge, dischargeMedications: '', followUpInstructions: '', followUpDate: '',
    woundCare: '', restrictions: '', attendingDoctor: '', residentDoctor: '',
  });
  it('keep their text, and what the app wrote is pointed out until it is changed', () => {
    open({ dischargeSummary: summary('Stable, afebrile, vitals within normal limits. Wound healthy.') });
    expect(box('Condition at Discharge').value).toContain('afebrile');
    expect(screen.getByText(/Please check this text/)).toBeInTheDocument();
    fireEvent.change(box('Condition at Discharge'), { target: { value: 'Febrile, wound soaked' } });
    expect(screen.queryByText(/Please check this text/)).toBeNull();
  });
  it('written by hand: no notice', () => {
    open({ dischargeSummary: summary('Febrile') });
    expect(screen.queryByText(/Please check this text/)).toBeNull();
  });
});

it('DAMA does not say that risks were explained, and asks for it before saving', () => {
  open();
  click(/^DAMA$/);
  expect(box(/Risks Explained/).value).toBe('');
  click(/save dama/i);
  expect(screen.getByRole('alert')).toHaveTextContent('Write which risks were explained');
  expect(updatePatient).not.toHaveBeenCalled();
  fireEvent.change(box(/Risks Explained/), { target: { value: 'Infection, to the patient' } });
  click(/save dama/i);
  expect(updatePatient.mock.calls[0][0].damaSummary.risksExplained).toBe('Infection, to the patient');
});

it('the emergency view shows the written note, not the copy of the diagnosis', () => {
  render(<EmergencyPatientView reason="test" onClose={() => {}} patient={patient({ diagnosis: 'Fake A', dailyRounds: [
    { date: '2026-12-15', note: 'Copy of diagnosis', todos: [], roundNote: 'Fever 101' }, { date: '2026-12-16', note: 'Copy of diagnosis', todos: [] }] })} />);
  expect(screen.getByText('Fever 101')).toBeInTheDocument();
  expect(screen.queryByText('Copy of diagnosis')).toBeNull();
});
