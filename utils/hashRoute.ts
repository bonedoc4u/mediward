/**
 * hashRoute.ts — read the screen and its id out of the URL hash.
 *
 *   "#/patient/TEST-0001" → { view: 'patient', params: { id: 'TEST-0001' } }
 *   "#/round-mode"        → { view: 'round-mode', params: {} }
 *   ""                    → { view: '', params: {} }
 *
 * One function for both moments the app reads the hash: at start-up and on
 * every later change. They used to be two copies, and the start-up copy kept
 * the id inside the view name ("patient/TEST-0001"), which matched no screen —
 * so reloading a patient page, or opening a link to one, showed the ward
 * dashboard while the address bar still named the patient.
 */
import type { ViewMode } from '../types';

export interface HashRoute {
  /** Screen name, or '' when the hash is empty. */
  view: string;
  params: Record<string, string>;
}

export function parseHashRoute(hash: string): HashRoute {
  const [view = '', id] = hash.replace(/^#\/?/, '').split('/');
  return { view, params: id ? { id } : {} };
}

// Every real screen. A Record keyed by ViewMode, so adding a screen to the
// type without adding it here fails the type check.
const SCREENS: Record<ViewMode, true> = {
  dashboard: true, pending: true, master: true, discharge: true, wenthome: true,
  radiology: true, labs: true, team: true, audit: true,
  rounds: true, pac: true, preop: true, otlist: true,
  admissions: true,
  patient: true, 'round-mode': true, settings: true, status: true,
};

export function isScreen(view: string): view is ViewMode {
  return Object.prototype.hasOwnProperty.call(SCREENS, view);
}

/**
 * The screen to show for this hash, signed in.
 *
 *   empty hash          → null (the caller keeps its default / current screen)
 *   a real screen       → that screen and its id
 *   anything else       → the ward dashboard, without an id
 *
 * "Anything else" happens: the landing page's Sign In button sets "#/login",
 * and signing in left it there. The ward list was drawn as a fallback while
 * the app still believed the screen was "login", so the phone Add patient
 * button (shown only on the ward screens) was missing after a first sign-in.
 * Found by the browser smoke tests, 11 Dec 2026.
 */
export function screenFromHash(hash: string): { view: ViewMode; params: Record<string, string> } | null {
  const { view, params } = parseHashRoute(hash);
  if (!view) return null;
  return isScreen(view) ? { view, params } : { view: 'dashboard', params: {} };
}
