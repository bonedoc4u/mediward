/**
 * Rounds are view only while a superadmin has another hospital open (audit F1).
 * Until then every role could write rounds, so these screens never asked.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { Patient, PatientStatus, PacStatus, Gender } from '../../../types';
import { todayYmd } from '../../../utils/dates';

const state = vi.hoisted(() => ({
  viewOnly: true as boolean | undefined, patients: [] as unknown[], updatePatient: vi.fn(), saveRound: vi.fn(),
}));
vi.mock('../../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u-1', name: 'S', email: 's@test', role: 'superadmin', hospitalId: 'h-a', sessionExpiry: Date.now() + 1e6, viewOnly: state.viewOnly } }),
}));
vi.mock('../../../contexts/AppContext', () => ({
  useApp: () => ({ patients: state.patients, updatePatient: state.updatePatient, saveRound: state.saveRound, navigateTo: vi.fn(), sessionExpired: false, logout: vi.fn() }),
  usePatients: () => ({ forceReconnect: vi.fn(), patients: state.patients }),
  useConfig: () => ({ icuWardNames: new Set<string>(), customTodoShortcuts: [], wards: [{ name: 'Ward B1', active: true, sortOrder: 1 }] }),
}));
vi.mock('../../../hooks/useNetworkQuality', () => ({ useNetworkQuality: () => ({ quality: 'good' }) }));
vi.mock('../../../components/RoundModeOfflineBanner', () => ({ RoundModeOfflineBanner: () => null }));
vi.mock('../../../utils/capacitorInit', () => ({ hapticTap: () => Promise.resolve() }));
vi.mock('jspdf', () => ({ jsPDF: vi.fn() }));

import RoundMode from '../../../components/RoundMode';
import DailyRounds from '../../../components/DailyRounds';

const patient = (bed: string, name: string): Patient => ({
  ipNo: `B-${bed}`, name, mobile: '', age: 50, gender: Gender.Male, ward: 'Ward B1', bed, diagnosis: '# NOF',
  comorbidities: [], doa: '2026-12-20', pacStatus: PacStatus.Fit, patientStatus: PatientStatus.Fit, dos: '2026-12-21',
  dailyRounds: [], investigations: [], labResults: [], todos: [{ id: 't1', task: 'Check Hb', isDone: false }],
} as Patient);
const NOTE = /View only. You are viewing another hospital/;

beforeEach(() => {
  vi.clearAllMocks(); localStorage.clear(); sessionStorage.clear();
  sessionStorage.setItem('mediward_round_ward', 'Ward B1');
  state.viewOnly = true;
  state.saveRound.mockResolvedValue({ status: 'saved' });
  state.patients = [patient('1', 'Asha'), patient('2', 'Bina')];
});

describe('Round Mode in another hospital', () => {
  it('shows the note and orders without a way to change them', () => {
    render(<RoundMode />);
    expect(screen.getByText(NOTE)).toBeInTheDocument();
    expect(screen.getByLabelText("Today's note")).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Check Hb' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Delete task: Check Hb' })).toBeDisabled();
    expect(screen.queryByPlaceholderText(/New order/)).toBeNull();
  });

  it('moves from bed to bed without saving, even with an old unsent note on this phone', () => {
    localStorage.setItem(`mediward_round_draft_${todayYmd()}_B-1`, JSON.stringify({ text: 'typed earlier', baseNoteAt: null }));
    render(<RoundMode />);
    fireEvent.click(screen.getByRole('button', { name: /^Done/ }));
    expect(screen.getByRole('heading', { level: 3 })).toHaveTextContent('Bina');
    expect(state.saveRound).not.toHaveBeenCalled();
  });

  it('is unchanged in their own hospital', () => {
    state.viewOnly = undefined;
    render(<RoundMode />);
    expect(screen.queryByText(NOTE)).toBeNull();
    expect(screen.getByLabelText("Today's note")).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: /^Done/ }));
    expect(state.saveRound).toHaveBeenCalledTimes(1);
  });
});

describe('Daily Rounds in another hospital', () => {
  const show = () => render(<DailyRounds patients={state.patients as Patient[]} onUpdatePatient={state.updatePatient} onSaveRound={state.saveRound} />);
  it('orders can be read, not changed', () => {
    show();
    expect(screen.getByText(NOTE)).toBeInTheDocument();
    screen.getAllByRole('checkbox').forEach(c => expect(c).toBeDisabled());
    expect(screen.queryByPlaceholderText('Add task…')).toBeNull();
  });
  it('is unchanged in their own hospital', () => {
    state.viewOnly = undefined;
    show();
    fireEvent.click(screen.getAllByRole('checkbox')[0]);
    expect(state.saveRound).toHaveBeenCalledTimes(1);
    expect(screen.getAllByPlaceholderText('Add task…')).toHaveLength(2);
  });
});
