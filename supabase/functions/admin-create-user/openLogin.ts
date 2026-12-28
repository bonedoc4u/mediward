// openLogin.ts — a login for someone being added to the team.
// No Deno or URL imports: the app's vitest suite runs this same file
// (__tests__/openLogin.test.ts).

/** 100 years, as in close_login_of_removed_staff (migration 20261228100000). */
export const BLOCKED = '876000h';

export interface NewLogin { email: string; password: string; name: string; hospitalId: string }
interface LoginAnswer { data: { user: { id: string } | null }; error: { message: string; code?: string } | null }

/** The parts of the service-role Supabase client used here. */
export interface LoginAdmin {
  auth: { admin: {
    createUser: (user: Record<string, unknown>) => Promise<LoginAnswer>;
    updateUserById: (id: string, change: Record<string, unknown>) => Promise<LoginAnswer>;
  } };
  rpc: (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
}

export interface OpenedLogin { userId: string | null; reopened: boolean; error?: string }

/**
 * Makes a login. If the email has one already, it is opened again with the new
 * password, but only for someone removed from this same hospital: anything else
 * would let one hospital's admin take over another person's login.
 */
export async function openLogin(admin: LoginAdmin, { email, password, name, hospitalId }: NewLogin): Promise<OpenedLogin> {
  const refused = (error: string): OpenedLogin => ({ userId: null, reopened: false, error });

  const { data, error } = await admin.auth.admin.createUser({
    email, password,
    email_confirm: true,          // user is immediately active — no email loop
    user_metadata: { name },
  });
  if (!error && data.user) return { userId: data.user.id, reopened: false };
  if (error?.code !== 'email_exists') return refused(error?.message ?? 'The login could not be made.');

  const { data: oldLogin, error: lookupErr } = await admin.rpc('removed_staff_login', { p_email: email, p_hospital_id: hospitalId });
  if (lookupErr) return refused('This email already has a login, and it could not be checked. Please try again.');
  if (typeof oldLogin !== 'string') return refused('This email already has a MediWard login that cannot be used here. Use another email address.');

  const { error: reopenErr } = await admin.auth.admin.updateUserById(oldLogin, {
    password, ban_duration: 'none', email_confirm: true, user_metadata: { name },
  });
  if (reopenErr) return refused(reopenErr.message);
  return { userId: oldLogin, reopened: true };
}
