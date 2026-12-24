/**
 * One save at a time per patient. Two quick taps used to be sent side by
 * side: the second was refused because the first had just moved the version,
 * and looked like a colleague's change.
 */
const tails = new Map<string, Promise<unknown>>();

export function inOrder<T>(ipNo: string, work: () => Promise<T>): Promise<T> {
  const run = (tails.get(ipNo) ?? Promise.resolve()).catch(() => { /* its own caller handles it */ }).then(work);
  tails.set(ipNo, run);
  const clear = () => { if (tails.get(ipNo) === run) tails.delete(ipNo); };
  run.then(clear, clear);
  return run;
}
