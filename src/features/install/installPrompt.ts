/**
 * Whether to offer "Add to Home Screen". There used to be two prompts on
 * iPhone Safari, each with its own "closed" flag: a banner after 8 s and a
 * full-screen guide after 30 s that blocked the screen mid-round (iPhone
 * check, 11 Dec 2026). Now there is one banner; the guide opens only from it,
 * and closing either one closes both, for good.
 */

export const INSTALL_DISMISSED_KEY = 'mediward_pwa_dismissed';
/** Set by the old full-screen guide; honoured so it is not asked again. */
const LEGACY_IOS_KEY = 'mediward_ios_install_dismissed';

type Store = Pick<Storage, 'getItem' | 'setItem'>;

export function installPromptDismissed(store: Store): boolean {
  try {
    return !!store.getItem(INSTALL_DISMISSED_KEY) || !!store.getItem(LEGACY_IOS_KEY);
  } catch {
    return false;
  }
}

export function dismissInstallPrompt(store: Store, now = Date.now()): void {
  try {
    store.setItem(INSTALL_DISMISSED_KEY, String(now));
  } catch { /* storage unavailable: the banner may show again, harmless */ }
}
