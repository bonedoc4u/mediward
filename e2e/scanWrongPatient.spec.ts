/**
 * e2e/scanWrongPatient.spec.ts — a scanned slip never reaches another
 * patient's record (audit CLIN-309). The slip reader is faked here: no photo
 * leaves the computer. Nothing is saved.
 */
import { test, expect, type Page } from '@playwright/test';
import { fieldAfterLabel, signIn } from './helpers';

// Otherwise the service worker makes the requests, and they cannot be faked.
test.use({ serviceWorkers: 'block' });

const PHOTO = {
  name: 'slip.png', mimeType: 'image/png',
  buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'),
};
const reading = (name: string, ip: string) => JSON.stringify({
  patient_name: name, age: '60', gender: 'Female', ip_number: ip, date_of_admission: '', mobile_number: '',
  mobile_conflict: '', diagnosis: 'Fake diagnosis', mode_of_injury: '', comorbidities: [],
});
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };

/** Each scan is answered by the next of `answers`, once it is ready. */
async function fakeReader(page: Page, answers: Promise<string>[]) {
  await page.route('**/functions/v1/parse-admission-slip', async route => {
    if (route.request().method() === 'OPTIONS') { await route.fulfill({ status: 200, headers: cors }); return; }
    const body = await answers.shift()!;
    await route.fulfill({ status: 200, contentType: 'application/json', headers: cors, body });
  });
}

async function scan(page: Page, choice?: RegExp) {
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Scan Slip' }).click();
  if (choice) await page.getByRole('dialog', { name: 'Same patient?' }).getByRole('button', { name: choice }).click();
  await page.getByRole('button', { name: /^Yes, they agreed/ }).click();
  await (await chooser).setFiles(PHOTO);
}

async function openAdmission(page: Page) {
  await page.goto('/#/admissions');
  await page.getByRole('button', { name: 'Add OPD' }).filter({ visible: true }).first().click();
  await expect(page.getByRole('dialog', { name: 'Admit New Patient' })).toBeVisible();
}

/** From the admission list. The seed admits this patient on the server's today, which can be yesterday here. */
async function openEditOfThree(page: Page) {
  const row = page.getByRole('row').filter({ hasText: 'TEST-E2E-003' });
  if (!await row.isVisible()) await page.getByRole('button', { name: 'Previous day' }).click();
  await row.getByRole('button', { name: 'Edit' }).click();
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    try { localStorage.setItem('mediward_pwa_dismissed', String(Date.now())); } catch { /* private mode */ }
  });
  await signIn(page);
});

test('a second slip for a different patient leaves nothing of the first', async ({ page }) => {
  await fakeReader(page, [Promise.resolve(reading('Slip One', '70001')), Promise.resolve(reading('Slip Two', '70002'))]);
  await openAdmission(page);
  await scan(page);
  await expect(fieldAfterLabel(page, 'IP Number')).toHaveValue('70001');
  await page.getByRole('button', { name: 'Next →' }).click();
  await page.getByRole('button', { name: 'Next →' }).click();
  await fieldAfterLabel(page, 'Procedure').fill('Procedure of Slip One');
  await page.getByText('No known allergies').click();

  await scan(page, /^Different patient/);
  await expect(fieldAfterLabel(page, 'IP Number')).toHaveValue('70002');
  await page.getByRole('button', { name: 'Next →' }).click();
  await expect(fieldAfterLabel(page, 'Patient Name')).toHaveValue('Slip Two');
  await page.getByRole('button', { name: 'Next →' }).click();
  await expect(fieldAfterLabel(page, 'Procedure')).toHaveValue('');
  await expect(page.getByRole('radio', { name: 'No known allergies' })).not.toBeChecked();
});

test('a scan answered after its form was closed does not reach the patient being edited', async ({ page }) => {
  let answer!: (body: string) => void;
  await fakeReader(page, [new Promise<string>(resolve => { answer = resolve; })]);
  await openAdmission(page);
  await scan(page);
  await expect(page.getByText('Reading case sheet…')).toBeVisible();
  await page.keyboard.press('Escape'); // as the Android back button does; the X is covered now
  await expect(page.getByRole('dialog', { name: 'Admit New Patient' })).toBeHidden();

  await openEditOfThree(page);
  const edit = page.getByRole('dialog', { name: 'Edit Patient Details' });
  await expect(edit).toBeVisible();
  await expect(edit.getByRole('button', { name: /scan/i })).toHaveCount(0);

  const answered = page.waitForResponse(r => r.url().includes('parse-admission-slip') && r.request().method() === 'POST');
  answer(reading('Slip One', '70001'));
  await answered;
  await page.waitForTimeout(500); // time for a wrong answer to land
  await expect(fieldAfterLabel(page, 'IP Number')).toHaveValue('TEST-E2E-003');
});

test('No to the photo: nothing is sent, and the details are typed by hand (SEC-108)', async ({ page }) => {
  const sent: string[] = [];
  page.on('request', r => { if (r.url().includes('parse-admission-slip')) sent.push(r.method()); });
  await fakeReader(page, []);
  await openAdmission(page);
  await page.getByRole('button', { name: 'Scan Slip' }).click();
  const question = page.getByRole('dialog', { name: 'Does the patient agree?' });
  await expect(question).toContainText('Anthropic, an outside AI company');
  await page.keyboard.press('Enter'); // a stray Enter answers nothing
  await expect(question).toBeVisible();
  await question.getByRole('button', { name: /^No, type it in/ }).click();
  await expect(question).toBeHidden();
  await fieldAfterLabel(page, 'IP Number').fill('70003');
  await expect(fieldAfterLabel(page, 'IP Number')).toHaveValue('70003');
  expect(sent).toEqual([]);
});
