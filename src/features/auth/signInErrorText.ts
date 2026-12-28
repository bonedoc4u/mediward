import type { AuthError } from '@supabase/supabase-js';
import type { AccessStop } from './staffStatus';

/** Why a sign-in failed, in words for the login screen. */
export function signInErrorText(error: Pick<AuthError, 'code' | 'message'> | null): string {
  if (error?.code === 'user_banned') return 'This login has been closed. Ask your admin to add you to the team again.';
  return error?.message ?? 'Invalid email or password.';
}

/** The password was right, but the login has no access. */
export function noAccessText(why: AccessStop | null): string {
  if (why === 'suspended') return 'Your hospital’s access to MediWard is paused. Please contact your hospital admin.';
  if (why === 'removed') return 'This login is not on a hospital’s team. Ask your admin to add you.';
  return 'User role not configured. Contact admin.';
}
