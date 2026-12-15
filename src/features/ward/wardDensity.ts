/**
 * Ward list density on a phone: Cards (default) or List, chosen with the
 * "Cards | List" switch (ViewSwitch.tsx). In code, List is "compact".
 *
 * Full cards show the five things a round is run from (PRs #97/#98), so each
 * card is taller and a 60-patient ward means a lot of scrolling. Compact shows
 * two lines per patient for finding someone fast. It is a per-phone choice,
 * not patient data, so it lives in plain localStorage.
 */
const KEY = 'mediward_ward_compact_v1';

export function loadCompactList(): boolean {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false; // storage blocked (private mode): Full cards
  }
}

export function saveCompactList(on: boolean): void {
  try {
    if (on) localStorage.setItem(KEY, '1');
    else localStorage.removeItem(KEY);
  } catch {
    /* storage blocked: the choice lasts until the app is closed */
  }
}

/** First guess at a row's height for the virtual list; each row is measured after it draws. */
export function estimatedRowHeight(kind: 'ward-header' | 'patient', compact: boolean): number {
  if (kind === 'ward-header') return 38;
  return compact ? 68 : 124;
}
