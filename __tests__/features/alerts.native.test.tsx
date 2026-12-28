/**
 * Critical-patient alerts in the Android app from the store (Capacitor).
 *
 * Gap (15 Dec 2026): the app's web view has no Notification API, so the
 * Android app showed no alerts at all. They now go through
 * @capacitor/local-notifications, mocked here as a fake phone: Android's
 * permission, the notifications on screen, and the calls made.
 *
 * Same rules as the browser: never ask on load, ward + bed and never the
 * name, never another hospital's patient, cleared on sign-out or a hospital
 * switch. Plus: Android 12 and older never ask, so nothing shows until the
 * "Turn on" tap.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { Patient, PatientStatus, PacStatus, Gender } from '../../types';
import { todayYmd } from '../../utils/dates';

const native = vi.hoisted(() => ({ isNative: true, platform: 'android' }));
vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => native.isNative, getPlatform: () => native.platform },
}));

interface Delivered { id: number; title: string; body: string; group?: string; channelId?: string; smallIcon?: string; extra?: unknown }

/** A fake Android phone behind the plugin. */
const phone = vi.hoisted(() => {
  const state = {
    /** What Android reports: Android 13+ starts at 'prompt'; 12 and older report 'granted'. */
    display: 'prompt' as 'prompt' | 'prompt-with-rationale' | 'granted' | 'denied',
    /** What the user picks when Android 13+ asks. */
    answer: 'granted' as 'granted' | 'denied',
    delivered: [] as Delivered[],
  };
  const LocalNotifications = {
    checkPermissions: vi.fn(async () => ({ display: state.display })),
    requestPermissions: vi.fn(async () => {
      if (state.display === 'prompt' || state.display === 'prompt-with-rationale') state.display = state.answer;
      return { display: state.display };
    }),
    createChannel: vi.fn(async () => undefined),
    schedule: vi.fn(async ({ notifications }: { notifications: Delivered[] }) => {
      for (const n of notifications) {
        // Android replaces a notification shown again with the same id.
        state.delivered = [...state.delivered.filter(d => d.id !== n.id), { ...n }];
      }
      return { notifications: notifications.map(n => ({ id: n.id })) };
    }),
    getDeliveredNotifications: vi.fn(async () => ({ notifications: state.delivered.map(d => ({ ...d })) })),
    removeDeliveredNotifications: vi.fn(async ({ notifications }: { notifications: { id: number }[] }) => {
      const gone = new Set(notifications.map(n => n.id));
      state.delivered = state.delivered.filter(d => !gone.has(d.id));
    }),
    removeAllDeliveredNotifications: vi.fn(async () => { state.delivered = []; }),
  };
  return { state, LocalNotifications };
});
vi.mock('@capacitor/local-notifications', () => ({ LocalNotifications: phone.LocalNotifications }));

import {
  canShowAlerts, alertPermission, requestNotificationPermission, checkAndNotifyAlerts,
  showCriticalAlert, clearShownAlerts, needsHomeScreenForAlerts,
} from '../../services/pushNotifications';
import {
  CHANNEL_ID, SMALL_ICON, hospitalGroup, notificationId, _resetNativeAlertsForTests,
} from '../../services/nativeAlerts';
import { TurnOnAlerts } from '../../src/features/alerts/TurnOnAlerts';

const LN = phone.LocalNotifications;

const patient = (o: Partial<Patient> = {}): Patient => ({
  ipNo: 'TEST-01', name: 'Fake Patient A', mobile: '', age: 68, gender: Gender.Female, ward: 'Female Ward', bed: '04',
  diagnosis: '# NOF', comorbidities: [], doa: '2026-11-10', hospitalId: 'h-1', version: 1,
  pacStatus: PacStatus.Pending, patientStatus: PatientStatus.Fit, procedure: 'DHS', dos: todayYmd(),
  dailyRounds: [], investigations: [], labResults: [], todos: [],
  ...o,
});

/** A phone where the user has already tapped "Turn on" and Android allowed it. */
async function turnedOn() {
  phone.state.display = 'prompt';
  phone.state.answer = 'granted';
  expect(await requestNotificationPermission()).toBe(true);
  LN.requestPermissions.mockClear();
}

beforeEach(() => {
  localStorage.clear();
  native.isNative = true;
  native.platform = 'android';
  phone.state.display = 'prompt';
  phone.state.answer = 'granted';
  phone.state.delivered = [];
  _resetNativeAlertsForTests();
  vi.clearAllMocks();
});

describe('the Android app can show alerts', () => {
  it('canShowAlerts is true, with no Home Screen advice', () => {
    expect(canShowAlerts()).toBe(true);
    expect(needsHomeScreenForAlerts()).toBe(false);
  });
});

describe('never asks on its own', () => {
  it('Android 13+: not turned on yet is "default", and reading it does not ask', async () => {
    expect(await alertPermission()).toBe('default');
    await checkAndNotifyAlerts([patient()], 'h-1');
    expect(LN.requestPermissions).not.toHaveBeenCalled();
    expect(phone.state.delivered).toHaveLength(0);
  });

  it('Android 12 and older (allowed without asking): still nothing until "Turn on" is tapped', async () => {
    phone.state.display = 'granted';
    expect(await alertPermission()).toBe('default');
    await checkAndNotifyAlerts([patient()], 'h-1');
    expect(phone.state.delivered).toHaveLength(0);

    expect(await requestNotificationPermission()).toBe(true);   // the tap
    expect(await alertPermission()).toBe('granted');
    await checkAndNotifyAlerts([patient()], 'h-1');
    expect(phone.state.delivered).toHaveLength(1);
  });

  it('refused at the Android prompt: "denied", no opt-in, nothing shown', async () => {
    phone.state.answer = 'denied';
    expect(await requestNotificationPermission()).toBe(false);
    expect(await alertPermission()).toBe('denied');
    await checkAndNotifyAlerts([patient()], 'h-1');
    expect(LN.schedule).not.toHaveBeenCalled();
  });

  it('turned on, then switched off in Android settings: nothing shown', async () => {
    await turnedOn();
    phone.state.display = 'denied';
    expect(await alertPermission()).toBe('denied');
    await checkAndNotifyAlerts([patient()], 'h-1');
    expect(LN.schedule).not.toHaveBeenCalled();
  });
});

describe('TurnOnAlerts in the Android app', () => {
  it('shows "Turn on" without asking; the tap asks once, then shows today\'s alert', async () => {
    render(<TurnOnAlerts patients={[patient()]} hospitalId="h-1" />);
    const button = await screen.findByRole('button', { name: 'Turn on' });
    expect(LN.requestPermissions).not.toHaveBeenCalled();

    await act(async () => { fireEvent.click(button); });

    expect(LN.requestPermissions).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Turn on' })).toBeNull();
    expect(phone.state.delivered).toHaveLength(1);
  });

  it('is not shown once turned on, or once refused', async () => {
    await turnedOn();
    let view!: ReturnType<typeof render>;
    await act(async () => { view = render(<TurnOnAlerts patients={[]} hospitalId="h-1" />); });
    expect(screen.queryByRole('button', { name: 'Turn on' })).toBeNull();
    view.unmount();

    localStorage.clear();
    phone.state.display = 'denied';
    await act(async () => { render(<TurnOnAlerts patients={[]} hospitalId="h-1" />); });
    expect(screen.queryByRole('button', { name: 'Turn on' })).toBeNull();
  });
});

describe('checkAndNotifyAlerts in the Android app', () => {
  it('ward and bed, the alert text, never the name; high-importance channel, grouped by hospital', async () => {
    await turnedOn();
    await checkAndNotifyAlerts([patient()], 'h-1');

    expect(phone.state.delivered).toHaveLength(1);
    const n = phone.state.delivered[0];
    expect(n.title).toContain('Female Ward');
    expect(n.title).toContain('Bed 04');
    expect(n.body).toBeTruthy();
    expect(JSON.stringify(n)).not.toContain('Fake Patient A');
    expect(n.channelId).toBe(CHANNEL_ID);
    expect(n.smallIcon).toBe(SMALL_ICON);
    expect(n.group).toBe(hospitalGroup('h-1'));
    expect(n.extra).toEqual({ hospitalId: 'h-1' });
    expect(LN.createChannel).toHaveBeenCalledWith(expect.objectContaining({ id: CHANNEL_ID, importance: 4 }));
  });

  it("never shows another hospital's patient, or one with no hospital", async () => {
    await turnedOn();
    await checkAndNotifyAlerts([
      patient({ ipNo: 'OTHER-1', hospitalId: 'h-2', bed: '99' }),
      patient({ ipNo: 'NONE-1', hospitalId: undefined, bed: '98' }),
    ], 'h-1');
    expect(LN.schedule).not.toHaveBeenCalled();
  });

  it('shows each alert once a day; the same IP number in another hospital is a different alert', async () => {
    await turnedOn();
    await checkAndNotifyAlerts([patient()], 'h-1');
    await checkAndNotifyAlerts([patient()], 'h-1');
    expect(phone.state.delivered).toHaveLength(1);
    await checkAndNotifyAlerts([patient({ hospitalId: 'h-2' })], 'h-2');
    expect(phone.state.delivered).toHaveLength(2);
    expect(new Set(phone.state.delivered.map(d => d.id)).size).toBe(2);
  });

  it('a plugin failure never throws', async () => {
    await turnedOn();
    LN.schedule.mockRejectedValueOnce(new Error('boom'));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(showCriticalAlert('T', 'B', { hospitalId: 'h-1' })).resolves.toBeUndefined();
    LN.checkPermissions.mockRejectedValueOnce(new Error('boom'));
    expect(await alertPermission()).toBe('unsupported');
  });
});

describe('clearShownAlerts in the Android app', () => {
  it("a hospital switch removes only the other hospitals' alerts; sign-out removes all", async () => {
    await turnedOn();
    await showCriticalAlert('A', 'a', { hospitalId: 'h-1' });
    await showCriticalAlert('B', 'b', { hospitalId: 'h-2' });
    expect(phone.state.delivered).toHaveLength(2);

    await clearShownAlerts('h-2');
    expect(phone.state.delivered.map(d => d.title)).toEqual(['B']);

    await clearShownAlerts();
    expect(phone.state.delivered).toHaveLength(0);
    expect(LN.removeAllDeliveredNotifications).toHaveBeenCalled();
  });

  it('never throws', async () => {
    LN.removeAllDeliveredNotifications.mockRejectedValueOnce(new Error('boom'));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(clearShownAlerts()).resolves.toBeUndefined();
  });
});

describe('notificationId', () => {
  it('is a stable positive 32-bit int, different for different alerts', () => {
    const a = notificationId('h-1:TEST-01:NEWS2 7');
    expect(a).toBe(notificationId('h-1:TEST-01:NEWS2 7'));
    expect(Number.isInteger(a) && a > 0 && a <= 0x7fffffff).toBe(true);
    expect(notificationId('h-2:TEST-01:NEWS2 7')).not.toBe(a);
  });
});
