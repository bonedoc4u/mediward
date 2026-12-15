/**
 * The top of the phone ward list, above the first patient.
 * Before: search inside a white box, count boxes two lines tall, a full-width
 * "Today's OT schedule" bar, two-line ward buttons ("Male Ward" over "3 pts")
 * and an icon in every ward heading. About 324pt on an iPhone, over half the
 * screen, before the first patient.
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { BedDouble } from 'lucide-react';
import HandoverSummary from '../../components/HandoverSummary';
import WardTab from '../../src/features/ward/WardTab';
import OtTodayChip from '../../src/features/ward/OtTodayChip';
import WardControls from '../../src/features/ward/WardControls';
import { estimatedRowHeight } from '../../src/features/ward/wardDensity';
import { Patient, PatientStatus, PacStatus, Gender } from '../../types';

const patient = (over: Partial<Patient> = {}): Patient => ({
  ipNo: 'TEST-0001', name: 'Patient A', mobile: '', age: 40, gender: Gender.Male,
  ward: 'Male Ward', bed: '1', diagnosis: '# Distal radius (R)', procedure: '', dos: '',
  comorbidities: [], doa: '2026-12-10', pacStatus: PacStatus.Fit, patientStatus: PatientStatus.Fit,
  dailyRounds: [], investigations: [], labResults: [], todos: [], ...over,
});
const withOpenOrder = (ipNo: string) =>
  patient({ ipNo, todos: [{ id: `t-${ipNo}`, task: 'X-ray', isDone: false } as unknown as Patient['todos'][number]] });

const noop = () => {};
const summary = (patients: Patient[], phoneExtra?: React.ReactNode) => (
  <HandoverSummary
    patients={patients}
    onFilterSurgeryToday={noop} onFilterPod01={noop} onFilterPacPending={noop}
    onFilterOverdueTodos={noop} onStartRounds={noop}
    phoneExtra={phoneExtra}
  />
);

describe('Ward top — counts row on a phone', () => {
  it('is one wrapping row of chips, not a grid of tall boxes', () => {
    render(summary([withOpenOrder('TEST-0001'), withOpenOrder('TEST-0002')]));
    const row = screen.getByTestId('snapshot-row');
    expect(row.className).toMatch(/(^|\s)flex(\s|$)/);
    expect(row.className).toContain('flex-wrap');
    expect(row.className).not.toMatch(/(^|\s)grid-cols-\d/);   // only md:grid-cols-4
    const chip = screen.getByRole('button', { name: /Overdue Orders: 2/ });
    expect(chip.className).toContain('min-h-11');              // 44px touch target
    expect(chip.className).not.toMatch(/(^|\s)min-h-14/);      // the old tall box, phone size
    expect(chip.className).not.toMatch(/(^|\s)flex-col/);      // number and label side by side
  });

  it('hides zero counts on a phone but keeps them from md up', () => {
    render(summary([withOpenOrder('TEST-0001')]));
    const zero = screen.getByRole('button', { name: /PAC Pending: 0/ });
    expect(zero.className).toMatch(/(^|\s)hidden(\s|$)/);
    expect(zero.className).toContain('md:flex');
  });

  it('puts the extra chip ("OT today") in the same row', () => {
    render(summary([withOpenOrder('TEST-0001')], <OtTodayChip expanded={false} onToggle={noop} controls="today-schedule" />));
    const row = screen.getByTestId('snapshot-row');
    expect(within(row).getByRole('button', { name: /OT today/ })).toBeInTheDocument();
  });

  it('still shows the row on a quiet day when there is an extra chip', () => {
    render(summary([patient()], <OtTodayChip expanded={false} onToggle={noop} controls="today-schedule" />));
    expect(screen.getByTestId('snapshot-row').className).not.toMatch(/(^|\s)hidden(\s|$)/);
  });

  it('hides the row on a phone when there is nothing to show', () => {
    render(summary([patient()]));
    expect(screen.getByTestId('snapshot-row').className).toMatch(/(^|\s)hidden(\s|$)/);
  });
});

describe('Ward top — "OT today" chip', () => {
  it('opens and closes the schedule and says which state it is in', () => {
    const onToggle = vi.fn();
    const { rerender } = render(<OtTodayChip expanded={false} onToggle={onToggle} controls="today-schedule" />);
    const chip = screen.getByRole('button', { name: /OT today/ });
    expect(chip).toHaveAttribute('aria-expanded', 'false');
    expect(chip).toHaveAttribute('aria-controls', 'today-schedule');
    expect(chip.className).toContain('min-h-11');
    expect(chip.className).toContain('md:hidden');             // md up the schedule is always open
    fireEvent.click(chip);
    expect(onToggle).toHaveBeenCalledTimes(1);
    rerender(<OtTodayChip expanded onToggle={onToggle} controls="today-schedule" />);
    expect(screen.getByRole('button', { name: /OT today/ })).toHaveAttribute('aria-expanded', 'true');
  });
});

describe('Ward top — ward buttons', () => {
  const tab = (over: Partial<React.ComponentProps<typeof WardTab>> = {}) => (
    <WardTab ward="Male Ward" icon={BedDouble} count={3} colorClass="" activeClass="bg-accent"
      selected={false} onSelect={noop} {...over} />
  );

  it('is one line on a phone: name and count side by side, "pts" only from md up', () => {
    render(tab());
    const btn = screen.getByRole('button', { name: 'Male Ward ward, 3 patients' });
    expect(btn.className).not.toMatch(/(^|\s)flex-col/);       // md:flex-col only
    expect(btn.className).toContain('min-h-11');
    expect(within(btn).getByText('pts').className).toContain('hidden md:inline');
  });

  it('selects the ward and shows it as pressed', () => {
    const onSelect = vi.fn();
    render(tab({ selected: true, onSelect }));
    const btn = screen.getByRole('button', { name: /Male Ward/ });
    expect(btn).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(btn);
    expect(onSelect).toHaveBeenCalledTimes(1);
  });
});

describe('Ward top — search row and ward heading', () => {
  it('has no box around the search row on a phone (md up keeps the card)', () => {
    const { container } = render(
      <WardControls
        viewMode="home" searchTerm="" onSearch={noop}
        filters={{ surgeryToday: false, pod01: false, pending: false, overdueTodos: false }}
        onToggleFilter={noop} onClear={noop} onExportWardList={noop}
        exportingWardList={false} onExportShiftHandover={noop}
      />,
    );
    const outer = container.firstElementChild as HTMLElement;
    for (const cls of outer.className.split(/\s+/).filter(Boolean)) {
      expect(cls.startsWith('md:')).toBe(true);
    }
    expect(screen.getByRole('searchbox', { name: 'Search patients' }).className).toContain('min-h-11');
  });

  it('expects a thinner ward heading in the list', () => {
    expect(estimatedRowHeight('ward-header', false)).toBeLessThan(48);
  });
});
