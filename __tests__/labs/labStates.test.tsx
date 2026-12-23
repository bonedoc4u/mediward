/** An empty lab screen must say whether there are none, they are loading, or they could not be loaded (audit F4). */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { Gender, PacStatus, PatientStatus, type LabTypeConfig, type Patient } from '../../types';
import { saveLabsCache, loadLabsCache, clearAllPatientCaches } from '../../services/patientCache';

const hb: LabTypeConfig = { id: 'hb', name: 'Hb', unit: 'g/dL', alertHigh: null, category: 'Blood', sortOrder: 0, active: true };
vi.mock('../../contexts/AppContext', () => ({ useConfig: () => ({ labTypesByCategory: new Map([['Blood', [hb]]]) }) }));
import LabTrends from '../../components/LabTrends';

const patient = (over: Partial<Patient>): Patient => ({
  ipNo: 'TEST-01', name: 'Patient A', mobile: '', age: 68, gender: Gender.Female, ward: 'Female Ward', bed: '04',
  diagnosis: '# NOF', comorbidities: [], doa: '2026-12-10', hospitalId: 'h-1', version: 1,
  pacStatus: PacStatus.Pending, patientStatus: PatientStatus.Fit, dailyRounds: [], investigations: [], todos: [], labResults: [], ...over,
});
const show = (over: Partial<Patient>, props = {}) => render(<LabTrends patients={[patient(over)]} initialPatientId="TEST-01" {...props} />);
const saysNone = () => /no data|no entries|0 entries/i.test(document.body.textContent ?? '');

describe('Lab Trends with nothing to show', () => {
  it('loading: says so, never "no data"', () => {
    show({ labsStatus: 'loading' });
    expect(screen.getByRole('status')).toHaveTextContent('Loading labs');
    expect(saysNone()).toBe(false);
  });
  it('failed: says so, never "no data", and can be tried again', () => {
    const onLoadLabs = vi.fn();
    show({ labsStatus: 'failed' }, { onLoadLabs });
    expect(screen.getByRole('alert')).toHaveTextContent('Could not load labs');
    expect(saysNone()).toBe(false);
    fireEvent.click(screen.getByText('Try again'));
    expect(onLoadLabs).toHaveBeenCalledTimes(2); // on opening, and the tap
  });
  it('loaded and empty: "No data"', () => {
    show({ labsStatus: 'ready' });
    expect(saysNone()).toBe(true);
  });
  it('failed with older results on the phone: shows them, with a warning', () => {
    show({ labsStatus: 'failed', labResults: [{ id: 'a', date: '2026-12-22', type: 'Hb', value: 11 }] });
    expect(screen.getByText('11')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Some results may be missing');
  });
});

describe('sample time box', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(2026, 11, 23, 16, 30)); });
  afterEach(() => { vi.useRealTimers(); });
  const openSheet = () => {
    const onAddResult = vi.fn();
    show({ labsStatus: 'ready' }, { onAddResult });
    fireEvent.click(screen.getByText('Add entry'));
    fireEvent.change(screen.getByLabelText(/value/i), { target: { value: '4' } });
    return onAddResult;
  };

  it('is filled with the time now and saved with the result', () => {
    const onAddResult = openSheet();
    fireEvent.click(screen.getByText('Save entry'));
    expect(onAddResult).toHaveBeenCalledWith('TEST-01', expect.objectContaining({ date: '2026-12-23', sampleTime: '16:30', value: 4 }));
  });
  it('is emptied for an earlier day, and may stay empty', () => {
    const onAddResult = openSheet();
    fireEvent.change(screen.getByLabelText(/date of test/i), { target: { value: '2026-12-22' } });
    fireEvent.click(screen.getByText('Save entry'));
    expect(onAddResult.mock.calls[0][1]).toMatchObject({ date: '2026-12-22', value: 4 });
    expect(onAddResult.mock.calls[0][1].sampleTime).toBeUndefined();
  });
  it('refuses a time that has not come yet', () => {
    const onAddResult = openSheet();
    fireEvent.change(screen.getByLabelText(/sample time/i), { target: { value: '18:00' } });
    expect(screen.getByRole('alert')).toHaveTextContent('in the future');
    fireEvent.click(screen.getByText('Save entry'));
    expect(onAddResult).not.toHaveBeenCalled();
  });
});

it('labs kept on the phone are removed when a session ends', () => {
  saveLabsCache({ 'TEST-01': [] }, 'h-1');
  expect(loadLabsCache('h-1')).toEqual({ 'TEST-01': [] });
  clearAllPatientCaches();
  expect(loadLabsCache('h-1')).toBeNull();
});
