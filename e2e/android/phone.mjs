/**
 * e2e/android/phone.mjs — drives the real Android app on a virtual phone.
 * Made-up patients, throwaway database. Run by android-phone-test.yml, on the
 * same signed and shrunk kind of build that staff get. Every step is tried even
 * when an earlier one fails; screenshots land in phone-out/.
 */
/* global process, console, setTimeout, document, window, location, localStorage, atob, devicePixelRatio, createImageBitmap, OffscreenCanvas, Blob */
import { _android } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
const PKG = 'com.mediward.app', ACT = `${PKG}/com.mediward.app.MainActivity`;
const OUT = 'phone-out'; fs.mkdirSync(OUT, { recursive: true });
const adb = (...a) => execFileSync('adb', a, { encoding: 'utf8', timeout: 60000, maxBuffer: 5e7 });
const sh = c => { try { return adb('shell', c); } catch (e) { return `ERR ${e.stdout ?? ''}${e.stderr ?? e.message}`; } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const top = () => (sh('dumpsys activity activities').match(/(?:topResumedActivity|mResumedActivity)[=:].*/) ?? [''])[0];
const inApp = () => top().includes(PKG) && top().includes('MainActivity');
let shot = 0, page;
const snap = n => { try { fs.writeFileSync(`${OUT}/${String(++shot).padStart(2, '0')}-${n}.png`, execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 5e7 })); } catch { /* the next look at the screen tells */ } };
const ui = () => { sh('uiautomator dump /sdcard/u.xml'); return sh('cat /sdcard/u.xml'); };
const nodes = x => [...x.matchAll(/<node [^>]*>/g)].map(m => {
  const g = k => (m[0].match(new RegExp(` ${k}="([^"]*)"`)) ?? [])[1] ?? '';
  const b = g('bounds').match(/\d+/g)?.map(Number) ?? [0, 0, 0, 0];
  return { text: g('text'), desc: g('content-desc'), id: g('resource-id'), x: (b[0] + b[2]) >> 1, y: (b[1] + b[3]) >> 1 };
});
/** Tap the first control on screen that matches one of the patterns, in order. */
function tap(...pats) {
  let all = nodes(ui());
  const wait = all.find(k => /aerr_wait/.test(k.id)); // "… isn't responding" from the phone itself
  if (wait) { console.log('closed a phone pop-up'); sh(`input tap ${wait.x} ${wait.y}`); all = nodes(ui()); }
  for (const p of pats) {
    const n = all.find(k => p.test(k.text) || p.test(k.desc) || p.test(k.id));
    if (n) { sh(`input tap ${n.x} ${n.y}`); return n.text || n.desc || n.id; }
  }
  return null;
}
async function until(what, ok, act, ms = 90000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await ok()) return; if (act) await act(); await sleep(1200); }
  snap(`stuck-${what}`); fs.writeFileSync(`${OUT}/stuck-${what}.xml`, ui());
  throw new Error(`${what}: not reached. On screen: ${top().slice(0, 160)}`);
}
const results = [];
async function step(name, f) {
  try {
    const note = await Promise.race([f(), sleep(240000).then(() => { throw new Error('took longer than 4 minutes'); })]); results.push(`PASS  ${name}${note ? ` — ${note}` : ''}`); }
  catch (e) { snap(`fail-${name.replace(/\W+/g, '-')}`); results.push(`FAIL  ${name} — ${String(e.message).split('\n').slice(0, 5).join(' | ')}`); }
  console.log(results.at(-1)); fs.writeFileSync(`${OUT}/results.txt`, results.join('\n') + '\n');
  // Whatever happened, the next step starts in the app.
  if (page && !inApp()) { for (let i = 0; i < 3 && !inApp(); i++) { sh('input keyevent 4'); await sleep(800); } sh(`am start -n ${ACT}`); await sleep(1500); }
}
const need = (c, m) => { if (!c) throw new Error(m); };

// ── fingerprint on the virtual phone ──
async function enrollFinger() {
  sh('locksettings set-pin 1111');
  sh('am start -a android.settings.FINGERPRINT_ENROLL');
  await sleep(4000);
  const done = () => /count":1|"count": ?1|fingerprints?=1/.test(sh('dumpsys fingerprint'));
  await until('fingerprint-enrol', done, async () => {
    tap(/^$^/); const x = ui();
    if (/password_entry|Re-enter your PIN|Enter your (device )?PIN/i.test(x)) { sh('input text 1111'); sh('input keyevent 66'); await sleep(1500); return; }
    if (tap(/^(I agree|More|Next|Agree|Start|Got it)$/i)) { await sleep(800); return; }
    try { adb('emu', 'finger', 'touch', '1'); await sleep(300); adb('emu', 'finger', 'remove'); } catch { /* the next look at the screen tells */ }
  }, 120000);
  sh('input keyevent 3');
}

const device = (await _android.devices())[0];
async function open() {
  sh(`am start -n ${ACT}`);
  const v = await device.webView({ pkg: PKG }, { timeout: 60000 });
  page = await v.page(); page.setDefaultTimeout(20000);
}
const go = h => page.evaluate(x => { location.hash = x; }, h);
const seen = l => l.filter({ visible: true }).first();
const front = () => { sh(`am start -n ${ACT}`); return sleep(1500); };

/** A real finger tap on a link in the page, at its place on the screen. */
async function tapLink(label) {
  const r = await page.evaluate(l => {
    const el = [...document.querySelectorAll(`a[aria-label="${l}"]`)].find(e => e.offsetParent);
    el.scrollIntoView({ block: 'center' }); const b = el.getBoundingClientRect();
    return { x: (b.left + b.width / 2) * devicePixelRatio, y: (b.top + b.height / 2) * devicePixelRatio };
  }, label);
  const web = ui().match(/class="android\.webkit\.WebView"[^>]*bounds="\[(\d+),(\d+)\]/) ?? [0, 0, 0];
  const at = [Math.round(r.x + Number(web[1])), Math.round(r.y + Number(web[2]))];
  console.log(`tap ${label} at ${at}`); sh(`input tap ${at[0]} ${at[1]}`);
}

// ── the phone's own bars and keyboard ──
/** Where the phone says one of its own parts is, or null when it is not showing. */
function phonePart(type) {
  const m = sh('dumpsys window').match(new RegExp(`InsetsSource[^\\n]*type=${type} frame=\\[(-?\\d+),(-?\\d+)\\]\\[(\\d+),(\\d+)\\](?: visibleFrame=\\S+)? visible=true`));
  return m ? { top: Number(m[2]), bottom: Number(m[4]) } : null;
}
const webView = () => {
  const b = ui().match(/class="android\.webkit\.WebView"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]/);
  need(b, 'the app\'s page is not on screen'); return { top: Number(b[2]), bottom: Number(b[4]) };
};
/** Usual and brightest shade (0–255) in a strip of the screen. Decoded in the page: no extra library. */
const shades = (from, to) => page.evaluate(async ([png, y0, y1]) => {
  const pic = await createImageBitmap(new Blob([Uint8Array.from(atob(png), c => c.charCodeAt(0))]));
  const g = new OffscreenCanvas(pic.width, y1 - y0).getContext('2d'); g.drawImage(pic, 0, -y0);
  const d = g.getImageData(0, 0, pic.width, y1 - y0).data, all = [];
  for (let i = 0; i < d.length; i += 4) all.push(Math.round(0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2]));
  all.sort((a, b) => a - b); return { usual: all[all.length >> 1], brightest: all.at(-1) };
}, [execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 5e7 }).toString('base64'), from, to]);
async function clearOfBars() {
  need(!phonePart('ime'), 'the keyboard is still open');
  const status = phonePart('statusBars'), nav = phonePart('navigationBars'), app = webView();
  need(status && nav, `the phone's bars were not found: ${JSON.stringify({ status, nav })}`);
  // 48 dp is Android's height for three buttons; thinner means the test phone is set up wrongly.
  const dp = Number(sh('wm density').match(/\d+/)?.[0]) / 160;
  need(nav.bottom - nav.top >= 47 * dp, `the phone's button bar is only ${(nav.bottom - nav.top) / dp} dp high`);
  need(app.top >= status.bottom, `the app starts at ${app.top}, under the clock and battery (they end at ${status.bottom})`);
  need(app.bottom <= nav.top, `the app ends at ${app.bottom}, under the phone's buttons (they start at ${nav.top})`);
  for (const [bar, name] of [[status, 'top'], [nav, 'bottom']]) {
    const s = await shades(bar.top, bar.bottom);
    need(s.usual < 80 && s.brightest > 170, `the ${name} bar needs light icons on dark: ${JSON.stringify(s)}`);
  }
  return `app from ${app.top} to ${app.bottom}, bars end at ${status.bottom} and start at ${nav.top}`;
}
/** Tap a box with a real finger: the keyboard must open and leave the box in view. */
async function typable(box) {
  await box.scrollIntoViewIfNeeded(); await sleep(500);
  const place = () => box.evaluate(e => { const b = e.getBoundingClientRect(); return { x: (b.left + b.width / 2) * devicePixelRatio, top: b.top * devicePixelRatio, bottom: b.bottom * devicePixelRatio }; });
  const p = await place(), y0 = webView().top;
  sh(`input tap ${Math.round(p.x)} ${Math.round((p.top + p.bottom) / 2 + y0)}`);
  await until('keyboard-opens', () => phonePart('ime'), null, 20000)
    .catch(e => { console.log(sh('dumpsys window | grep "type=ime"')); throw e; }); await sleep(1500); snap('keyboard');
  const keys = phonePart('ime'), b = await place(), top = webView().top;
  need(b.top >= 0 && b.bottom + top <= keys.top + 1, `the box is at ${Math.round(b.top + top)}–${Math.round(b.bottom + top)}, the keyboard starts at ${keys.top}`);
  sh('input keyevent 4'); await until('keyboard-closes', () => !phonePart('ime'), null, 15000); await sleep(800);
  return `box ends at ${Math.round(b.bottom + top)}, keyboard starts at ${keys.top}`;
}

let finger = false;
await step('set up: fingerprint added to the virtual phone', async () => { await enrollFinger(); finger = true; });
await step('app opens', async () => {
  await open();
  await page.evaluate(() => { localStorage.setItem('mediward_pwa_dismissed', String(Date.now())); location.hash = '#/login'; });
  await seen(page.locator('input[type="email"]')).waitFor(); snap('login');
  return sh(`dumpsys package ${PKG}`).match(/versionName=\S+/)?.[0];
});
await step('sign-in page is clear of the phone\'s bars', clearOfBars);
await step('keyboard leaves the password box in view', () => typable(page.locator('input[type="password"]')));
await step('log in with password', async () => {
  await page.locator('input[type="email"]').fill(process.env.TEST_USER_EMAIL);
  await page.locator('input[type="password"]').fill(process.env.TEST_USER_PASSWORD);
  await page.locator('form button[type="submit"]').click();
  const offer = page.getByRole('button', { name: 'Enable', exact: true });
  const accept = page.getByRole('button', { name: /accept & continue/i });
  const list = seen(page.getByText('E2E Patient One'));
  let enabled = false;
  await until('ward-list', () => list.isVisible(), async () => {
    if (await offer.isVisible()) { await offer.click(); enabled = true; }
    else if (await accept.isVisible()) { await page.getByRole('checkbox').check(); await accept.click(); }
  });
  await sleep(2000); if (await offer.isVisible()) { await offer.click(); enabled = true; }
  snap('ward-list'); return enabled ? 'fingerprint sign-in turned on' : 'no fingerprint offer';
});

await step('ward list is clear of the phone\'s bars', clearOfBars);
const FAKE_XRAYS = page => page.locator('img[src*="/object/sign/radiology/"]').filter({ visible: true });
async function saveXray(count) {
  const save = page.getByRole('button', { name: 'Save', exact: true });
  await save.waitFor(); snap('xray-preview');
  need(await page.evaluate(() => [...document.querySelectorAll('img[src^="blob:"]')].some(i => i.naturalWidth > 0)), 'preview picture is empty');
  await save.click();
  await until('xray-saved', async () => await FAKE_XRAYS(page).count() === count
    && await FAKE_XRAYS(page).last().evaluate(i => i.naturalWidth > 0));
  snap('xray-saved');
}
const shutter = async () => { tap(/^While using the app$/i, /^(Done|OK)$/i, /done_button|btn_done/i, /^(Shutter|Take photo|Capture)/i, /shutter_button/i, /^(Next|Allow|Got it|Continue)$/i); await sleep(1500); };
await step('take an X-ray photo with the camera', async () => {
  await go('#/radiology/TEST-E2E-001');
  await page.getByRole('button', { name: 'Camera' }).click();
  await until('camera-opens', () => !inApp(), null, 20000); await sleep(3000); snap('camera');
  await until('back-from-camera', inApp, shutter);
  await saveXray(1);
});
await step('pick an X-ray from the gallery', async () => {
  await page.locator('input[type="file"]').first().waitFor({ state: 'attached' });
  await page.locator('button.border-dashed').first().click();
  await until('gallery-opens', () => !inApp(), null, 20000); await sleep(3000); snap('gallery');
  await until('back-from-gallery', inApp, async () => { tap(/^fake-xray\.jpg/i, /^Photo taken/i, /icon_thumbnail/i, /^(Add|Done|Select|Open)$/i); await sleep(1500); });
  await saveXray(2);
});
await step('scan a slip with the camera (reader faked)', async () => {
  let sent = 0;
  await page.route('**/functions/v1/parse-admission-slip', async r => {
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 200, headers });
    sent = (r.request().postData() ?? '').length;
    return r.fulfill({ status: 200, headers, contentType: 'application/json', body: JSON.stringify({ patient_name: 'Slip One', age: '60', gender: 'Female', ip_number: '70001', date_of_admission: '', mobile_number: '', mobile_conflict: '', diagnosis: 'Fake diagnosis', mode_of_injury: '', comorbidities: [] }) });
  });
  await go('#/admissions');
  await seen(page.getByRole('button', { name: 'Add OPD' })).click();
  await page.getByRole('button', { name: 'Scan Slip' }).click();
  await page.getByRole('button', { name: /^Yes, they agreed/ }).click();
  await sleep(2000); snap('photo-choice');
  await until('camera-opens', () => !inApp(), async () => { tap(/^Take Picture$/i); await sleep(1500); }, 30000);
  await until('back-from-camera', inApp, shutter);
  await until('slip-filled', () => page.evaluate(() => [...document.querySelectorAll('input')].some(i => i.value === '70001')), null, 40000);
  need(sent > 5000, `photo sent was only ${sent} characters`); snap('slip-filled');
  return `photo of ${sent} characters reached the reader`;
});
await step('keyboard leaves the last box of the admission form in view', async () => {
  const note = await typable(page.locator('input:not([type="checkbox"]):not([type="radio"]):not([type="file"]):not([type="date"]), textarea').filter({ visible: true }).last());
  await clearOfBars(); return note; // the bars must be clear again once it closes
});
await step('share the ward list PDF', async () => {
  await page.unrouteAll(); await page.reload(); await go('#/dashboard'); await seen(page.getByText('E2E Patient One')).waitFor();
  const direct = seen(page.getByRole('button', { name: 'Export ward list as PDF' }));
  if (await direct.isVisible()) await direct.click();
  else { await seen(page.getByRole('button', { name: 'More actions' })).click(); await seen(page.getByText('Ward list (PDF)')).click(); }
  await until('share-sheet', () => /chooser|resolver/i.test(top()), null, 30000); await sleep(2000); snap('share-sheet');
  const start = await page.evaluate(async () => {
    const F = window.Capacitor.Plugins.Filesystem;
    const pdf = (await F.readdir({ path: '', directory: 'CACHE' })).files.find(f => /^ward-list-.*\.pdf$/.test(f.name));
    return pdf ? atob((await F.readFile({ path: pdf.name, directory: 'CACHE' })).data.slice(0, 8)) : 'no file';
  });
  need(start.startsWith('%PDF-'), `no PDF file: ${start}`);
  sh('input keyevent 4'); return 'share sheet opened with a real PDF';
});
await step('call and WhatsApp buttons', async () => {
  await front(); await go('#/dashboard/TEST-E2E-001');
  await page.getByRole('link', { name: 'Call', exact: true }).scrollIntoViewIfNeeded(); await sleep(1500);
  await tapLink('Call');
  await until('dialler', () => /dialer/i.test(top()), null, 20000); snap('dialler');
  need(/90000\s?00000/.test(ui().replace(/[-() ]/g, '')), 'number not shown in the dialler');
  await front(); sh('logcat -c');
  await sleep(1500); await tapLink('WhatsApp'); await sleep(4000); snap('whatsapp');
  need(/dat=https:\/\/wa\.me/.test(sh('logcat -d -s ActivityTaskManager')), `WhatsApp link did not leave the app: ${sh('logcat -d -s ActivityTaskManager Capacitor').slice(-400)}`);
  await front(); need(await page.evaluate(() => location.host) === 'localhost', 'the app itself was replaced');
});
await step('fingerprint login', async () => {
  need(finger, 'the virtual phone has no fingerprint, so this was not tested');
  await page.evaluate(() => { for (const k of Object.keys(localStorage)) if (/session|auth-token/i.test(k) && !/biometric/i.test(k)) localStorage.removeItem(k); });
  // The phone keeps a second copy of the session outside the page.
  await page.evaluate(async () => { const P = window.Capacitor.Plugins.Preferences; for (const k of (await P.keys()).keys) if (/session/i.test(k)) await P.remove({ key: k }); });
  await page.reload(); await sleep(3000);
  await page.evaluate(() => { location.hash = '#/login'; });
  await page.getByRole('button', { name: 'Sign in with Fingerprint' }).click(); await sleep(2500); snap('finger-prompt');
  adb('emu', 'finger', 'touch', '2'); await sleep(400); adb('emu', 'finger', 'remove'); await sleep(1500);
  need(!await seen(page.getByText('E2E Patient One')).isVisible(), 'a wrong finger was accepted');
  adb('emu', 'finger', 'touch', '1'); await sleep(400); adb('emu', 'finger', 'remove');
  await seen(page.getByText('E2E Patient One')).waitFor({ timeout: 40000 }); snap('finger-in');
  return 'wrong finger refused, right finger let in';
});
// ── the flaw itself: a link that loads an outside page as if it were the app ──
await step('the outside-page attack is blocked', async () => {
  let hits = 0;
  const srv = http.createServer((_q, r) => { hits++; r.setHeader('content-type', 'text/html'); r.end('<title>OUTSIDE PAGE</title><h1>outside</h1>'); }).listen(8099);
  await page.evaluate(() => { location.href = `/_capacitor_http_interceptor_?u=${encodeURIComponent('http://127.0.0.1:8099/')}`; }).catch(() => {});
  await sleep(4000); snap('attack');
  const now = await page.evaluate(() => ({ title: document.title, origin: location.origin })); srv.close();
  need(now.title !== 'OUTSIDE PAGE', `the outside page is running as ${now.origin}`);
  return `still "${now.title}", outside server contacted ${hits} times`;
});
await step('no crash', async () => { const c = sh('logcat -d -b crash');
  if (c.includes(PKG)) { fs.writeFileSync(`${OUT}/crash.txt`, c); console.log(c.slice(0, 6000)); }
  need(!c.includes(PKG), 'the app crashed: see crash.txt'); });
fs.writeFileSync(`${OUT}/results.txt`, results.join('\n') + '\n');
await device.close();
process.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
