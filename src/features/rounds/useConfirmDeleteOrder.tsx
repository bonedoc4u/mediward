import React, { useCallback, useState } from 'react';
import ConfirmDialog from '../../../components/ConfirmDialog';
import type { ToDoItem } from '../../../types';

/** Asks before an order is deleted. Render `dialog`; call `ask` instead of deleting. */
export function useConfirmDeleteOrder(onDelete: (id: string) => void) {
  const [order, setOrder] = useState<ToDoItem | null>(null);
  const cancel = useCallback(() => setOrder(null), []);
  const dialog = (
    <ConfirmDialog
      isOpen={order !== null}
      title="Delete this order?"
      message={order ? `“${order.task}” will be taken off the list. If it was done, tick it instead.` : ''}
      confirmLabel="Delete order"
      onConfirm={() => { if (order) onDelete(order.id); setOrder(null); }}
      onCancel={cancel}
    />
  );
  return { ask: setOrder, dialog };
}
