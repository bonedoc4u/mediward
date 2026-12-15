/**
 * "Cards | List" on the phone ward list.
 * Before: the List view (two lines per patient, about twice as many on a
 * screen) was "Compact list", hidden in the ⋯ menu, so few people found it.
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import ViewSwitch from '../../src/features/ward/ViewSwitch';
import WardControls from '../../src/features/ward/WardControls';

describe('Ward view switch', () => {
  it('shows both choices, with the current one pressed', () => {
    render(<ViewSwitch list={false} onChange={() => {}} />);
    const group = screen.getByRole('group', { name: 'Ward list view' });
    expect(within(group).getByRole('button', { name: 'Cards' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(group).getByRole('button', { name: 'List' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('switches to List and back to Cards in one tap', () => {
    const onChange = vi.fn();
    const { rerender } = render(<ViewSwitch list={false} onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'List' }));
    expect(onChange).toHaveBeenLastCalledWith(true);
    rerender(<ViewSwitch list onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'Cards' }));
    expect(onChange).toHaveBeenLastCalledWith(false);
  });

  it('does nothing when the current view is tapped again', () => {
    const onChange = vi.fn();
    render(<ViewSwitch list onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'List' }));
    expect(onChange).not.toHaveBeenCalled();
  });

  it('has 44px buttons and shows on phones only', () => {
    render(<ViewSwitch list={false} onChange={() => {}} />);
    for (const name of ['Cards', 'List']) {
      const btn = screen.getByRole('button', { name });
      expect(btn.className).toContain('min-h-11');
      expect(btn.className).toContain('min-w-11');
    }
    expect(screen.getByRole('group', { name: 'Ward list view' }).className).toContain('md:hidden');
  });
});

describe('Ward ⋯ menu', () => {
  it('no longer hides the list view in "Compact list"', () => {
    render(
      <WardControls
        viewMode="home" searchTerm="" onSearch={() => {}}
        filters={{ surgeryToday: false, pod01: false, pending: false, overdueTodos: false }}
        onToggleFilter={() => {}} onClear={() => {}} onExportWardList={() => {}}
        exportingWardList={false} onExportShiftHandover={() => {}}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'More actions' }));
    expect(screen.getByText('Ward list (PDF)')).toBeInTheDocument();     // the menu did open
    expect(screen.queryByText('Compact list')).not.toBeInTheDocument();
  });
});

// ── The ward page itself ──────────────────────────────────────────────────────
vi.mock('../../contexts/AppContext', () => ({
  useConfig: () => ({ wards: [], icuWardNames: new Set<string>(), labTypes: [], showNews2: false, hospitalName: 'Test', department: 'Ortho' }),
  useAuth: () => ({ user: { unit: null, role: 'resident' }, selectedUnit: null }),
}));
vi.mock('../../components/TodaySchedule', () => ({ default: () => null }));

describe('Ward page — where the switch shows', () => {
  it('is on the ward list, saves the choice, and is gone from the ⋯ menu', async () => {
    localStorage.clear();
    const { default: WardDashboard } = await import('../../components/WardDashboard');
    render(<WardDashboard patients={[]} viewMode="home" onStartRounds={() => {}} />);
    const group = screen.getByRole('group', { name: 'Ward list view' });
    fireEvent.click(within(group).getByRole('button', { name: 'List' }));
    expect(within(group).getByRole('button', { name: 'List' })).toHaveAttribute('aria-pressed', 'true');
    expect(localStorage.getItem('mediward_ward_compact_v1')).toBe('1');   // kept on this phone
    fireEvent.click(screen.getByRole('button', { name: 'More actions' }));
    expect(screen.getByText('Ward list (PDF)')).toBeInTheDocument();
    expect(screen.queryByText('Compact list')).not.toBeInTheDocument();
  });

  it('is not on the pending list, which keeps full cards', async () => {
    const { default: WardDashboard } = await import('../../components/WardDashboard');
    render(<WardDashboard patients={[]} viewMode="pending" onStartRounds={() => {}} />);
    expect(screen.queryByRole('group', { name: 'Ward list view' })).not.toBeInTheDocument();
  });
});

describe('Ward view switch — does not look like ward buttons', () => {
  it('is a grey track with a white thumb, not white boxes with a teal fill', () => {
    render(<ViewSwitch list={false} onChange={() => {}} />);
    const track = screen.getByTestId('view-switch');
    expect(track.className).toContain('bg-surface-sunken');
    expect(track.className).not.toMatch(/(^|\s)border(\s|$)/);
    const on = screen.getByRole('button', { name: 'Cards' });
    expect(on.className).toContain('bg-surface-card');
    expect(on.className).not.toMatch(/bg-accent/);              // the ward buttons' picked colour
  });

  it('has an icon beside each word', () => {
    render(<ViewSwitch list={false} onChange={() => {}} />);
    for (const name of ['Cards', 'List']) {
      expect(screen.getByRole('button', { name }).querySelector('svg')).not.toBeNull();
    }
  });

  it('on the ward list, a divider and a fade separate it from the ward buttons', async () => {
    const { default: WardDashboard } = await import('../../components/WardDashboard');
    render(<WardDashboard patients={[]} viewMode="home" onStartRounds={() => {}} />);
    expect(screen.getByTestId('view-switch-divider')).toBeInTheDocument();
    expect(screen.getByTestId('ward-tabs').className).toContain('max-md:mask-r-from-85%');
  });

  it('on the pending list, no divider and no fade (nothing sits beside the wards)', async () => {
    const { default: WardDashboard } = await import('../../components/WardDashboard');
    render(<WardDashboard patients={[]} viewMode="pending" onStartRounds={() => {}} />);
    expect(screen.queryByTestId('view-switch-divider')).not.toBeInTheDocument();
    expect(screen.getByTestId('ward-tabs').className).not.toContain('mask-r');
  });
});
