/** View only while another hospital's workspace is open (audit F1). */
import { describe, it, expect } from 'vitest';
import { asViewer, can, canChangePatient, deniedMessage, ROLE_PERMISSIONS } from '../utils/permissions';
import type { AuthUser } from '../types';

const superadmin: AuthUser = { id: 'u', email: 'x@test', name: 'X', role: 'superadmin', hospitalId: 'h-a', sessionExpiry: 1 };

describe('asViewer', () => {
  it('leaves the user as they are in their own hospital', () => {
    expect(asViewer(superadmin, null)).toBe(superadmin);
    expect(asViewer(superadmin, 'h-a')).toBe(superadmin);
    expect(asViewer(null, 'h-b')).toBeNull();
  });

  it('allows no change to patients or OT lists in another hospital', () => {
    const viewer = asViewer(superadmin, 'h-b');
    const allowed = ROLE_PERMISSIONS.superadmin.filter(p => can(viewer, p));
    expect(allowed).toEqual(['team:manage']);
    expect(canChangePatient(viewer, { columns: ['todos'], statusBefore: 'Fit', statusAfter: 'Fit' })).toBe(false);
    expect(canChangePatient(viewer, null)).toBe(false);
    expect(deniedMessage(viewer)).toMatch(/viewing another hospital/);
    expect(deniedMessage(superadmin)).toBe('Your role cannot change this.');
  });
});
