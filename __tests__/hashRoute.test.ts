import { describe, it, expect } from 'vitest';
import { parseHashRoute, screenFromHash, isScreen } from '../utils/hashRoute';

describe('parseHashRoute', () => {
  // Regression: at start-up the id stayed inside the view name, which matched
  // no screen, so reloading a patient page showed the ward dashboard.
  it('separates the screen from the patient id', () => {
    expect(parseHashRoute('#/patient/TEST-0001')).toEqual({ view: 'patient', params: { id: 'TEST-0001' } });
    expect(parseHashRoute('#/radiology/IP2611027')).toEqual({ view: 'radiology', params: { id: 'IP2611027' } });
  });

  it('reads a screen without an id', () => {
    expect(parseHashRoute('#/round-mode')).toEqual({ view: 'round-mode', params: {} });
    expect(parseHashRoute('#/dashboard')).toEqual({ view: 'dashboard', params: {} });
    expect(parseHashRoute('#dashboard')).toEqual({ view: 'dashboard', params: {} });
  });

  it('returns an empty screen for an empty hash, so the caller can choose its default', () => {
    expect(parseHashRoute('')).toEqual({ view: '', params: {} });
    expect(parseHashRoute('#')).toEqual({ view: '', params: {} });
    expect(parseHashRoute('#/')).toEqual({ view: '', params: {} });
  });

  it('treats a trailing slash as no id', () => {
    expect(parseHashRoute('#/patient/')).toEqual({ view: 'patient', params: {} });
  });
});

describe('screenFromHash (signed in)', () => {
  // Regression: the landing page's Sign In button sets "#/login" and signing in
  // left it there. The ward list was drawn as a fallback, but the app still
  // thought the screen was "login", so the phone Add patient button was missing.
  it('opens the dashboard for "#/login", not a screen called "login"', () => {
    expect(screenFromHash('#/login')).toEqual({ view: 'dashboard', params: {} });
  });

  it('opens the dashboard for any other unknown name, dropping its id', () => {
    expect(screenFromHash('#/privacy')).toEqual({ view: 'dashboard', params: {} });
    expect(screenFromHash('#/nonsense/TEST-0001')).toEqual({ view: 'dashboard', params: {} });
  });

  it('keeps real screens and patient links as they are', () => {
    expect(screenFromHash('#/round-mode')).toEqual({ view: 'round-mode', params: {} });
    expect(screenFromHash('#/patient/TEST-0001')).toEqual({ view: 'patient', params: { id: 'TEST-0001' } });
    expect(screenFromHash('#/otlist')).toEqual({ view: 'otlist', params: {} });
  });

  it('returns null for an empty hash, so the caller keeps its own default', () => {
    expect(screenFromHash('')).toBeNull();
    expect(screenFromHash('#/')).toBeNull();
  });

  it('knows the real screen names', () => {
    expect(isScreen('dashboard')).toBe(true);
    expect(isScreen('login')).toBe(false);
    expect(isScreen('toString')).toBe(false);
  });
});
