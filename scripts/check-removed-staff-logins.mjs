#!/usr/bin/env node
/**
 * check-removed-staff-logins.mjs — live check that removing a staff member
 * closes their login, and that adding them again opens it only in their own
 * hospital (migration 20261228100000_removed_staff_logins.sql and the
 * admin-create-user function).
 *
 * THROWAWAY LOCAL DATABASE ONLY: it refuses any other address. It makes two
 * fake hospitals with an admin and a resident, and removes them at the end.
 *
 *   supabase start
 *   eval "$(supabase status -o env)" && export API_URL ANON_KEY SERVICE_ROLE_KEY
 *   export CREATE_USER_URL=http://127.0.0.1:8000   # admin-create-user, run locally
 *   node scripts/check-removed-staff-logins.mjs
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

const { API_URL, ANON_KEY, SERVICE_ROLE_KEY, CREATE_USER_URL } = process.env;
for (const url of [API_URL, CREATE_USER_URL]) {
  if (!url || !['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) {
    console.error('Refusing to run: API_URL and CREATE_USER_URL must be local.');
    process.exit(2);
  }
}
const client = (key) => createClient(API_URL, key, {
  auth: { persistSession: false, autoRefreshToken: false }, realtime: { transport: class {} },
});
const db = client(SERVICE_ROLE_KEY);
let failed = 0;
const check = (label, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${ok || !detail ? '' : `   [${detail}]`}`);
  if (!ok) failed++;
};
const must = ({ data, error }) => { if (error) throw new Error(error.message); return data; };
const secret = () => `Aa1!${randomBytes(12).toString('hex')}`;

const tag = randomBytes(4).toString('hex');
const people = {};
const hospitals = [randomUUID(), randomUUID()];
const signIn = async (p, password = p.password) => {
  const c = client(ANON_KEY);
  const { data, error } = await c.auth.signInWithPassword({ email: p.email, password });
  return { c, session: data?.session, code: error?.code };
};
const add = async (admin, body) => {
  const res = await fetch(CREATE_USER_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin.session.access_token}`, apikey: ANON_KEY },
    body: JSON.stringify(body),
  });
  return { status: res.status, ...(await res.json()) };
};

try {
  for (const [i, id] of hospitals.entries()) {
    must(await db.from('hospitals').insert({ id, name: `Check ${tag} ${i}`, slug: `check-${tag}-${i}` }));
    for (const role of ['admin', 'resident']) {
      const p = { email: `${role}${i}-${tag}@example.test`, password: secret(), role, hospitalId: id };
      p.id = must(await db.auth.admin.createUser({ email: p.email, password: p.password, email_confirm: true })).user.id;
      must(await db.from('app_users').insert({ id: p.id, email: p.email, name: role, role, hospital_id: id }));
      people[role + i] = p;
    }
  }
  const { admin0, admin1, resident0, resident1 } = people;
  const [boss, otherBoss, res] = [await signIn(admin0), await signIn(admin1), await signIn(resident0)];
  const status = async (c) => (await c.rpc('my_staff_status')).data;
  check('staff are told they are staff', await status(res.c) === 'staff');
  check('without a login there is no answer', !!(await client(ANON_KEY).rpc('my_staff_status')).error);
  check('an admin cannot look up old logins', !!(await boss.c.rpc('removed_staff_login', { p_email: resident0.email, p_hospital_id: hospitals[0] })).error);
  check('adding a current staff member again is refused', (await add(boss, { email: resident0.email, password: secret(), name: 'R', role: 'resident', hospitalId: hospitals[0] })).status === 400);

  await otherBoss.c.from('app_users').delete().eq('id', resident0.id);
  check('another hospital’s admin cannot remove or block them', !!(await signIn(resident0)).session);

  must(await boss.c.from('app_users').delete().eq('id', resident0.id));
  check('after removal the password no longer works', (await signIn(resident0)).code === 'user_banned');
  check('after removal the open session cannot be renewed', !!(await res.c.auth.refreshSession({ refresh_token: res.session.refresh_token })).error);
  check('the still-valid token is told "removed"', await status(res.c) === 'removed');
  check('the still-valid token sees no patients', ((await res.c.from('patients').select('ip_no')).data ?? []).length === 0);
  check('a colleague’s login is untouched', !!(await signIn(resident1)).session && !!(await signIn(admin0)).session);

  const newPassword = secret();
  const again = (hospitalId) => ({ email: resident0.email, password: newPassword, name: 'R', role: 'resident', hospitalId });
  const elsewhere = await add(otherBoss, again(hospitals[1]));
  check('another hospital cannot take the login over', elsewhere.status === 400, JSON.stringify(elsewhere));
  check('and it stays closed', !(await signIn(resident0, newPassword)).session && !(await signIn(resident0)).session);

  const back = await add(boss, again(hospitals[0]));
  check('their own hospital can add them again, as the same person', back.status === 200 && back.userId === resident0.id, JSON.stringify(back));
  check('with the new password', !!(await signIn(resident0, newPassword)).session);
  check('and not the old one', !(await signIn(resident0)).session);
} finally {
  for (const p of Object.values(people)) {
    await db.from('app_users').delete().eq('id', p.id);
    if (p.id) await db.auth.admin.deleteUser(p.id);
  }
  await db.from('hospitals').delete().in('id', hospitals);
}
console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
