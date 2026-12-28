#!/usr/bin/env node
/**
 * check-suspended-hospital.mjs — live check that a hospital that is not active
 * has no access at all, for every role, and that everything is back when it is
 * active again (migration 20261229100000_suspended_hospitals.sql, audit SEC-110).
 *
 * THROWAWAY LOCAL DATABASE ONLY: it refuses any other address. It makes two
 * fake hospitals with staff and patients; reset the database afterwards.
 *
 *   supabase start
 *   eval "$(supabase status -o env)" && export API_URL ANON_KEY SERVICE_ROLE_KEY
 *   # optional, the server functions run locally with `deno run`:
 *   export CREATE_USER_URL=http://127.0.0.1:8001 INSIGHTS_URL=http://127.0.0.1:8000 SLIP_URL=http://127.0.0.1:8002
 *   node scripts/check-suspended-hospital.mjs
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

const { API_URL, ANON_KEY, SERVICE_ROLE_KEY, CREATE_USER_URL, INSIGHTS_URL, SLIP_URL } = process.env;
for (const url of [API_URL, CREATE_USER_URL ?? API_URL, INSIGHTS_URL ?? API_URL, SLIP_URL ?? API_URL]) {
  if (!url || !['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) {
    console.error('Refusing to run: every address must be local.');
    process.exit(2);
  }
}
const client = key => createClient(API_URL, key, {
  auth: { persistSession: false, autoRefreshToken: false }, realtime: { transport: class {} },
});
const db = client(SERVICE_ROLE_KEY);
let failed = 0;
const check = (label, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${ok || !detail ? '' : `   [${detail}]`}`);
  if (!ok) failed++;
};
const must = ({ data, error }) => { if (error) throw new Error(error.message); return data; };

const tag = randomBytes(4).toString('hex');
const ROLES = ['admin', 'resident', 'house_surgeon', 'attending'];
const [A, B] = [randomUUID(), randomUUID()];
const ip = { [A]: `CHK-A-${tag}`, [B]: `CHK-B-${tag}` };
const file = `${A}/${tag}/x.png`;
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const setStatus = (id, status) => db.from('hospitals').update({ status }).eq('id', id).then(must);

async function person(role, hospital) {
  const email = `${role}-${hospital === A ? 'a' : 'b'}-${tag}@example.test`;
  const password = `Aa1!${randomBytes(12).toString('hex')}`;
  const { id } = must(await db.auth.admin.createUser({ email, password, email_confirm: true })).user;
  must(await db.from('app_users').insert({ id, email, name: role, role, hospital_id: hospital }));
  const c = client(ANON_KEY);
  const { session } = must(await c.auth.signInWithPassword({ email, password }));
  return { c, id, email, role, hospital, token: session.access_token };
}

/** How many rows of each table this person can read. */
async function readable(c, tables) {
  const seen = {};
  for (const t of tables) {
    const { data, error } = await c.from(t).select('*').limit(1000);
    if (!error && data.length) seen[t] = data.length;
  }
  return seen;
}

const post = async (url, who, body) => (await fetch(url, {
  method: 'POST', body: JSON.stringify(body),
  headers: { 'Content-Type': 'application/json', apikey: ANON_KEY, Authorization: `Bearer ${who.token}` },
})).status;

const spec = await (await fetch(`${API_URL}/rest/v1/`, { headers: { apikey: SERVICE_ROLE_KEY, Authorization: `Bearer ${SERVICE_ROLE_KEY}` } })).json();
const tables = Object.keys(spec.definitions);

const seed = id => db.from('patients').upsert({ ip_no: ip[id], hospital_id: id, name: 'Fake', age: 40, gender: 'Male', ward: 'W', bed: '1', diagnosis: 'Fake', doa: '2026-12-01', deleted_at: null }).then(must);

for (const id of [A, B]) {
  must(await db.from('hospitals').insert({ id, name: `Check ${tag}`, slug: `check-${id}`, plan: 'trial', trial_ends_at: '2020-01-01T00:00:00Z' }));
  await seed(id);
}
const staff = [];
for (const role of ROLES) staff.push(await person(role, A));
const [admin, resident] = staff;
const other = await person('resident', B);
const boss = await person('superadmin', B);
must(await db.storage.from('radiology').upload(file, png, { contentType: 'image/png' }));

const round = p => p.c.rpc('save_round', { p_patient_ip_no: ip[A], p_date: '2026-12-02', p_note: '', p_todos: [], p_round_note: `by ${p.role}` });
const works = async (when) => {
  for (const p of staff) {
    const seen = await readable(p.c, tables);
    const wrote = await round(p);
    check(`${when}: ${p.role} reads and writes`, seen.patients === 1 && !wrote.error, JSON.stringify([seen, wrote.error?.message]));
    check(`${when}: ${p.role} is told "staff"`, (await p.c.rpc('my_staff_status')).data === 'staff');
    must(await db.from('rounds').delete().eq('patient_ip_no', ip[A]));
  }
  check(`${when}: the X-ray opens`, !(await resident.c.storage.from('radiology').download(file)).error);
};

await works('active, trial date long past');
// The same calls while active, so that a 403 below can only be the suspension.
const slip = () => fetch(SLIP_URL, { method: 'POST', body: JSON.stringify({}), headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${resident.token}` } }).then(async r => `${r.status} ${(await r.json()).error}`);
if (SLIP_URL) { const got = await slip(); check('active: the slip scanner gets past the permission check', !/cannot admit/.test(got), got); }

for (const status of ['suspended', 'pending', 'rejected']) {
  await setStatus(A, status);
  for (const p of staff) {
    const seen = await readable(p.c, tables);
    check(`${status}: ${p.role} reads nothing`, Object.keys(seen).every(t => t === 'status_incidents'), JSON.stringify(seen));
    const tries = {
      round: !(await round(p)).error,
      admission: !(await p.c.from('patients').insert({ ip_no: `NEW-${tag}`, name: 'N', age: 1, gender: 'Male', ward: 'W', bed: '2', diagnosis: 'x', doa: '2026-12-01', hospital_id: A })).error,
      edit: ((await p.c.from('patients').update({ diagnosis: 'changed' }).eq('ip_no', ip[A]).select()).data ?? []).length > 0,
      remove: ((await p.c.from('patients').delete().eq('ip_no', ip[A]).select()).data ?? []).length > 0,
      rename: !(await p.c.rpc('rename_patient_ip_no', { p_old_ip_no: ip[A], p_new_ip_no: `R-${tag}` })).error,
      erase: !(await p.c.rpc('erase_patient_data', { p_ip_no: ip[A], p_dry_run: true })).error,
      reactivate: ((await p.c.from('hospitals').update({ status: 'active' }).eq('id', A).select()).data ?? []).length > 0,
      openXray: !(await p.c.storage.from('radiology').download(file)).error,
      linkXray: !(await p.c.storage.from('radiology').createSignedUrl(file, 60)).error,
      addXray: !(await p.c.storage.from('radiology').upload(`${A}/${tag}/${randomUUID()}.png`, png, { contentType: 'image/png' })).error,
      permission: (await p.c.rpc('current_user_can', { p_permission: 'rounds:write' })).data !== false,
    };
    const got = Object.keys(tries).filter(k => tries[k]);
    check(`${status}: ${p.role} changes nothing`, got.length === 0, got.join(', '));
    const row = must(await db.from('patients').select('diagnosis').eq('ip_no', ip[A]).maybeSingle());
    check(`${status}: the patient is as before`, row?.diagnosis === 'Fake');
    await db.from('patients').delete().in('ip_no', [`NEW-${tag}`, `R-${tag}`]);
    await seed(A); // so that one leak does not hide the next
    check(`${status}: ${p.role} is told "suspended"`, (await p.c.rpc('my_staff_status')).data === 'suspended');
  }
  check(`${status}: the other hospital works as before`, (await readable(other.c, ['patients'])).patients === 1);
  const newcomer = { email: `new-${tag}@example.test`, password: 'Aa1!aaaaaaaaaaaa', name: 'N', role: 'resident', hospitalId: A };
  if (CREATE_USER_URL) check(`${status}: its admin cannot add staff`, (await post(CREATE_USER_URL, admin, newcomer)) === 403);
  if (INSIGHTS_URL) check(`${status}: no AI insights`, (await post(INSIGHTS_URL, resident, { patients: [] })) === 403);
  if (SLIP_URL) check(`${status}: no slip scan`, /^403 .*cannot admit/.test(await slip()));
}
if (INSIGHTS_URL) check('an active hospital’s staff get past the AI insights check', (await post(INSIGHTS_URL, other, { patients: [] })) !== 403);

await setStatus(B, 'suspended');
check('a superadmin in a suspended hospital keeps access', (await boss.c.rpc('my_staff_status')).data === 'staff' && (await readable(boss.c, ['patients', 'hospitals'])).hospitals >= 2);
const back = await boss.c.from('hospitals').update({ status: 'active' }).in('id', [A, B]).select('id');
check('and can make both active again', back.data?.length === 2, back.error?.message);
await works('active again');

console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
