import { useEffect, useRef } from 'react';
import { supabase } from '../../../lib/supabase';

/**
 * Asks the server whether the signed-in person is still on the team: when the
 * app opens, comes back to the front, or gets its connection back.
 *
 * `onRemoved` runs only on the server's clear answer 'removed'. No signal, an
 * error or no login proves nothing, and must never sign a doctor out mid-round.
 */
export function useRemovedStaffCheck(userId: string | undefined, onRemoved: () => void): void {
  const latest = useRef(onRemoved);
  useEffect(() => { latest.current = onRemoved; }, [onRemoved]);

  useEffect(() => {
    if (!userId) return;
    let stopped = false; // also set at sign-out: a late answer is not about the next person

    const check = async () => {
      try {
        const { data, error } = await supabase.rpc('my_staff_status');
        if (stopped || error || data !== 'removed') return;
        stopped = true;
        latest.current();
      } catch { /* no signal: ask again next time */ }
    };
    const onVisible = () => { if (document.visibilityState === 'visible') void check(); };

    void check();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', check);
    return () => {
      stopped = true;
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', check);
    };
  }, [userId]);
}
