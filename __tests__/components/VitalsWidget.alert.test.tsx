/**
 * Regression (11 Dec 2026): saving vitals with NEWS2 >= 7 called
 * `new Notification()` inside the save's try block. On an Android phone with
 * notifications allowed that throws "Illegal constructor", so a save that had
 * worked was reported as failed — inviting a duplicate entry. It also asked
 * for notification permission after the save instead of only from "Turn on".
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u-1', name: 'Test Nurse', hospitalId: 'h-1' }, viewingHospitalId: null }),
}));
vi.mock('../../contexts/AppContext', () => ({ useConfig: () => ({ showNews2: true }) }));
vi.mock('../../services/auditLog', () => ({ logAuditEvent: vi.fn() }));
vi.mock('../../utils/toast', () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() } }));
const push = vi.hoisted(() => ({ showCriticalAlert: vi.fn().mockResolvedValue(undefined) }));
vi.mock('../../services/pushNotifications', () => push);

import VitalsWidget from '../../components/VitalsWidget';

const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36';

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(ANDROID);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

async function saveCriticalVitals() {
  const onAdd = vi.fn().mockResolvedValue(undefined);
  render(<VitalsWidget vitals={[]} onAdd={onAdd} patientIpNo="TEST-01" />);
  fireEvent.click(screen.getByRole('button', { name: /Record/ }));
  // RR 30 (3), SpO2 85 (3), HR 140 (3), temp 37 (0), BP 120 (0): NEWS2 9
  fireEvent.change(screen.getByPlaceholderText('breaths/min'), { target: { value: '30' } });
  fireEvent.change(screen.getByPlaceholderText('%'), { target: { value: '85' } });
  fireEvent.change(screen.getByPlaceholderText('bpm'), { target: { value: '140' } });
  fireEvent.change(screen.getByPlaceholderText('°C'), { target: { value: '37' } });
  fireEvent.change(screen.getAllByPlaceholderText('mmHg')[0], { target: { value: '120' } });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })); });
  return onAdd;
}

describe('VitalsWidget — critical NEWS2 save on a phone', () => {
  it('reports the save as done and alerts through the shared alert service, scoped to the hospital', async () => {
    const requestPermission = vi.fn().mockResolvedValue('granted');
    const N = Object.assign(vi.fn(() => { throw new TypeError('Illegal constructor'); }),
      { permission: 'granted', requestPermission });
    vi.stubGlobal('Notification', N);

    const onAdd = await saveCriticalVitals();

    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/Illegal constructor/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();   // form closed: saved
    expect(N).not.toHaveBeenCalled();
    expect(push.showCriticalAlert).toHaveBeenCalledWith(
      'CRITICAL NEWS2 ALERT', expect.stringContaining('NEWS2 score is 9'), { hospitalId: 'h-1' },
    );
  });

  it('never asks for notification permission after a save', async () => {
    const requestPermission = vi.fn().mockResolvedValue('granted');
    vi.stubGlobal('Notification', Object.assign(vi.fn(), { permission: 'default', requestPermission }));
    await saveCriticalVitals();
    expect(requestPermission).not.toHaveBeenCalled();
  });
});
