import type { AuthError } from '@supabase/supabase-js';

/** Why a sign-in failed, in words for the login screen. */
export function signInErrorText(error: Pick<AuthError, 'code' | 'message'> | null): string {
  if (error?.code === 'user_banned') return 'This login has been closed. Ask your admin to add you to the team again.';
  return error?.message ?? 'Invalid email or password.';
}
