/** Suspending cuts a whole hospital off (audit SEC-110), so it asks first, and never your own. */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';

const h = vi.hoisted(() => ({ update: vi.fn(), eq: vi.fn(), select: vi.fn() }));
vi.mock('../../../lib/supabase', () => ({
  supabase: { from: () => ({ update: (v: unknown) => { h.update(v); return { eq: (_c: string, id: string) => { h.eq(id); return { select: h.select }; } }; } }) },
}));

import { HospitalActions } from '../../../src/features/superadmin/HospitalActions';
import { setHospitalStatus } from '../../../services/superAdminService';

const onSetStatus = vi.fn();
const show = (status: string, isOwn = false) =>
  render(<HospitalActions hospital={{ id: 'h1', name: 'Fake Hospital', status }} isOwn={isOwn} onSetStatus={onSetStatus} />);
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
beforeEach(() => vi.clearAllMocks());

describe('the buttons', () => {
  it.each([['active', 'Suspend', 'suspended'], ['pending', 'Reject', 'rejected']])('%s: %s asks first', (from, button, to) => {
    show(from);
    press(button);
    expect(onSetStatus).not.toHaveBeenCalled();
    press('Cancel');
    expect(screen.queryByRole('dialog')).toBeNull();
    press(button);
    act(() => { screen.getByRole('dialog').querySelectorAll<HTMLElement>('button')[2].click(); });
    expect(onSetStatus).toHaveBeenCalledExactlyOnceWith(to, expect.any(String));
  });

  it('your own hospital cannot be suspended', () => {
    show('active', true);
    expect(screen.queryByRole('button', { name: /suspend/i })).toBeNull();
  });

  it.each(['suspended', 'rejected'])('a %s hospital can be made active again', status => {
    show(status);
    press('Reactivate');
    expect(onSetStatus).toHaveBeenCalledWith('active', expect.any(String));
  });
});

describe('setHospitalStatus', () => {
  it('sends the status', async () => {
    h.select.mockResolvedValue({ data: [{ id: 'h1' }], error: null });
    await setHospitalStatus('h1', 'suspended');
    expect(h.update).toHaveBeenCalledWith({ status: 'suspended' });
    expect(h.eq).toHaveBeenCalledWith('h1');
  });

  it('does not claim success when the server changed nothing', async () => {
    h.select.mockResolvedValue({ data: [], error: null });
    await expect(setHospitalStatus('h1', 'suspended')).rejects.toThrow(/not changed/);
  });
});
