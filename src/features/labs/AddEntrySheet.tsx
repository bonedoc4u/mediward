/** The "Add entry" sheet of Lab Trends. Mount it when opened: every opening starts blank, at the current time. */
import React, { useState } from 'react';
import type { LabTypeConfig } from '../../../types';
import { todayYmd } from '../../../utils/dates';
import { checkLabEntry, nowHm } from './labEntry';

export interface LabEntry { id: string; date: string; sampleTime?: string; value: number }

const LABEL = 'text-[10px] font-medium tracking-widest uppercase text-ink-muted';
const FIELD = 'w-full min-h-[44px] bg-surface-card border border-line rounded-xl px-4 py-2.5 text-sm font-semibold text-ink focus:outline-none focus:ring-2 focus:ring-accent/20 focus:border-accent';

const AddEntrySheet: React.FC<{
  param: LabTypeConfig;
  onClose: () => void;
  onSave: (paramId: string, entry: LabEntry) => void;
}> = ({ param, onClose, onSave }) => {
  const [value, setValue] = useState('');
  const [date, setDate]   = useState(todayYmd);
  const [time, setTime]   = useState(nowHm);

  const check  = checkLabEntry({ value, date, time });
  const isHigh = check.ok && param.alertHigh !== null && check.value > param.alertHigh;

  // "Now" is only a fair guess for today's sample. For an earlier day the box
  // starts empty: the time is then left out rather than made up.
  const changeDate = (next: string) => {
    if ((next === todayYmd()) !== (date === todayYmd())) setTime(next === todayYmd() ? nowHm() : '');
    setDate(next);
  };

  const handleSave = () => {
    if (!check.ok) return;
    onSave(param.id, { id: crypto.randomUUID(), date: check.date, sampleTime: check.sampleTime, value: check.value });
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center">
      <div className="absolute inset-0 bg-black/50" onClick={onClose} />
      <div className="relative w-full max-w-lg bg-surface-card rounded-t-2xl shadow-2xl
                      animate-in slide-in-from-bottom duration-300 max-h-[90vh] overflow-y-auto">
        <div className="flex justify-center pt-3 pb-1">
          <div className="w-10 h-1 bg-surface-sunken rounded-full" />
        </div>
        <div className="p-5 space-y-4 pb-8">
          <h3 className="text-base font-semibold text-ink">Add {param.name} entry</h3>

          <div className="space-y-1">
            <label htmlFor="lab-value" className={LABEL}>Value ({param.unit})</label>
            <div className={`flex items-center bg-surface-card border rounded-xl overflow-hidden focus-within:ring-2 focus-within:ring-accent/20 transition-all ${
              isHigh ? 'border-vital-critical-border focus-within:border-vital-critical' : 'border-line focus-within:border-accent'
            }`}>
              <input
                id="lab-value"
                type="number"
                inputMode="decimal"
                step="any"
                value={value}
                onChange={e => setValue(e.target.value)}
                placeholder="0.0"
                autoFocus
                className="flex-1 min-w-0 px-4 py-3 text-2xl font-bold font-mono outline-none bg-transparent text-ink"
              />
              <span className="px-4 text-sm text-ink-faint font-medium">{param.unit}</span>
            </div>
            <p className={`text-[10px] font-medium ${isHigh ? 'text-vital-critical-fg' : 'text-ink-faint'}`}>
              {isHigh ? `↑ Above alert threshold (>${param.alertHigh})`
                : param.alertHigh !== null ? `Alert threshold: >${param.alertHigh} ${param.unit}` : ''}
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1 min-w-0">
              <label htmlFor="lab-date" className={LABEL}>Date of test</label>
              <input id="lab-date" type="date" value={date} max={todayYmd()} onChange={e => changeDate(e.target.value)} className={FIELD} />
            </div>
            <div className="space-y-1 min-w-0">
              <label htmlFor="lab-time" className={LABEL}>Sample time</label>
              <input id="lab-time" type="time" value={time} onChange={e => setTime(e.target.value)} className={FIELD} />
            </div>
          </div>
          {!time && <p className="text-xs text-ink-muted">No sample time. You can leave it empty if you don&apos;t know it.</p>}
          {!check.ok && value !== '' && <p role="alert" className="text-xs font-medium text-vital-critical-fg">{check.message}</p>}

          <button
            onClick={handleSave}
            disabled={!check.ok}
            className="w-full min-h-[44px] py-3 bg-accent hover:bg-accent-pressed disabled:opacity-40
                       text-white font-semibold rounded-xl transition-colors"
          >
            Save entry
          </button>
        </div>
      </div>
    </div>
  );
};

export default AddEntrySheet;
