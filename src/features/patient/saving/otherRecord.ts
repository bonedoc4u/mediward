/** Was this edit begun from another patient's record? The IP number is what a save is stored under. */
export const isOtherRecord = (openedAs: { ipNo: string }, edited: { ipNo: string }): boolean =>
  openedAs.ipNo !== edited.ipNo;

export const OTHER_RECORD_MESSAGE =
  'Not saved: the IP number no longer matches the patient you opened. Close this and open the patient again.';
