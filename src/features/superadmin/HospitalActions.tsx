/** The buttons that open or stop a hospital's access. Stopping always asks first (audit SEC-110). */
import { useState } from 'react';
import { CheckCircle, PauseCircle, PlayCircle, XCircle } from 'lucide-react';
import ConfirmDialog from '../../../components/ConfirmDialog';
import type { HospitalRow, HospitalStatus } from '../../../services/superAdminService';

interface Props {
  hospital: Pick<HospitalRow, 'id' | 'name' | 'status'>;
  /** The superadmin works here: stopping it would shut out their own team. */
  isOwn: boolean;
  onSetStatus: (status: HospitalStatus, done: string) => void;
}

const BUTTON = 'flex items-center gap-1 px-3 min-h-11 text-xs font-bold rounded-lg transition-colors';
const GREEN = `${BUTTON} bg-green-100 hover:bg-green-200 text-green-700`;

export function HospitalActions({ hospital: { name, status }, isOwn, onSetStatus }: Props) {
  const [asking, setAsking] = useState<'suspended' | 'rejected' | null>(null);
  const activate = (done: string) => onSetStatus('active', `"${name}" ${done}`);

  return (
    <>
      {status === 'pending' && (
        <>
          <button onClick={() => activate('approved')} className={GREEN}>
            <CheckCircle className="w-3.5 h-3.5" /> Approve
          </button>
          <button onClick={() => setAsking('rejected')} className={`${BUTTON} bg-red-100 hover:bg-red-200 text-red-700`}>
            <XCircle className="w-3.5 h-3.5" /> Reject
          </button>
        </>
      )}
      {(status === 'suspended' || status === 'rejected') && (
        <button onClick={() => activate('reactivated')} className={GREEN}>
          <PlayCircle className="w-3.5 h-3.5" /> Reactivate
        </button>
      )}
      {status === 'active' && (isOwn
        ? <span className="px-3 text-xs text-slate-500">Your hospital</span>
        : (
          <button onClick={() => setAsking('suspended')} className={`${BUTTON} bg-slate-100 hover:bg-slate-200 text-slate-600`}>
            <PauseCircle className="w-3.5 h-3.5" /> Suspend
          </button>
        ))}
      <ConfirmDialog
        isOpen={asking !== null}
        title={asking === 'rejected' ? `Reject ${name}?` : `Suspend ${name}?`}
        message={asking === 'rejected'
          ? 'Its staff will have no access. Nothing is deleted, and you can reactivate it later.'
          : 'All its staff lose access to patient records at once, even in the middle of a shift, and are signed out. Nothing is deleted, and you can reactivate it at any time.'}
        confirmLabel={asking === 'rejected' ? 'Reject' : 'Suspend'}
        onCancel={() => setAsking(null)}
        onConfirm={() => {
          if (asking) onSetStatus(asking, `"${name}" ${asking}`);
          setAsking(null);
        }}
      />
    </>
  );
}
