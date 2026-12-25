/**
 * Critical-patient alerts.
 *
 * Regression (iPhone check, 11 Dec 2026): MediWard asked for notification
 * permission straight after sign-in, unexplained. Now it never asks on its
 * own: only a tap on "Turn on" in the notification panel asks.
 *
 * Phones (11 Dec 2026): alerts used `new Notification()`, which Android Chrome
 * refuses and iPhone ignores, so phones had no alerts. They are now shown
 * through the service worker. Every alert stays within one hospital.
 *
 * The Android app from the store uses the native plugin instead; see
 * alerts.native.test.tsx.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { Patient, PatientStatus, PacStatus, Gender } from '../../types';
import { todayYmd } from '../../utils/dates';

const native = vi.hoisted(() => ({ isNative: false, platform: 'web' }));
vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => native.isNative, getPlatform: () => native.platform },
}));
// The native plugin must never be touched in a browser.
const plugin = vi.hoisted(() => ({
  checkPermissions: vi.fn(), requestPermissions: vi.fn(), schedule: vi.fn(), createChannel: vi.fn(),
  getDeliveredNotifications: vi.fn(), removeDeliveredNotifications: vi.fn(), removeAllDeliveredNotifications: vi.fn(),
}));
vi.mock('@capacitor/local-notifications', () => ({ LocalNotifications: plugin }));

import {
  canShowAlerts, alertPermission, requestNotificationPermission, checkAndNotifyAlerts,
  showCriticalAlert, clearShownAlerts, needsHomeScreenForAlerts,
} from '../../services/pushNotifications';
import { TurnOnAlerts } from '../../src/features/alerts/TurnOnAlerts';

const UA = {
  mac:     'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
  iphone:  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
  android: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36',
};

interface Shown { title: string; options: NotificationOptions; close: ReturnType<typeof vi.fn>; data: unknown }

/**
 * A device: its user agent, whether the browser has notifications at all
 * (iPhone Safari outside the Home Screen app has none), whether it has a
 * service worker, and the permission so far.
 */
function device(ua: string, {
  permission = 'default' as NotificationPermission,
  touch = 0,
  notifications = true,
  serviceWorker = true,
  constructorThrows = false,
} = {}) {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(ua);
  // jsdom has no maxTouchPoints; define it for this test.
  Object.defineProperty(navigator, 'maxTouchPoints', { value: touch, configurable: true });

  const requestPermission = vi.fn().mockResolvedValue('granted');
  const N = Object.assign(
    vi.fn(function () { if (constructorThrows) throw new TypeError('Illegal constructor'); }),
    { permission, requestPermission },
  );
  if (notifications) vi.stubGlobal('Notification', N);
  else delete (window as { Notification?: unknown }).Notification;

  const shown: Shown[] = [];
  const reg = {
    active: {},
    showNotification: vi.fn(async (title: string, options: NotificationOptions) => {
      const n: Shown = { title, options, data: options.data, close: vi.fn() };
      n.close.mockImplementation(() => { shown.splice(shown.indexOf(n), 1); });
      shown.push(n);
    }),
    getNotifications: vi.fn(async () => [...shown]),
  };
  if (serviceWorker) {
    Object.defineProperty(navigator, 'serviceWorker', {
      value: { getRegistration: vi.fn().mockResolvedValue(reg), ready: Promise.resolve(reg), register: vi.fn() },
      configurable: true,
    });
  } else {
    delete (navigator as { serviceWorker?: unknown }).serviceWorker;
  }
  return { requestPermission, N, reg, shown };
}

const patient = (o: Partial<Patient> = {}): Patient => ({
  ipNo: 'TEST-01', name: 'Fake Patient A', mobile: '', age: 68, gender: Gender.Female, ward: 'Female Ward', bed: '04',
  diagnosis: '# NOF', comorbidities: [], doa: '2026-11-10', hospitalId: 'h-1', version: 1,
  pacStatus: PacStatus.Pending, patientStatus: PatientStatus.Fit, procedure: 'DHS', dos: todayYmd(),
  dailyRounds: [], investigations: [], labResults: [], todos: [],
  ...o,
});

beforeEach(() => { localStorage.clear(); native.isNative = false; native.platform = 'web'; });
afterEach(() => {
  for (const fn of Object.values(plugin)) expect(fn).not.toHaveBeenCalled();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete (navigator as { serviceWorker?: unknown }).serviceWorker;
});

describe('canShowAlerts — only where an alert can actually appear', () => {
  it('a computer: yes', () => { device(UA.mac); expect(canShowAlerts()).toBe(true); });
  it('an Android phone (service worker): yes', () => { device(UA.android); expect(canShowAlerts()).toBe(true); });
  it('the iPhone Home Screen app (iOS 16.4+): yes', () => { device(UA.iphone); expect(canShowAlerts()).toBe(true); });
  it('an iPad (Mac user agent, touch screen) with a service worker: yes', () => {
    device(UA.mac, { touch: 5 });
    expect(canShowAlerts()).toBe(true);
  });
  it('a phone without a service worker: no (it cannot use new Notification)', () => {
    device(UA.android, { serviceWorker: false });
    expect(canShowAlerts()).toBe(false);
  });
  it('the iPhone app from the store (Capacitor): not yet', () => {
    device(UA.iphone, { notifications: false });
    native.isNative = true;
    native.platform = 'ios';
    expect(canShowAlerts()).toBe(false);
    expect(needsHomeScreenForAlerts()).toBe(false);
  });
  it('a browser without notifications: no, and nothing breaks', async () => {
    device(UA.mac, { notifications: false });
    expect(canShowAlerts()).toBe(false);
    expect(await alertPermission()).toBe('unsupported');
    await expect(checkAndNotifyAlerts([patient()], 'h-1')).resolves.toBeUndefined();
  });
});

describe('needsHomeScreenForAlerts', () => {
  it('an iPhone in a Safari tab (no notifications there): yes', () => {
    device(UA.iphone, { notifications: false });
    expect(needsHomeScreenForAlerts()).toBe(true);
  });
  it('the iPhone Home Screen app, a computer or Android: no', () => {
    device(UA.iphone);
    expect(needsHomeScreenForAlerts()).toBe(false);
    device(UA.mac, { notifications: false });
    expect(needsHomeScreenForAlerts()).toBe(false);
    device(UA.android);
    expect(needsHomeScreenForAlerts()).toBe(false);
  });
});

describe('requestNotificationPermission', () => {
  it('asks on a phone that can show alerts', async () => {
    const { requestPermission } = device(UA.android);
    expect(await requestNotificationPermission()).toBe(true);
    expect(requestPermission).toHaveBeenCalledTimes(1);
  });
  it('never asks where alerts cannot show', async () => {
    const { requestPermission } = device(UA.android, { serviceWorker: false });
    expect(await requestNotificationPermission()).toBe(false);
    expect(requestPermission).not.toHaveBeenCalled();
  });
});

describe('showCriticalAlert — through the service worker', () => {
  it('on Android: shows through the service worker, never new Notification (which throws there)', async () => {
    const { reg, N } = device(UA.android, { permission: 'granted', constructorThrows: true });
    await expect(showCriticalAlert('T', 'B', { hospitalId: 'h-1' })).resolves.toBeUndefined();
    expect(reg.showNotification).toHaveBeenCalledWith('T', expect.objectContaining({ body: 'B', data: { hospitalId: 'h-1' } }));
    expect(N).not.toHaveBeenCalled();
  });
  it('a computer without a service worker falls back to new Notification', async () => {
    const { N } = device(UA.mac, { permission: 'granted', serviceWorker: false });
    await showCriticalAlert('T', 'B', { hospitalId: 'h-1' });
    expect(N).toHaveBeenCalledTimes(1);
  });
  it('shows nothing unless allowed', async () => {
    const { reg } = device(UA.android, { permission: 'default' });
    await showCriticalAlert('T', 'B', { hospitalId: 'h-1' });
    expect(reg.showNotification).not.toHaveBeenCalled();
  });
});

describe('checkAndNotifyAlerts — one hospital only', () => {
  it("shows this hospital's critical patient by ward and bed, never by name", async () => {
    const { shown } = device(UA.iphone, { permission: 'granted' });
    await checkAndNotifyAlerts([patient()], 'h-1');
    expect(shown).toHaveLength(1);
    expect(shown[0].title).toContain('Female Ward');
    expect(shown[0].title).toContain('Bed 04');
    expect(shown[0].title + shown[0].options.body).not.toContain('Fake Patient A');
    expect(shown[0].data).toEqual({ hospitalId: 'h-1' });
  });

  it("never shows another hospital's patient, or one with no hospital", async () => {
    const { shown } = device(UA.android, { permission: 'granted' });
    await checkAndNotifyAlerts([
      patient({ ipNo: 'OTHER-1', hospitalId: 'h-2', bed: '99' }),
      patient({ ipNo: 'NONE-1', hospitalId: undefined, bed: '98' }),
    ], 'h-1');
    expect(shown).toHaveLength(0);
  });

  it('shows nothing when no hospital is known', async () => {
    const { shown } = device(UA.android, { permission: 'granted' });
    await checkAndNotifyAlerts([patient()], '');
    expect(shown).toHaveLength(0);
  });

  it('shows each alert once a day; the same IP number in another hospital is a different patient', async () => {
    const { shown } = device(UA.android, { permission: 'granted' });
    await checkAndNotifyAlerts([patient()], 'h-1');
    await checkAndNotifyAlerts([patient()], 'h-1');
    expect(shown).toHaveLength(1);
    await checkAndNotifyAlerts([patient({ hospitalId: 'h-2' })], 'h-2');
    expect(shown).toHaveLength(2);
  });
});

describe('clearShownAlerts', () => {
  it("a hospital switch closes only the other hospitals' alerts; sign-out closes all", async () => {
    const { shown } = device(UA.android, { permission: 'granted' });
    await showCriticalAlert('A', 'a', { hospitalId: 'h-1' });
    await showCriticalAlert('B', 'b', { hospitalId: 'h-2' });

    await clearShownAlerts('h-2');
    expect(shown.map(n => n.title)).toEqual(['B']);

    await clearShownAlerts();
    expect(shown).toHaveLength(0);
  });
  it('does nothing (and does not throw) without a service worker', async () => {
    device(UA.mac, { serviceWorker: false });
    await expect(clearShownAlerts()).resolves.toBeUndefined();
  });
});

describe('TurnOnAlerts — asks only when tapped', () => {
  it('on a phone not yet asked: shows "Turn on" and asks only on the tap', async () => {
    const { requestPermission, N, shown } = device(UA.android);
    render(<TurnOnAlerts patients={[patient()]} hospitalId="h-1" />);
    await screen.findByRole('button', { name: 'Turn on' });
    expect(requestPermission).not.toHaveBeenCalled();

    requestPermission.mockImplementation(async () => { N.permission = 'granted'; return 'granted'; });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Turn on' })); });

    expect(requestPermission).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Turn on' })).toBeNull();   // done: the row goes away
    expect(shown).toHaveLength(1);                                          // and today's alert shows
  });

  it('on a computer: the same', async () => {
    device(UA.mac);
    render(<TurnOnAlerts patients={[]} hospitalId="h-1" />);
    expect(await screen.findByRole('button', { name: 'Turn on' })).toBeInTheDocument();
  });

  it('on an iPhone in Safari: explains Add to Home Screen, with no button', async () => {
    device(UA.iphone, { notifications: false });
    await act(async () => { render(<TurnOnAlerts patients={[]} hospitalId="h-1" />); });
    expect(screen.getByText(/Add to Home Screen/)).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('is not shown once alerts are allowed or refused', async () => {
    device(UA.android, { permission: 'granted' });
    let view!: ReturnType<typeof render>;
    await act(async () => { view = render(<TurnOnAlerts patients={[]} hospitalId="h-1" />); });
    expect(screen.queryByRole('button', { name: 'Turn on' })).toBeNull();
    view.unmount();
    device(UA.android, { permission: 'denied' });
    await act(async () => { render(<TurnOnAlerts patients={[]} hospitalId="h-1" />); });
    expect(screen.queryByRole('button', { name: 'Turn on' })).toBeNull();
  });
});
