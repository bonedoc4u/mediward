/** Who changed what in one patient's record, with the old and new values. Admins only. */
import React, { useCallback, useEffect, useState } from 'react';
import { Loader2, X } from 'lucide-react';
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetTitle } from '../../../components/ui/Sheet';
import type { Patient } from '../../../types';
import { changeLines, entryTitle, historyTime, type ChangeLine } from './describeChange';
import { fetchPatientHistory, HISTORY_PAGE, type ChangeEntry } from './historyApi';

const SHOWN = 6;

const Line: React.FC<{ line: ChangeLine }> = ({ line: { label, from, to } }) => (
  <li className="break-words whitespace-pre-wrap">
    <span className="text-ink-muted">{label}{(from ?? to) !== undefined && ': '}</span>
    {from !== undefined && <del className={to === undefined ? 'no-underline text-ink' : 'text-ink-muted'}>{from}</del>}
    {from !== undefined && to !== undefined && <span aria-label="changed to"> → </span>}
    {to !== undefined && <ins className="no-underline font-semibold text-ink">{to}</ins>}
  </li>
);

const Entry: React.FC<{ entry: ChangeEntry }> = ({ entry }) => {
  const [all, setAll] = useState(false);
  const lines = changeLines(entry);
  return (
    <li className="border-b border-line px-4 py-3">
      <p className={`text-sm font-bold ${entry.action === 'DELETE' ? 'text-vital-critical-fg' : 'text-ink'}`}>{entryTitle(entry)}</p>
      <p className="text-xs text-ink-muted">{historyTime(entry.at)} · {entry.who}</p>
      <ul className="mt-1.5 space-y-1 text-sm">
        {(all ? lines : lines.slice(0, SHOWN)).map((line, i) => <Line key={i} line={line} />)}
      </ul>
      {lines.length === 0 && <p className="mt-1 text-sm text-ink-muted">No details to show.</p>}
      {!all && lines.length > SHOWN && (
        <button type="button" onClick={() => setAll(true)} className="min-h-11 text-sm font-semibold text-accent-fg">
          Show {lines.length - SHOWN} more
        </button>
      )}
    </li>
  );
};

const PatientHistory: React.FC<{ patient: Pick<Patient, 'ipNo' | 'name'>; onClose: () => void }> = ({ patient, onClose }) => {
  const [entries, setEntries] = useState<ChangeEntry[]>([]);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [more, setMore] = useState(false);

  const load = useCallback(async (before?: number) => {
    setState('loading');
    try {
      const page = await fetchPatientHistory(patient.ipNo, before);
      setEntries(prev => (before === undefined ? page : [...prev, ...page]));
      setMore(page.length === HISTORY_PAGE);
      setState('ready');
    } catch (err) {
      console.error('[History] load failed:', err);
      setState('failed');
    }
  }, [patient.ipNo]);
  useEffect(() => { void load(); }, [load]);

  const button = 'min-h-11 rounded-control border border-line px-4 text-sm font-semibold text-ink';
  return (
    <Sheet open onOpenChange={open => { if (!open) onClose(); }}>
      <SheetContent hideClose>
        <div className="flex items-start gap-3 border-b border-line px-4 py-3">
          <div className="min-w-0 flex-1">
            <SheetTitle className="text-lg font-bold text-ink">History</SheetTitle>
            <SheetDescription className="text-sm text-ink-muted">
              {patient.name}, IP {patient.ipNo}. Every change since the history was switched on, newest first.
            </SheetDescription>
          </div>
          <SheetClose aria-label="Close history" className="flex min-h-11 min-w-11 items-center justify-center rounded-full text-ink-muted hover:bg-surface-sunken">
            <X className="h-5 w-5" />
          </SheetClose>
        </div>
        <div className="flex-1 overflow-y-auto overscroll-contain pb-8">
          <ul>{entries.map(e => <Entry key={e.id} entry={e} />)}</ul>
          <div className="px-4 py-4 text-center text-sm text-ink-muted">
            {state === 'loading' && <p role="status"><Loader2 className="mr-2 inline h-4 w-4 animate-spin" aria-hidden="true" />Loading history…</p>}
            {state === 'failed' && (
              <div role="alert" className="space-y-3">
                <p>The history could not be loaded. Check your connection.</p>
                <button type="button" className={button} onClick={() => void load(entries.at(-1)?.id)}>Try again</button>
              </div>
            )}
            {state === 'ready' && entries.length === 0 && <p>No changes recorded yet.</p>}
            {state === 'ready' && more && (
              <button type="button" className={button} onClick={() => void load(entries.at(-1)?.id)}>Show older changes</button>
            )}
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
};

export default PatientHistory;
