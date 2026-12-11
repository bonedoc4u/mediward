/**
 * useQueueRetry — keep trying to send changes waiting on this phone.
 *
 * The queue used to be replayed only when the phone reported 'online', when
 * the app came back to the front, or at start-up. On ward Wi-Fi that has lost
 * its internet connection the phone never reports 'offline', so none of these
 * happens: a round note stayed on the phone, unseen by colleagues, until the
 * app was reopened (iPhone check, 11 Dec 2026).
 *
 * Every `intervalMs` this asks for a replay, but only while the app is on
 * screen, the phone says it is online, and some change is due for a retry.
 * Changes still in their back-off window are not due, and a replay that is
 * already running is never doubled (see drainQueue), so this cannot send a
 * change twice or hammer a server that refuses one.
 */
import { useEffect, useRef } from 'react';
import { getRetryableQueue } from '../services/syncQueue';

export const QUEUE_RETRY_MS = 30_000;

export function shouldRetryQueue(s: { visible: boolean; online: boolean; due: number }): boolean {
  return s.visible && s.online && s.due > 0;
}

export function useQueueRetry(retry: () => void, intervalMs: number = QUEUE_RETRY_MS): void {
  const retryRef = useRef(retry);
  retryRef.current = retry;

  useEffect(() => {
    const id = setInterval(() => {
      if (shouldRetryQueue({
        visible: document.visibilityState === 'visible',
        online: navigator.onLine,
        due: getRetryableQueue().length,
      })) retryRef.current();
    }, intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
}
