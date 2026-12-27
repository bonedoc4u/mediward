/** Patients taken off every list with "Remove record", and the way back. */
import React, { useCallback, useEffect, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import ConfirmDialog from '../../../components/ConfirmDialog';
import { fetchRemovedPatients, restorePatient, type RemovedPatient } from '../../../services/patientService';
import { toast } from '../../../utils/toast';
import WriteArea from '../permissions/WriteArea';
import { historyTime } from './describeChange';

const RemovedPatients: React.FC<{ hospitalId: string }> = ({ hospitalId }) => {
  const [patients, setPatients] = useState<RemovedPatient[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [asking, setAsking] = useState<RemovedPatient | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    setFailed(false);
    try { setPatients(await fetchRemovedPatients(hospitalId)); }
    catch (err) { console.error('[RemovedPatients] load failed:', err); setFailed(true); }
  }, [hospitalId]);
  useEffect(() => { void load(); }, [load]);

  const restore = async (p: RemovedPatient) => {
    setAsking(null);
    setBusy(p.ipNo);
    try {
      await restorePatient(p.ipNo);
      setPatients(prev => prev?.filter(x => x.ipNo !== p.ipNo) ?? null);
      toast.success(`${p.name} restored. Reload the app to see them on the list.`);
    } catch (err) {
      console.error('[RemovedPatients] restore failed:', err);
      toast.error(`${p.name} was NOT restored. Check your connection and try again.`);
    } finally { setBusy(null); }
  };

  return (
    <div className="overflow-hidden rounded-xl border border-line bg-surface-card">
      <div className="flex items-center gap-2 border-b border-line bg-surface-sunken px-4 py-3">
        <RotateCcw className="h-4 w-4 text-accent-fg" aria-hidden="true" />
        <h2 className="font-bold text-ink">Removed Patients</h2>
      </div>
      <div className="space-y-3 p-4 text-sm text-ink">
        <p className="text-xs text-ink-muted">Records taken off every list with “Remove record”. Restoring one brings back everything in it.</p>
        {failed && (
          <div role="alert" className="flex items-center justify-between gap-3">
            <span>The removed patients could not be loaded.</span>
            <button type="button" onClick={() => void load()} className="min-h-11 rounded-control border border-line px-4 font-semibold">Try again</button>
          </div>
        )}
        {!failed && patients === null && <p role="status" className="text-ink-muted">Loading…</p>}
        {patients?.length === 0 && <p className="text-ink-muted">No removed patients.</p>}
        <WriteArea permission="patient:delete">
          <ul className="divide-y divide-line">
            {patients?.map(p => (
              <li key={p.ipNo} className="flex items-center gap-3 py-2">
                <div className="min-w-0 flex-1">
                  <p className="break-words font-semibold">{p.name}</p>
                  <p className="text-xs text-ink-muted">IP {p.ipNo} · {p.age}y · {p.ward}{p.bed && ` / Bed ${p.bed}`} · removed {historyTime(p.removedAt)}</p>
                </div>
                <button
                  type="button" disabled={busy !== null} onClick={() => setAsking(p)} aria-label={`Restore ${p.name}`}
                  className="min-h-11 shrink-0 rounded-control border border-line px-4 font-semibold disabled:opacity-50"
                >
                  {busy === p.ipNo ? 'Restoring…' : 'Restore'}
                </button>
              </li>
            ))}
          </ul>
        </WriteArea>
      </div>
      <ConfirmDialog
        isOpen={asking !== null}
        title="Restore patient record"
        message={asking ? `Put ${asking.name} (IP ${asking.ipNo}) back on the lists, in ${asking.ward}${asking.bed && ` / Bed ${asking.bed}`}? Check that the bed is still free.` : ''}
        confirmLabel="Restore"
        variant="warning"
        onConfirm={() => { if (asking) void restore(asking); }}
        onCancel={() => setAsking(null)}
      />
    </div>
  );
};

export default RemovedPatients;
