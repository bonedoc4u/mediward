/**
 * Adding someone to the team again. Their old login is only blocked, so its
 * email is taken; it may be opened again only for the hospital it came from.
 * Runs the same file the server runs.
 */
import { describe, it, expect, vi } from 'vitest';
import { openLogin, type LoginAdmin } from '../supabase/functions/admin-create-user/openLogin';

const WHO = { email: 'a@example.test', password: 'New-password-1', name: 'A', hospitalId: 'h1' };
const TAKEN = { data: { user: null }, error: { message: 'already registered', code: 'email_exists' } };

function server({ create = TAKEN as unknown, lookup = { data: null, error: null } as unknown, update = { data: { user: { id: 'old' } }, error: null } as unknown } = {}) {
  const createUser = vi.fn().mockResolvedValue(create);
  const updateUserById = vi.fn().mockResolvedValue(update);
  const rpc = vi.fn().mockResolvedValue(lookup);
  return { admin: { auth: { admin: { createUser, updateUserById } }, rpc } as unknown as LoginAdmin, updateUserById, rpc };
}

describe('openLogin', () => {
  it('makes a new login for a new email', async () => {
    const s = server({ create: { data: { user: { id: 'new' } }, error: null } });
    expect(await openLogin(s.admin, WHO)).toEqual({ userId: 'new', reopened: false });
    expect(s.rpc).not.toHaveBeenCalled();
  });

  it('opens the old login of someone removed from this hospital, with the new password', async () => {
    const s = server({ lookup: { data: 'old', error: null } });
    expect(await openLogin(s.admin, WHO)).toEqual({ userId: 'old', reopened: true });
    expect(s.rpc).toHaveBeenCalledWith('removed_staff_login', { p_email: WHO.email, p_hospital_id: 'h1' });
    expect(s.updateUserById).toHaveBeenCalledWith('old', expect.objectContaining({ password: WHO.password, ban_duration: 'none' }));
  });

  it.each([
    ['the login is not from this hospital', { lookup: { data: null, error: null } }],
    ['the lookup failed', { lookup: { data: null, error: { message: 'x' } } }],
    ['the email was refused for another reason', { create: { data: { user: null }, error: { message: 'weak', code: 'weak_password' } }, lookup: { data: 'old', error: null } }],
  ])('touches no login when %s', async (_why, answers) => {
    const s = server(answers);
    const result = await openLogin(s.admin, WHO);
    expect(result.userId).toBeNull();
    expect(result.error).toBeTruthy();
    expect(s.updateUserById).not.toHaveBeenCalled();
  });
});
