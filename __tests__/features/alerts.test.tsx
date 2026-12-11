/**
 * Regression (iPhone check, 11 Dec 2026): MediWard asked for notification
 * permission straight after sign-in, unexplained — and on phones, where these
 * alerts cannot show at all. Now it never asks on its own: only a tap on
 * "Turn on" in the notification panel asks, and only on a computer.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { canShowAlerts, alertPermission, requestNotificationPermission, checkAndNotifyAlerts } from '../../services/pushNotifications';
import { TurnOnAlerts } from '../../src/features/alerts/TurnOnAlerts';

const UA = {
  mac:     'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
  iphone:  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
  android: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36',
};

function device(ua: string, { permission = 'default' as NotificationPermission, touch = 0 } = {}) {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(ua);
  // jsdom has no maxTouchPoints; define it for this test.
  Object.defineProperty(navigator, 'maxTouchPoints', { value: touch, configurable: true });
  const requestPermission = vi.fn().mockResolvedValue('granted');
  const N = Object.assign(vi.fn(), { permission, requestPermission });
  vi.stubGlobal('Notification', N);
  return { requestPermission, N };
}

beforeEach(() => { localStorage.clear(); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('canShowAlerts — only where these alerts can actually appear', () => {
  it('a computer: yes', () => { device(UA.mac); expect(canShowAlerts()).toBe(true); });
  it('an iPhone: no', () => { device(UA.iphone); expect(canShowAlerts()).toBe(false); });
  it('an Android phone: no', () => { device(UA.android); expect(canShowAlerts()).toBe(false); });
  it('an iPad (reports a Mac user agent, has a touch screen): no', () => {
    device(UA.mac, { touch: 5 });
    expect(canShowAlerts()).toBe(false);
  });
  it('a browser without notifications: no, and nothing breaks', () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(UA.mac);
    vi.stubGlobal('Notification', undefined);
    delete (window as { Notification?: unknown }).Notification;
    expect(canShowAlerts()).toBe(false);
    expect(alertPermission()).toBe('unsupported');
    expect(() => checkAndNotifyAlerts([])).not.toThrow();
  });
});

describe('requestNotificationPermission', () => {
  it('never asks on a phone', async () => {
    const { requestPermission } = device(UA.iphone);
    expect(await requestNotificationPermission()).toBe(false);
    expect(requestPermission).not.toHaveBeenCalled();
  });
});

describe('TurnOnAlerts — asks only when tapped', () => {
  it('on a computer not yet asked: shows "Turn on" and asks only on the tap', async () => {
    const { requestPermission, N } = device(UA.mac);
    render(<TurnOnAlerts patients={[]} />);
    expect(requestPermission).not.toHaveBeenCalled();

    requestPermission.mockImplementation(async () => { N.permission = 'granted'; return 'granted'; });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Turn on' })); });

    expect(requestPermission).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Turn on' })).toBeNull();   // done: the row goes away
  });

  it('is not shown on a phone', () => {
    device(UA.iphone);
    render(<TurnOnAlerts patients={[]} />);
    expect(screen.queryByRole('button', { name: 'Turn on' })).toBeNull();
  });

  it('is not shown once alerts are allowed or refused', () => {
    device(UA.mac, { permission: 'granted' });
    const { unmount } = render(<TurnOnAlerts patients={[]} />);
    expect(screen.queryByRole('button', { name: 'Turn on' })).toBeNull();
    unmount();
    device(UA.mac, { permission: 'denied' });
    render(<TurnOnAlerts patients={[]} />);
    expect(screen.queryByRole('button', { name: 'Turn on' })).toBeNull();
  });
});
