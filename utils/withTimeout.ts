/**
 * Give up waiting for the server after `ms`. The request itself is not
 * stopped and may still arrive, so callers must be able to send it again.
 * The message counts as a lost connection (isNetworkError).
 */
export function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('network request failed: no answer in time')), ms);
    work.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}
