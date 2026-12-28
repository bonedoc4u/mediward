/**
 * Audit SEC-110: a suspended hospital kept full access. Now the server stops
 * it. These tests are about the phone: the person is told, the patients go,
 * and nothing they typed is lost, because a pause can end.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';

const h = vi.hoisted(() => ({
  rpc: vi.fn(), signIn: vi.fn(), signOut: vi.fn(), upsertPatient: vi.fn(), fetchPatientById: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn(), dismiss: vi.fn() },
}));
vi.mock('../../../lib/supabase', () => ({
  supabase: {
    rpc: h.rpc,
    auth: {
      signOut: h.signOut,
      getSession: async () => ({ data: { session: null } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
      signInWithPassword: h.signIn,
    },
    channel: () => { const c = { on: () => c, subscribe: () => c }; return c; },
    removeChannel: () => {},
  },
}));
vi.mock('@aparajita/capacitor-biometric-auth', () => ({
  BiometricAuth: { checkBiometry: vi.fn(), authenticate: vi.fn() },
  AndroidBiometryStrength: { weak: 0, strong: 1 },
}));
vi.mock('../../../services/patientService', async importOriginal => ({
  ...(await importOriginal<typeof import('../../../services/patientService')>()),
  upsertPatient: h.upsertPatient, fetchPatientById: h.fetchPatientById,
}));
vi.mock('../../../utils/toast', () => ({ toast: h.toast }));

import { AuthProvider, useAuth } from '../../../contexts/AuthContext';
import { loadActiveCache, saveActiveCache } from '../../../services/patientCache';
import { clearDeadLetterQueue, clearMainQueue, enqueue, getDeadLetterQueue, getQueue, setQueueOwner } from '../../../services/syncQueue';
import { drainQueue } from '../../../services/syncReplay';
import { sendAdmission } from '../../../src/features/admission/sendAdmission';
import { usePatientSaving } from '../../../src/features/patient/saving/usePatientSaving';
import type { AuthUser, Patient } from '../../../types';

let status: string | null;
const patient = { ipNo: 'T1', name: 'Fake Patient', diagnosis: 'Old', version: 1, hospitalId: 'h1', ward: 'W', bed: '1' } as Patient;
const roleRefused = new Error('upsertPatient: ROLE_FORBIDDEN: your role may not do this');
const open = () => renderHook(() => useAuth(), { wrapper: ({ children }) => <AuthProvider>{children}</AuthProvider> });

beforeEach(() => {
  localStorage.clear(); clearMainQueue(); clearDeadLetterQueue(); vi.resetAllMocks();
  h.signOut.mockResolvedValue({ error: null });
  h.rpc.mockImplementation(async (name: string) => ({ data: name === 'my_staff_status' ? status : [], error: null }));
  status = 'suspended';
  setQueueOwner({ id: 'u1' });
});

describe('signed in when the hospital is paused', () => {
  beforeEach(() => {
    localStorage.setItem('mediward_session', JSON.stringify({
      version: 1, timestamp: new Date().toISOString(),
      data: { id: 'u1', email: 'a@example.test', name: 'Dr A', role: 'resident', hospitalId: 'h1', sessionExpiry: Date.now() + 3_600_000 },
    }));
    saveActiveCache([patient], 'h1');
    enqueue('insert_lab', { patientIpNo: 'T1' });
  });

  it('is signed out and told why; patients leave the phone, unsent changes stay', async () => {
    const { result } = open();
    await waitFor(() => expect(result.current.user).toBeNull());
    expect(loadActiveCache('h1')).toBeNull();
    expect(getQueue()).toHaveLength(1);
    expect(h.toast.warning).toHaveBeenCalledWith(expect.stringMatching(/access to MediWard is paused.*stay on this phone/));
  });
});

it.each([
  ['suspended', /access to MediWard is paused/, true],
  ['removed', /not on a hospital’s team/, true],
  [null, /not configured/, false],
])('signing in when the server says %s', async (answer, words, closed) => {
  status = answer;
  h.signIn.mockResolvedValue({ data: { user: { id: 'u1' } }, error: null });
  const { result } = open();
  const reply = await act(() => result.current.login('a@example.test', 'x'));
  expect(reply).toEqual({ success: false, error: expect.stringMatching(words) });
  expect(h.signOut).toHaveBeenCalledTimes(closed ? 1 : 0);
  expect(result.current.user).toBeNull();
});

describe('unsent changes', () => {
  it('nothing is sent while paused: a delete would seem to succeed without deleting', async () => {
    enqueue('delete_imaging', 'x1');
    const send = vi.fn();
    expect(await drainQueue(send)).toMatchObject({ synced: 0, stoppedBy: 'paused', dropped: [] });
    expect(send).not.toHaveBeenCalled();
    expect(getQueue()).toMatchObject([{ attempts: 0 }]);
  });

  it('paused while sending: kept without using up a try, not set aside as "wrong role"', async () => {
    status = 'staff';
    enqueue('insert_lab', { patientIpNo: 'T1' });
    const result = await drainQueue(async () => { status = 'suspended'; throw roleRefused; });
    expect(result).toMatchObject({ stoppedBy: 'paused', dropped: [] });
    expect(getQueue()).toMatchObject([{ attempts: 0 }]);
    expect(getDeadLetterQueue()).toEqual([]);
  });

  it('are sent when the hospital is active again', async () => {
    enqueue('insert_lab', { patientIpNo: 'T1' });
    await drainQueue(vi.fn());
    status = 'staff';
    expect(await drainQueue(vi.fn())).toMatchObject({ synced: 1, stoppedBy: null });
  });

  it('a real wrong role is still set aside', async () => {
    status = 'staff';
    enqueue('insert_lab', { patientIpNo: 'T1' });
    expect((await drainQueue(async () => { throw roleRefused; })).dropped).toMatchObject([{ reason: 'role' }]);
  });
});

describe('what is being saved at that moment', () => {
  const saving = () => {
    let list = [patient];
    const user = { id: 'u1', role: 'resident', hospitalId: 'h1' } as AuthUser;
    const { result } = renderHook(() => usePatientSaving({
      user, userRef: { current: user }, patientsRef: { current: list },
      changeList: change => { list = change(list) ?? list; },
      refuse: vi.fn(), refreshList: vi.fn(), sendWaiting: vi.fn(), onSessionExpired: vi.fn(),
    }));
    return { edit: () => act(async () => { result.current.updatePatient({ ...patient, diagnosis: 'New' }); }), list: () => list };
  };
  /** What a paused hospital's update looks like: no row changed, and none to be read. */
  const looksGone = () => {
    h.upsertPatient.mockRejectedValue(new Error('CONCURRENT_EDIT: x'));
    h.fetchPatientById.mockResolvedValue(null);
  };

  it.each([['refused like a wrong role', () => h.upsertPatient.mockRejectedValue(roleRefused)], ['answered like a missing patient', looksGone]])(
    'an edit %s is kept', async (_how, server) => {
      server();
      const s = saving();
      await s.edit();
      await waitFor(() => expect(getQueue()).toHaveLength(1));
      expect(getQueue()[0].payload).toMatchObject({ ipNo: 'T1', diagnosis: 'New' });
      expect(h.toast.error).not.toHaveBeenCalled();
    });

  it('a patient who really is gone is still taken off the list', async () => {
    status = 'staff'; looksGone();
    const s = saving();
    await s.edit();
    await waitFor(() => expect(s.list()).toEqual([]));
    expect(getQueue()).toEqual([]);
  });

  it('a new patient is kept, but not when the role is really wrong', async () => {
    h.upsertPatient.mockRejectedValue(roleRefused);
    expect(await sendAdmission(patient)).toMatchObject({ status: 'queued' });
    status = 'staff';
    expect(await sendAdmission(patient)).toMatchObject({ status: 'refused' });
  });
});
