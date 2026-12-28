/**
 * staffStatus.ts — asks the server why access may have stopped.
 *
 * 'removed': no longer on the team. 'suspended': the hospital's access is
 * paused (or not approved yet). When access has stopped the server does not say
 * so by itself: lists come back empty and saves are refused as if the role were
 * wrong or the patient gone. So ask before believing either.
 */
import { supabase } from '../../../lib/supabase';
import { withTimeout } from '../../../utils/withTimeout';

export type AccessStop = 'removed' | 'suspended';

const listeners = new Set<(why: AccessStop) => void>();

/** Called whenever anyone asked and access has stopped. Returns the unsubscribe. */
export function onAccessStopped(listener: (why: AccessStop) => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/**
 * Why this login has no access, on the server's clear answer only. Null when
 * there is access, and also for no signal or an error: those prove nothing.
 */
export async function askAccessStop(): Promise<AccessStop | null> {
  // Only who is signed in now: a late answer is not about the next person.
  const toTell = [...listeners];
  try {
    const { data, error } = await withTimeout(Promise.resolve(supabase.rpc('my_staff_status')), 5_000);
    if (error || (data !== 'removed' && data !== 'suspended')) return null;
    const why: AccessStop = data;
    // A moment later, so that whoever asked has put its unsent change in the
    // queue first, and nothing of the ward is saved after the sign-out.
    setTimeout(() => {
      for (const listener of toTell) if (listeners.has(listener)) listener(why);
    }, 100);
    return why;
  } catch {
    return null;
  }
}

export const isHospitalPaused = async (): Promise<boolean> => (await askAccessStop()) === 'suspended';
