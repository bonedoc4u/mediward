import { it, expect, vi } from 'vitest';
import { toast } from '../../utils/toast';

it('a screen that opens just after a message still shows it', () => {
  toast.warning('Signed out');
  const screen = vi.fn();
  toast.subscribe(screen);
  expect(screen).toHaveBeenCalledWith([expect.objectContaining({ message: 'Signed out' })]);
});
