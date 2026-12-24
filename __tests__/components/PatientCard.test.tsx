/**
 * The phone ward card (audit UX-05, UX-06).
 * Before: two comorbidities then "+N more", procedure in small grey text with
 * no date, no allergy, no last note, and a red bed badge for every ICU bed.
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import PatientCard from '../../src/features/ward/PatientCard';
import { Patient, PatientStatus, PacStatus, Gender, DailyRound } from '../../types';

const state = vi.hoisted(() => ({ patients: [] as unknown[] }));
vi.mock('../../contexts/AppContext', () => ({ usePatients: () => ({ patients: state.patients }) }));

const TODAY = '2026-11-13';
const DIAGNOSIS = 'Polytrauma: # pelvis, # distal radius (L)';

const patient = (over: Partial<Patient> = {}): Patient => ({
  ipNo: 'TEST-0005', name: 'Patient E (long name to test wrapping on a small phone screen)', mobile: '',
  age: 61, gender: Gender.Male, ward: 'Ortho ICU', bed: '24-03',
  diagnosis: DIAGNOSIS, procedure: 'Ex-fix pelvis + ORIF radius', dos: '2026-11-10',
  comorbidities: ['T2DM', 'HTN', 'CKD 3', 'IHD'], doa: '2026-11-10',
  pacStatus: PacStatus.Fit, patientStatus: PatientStatus.Fit,
  dailyRounds: [], investigations: [], labResults: [], todos: [], ...over,
});
const round = (date: string, over: Partial<DailyRound> = {}): DailyRound =>
  ({ date, note: DIAGNOSIS, todos: [], roundNote: '', ...over });

describe('PatientCard — the five things a round is run from', () => {
  it('shows every comorbidity, never "+N more"', () => {
    render(<PatientCard patient={patient()} today={TODAY} />);
    const list = screen.getByLabelText('Comorbidities');
    for (const c of ['T2DM', 'HTN', 'CKD 3', 'IHD']) expect(within(list).getByText(c)).toBeInTheDocument();
    expect(screen.queryByText(/more/i)).not.toBeInTheDocument();
  });

  it('shows the procedure with the date of surgery', () => {
    render(<PatientCard patient={patient()} today={TODAY} />);
    expect(screen.getByText('Ex-fix pelvis + ORIF radius · 10 Nov')).toBeInTheDocument();
  });

  it('shows the post-op day (day of surgery counts as 1) and hides it before surgery', () => {
    const { rerender } = render(<PatientCard patient={patient()} today={TODAY} />);
    expect(screen.getByText('POD').nextSibling).toHaveTextContent('4');
    rerender(<PatientCard patient={patient({ dos: undefined, procedure: undefined })} today={TODAY} />);
    expect(screen.queryByText('POD')).not.toBeInTheDocument();
  });

  it('shows the whole name and the short bed number', () => {
    render(<PatientCard patient={patient()} today={TODAY} />);
    expect(screen.getByText('Patient E (long name to test wrapping on a small phone screen)')).toBeInTheDocument();
    expect(screen.getByText('03')).toBeInTheDocument();
  });

  it('shows drug allergies', () => {
    render(<PatientCard patient={patient({ drugAllergies: ['Penicillin', 'NSAIDs'] })} today={TODAY} />);
    expect(screen.getByRole('note')).toHaveTextContent('Allergy: Penicillin, NSAIDs');
  });

  it('says so when allergies were never recorded', () => {
    render(<PatientCard patient={patient({ drugAllergies: [] })} today={TODAY} />);
    expect(screen.getByRole('note')).toHaveTextContent('Allergies not recorded');
  });
});

describe('PatientCard — the last round note', () => {
  it("shows yesterday's note with who wrote it when not yet rounded today", () => {
    const rounds = [round('2026-11-12', { roundNote: 'Pin sites clean. Continue IV antibiotics.', roundNoteBy: 'Dr R' })];
    render(<PatientCard patient={patient({ dailyRounds: rounds })} today={TODAY} />);
    expect(screen.getByText('Round due')).toBeInTheDocument();
    expect(screen.getByText(/Yesterday · Dr R/)).toBeInTheDocument();
    expect(screen.getByText(/Pin sites clean\. Continue IV antibiotics\./)).toBeInTheDocument();
  });

  it("shows today's note once the patient has been rounded", () => {
    const rounds = [
      round('2026-11-12', { roundNote: 'Old note.' }),
      round(TODAY, { roundNote: 'Wrist swelling settling.', roundNoteAt: new Date(2026, 10, 13, 9, 40).toISOString() }),
    ];
    render(<PatientCard patient={patient({ dailyRounds: rounds })} today={TODAY} />);
    expect(screen.getByText('09:40').parentElement).toHaveTextContent('Rounded 09:40');
    expect(screen.queryByText('Round due')).not.toBeInTheDocument();
    expect(screen.getByText('Wrist swelling settling.')).toBeInTheDocument();
    expect(screen.queryByText(/Old note/)).not.toBeInTheDocument();
  });

  // Rows written by older versions hold a copy of the diagnosis in `note`.
  it('never shows the old diagnosis copy as a note', () => {
    render(<PatientCard patient={patient({ dailyRounds: [round('2026-11-12')] })} today={TODAY} />);
    expect(screen.getAllByText(DIAGNOSIS)).toHaveLength(1);   // the diagnosis line only
    expect(screen.queryByText(/Yesterday/)).not.toBeInTheDocument();
  });

  it('says "Rounded today" when today\'s round has no time', () => {
    render(<PatientCard patient={patient({ dailyRounds: [round(TODAY)] })} today={TODAY} />);
    expect(screen.getByText('Rounded today')).toBeInTheDocument();
  });
});

describe('PatientCard — red means the patient, not the ward', () => {
  it('an ICU patient who is stable gets the normal bed badge', () => {
    render(<PatientCard patient={patient({ ward: 'Ortho ICU', patientStatus: PatientStatus.Fit })} today={TODAY} />);
    expect(screen.getByText('03')).not.toHaveAttribute('data-critical');
    expect(screen.getByText('03').className).not.toMatch(/critical|red/);
  });

  it('a patient marked Critical gets the red badge and a Critical label, in any ward', () => {
    render(<PatientCard patient={patient({ ward: 'Male Ward', patientStatus: PatientStatus.Critical })} today={TODAY} />);
    expect(screen.getByText('03')).toHaveAttribute('data-critical', 'true');
    expect(screen.getByText('Critical')).toBeInTheDocument();
  });
});

describe('PatientCard — actions', () => {
  it('tapping the card opens the patient; Labs is a separate, labelled 44px button', () => {
    const onOpen = vi.fn(); const onAddLab = vi.fn();
    render(<PatientCard patient={patient({ name: 'Patient E' })} today={TODAY} onOpen={onOpen} onAddLab={onAddLab} />);

    fireEvent.click(screen.getByText(DIAGNOSIS));
    expect(onOpen).toHaveBeenCalledTimes(1);

    const labs = screen.getByLabelText('Labs for Patient E');
    fireEvent.click(labs);
    expect(onAddLab).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledTimes(1);   // Labs does not also open the patient
    // A visible word, and an accessible name that contains it (WCAG 2.5.3).
    expect(labs).toHaveTextContent('Labs');
    expect(labs.className).toMatch(/w-11/);
    expect(labs.className).toMatch(/h-11/);
    // Not nested inside the open-patient button (a button in a button is invalid HTML).
    expect(labs.parentElement?.closest('button')).toBeNull();
  });

  it('has no Edit button: editing is done in the patient page', () => {
    render(<PatientCard patient={patient({ name: 'Patient E' })} today={TODAY} onOpen={vi.fn()} onAddLab={vi.fn()} />);
    expect(screen.queryByLabelText(/^Edit/)).not.toBeInTheDocument();
    expect(screen.getAllByRole('button')).toHaveLength(2);   // the card itself, and Labs
  });
});

describe('PatientCard — dense layout (more patients per screen)', () => {
  it('puts the round label beside the name, not in a row of its own', () => {
    render(<PatientCard patient={patient()} today={TODAY} />);
    const meta = screen.getByText('TEST-0005').closest('span.flex');
    expect(meta).not.toBeNull();
    expect(within(meta as HTMLElement).getByText('Round due')).toBeInTheDocument();
  });

  it('shows comorbidities as one line of text, not chips', () => {
    render(<PatientCard patient={patient()} today={TODAY} />);
    const list = screen.getByLabelText('Comorbidities');
    expect(list).toHaveTextContent('T2DM · HTN · CKD 3 · IHD');
    expect(within(list).getByText('T2DM').className).not.toMatch(/rounded|px-/);
  });

  it('keeps the last note to one line', () => {
    const rounds = [round('2026-11-12', { roundNote: 'Pin sites clean. Continue IV antibiotics.', roundNoteBy: 'Dr R' })];
    render(<PatientCard patient={patient({ dailyRounds: rounds })} today={TODAY} />);
    const note = screen.getByText(/Pin sites clean/).closest('span.line-clamp-1');
    expect(note).not.toBeNull();
    expect(note!.className).not.toMatch(/\bblock\b/);   // `block` would override the line limit
  });
});

describe('PatientCard — labels', () => {
  it('shows PAC Pending before surgery and no PAC label after it', () => {
    const { rerender } = render(<PatientCard patient={patient({ dos: undefined, procedure: undefined, pacStatus: PacStatus.Pending })} today={TODAY} />);
    expect(screen.getByText('PAC Pending')).toBeInTheDocument();
    rerender(<PatientCard patient={patient()} today={TODAY} />);
    expect(screen.queryByText(/^PAC /)).not.toBeInTheDocument();
  });

  it('renders the extra row it is given (surgery-date control on the pending list)', () => {
    render(<PatientCard patient={patient()} today={TODAY} footer={<button>Assign surgery date</button>} />);
    expect(screen.getByRole('button', { name: 'Assign surgery date' })).toBeInTheDocument();
  });
});

describe('PatientCard — two patients in one bed (audit F9)', () => {
  it('is marked, and only while the bed is shared', () => {
    const other = patient({ ipNo: 'TEST-0006', name: 'Patient F', bed: '3' });
    state.patients = [patient(), other];
    const { unmount } = render(<PatientCard patient={patient()} today={TODAY} />);
    expect(screen.getByText('Shares bed 24-03')).toBeInTheDocument();
    unmount();
    state.patients = [patient(), { ...other, bed: '4' }];
    render(<PatientCard patient={patient()} today={TODAY} />);
    expect(screen.queryByText(/Shares bed/)).toBeNull();
  });
});
