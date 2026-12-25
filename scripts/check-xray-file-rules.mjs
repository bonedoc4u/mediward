#!/usr/bin/env node
/**
 * check-xray-file-rules.mjs — live check of who may add, replace, delete and
 * see X-ray files (audit SEC-107, SEC-122; migration
 * 20261225100000_xray_file_rules.sql).
 *
 * THROWAWAY LOCAL DATABASE ONLY: it refuses any other address. It makes two
 * fake hospitals with one login per role, and removes them all at the end.
 *
 *   supabase start
 *   eval "$(supabase status -o env)" && export API_URL ANON_KEY SERVICE_ROLE_KEY
 *   node scripts/check-xray-file-rules.mjs
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

const { API_URL, ANON_KEY, SERVICE_ROLE_KEY } = process.env;
if (!API_URL || !['127.0.0.1', 'localhost'].includes(new URL(API_URL).hostname)) {
  console.error('Refusing to run: API_URL is not a local throwaway database.');
  process.exit(2);
}
// No live updates here; Node 20 would need a WebSocket package just to start.
const client = (key) => createClient(API_URL, key, {
  auth: { persistSession: false, autoRefreshToken: false }, realtime: { transport: class {} },
});
const db = client(SERVICE_ROLE_KEY);

let failed = 0;
const check = (label, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${ok || !detail ? '' : `   [${detail}]`}`);
  if (!ok) failed += 1;
};
const must = ({ data, error }) => { if (error) throw new Error(error.message); return data; };

const MB = 1024 * 1024;
const bytes = (text, size = text.length) => Buffer.concat([Buffer.from(text), Buffer.alloc(size - text.length)]);
const JPEG = { contentType: 'image/jpeg' };

const hospitals = { A: randomUUID(), B: randomUUID() };
const logins = [];
async function staff(role, hospital) {
  const login = { email: `${role}-${randomUUID()}@example.test`, password: randomBytes(16).toString('hex') };
  const { user } = must(await db.auth.admin.createUser({ ...login, email_confirm: true }));
  logins.push(user.id);
  must(await db.from('app_users').insert({ id: user.id, email: login.email, name: `Fake ${role}`, role, hospital_id: hospital }));
  const c = client(ANON_KEY);
  must(await c.auth.signInWithPassword(login));
  return c.storage.from('radiology');
}

const files = db.storage.from('radiology');
const all = [];
/** A file put there by the server itself, so a check never depends on an earlier one. */
async function stored(name, hospital = hospitals.A) {
  const path = `${hospital}/TEST-XRAY/${name}-${randomUUID()}.jpg`;
  all.push(path);
  must(await files.upload(path, bytes('original'), JPEG));
  return path;
}
const newPath = (hospital = hospitals.A, ext = 'jpg') => { const p = `${hospital}/TEST-XRAY/${randomUUID()}.${ext}`; all.push(p); return p; };
/** What is really in storage: a refused delete is reported as "nothing removed", not as an error. */
const contents = async (path) => { const { data } = await files.download(path); return data ? (await data.text()).replace(/\0/g, '') : null; };

try {
  for (const [name, id] of Object.entries(hospitals)) {
    must(await db.from('hospitals').insert({ id, name: `XRAY CHECK ${name} (fake)`, slug: `xray-${id}`, plan: 'pro', status: 'active' }));
  }
  const may = ['superadmin', 'admin', 'resident', 'house_surgeon'];
  const people = Object.fromEntries(await Promise.all([...may, 'attending'].map(async r => [r, await staff(r, hospitals.A)])));
  const outsider = await staff('admin', hospitals.B);

  for (const [role, bucket] of Object.entries(people)) {
    console.log(`— ${role} —`);
    const allowed = may.includes(role);
    const old = await stored(role);

    const { data: seen } = await bucket.createSignedUrl(old, 60);
    check('can open an X-ray', !!seen?.signedUrl);

    const added = newPath();
    await bucket.upload(added, bytes('new'), JPEG);
    check(allowed ? 'can add one' : 'cannot add one', ((await contents(added)) === 'new') === allowed);

    await bucket.upload(old, bytes('replaced'), { ...JPEG, upsert: true });
    check('cannot replace one by uploading over it', (await contents(old)) === 'original');
    await bucket.update(old, bytes('replaced'), JPEG);
    check('cannot replace one with an update', (await contents(old)) === 'original');
    await bucket.move(old, newPath());
    check('cannot move one', (await contents(old)) === 'original');

    await bucket.remove([old]);
    check(allowed ? 'can delete one' : 'cannot delete one', ((await contents(old)) === null) === allowed);
  }

  console.log('— another hospital’s admin —');
  const ours = await stored('other');
  check('cannot open ours', !(await outsider.createSignedUrl(ours, 60)).data?.signedUrl);
  const planted = newPath();
  await outsider.upload(planted, bytes('planted'), JPEG);
  check('cannot add to our folder', (await contents(planted)) === null);
  await outsider.copy(ours, newPath(hospitals.B));
  await outsider.remove([ours]);
  check('cannot delete ours', (await contents(ours)) === 'original');

  console.log('— signed out —');
  const nobody = client(ANON_KEY).storage.from('radiology');
  check('cannot open one', !(await nobody.createSignedUrl(ours, 60)).data?.signedUrl);
  const stray = newPath();
  await nobody.upload(stray, bytes('stray'), JPEG);
  check('cannot add one', (await contents(stray)) === null);
  await nobody.remove([ours]);
  check('cannot delete one', (await contents(ours)) === 'original');

  console.log('— type and size (as a resident) —');
  const tryFile = async (label, ok, contentType, ext, size = 10) => {
    const { error } = await people.resident.upload(newPath(hospitals.A, ext), bytes('x', size), { contentType });
    check(`${label} is ${ok ? 'accepted' : 'refused'}`, !error === ok, error?.message);
  };
  for (const [type, ext] of [['image/jpeg', 'jpg'], ['image/png', 'png'], ['image/webp', 'webp'], ['image/gif', 'gif'],
    ['image/heic', 'heic'], ['image/heif', 'heif'], ['application/pdf', 'pdf']]) await tryFile(type, true, type, ext);
  await tryFile('a program', false, 'application/x-msdownload', 'exe');
  await tryFile('a web page', false, 'text/html', 'html');
  await tryFile('an SVG drawing (can carry code)', false, 'image/svg+xml', 'svg');
  await tryFile('a file of exactly 10 MB', true, 'image/jpeg', 'jpg', 10 * MB);
  await tryFile('a 20 MB file', false, 'image/jpeg', 'jpg', 20 * MB);
} finally {
  if (all.length) await files.remove(all);
  for (const id of logins) { await db.from('app_users').delete().eq('id', id); await db.auth.admin.deleteUser(id); }
  await db.from('hospitals').delete().in('id', Object.values(hospitals));
}

console.log(failed === 0 ? '\nAll checks passed.' : `\n${failed} check(s) FAILED.`);
process.exit(failed === 0 ? 0 : 1);
