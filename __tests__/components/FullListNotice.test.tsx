import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const app = vi.hoisted(() => ({
  patients: [], navParams: {}, navigateTo: vi.fn(), updatePatient: vi.fn(),
  fullListStatus: 'loading', loadAllPatients: vi.fn(),
}));
vi.mock('../../contexts/AppContext', () => ({ useApp: () => app, useConfig: () => ({}), usePatients: () => ({ patients: [] }), useAuth: () => ({ user: null }) }));

import DischargeSummaryView from '../../components/DischargeSummary';

// Regression: the page said "No discharged patients yet." while they had simply
// not been loaded.
describe('Discharge page with an empty list', () => {
  beforeEach(() => app.loadAllPatients.mockClear());

  it('says it is loading, not that there are none', () => {
    app.fullListStatus = 'loading';
    render(<DischargeSummaryView />);
    expect(screen.getByRole('status')).toHaveTextContent('Loading discharged patients');
    expect(screen.queryByText('No discharged patients yet.')).toBeNull();
  });

  it('says the load failed and lets the user try again', () => {
    app.fullListStatus = 'failed';
    render(<DischargeSummaryView />);
    expect(screen.queryByText('No discharged patients yet.')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(app.loadAllPatients).toHaveBeenCalledTimes(1);
  });

  it('says there are none once every patient has been loaded', () => {
    app.fullListStatus = 'ready';
    render(<DischargeSummaryView />);
    expect(screen.getByText('No discharged patients yet.')).toBeInTheDocument();
  });
});
