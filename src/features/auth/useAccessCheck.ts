import { useEffect, useRef } from 'react';
import { askAccessStop, onAccessStopped, type AccessStop } from './staffStatus';

/**
 * Asks the server whether the signed-in person still has access: when the app
 * opens, comes back to the front, or gets its connection back.
 *
 * `onStopped` runs only on the server's clear answer. No signal, an error or
 * no login proves nothing, and must never sign a doctor out mid-round.
 */
export function useAccessCheck(userId: string | undefined, onStopped: (why: AccessStop) => void): void {
  const latest = useRef(onStopped);
  useEffect(() => { latest.current = onStopped; }, [onStopped]);

  useEffect(() => {
    if (!userId) return;
    let stopped = false; // also set at sign-out: a late answer is not about the next person
    const unsubscribe = onAccessStopped(why => {
      if (stopped) return;
      stopped = true;
      latest.current(why);
    });
    const check = () => { void askAccessStop(); };
    const onVisible = () => { if (document.visibilityState === 'visible') check(); };

    check();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', check);
    return () => {
      stopped = true;
      unsubscribe();
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', check);
    };
  }, [userId]);
}
