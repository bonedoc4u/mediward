import { useCallback, useEffect, useState } from 'react';
import { onQueueChange } from '../../../../services/syncQueue';
import { getClashes, type Clash } from './clashStore';

/** The questions waiting for this user, and which one is open. "Later" lasts until the app is opened again. */
export function useClashQuestions() {
  const [clashes, setClashes] = useState<Clash[]>([]);
  const [later, setLater] = useState<readonly string[]>([]);
  useEffect(() => {
    const refresh = () => setClashes(getClashes());
    // First look on the next tick: PatientProvider names the queue's owner in
    // its own effect, and a parent's effects run after its children's.
    const first = setTimeout(refresh, 0);
    const unsubscribe = onQueueChange(refresh);
    return () => { clearTimeout(first); unsubscribe(); };
  }, []);
  const open = clashes.find(c => !later.includes(c.id)) ?? null;
  const openId = open?.id;
  const decideLater = useCallback(() => { if (openId) setLater(ids => [...ids, openId]); }, [openId]);
  const reopen = useCallback((id: string) => setLater(ids => ids.filter(i => i !== id)), []);
  return { waiting: clashes, open, decideLater, reopen };
}
