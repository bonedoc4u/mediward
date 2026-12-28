/**
 * Someone removed from the team while signed in kept seeing the patients saved
 * on their phone for up to 8 hours. Now the server's clear "removed" signs them
 * out; no signal or an error never does.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';

const rpc = vi.hoisted(() => vi.fn());
const signIn = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/supabase', () => ({
  supabase: {
    rpc,
    auth: {
      signOut: vi.fn().mockResolvedValue({ error: null }),
      getSession: vi.fn().mockResolvedValue({ data: { session: null } }),
      onAuthStateChange: vi.fn().mockReturnValue({ data: { subscription: { unsubscribe: vi.fn() } } }),
      signInWithPassword: signIn,
    },
    channel: vi.fn().mockReturnValue({ on: vi.fn().mockReturnThis(), subscribe: vi.fn() }),
    removeChannel: vi.fn(),
  },
}));
vi.mock('@aparajita/capacitor-biometric-auth', () => ({
  BiometricAuth: { checkBiometry: vi.fn(), authenticate: vi.fn() },
  AndroidBiometryStrength: { weak: 0, strong: 1 },
}));

import { AuthProvider, useAuth } from '../../../contexts/AuthContext';
import { loadActiveCache, saveActiveCache } from '../../../services/patientCache';
import { clearMainQueue, enqueue, getMainQueueSize, getQueue, setQueueOwner } from '../../../services/syncQueue';
import type { Patient } from '../../../types';

let answer: { data: unknown; error: unknown } | Error;
const open = () => renderHook(() => useAuth(), { wrapper: ({ children }) => <AuthProvider>{children}</AuthProvider> });
const asked = () => rpc.mock.calls.filter(([name]) => name === 'my_staff_status').length;
const settle = () => act(async () => { await new Promise(r => setTimeout(r, 20)); });

beforeEach(() => {
  localStorage.clear(); clearMainQueue(); vi.clearAllMocks();
  rpc.mockImplementation(async (name: string) => {
    if (name !== 'my_staff_status') return { data: [], error: null };
    if (answer instanceof Error) throw answer;
    return answer;
  });
  localStorage.setItem('mediward_session', JSON.stringify({
    version: 1, timestamp: new Date().toISOString(),
    data: { id: 'u1', email: 'a@example.test', name: 'Dr A', role: 'resident', hospitalId: 'h1', sessionExpiry: Date.now() + 3_600_000 },
  }));
  saveActiveCache([{ ipNo: 'T1' } as Patient], 'h1');
  setQueueOwner({ id: 'u2' }); enqueue('insert_lab', { patientIpNo: 'T1', from: 'colleague' });
  setQueueOwner({ id: 'u1' }); enqueue('insert_lab', { patientIpNo: 'T1', from: 'removed' });
});

describe('a person removed from the team', () => {
  it('is signed out, and their patients and unsent changes leave the phone, but not a colleague’s', async () => {
    answer = { data: 'removed', error: null };
    const { result } = open();
    await waitFor(() => expect(result.current.user).toBeNull());
    expect(loadActiveCache('h1')).toBeNull();
    expect(getMainQueueSize()).toBe(1);
    setQueueOwner({ id: 'u2' });
    expect(getQueue()).toHaveLength(1);
  });

  it('is noticed when the app comes back to the front', async () => {
    answer = { data: 'staff', error: null };
    const { result } = open();
    await settle();
    expect(result.current.user?.id).toBe('u1');
    answer = { data: 'removed', error: null };
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    await waitFor(() => expect(result.current.user).toBeNull());
  });
});

describe('nobody is signed out', () => {
  it.each([
    ['they are on the team', { data: 'staff', error: null }],
    ['there is no signal', new Error('Failed to fetch')],
    ['the server gives an error', { data: null, error: { message: 'timeout' } }],
    ['the server does not know the login', { data: null, error: null }],
  ])('when %s', async (_why, reply) => {
    answer = reply;
    const { result } = open();
    await settle();
    expect(asked()).toBeGreaterThan(0);
    expect(result.current.user?.id).toBe('u1');
    expect(loadActiveCache('h1')?.patients).toHaveLength(1);
    expect(getMainQueueSize()).toBe(2);
  });
});

it('a closed login is told so in plain words', async () => {
  localStorage.removeItem('mediward_session');
  signIn.mockResolvedValue({ data: { user: null }, error: { code: 'user_banned', message: 'User is banned' } });
  const { result } = open();
  const reply = await act(() => result.current.login('a@example.test', 'x'));
  expect(reply.error).toMatch(/login has been closed/i);
});
