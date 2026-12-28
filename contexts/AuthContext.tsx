/**
 * AuthContext.tsx
 * Handles authentication, session management, and user seeding.
 * Isolated from patient/UI state so auth changes don't trigger
 * patient-list or navigation re-renders.
 */

import React, { createContext, useContext, useState, useEffect, useCallback, useMemo } from 'react';
import { AuthUser } from '../types';
import { loadFromStorage, saveToStorage, removeFromStorage } from '../services/persistence';
import { logAuditEvent } from '../services/auditLog';
import { findUserByEmail } from '../services/userService';
import { supabase } from '../lib/supabase';
import { isAuthRetryableFetchError } from '@supabase/supabase-js';
import { toast } from '../utils/toast';
import { asViewer } from '../utils/permissions';
import { clearDisclaimerAccepted } from '../components/ClinicalDisclaimer';
// Cached patient lists are removed together with the fingerprint credential:
// both are things that must not outlive a session on this phone. The one
// place they are deliberately KEPT is the soft inactivity logout with a
// fingerprint credential stored (the list is what makes fingerprint sign-in
// useful on ward Wi-Fi); that state is bounded by the credential's own expiry.
import { clearAllPatientCaches } from '../services/patientCache';
import { isSessionValid } from '../utils/sessionValidity';
import { forgetChangesOf } from '../services/syncQueue';
import { useAccessCheck } from '../src/features/auth/useAccessCheck';
import { askAccessStop, type AccessStop } from '../src/features/auth/staffStatus';
import { noAccessText, signInErrorText } from '../src/features/auth/signInErrorText';
import {
  clearBiometricCredential,
  isBiometricAvailable,
  promptBiometric,
  storeBiometricCredential,
  loadBiometricCredential,
  isBiometricCredentialValid,
} from '../services/biometricAuthService';

const SESSION_DURATION   = 8 * 60 * 60 * 1000;  // 8 hours absolute limit
const WARN_BEFORE_EXPIRY = 5 * 60 * 1000;        // warn 5 min before absolute expiry
// Require re-auth if the screen/tab was hidden for longer than this.
// 10 minutes: long enough for normal app-switching (calls, messages, checking another app)
// but short enough to protect PHI if the device is left unattended on a ward.
const LOCK_REAUTH_AFTER_MS = 10 * 60 * 1000; // 10 minutes

// Clinical roles need long inactivity windows — a ward round on a 30-bed unit
// takes 90–120 min, and an OT case can run 3–4 hours. The old 30-min timeout
// caused silent logouts mid-round. Admin roles keep a tighter window because
// they typically work at a desk rather than carrying a tablet on rounds.
function getInactivityLimits(role: AuthUser['role'] | undefined): { limit: number; warn: number } {
  switch (role) {
    case 'attending':
    case 'resident':
      return { limit: 4 * 60 * 60 * 1000, warn: (4 * 60 - 5) * 60 * 1000 };  // 4 h / warn at 3h55m
    case 'house_surgeon':
      return { limit: 2 * 60 * 60 * 1000, warn: (2 * 60 - 5) * 60 * 1000 };  // 2 h / warn at 1h55m
    default:
      return { limit: 60 * 60 * 1000,     warn: 55 * 60 * 1000 };              // 1 h / warn at 55m
  }
}

// ─── Context Shape ───
interface AuthContextType {
  user: AuthUser | null;
  login: (email: string, password: string) => Promise<{ success: boolean; error?: string }>;
  /** Verify the current user's password without extending the session (used by lock screen). */
  verifyPassword: (password: string) => Promise<{ success: boolean; error?: string }>;
  logout: () => void;
  isAuthenticated: boolean;
  /** True when the user arrived via a password-reset email link. App should show ResetPasswordPage. */
  isRecoveryMode: boolean;
  /** True when the screen was locked/hidden and the user must re-authenticate. */
  isLocked: boolean;
  /** Dismiss the lock screen (called after successful re-auth). */
  unlock: () => void;
  /** Fingerprint unlock for an already-valid, backgrounded session — no server call. Returns whether it succeeded. */
  unlockWithBiometric: () => Promise<boolean>;
  /** Fingerprint sign-in after a real logout/expiry, using a stored, boundary-limited credential. */
  loginWithBiometric: () => Promise<{ success: boolean; error?: string }>;
  /** True right after a successful password login on a device that supports biometrics and has none enrolled yet. */
  offerBiometricEnrollment: boolean;
  /** Store the pending login's credential for future fingerprint sign-in. */
  enrollBiometric: () => Promise<void>;
  /** Decline the one-time enrollment offer without storing anything. */
  dismissBiometricOffer: () => void;
  /** Superadmin: ID of the hospital workspace currently being viewed (null = own hospital). */
  viewingHospitalId: string | null;
  /** Superadmin: display name of the hospital being viewed. */
  viewingHospitalName: string | null;
  /** Set the hospital workspace the superadmin is viewing. Pass null to exit. */
  setViewingHospital: (id: string | null, name?: string) => void;
  /** Department chosen by superadmin after login. Null = picker not yet shown. */
  selectedDepartment: string | null;
  /** Unit chosen by admin after login. 'all' = no filter. Null = picker not yet shown. */
  selectedUnit: string | null;
  setSelectedDepartment: (dept: string) => void;
  setSelectedUnit: (unit: string) => void;
  /** Reset workspace selection so the picker shows again on next render. */
  clearWorkspaceSelection: () => void;
}

const AuthContext = createContext<AuthContextType | null>(null);

export function useAuth(): AuthContextType {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}

// ─── Provider ───
export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [viewingHospitalId, setViewingHospitalId] = useState<string | null>(null);
  const [viewingHospitalName, setViewingHospitalName] = useState<string | null>(null);
  const [isLocked, setIsLocked] = useState(false);
  const hiddenAtRef = React.useRef<number | null>(null);

  const [offerBiometricEnrollment, setOfferBiometricEnrollment] = useState(false);
  // Holds the just-issued refresh token + this login's sessionExpiry between
  // the moment login() succeeds and the moment the user responds to the
  // "enable fingerprint?" prompt (enrollBiometric() consumes this). Not
  // React state — nothing needs to re-render when this changes.
  const pendingBiometricEnrollmentRef = React.useRef<{ refreshToken: string; expiresAt: number; userId: string } | null>(null);

  // Workspace selection: persisted across page reloads but cleared on logout.
  const [selectedDepartment, setSelectedDepartmentState] = useState<string | null>(
    () => localStorage.getItem('mw_dept'),
  );
  const [selectedUnit, setSelectedUnitState] = useState<string | null>(
    () => localStorage.getItem('mw_unit'),
  );

  const setSelectedDepartment = useCallback((dept: string) => {
    setSelectedDepartmentState(dept);
    localStorage.setItem('mw_dept', dept);
  }, []);

  const setSelectedUnit = useCallback((unit: string) => {
    setSelectedUnitState(unit);
    localStorage.setItem('mw_unit', unit);
  }, []);

  const clearWorkspaceSelection = useCallback(() => {
    setSelectedDepartmentState(null);
    setSelectedUnitState(null);
    localStorage.removeItem('mw_dept');
    localStorage.removeItem('mw_unit');
  }, []);

  // Detect password-reset links at initialisation time.
  // Supabase fires PASSWORD_RECOVERY on onAuthStateChange, but that listener
  // is registered asynchronously after React mounts — the event can fire
  // before the listener is ready and gets silently dropped.
  // Parsing the URL hash synchronously here catches it reliably.
  const [isRecoveryMode, setIsRecoveryMode] = useState<boolean>(() => {
    const hash = window.location.hash;         // e.g. #access_token=xxx&type=recovery
    const search = window.location.search;     // PKCE flow: ?code=xxx (Supabase sets type param too)
    const combined = hash + search;
    return combined.includes('type=recovery');
  });

  const setViewingHospital = useCallback((id: string | null, name?: string) => {
    setViewingHospitalId(id);
    setViewingHospitalName(id ? (name ?? null) : null);
  }, []);

  const [user, setUser] = useState<AuthUser | null>(() => {
    const saved = loadFromStorage<AuthUser>('session');
    if (isSessionValid(saved, Date.now())) return saved;
    if (saved) {
      // A session was found but had already expired by the time the app
      // reopened — clean up fully, not just the local copy, so a
      // lingering Supabase session (persistSession/autoRefreshToken are
      // both on by default, see lib/supabase.ts) can't silently keep
      // itself alive past this app's own 8-hour cutoff. Fire-and-forget,
      // matching every other teardown path in this file (the timer-based
      // expiry, inactivity logout, and explicit logout all do the same).
      //
      // Skipped specifically when the boot URL is a password-recovery
      // link: Supabase's client saves the recovery session before firing
      // PASSWORD_RECOVERY, and signOut() here would run after that save,
      // revoking the just-established recovery session and breaking the
      // reset flow for exactly the "had a stale expired session sitting
      // around" case this cleanup targets. isRecoveryMode is computed
      // synchronously above (its own useState initializer runs first),
      // so it's safe to read directly here.
      if (!isRecoveryMode) {
        supabase.auth.signOut().catch(() => {});
        clearBiometricCredential().catch(() => {});
        clearAllPatientCaches();
      }
    }
    removeFromStorage('session');
    return null;
  });

  // ─── Orphaned-credential deadline enforcement ────────────────────────────
  // When the Inactivity Timeout effect below preserves a stored biometric
  // credential instead of calling signOut(), the underlying Supabase session
  // keeps running after `user` becomes null — and the "Session Expiry Timers"
  // effect is keyed on [user], so it tears its own timers down the instant
  // `user` is cleared and can never fire the real signOut() that soft logout
  // was supposed to be bounded by. This ref-held timer is the actual bound:
  // it schedules a full teardown for no later than the preserved credential's
  // own expiresAt (== the original session's absolute deadline), independent
  // of whatever `user` does in the meantime.
  const orphanedCredentialTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  const armOrphanedCredentialDeadline = useCallback((expiresAt: number) => {
    if (orphanedCredentialTimerRef.current) clearTimeout(orphanedCredentialTimerRef.current);
    const msRemaining = expiresAt - Date.now();
    const sweep = () => {
      supabase.auth.signOut().catch(() => {});
      clearBiometricCredential().catch(() => {});
      clearAllPatientCaches();
      orphanedCredentialTimerRef.current = null;
    };
    if (msRemaining <= 0) {
      sweep();
    } else {
      orphanedCredentialTimerRef.current = setTimeout(sweep, msRemaining);
    }
  }, []);

  const disarmOrphanedCredentialDeadline = useCallback(() => {
    if (orphanedCredentialTimerRef.current) {
      clearTimeout(orphanedCredentialTimerRef.current);
      orphanedCredentialTimerRef.current = null;
    }
  }, []);

  // Boot-time sweep: covers the case where the app was closed during the
  // "soft logged out, credential preserved" window and reopened either
  // before the deadline (re-arms the same timer so the bound survives the
  // reload) or after it (sweeps immediately). Skipped during a
  // password-recovery flow for the same reason the boot-time signOut above
  // is — sweeping would revoke the just-established recovery session.
  useEffect(() => {
    if (user) return;        // a live local session means this doesn't apply
    if (isRecoveryMode) return;
    loadBiometricCredential().then(credential => {
      if (credential) armOrphanedCredentialDeadline(credential.expiresAt);
    }).catch(() => {});
    // Mount-only — specifically the "app just (re)opened with no local
    // session" check. If a real session already exists at boot (the common
    // case), the early return above means this effect registers no cleanup
    // at all for this instance — fine, since nothing gets armed on that
    // path either. The cleanup below only runs if AuthProvider itself
    // unmounts (a full page reload/close) after this effect did arm
    // something; the browser destroys all JS timers at that point anyway,
    // so this is a defensive no-op, not something load-bearing.
    return disarmOrphanedCredentialDeadline;

  }, []);

  // ─── Profile refresh on every app open ───────────────────────────────────
  // localStorage session can be stale: unit/role/name may have changed while
  // the user was offline or logged out. Re-fetch from app_users on every mount
  // so a newly-assigned unit is always current without requiring a re-login.
  // Runs silently in the background — the cached session is shown immediately
  // while this resolves, then patched if anything differs.
  useEffect(() => {
    if (!user?.email) return;
    findUserByEmail(user.email).then(fresh => {
      if (!fresh) return;
      const changed =
        fresh.unit       !== user.unit       ||
        fresh.role       !== user.role       ||
        fresh.name       !== user.name       ||
        fresh.ward       !== user.ward       ||
        fresh.hospitalId !== user.hospitalId; // patch stale sessions that predate hospitalId field
      if (!changed) return;
      const updated: AuthUser = {
        ...user,
        unit:       fresh.unit,
        role:       fresh.role,
        name:       fresh.name,
        ward:       fresh.ward,
        hospitalId: fresh.hospitalId,
      };
      setUser(updated);
      saveToStorage('session', updated);
    }).catch(() => {}); // silently ignore offline / RLS errors
   
  }, []); // intentionally run only on mount (app open)

  // ─── JWT role verification — prevents localStorage role tampering ───
  // The role in localStorage can be modified by a browser extension or XSS.
  // On mount, re-derive the role from app_metadata that the DB trigger embeds
  // into the JWT (sync_role_to_jwt trigger). If they differ, the JWT wins.
  useEffect(() => {
    if (!user) return;
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (!session) return;
      const jwtRole = session.user.app_metadata?.role as AuthUser['role'] | undefined;
      if (jwtRole && jwtRole !== user.role) {
        console.warn('[Auth] Role mismatch: localStorage=%s, JWT=%s — using JWT', user.role, jwtRole);
        const corrected = { ...user, role: jwtRole };
        setUser(corrected);
        saveToStorage('session', corrected);
      }
    });
  // Only run on login (user.id change), not on every render
   
  }, [user?.id]);

  // ─── Session Expiry Timers ───
  useEffect(() => {
    if (!user) return;

    const msUntilExpiry = user.sessionExpiry - Date.now();
    if (msUntilExpiry <= 0) {
      // Same narrow race the initializer above now also covers (session
      // was valid at initializer-time by a few ms, expired by the time
      // this effect actually runs) — same fix, for the same reason,
      // including the isRecoveryMode guard (see the initializer's comment).
      if (!isRecoveryMode) {
        supabase.auth.signOut().catch(() => {});
        clearBiometricCredential().catch(() => {});
        clearAllPatientCaches();
      }
      setUser(null);
      removeFromStorage('session');
      return;
    }

    const timers: ReturnType<typeof setTimeout>[] = [];
    const warnIn = msUntilExpiry - WARN_BEFORE_EXPIRY;
    if (warnIn > 0) {
      timers.push(setTimeout(() => {
        toast.warning('⚠️ Session expires in 5 minutes. Save your work.');
      }, warnIn));
    }
    timers.push(setTimeout(() => {
      toast.warning('Session expired. Please log in again.');
      // This IS the absolute deadline, and it does the full teardown itself
      // — no orphan sweep needs to remain armed behind it.
      disarmOrphanedCredentialDeadline();
      supabase.auth.signOut().catch(() => {});
      clearBiometricCredential().catch(() => {});
      clearAllPatientCaches();
      pendingBiometricEnrollmentRef.current = null;
      setOfferBiometricEnrollment(false);
      setUser(null);
      removeFromStorage('session');
      window.location.hash = '#/dashboard';
    }, msUntilExpiry));

    return () => timers.forEach(clearTimeout);
  }, [user]);

  // ─── Inactivity Timeout (role-based → auto-logout) ───
  useEffect(() => {
    if (!user) return;

    const { limit, warn } = getInactivityLimits(user.role);
    let warnTimer: ReturnType<typeof setTimeout>;
    let logoutTimer: ReturnType<typeof setTimeout>;

    const limitMinutes = Math.round(limit / 60_000);
    const warnMinutes  = Math.round(warn  / 60_000);

    const reset = () => {
      clearTimeout(warnTimer);
      clearTimeout(logoutTimer);
      warnTimer = setTimeout(() => {
        toast.warning(`⚠️ No activity for ${warnMinutes} minutes. You will be logged out in 5 minutes.`);
      }, warn);
      logoutTimer = setTimeout(() => {
        toast.warning(`Logged out after ${limitMinutes} minutes of inactivity.`);
        // Local teardown happens unconditionally: no protected UI renders
        // and no app-level data fetching happens once `user` is null.
        pendingBiometricEnrollmentRef.current = null;
        setOfferBiometricEnrollment(false);
        setUser(null);
        removeFromStorage('session');
        clearDisclaimerAccepted();
        window.location.hash = '#/dashboard';

        // Whether we ALSO sign out of Supabase depends on there being a
        // stored biometric credential worth preserving.
        //
        // ANY scope of signOut() — including { scope: 'local' } — destroys
        // the current session's refresh token server-side (`local` only
        // limits which OTHER sessions are affected; no scope preserves this
        // one). A credential's expiresAt is copied from this same session's
        // sessionExpiry, so signing out here would kill the credential and
        // the token behind it together — in exactly the case cold-start
        // fingerprint re-login exists for. So when a credential exists this
        // is a deliberately SOFT logout, and the deadline armed below is
        // what bounds it: a real, full teardown fires no later than that
        // credential's own expiresAt. (It has to be armed here rather than
        // relying on the "Session Expiry Timers" effect, which is keyed on
        // [user] and therefore cancels itself the moment setUser(null) above
        // takes effect.)
        //
        // With no credential stored there is nothing to preserve and no
        // future benefit, so this does the same full teardown every other
        // path in this file does. Same on a storage read failure — fail safe.
        loadBiometricCredential().then(credential => {
          if (credential) {
            armOrphanedCredentialDeadline(credential.expiresAt);
          } else {
            supabase.auth.signOut().catch(() => {});
            clearBiometricCredential().catch(() => {});
            clearAllPatientCaches();
          }
        }).catch(() => {
          supabase.auth.signOut().catch(() => {});
          clearBiometricCredential().catch(() => {});
          clearAllPatientCaches();
        });
      }, limit);
    };

    const EVENTS = ['mousedown', 'mousemove', 'keydown', 'touchstart', 'scroll', 'click'] as const;
    EVENTS.forEach(e => window.addEventListener(e, reset, { passive: true }));
    reset(); // start timer immediately

    return () => {
      clearTimeout(warnTimer);
      clearTimeout(logoutTimer);
      EVENTS.forEach(e => window.removeEventListener(e, reset));
    };
  }, [user]);

  // ─── Screen-lock detection: re-auth required after hidden > 10 min ─────
  // Protects PHI on shared ward tablets/phones left unattended.
  // Only locks after LOCK_REAUTH_AFTER_MS of continuous background time,
  // so normal app-switching (calls, messages, notifications) doesn't interrupt work.
  useEffect(() => {
    if (!user) return;

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        hiddenAtRef.current = Date.now();
      } else if (document.visibilityState === 'visible') {
        // Refresh Supabase JWT on app-focus so RLS stays valid during long sessions.
        // JWT expires in 1h but our app session is 8h — without this, DB writes
        // silently fail with auth errors after the first hour of inactivity.
        supabase.auth.getSession().catch(() => {});

        const hiddenAt = hiddenAtRef.current;
        hiddenAtRef.current = null;
        if (hiddenAt !== null && Date.now() - hiddenAt > LOCK_REAUTH_AFTER_MS) {
          setIsLocked(true);
        }
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, [user]);

  const unlock = useCallback(() => setIsLocked(false), []);

  // Lock-screen unlock via fingerprint — the session is already valid while
  // locked, so unlike loginWithBiometric this never touches Supabase at
  // all, exactly mirroring how the existing password-based verifyPassword
  // path is really just a local "prove you're still you" gate.
  const unlockWithBiometric = useCallback(async (): Promise<boolean> => {
    if (!(await isBiometricAvailable())) return false;
    const ok = await promptBiometric('Unlock MediWard');
    if (ok) unlock();
    return ok;
  }, [unlock]);

  const enrollBiometric = useCallback(async () => {
    const pending = pendingBiometricEnrollmentRef.current;
    if (pending) {
      await storeBiometricCredential(pending.refreshToken, pending.expiresAt, pending.userId);
      pendingBiometricEnrollmentRef.current = null;
    }
    setOfferBiometricEnrollment(false);
  }, []);

  const dismissBiometricOffer = useCallback(() => {
    pendingBiometricEnrollmentRef.current = null;
    setOfferBiometricEnrollment(false);
  }, []);

  // ─── Live session sync — watch the logged-in user's app_users row ───
  // When an admin changes unit/role in TeamManagement, Supabase fires a realtime
  // UPDATE on app_users. We pick it up here and update the session immediately
  // so the user sees the correct ward filter without having to log out.
  useEffect(() => {
    if (!user?.id) return;
    const ch = supabase
      .channel(`session_user_${user.id}`)
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'app_users', filter: `id=eq.${user.id}` },
        (payload) => {
          const row = payload.new as { unit?: string | null; role?: string; name?: string };
          setUser(prev => {
            if (!prev) return prev;
            const updated: AuthUser = {
              ...prev,
              unit:  row.unit  ?? undefined,
              role:  (row.role as AuthUser['role']) ?? prev.role,
              name:  row.name ?? prev.name,
            };
            saveToStorage('session', updated);
            return updated;
          });
        },
      )
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [user?.id]);

  // ─── Supabase auth state listener (catches server-side token expiry / revocation) ───
  useEffect(() => {
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY') {
        // User clicked the password reset link in their email.
        // Surface the reset form instead of the login page.
        setIsRecoveryMode(true);
      } else if (event === 'TOKEN_REFRESHED' && session?.refresh_token) {
        // Supabase rotates the refresh token on every use, including its
        // own background autoRefreshToken cycle (roughly hourly, since the
        // JWT itself only lives 1h) — the token captured at enrollment time
        // goes stale long before the stored credential's expiresAt (which
        // can be up to 8h out). Keep the STORED token current as it
        // rotates so a later biometric login always presents a live one.
        // expiresAt is deliberately left untouched — the safety-critical
        // session-boundary anchor must never move, only the token value.
        //
        // Gated on the refreshing session belonging to the SAME user who
        // enrolled — without this, a credential left behind by a user
        // whose session was externally signed out (not via this app's own
        // logout, e.g. an admin force-logout) could silently get re-pointed
        // at whichever different account logs in next on the same device.
        loadBiometricCredential().then(existing => {
          if (existing && session.user.id === existing.userId) {
            storeBiometricCredential(session.refresh_token, existing.expiresAt, existing.userId).catch(() => {});
          }
        }).catch(() => {});
      } else if (event === 'SIGNED_OUT') {
        setIsRecoveryMode(false);
        // Reset any unanswered enrollment offer and clear the stored
        // credential — safe unconditionally here because, after the
        // inactivity-timeout fix above, this event now only fires when the
        // refresh token has genuinely already been destroyed (this file's
        // own global signOut() calls at boot/8h-expiry/explicit logout, or
        // a real external revocation). Closes a gap where an externally
        // triggered SIGNED_OUT (e.g. an admin force-logout, which doesn't
        // go through any of this file's own call sites) left a dangling
        // enrollment offer for a subsequently-logged-in different user.
        pendingBiometricEnrollmentRef.current = null;
        setOfferBiometricEnrollment(false);
        clearBiometricCredential().catch(() => {});
        clearAllPatientCaches();
        // If Supabase revokes the session externally (e.g. admin force-logout, token expiry),
        // clear our local session too so the user is redirected to login.
        setUser(prev => {
          if (prev) {
            removeFromStorage('session');
            toast.warning('Your session has expired. Please log in again.');
            window.location.hash = '#/dashboard';
          }
          return null;
        });
      }
    });
    return () => subscription.unsubscribe();
  }, []);

  /** The password was right, but there is no profile to show: say why, and leave no login behind. */
  const refuseSignIn = useCallback(async (): Promise<{ success: false; error: string }> => {
    const why = await askAccessStop();
    if (why) await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
    return { success: false, error: noAccessText(why) };
  }, []);

  // ─── Login ───
  const login = useCallback(async (
    email: string,
    password: string,
  ): Promise<{ success: boolean; error?: string }> => {

    // Step 1: Try Supabase Auth (must complete first — sets the JWT so RLS-gated
    // tables like app_users become readable in the next call)
    const { data: authData, error: authError } = await supabase.auth.signInWithPassword({ email, password });

    if (!authError && authData.user) {
      const found = await findUserByEmail(email);
      if (!found) return refuseSignIn();

      const session: AuthUser = {
        id:            authData.user.id,
        email:         found.email,
        name:          found.name,
        role:          found.role,
        ward:          found.ward,
        unit:          found.unit,
        hospitalId:    found.hospitalId,
        sessionExpiry: Date.now() + SESSION_DURATION,
      };
      // A real session exists again, so the [user]-keyed timers take over —
      // drop any orphaned-credential deadline left armed by a previous soft
      // logout, or it could later sign out this fresh session.
      disarmOrphanedCredentialDeadline();
      setUser(session);
      saveToStorage('session', session);
      logAuditEvent('LOGIN', 'session', session.id, `Login: ${email}`);
      // Marks this device as "has signed in before" so App.tsx's public
      // landing page is skipped on future visits — only a genuinely
      // first-time device (no flag set yet) sees it.
      try { localStorage.setItem('mediward_has_signed_in', '1'); } catch { /* storage unavailable — landing just shows again next time */ }

      // Offer fingerprint sign-in once per fresh password login, if this
      // device supports it and nothing is enrolled for it yet. The refresh
      // token comes straight from this same signInWithPassword response —
      // no extra Supabase call needed. expiresAt is deliberately the exact
      // same session.sessionExpiry just computed above, not a separately
      // derived value, so the stored credential's window can never drift
      // from the real session's window.
      if (authData.session?.refresh_token) {
        const existingCredential = await loadBiometricCredential();
        if (!isBiometricCredentialValid(existingCredential, Date.now()) && await isBiometricAvailable()) {
          pendingBiometricEnrollmentRef.current = {
            refreshToken: authData.session.refresh_token,
            expiresAt: session.sessionExpiry,
            userId: authData.user.id,
          };
          setOfferBiometricEnrollment(true);
        }
      }

      return { success: true };
    }

    // Supabase Auth failed — no legacy fallback.
    return { success: false, error: signInErrorText(authError) };
  }, []);

  // Cold-start sign-in via fingerprint — no session currently exists (a
  // real logout/expiry already happened). Gated by a stored refresh token
  // whose expiresAt was captured from a real password login's own
  // sessionExpiry (see login()'s enrollment step above) and is NEVER
  // extended here — a successful fingerprint check re-establishes a
  // Supabase session but the resulting AuthUser keeps the credential's
  // original expiresAt, not Date.now() + SESSION_DURATION.
  const loginWithBiometric = useCallback(async (): Promise<{ success: boolean; error?: string }> => {
    const credential = await loadBiometricCredential();
    if (!isBiometricCredentialValid(credential, Date.now())) {
      await clearBiometricCredential();
      clearAllPatientCaches();
      return { success: false, error: 'expired' };
    }

    if (!(await isBiometricAvailable())) return { success: false, error: 'unavailable' };
    const ok = await promptBiometric('Sign in to MediWard');
    if (!ok) return { success: false, error: 'cancelled' };

    try {
      // credential is narrowed to non-null here — isBiometricCredentialValid
      // is a type predicate (see services/biometricAuthService.ts), so no `!`
      // assertion is needed.
      const { data, error } = await supabase.auth.refreshSession({ refresh_token: credential.refreshToken });
      if (error || !data.session) {
        const isNetworkBlip = isAuthRetryableFetchError(error);
        if (!isNetworkBlip) {
          // A real rejection (revoked, or genuinely past Supabase's own
          // refresh-token lifetime), not a connectivity blip — this
          // credential is dead, clear it so the fingerprint button stops
          // being offered.
          await clearBiometricCredential();
          clearAllPatientCaches();
        }
        return { success: false, error: isNetworkBlip ? 'network' : 'Please log in again.' };
      }

      const email = data.session.user.email;
      // Defence in depth alongside the TOKEN_REFRESHED identity gate: the
      // refreshed session must belong to the same user that enrolled this
      // credential, never a different account on the same device.
      if (!email || data.session.user.id !== credential.userId) {
        await clearBiometricCredential();
        clearAllPatientCaches();
        return { success: false, error: 'Please log in again.' };
      }

      const found = await findUserByEmail(email);
      if (!found) return refuseSignIn();

      const session: AuthUser = {
        id:            data.session.user.id,
        email:         found.email,
        name:          found.name,
        role:          found.role,
        ward:          found.ward,
        unit:          found.unit,
        hospitalId:    found.hospitalId,
        sessionExpiry: credential.expiresAt, // anchored to the ORIGINAL login, never extended
      };
      // Same reasoning as login(): the [user]-keyed timers take over from
      // here, so any armed orphan deadline must not survive to fire against
      // this now-legitimate session.
      disarmOrphanedCredentialDeadline();
      setUser(session);
      saveToStorage('session', session);
      logAuditEvent('LOGIN', 'session', session.id, `Fingerprint login: ${email}`);
      return { success: true };
    } catch (err) {
      // supabase.auth.refreshSession can reject (not just resolve with an
      // error) on unexpected failures — turn that into a normal failure
      // result instead of an unhandled promise rejection so the UI (Task 4)
      // always gets a { success: false } it can render, never a crash.
      return { success: false, error: err instanceof Error ? err.message : 'Please log in again.' };
    }
  }, []);

  // ─── Verify password without extending session (lock screen re-auth) ───
  // Uses signInWithPassword only to confirm credentials. Does NOT update
  // sessionExpiry so the original 8-hour absolute limit is preserved.
  const verifyPassword = useCallback(async (
    password: string,
  ): Promise<{ success: boolean; error?: string }> => {
    if (!user?.email) return { success: false, error: 'No active session.' };
    const { error } = await supabase.auth.signInWithPassword({ email: user.email, password });
    if (error) return { success: false, error: 'Incorrect password.' };
    return { success: true };
  }, [user?.email]);

  // ─── Logout ───
  const logout = useCallback(() => {
    if (user) {
      logAuditEvent('LOGOUT', 'session', user.id, 'User logged out');
    }
    disarmOrphanedCredentialDeadline(); // this path signs out for real itself
    supabase.auth.signOut().catch(() => {});
    clearBiometricCredential().catch(() => {});
    clearAllPatientCaches();
    pendingBiometricEnrollmentRef.current = null;
    setOfferBiometricEnrollment(false);
    setUser(null);
    setIsLocked(false);
    removeFromStorage('session');
    clearWorkspaceSelection();
    clearDisclaimerAccepted(); // next user on this device must re-accept
    // Clear sessionStorage (patient form drafts, etc.) so next user on a shared tablet
    // cannot see a prior user's in-progress admission form (L-2 audit fix)
    try { sessionStorage.clear(); } catch { /* ignore */ }
    // Purge SW caches so the next user on a shared tablet cannot read cached patient data
    if ('caches' in window) {
      caches.keys().then(keys => keys.forEach(k => caches.delete(k))).catch(() => {});
    }
    window.location.hash = '#/dashboard';
  }, [user]);

  // Access ended while signed in: the ward's patients leave this phone.
  const handleAccessStopped = useCallback((why: AccessStop) => {
    if (!user) return;
    logout();
    if (why === 'suspended') {
      // A pause can end: what was not sent yet waits here for this person.
      toast.warning('You have been signed out because your hospital’s access to MediWard is paused. Changes not sent yet stay on this phone. Please contact your hospital admin.');
      return;
    }
    forgetChangesOf(user.id);
    toast.warning('You have been signed out because you are no longer on this hospital’s team. Ask your admin if this is a mistake.');
  }, [user, logout]);
  useAccessCheck(user?.id, handleAccessStopped);

  // Kept the same object between renders: many effects depend on `user`.
  const shownUser = useMemo(() => asViewer(user, viewingHospitalId), [user, viewingHospitalId]);

  return (
    <AuthContext.Provider value={{
      user: shownUser,
      login,
      verifyPassword,
      logout,
      isAuthenticated: !!user && user.sessionExpiry > Date.now(),
      isRecoveryMode,
      isLocked,
      unlock,
      unlockWithBiometric,
      loginWithBiometric,
      offerBiometricEnrollment,
      enrollBiometric,
      dismissBiometricOffer,
      viewingHospitalId,
      viewingHospitalName,
      setViewingHospital,
      selectedDepartment,
      selectedUnit,
      setSelectedDepartment,
      setSelectedUnit,
      clearWorkspaceSelection,
    }}>
      {children}
    </AuthContext.Provider>
  );
};
