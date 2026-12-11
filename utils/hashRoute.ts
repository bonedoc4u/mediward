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

/**
 * Every screen a signed-in user can be on. Anything else in the hash —
 * "#/login" left over from the sign-in screen, "#/privacy", a typo — is not
 * a screen. It used to be taken as one: after signing in from "#/login" the
 * app showed the ward list but thought it was on a screen called "login", so
 * the phone "Add patient" button (shown only on the ward and master lists)
 * was missing until the user tapped another tab.
 */
export const VIEW_MODES = [
  'dashboard', 'pending', 'master', 'discharge', 'wenthome',
  'radiology', 'labs', 'team', 'audit',
  'rounds', 'pac', 'preop', 'otlist',
  'admissions',
  'patient', 'round-mode', 'settings', 'status',
] as const satisfies readonly ViewMode[];

// Fails to compile if a screen is added to ViewMode but not to VIEW_MODES.
type MissingViewMode = Exclude<ViewMode, (typeof VIEW_MODES)[number]>;
const _everyViewModeListed: [MissingViewMode] extends [never] ? true : false = true;
void _everyViewModeListed;

/** The screen named in the hash, or null when the name is not a screen. */
export function toViewMode(name: string): ViewMode | null {
  return (VIEW_MODES as readonly string[]).includes(name) ? (name as ViewMode) : null;
}
