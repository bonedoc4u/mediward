/**
 * e2e/smoke.spec.ts — three smoke tests of the paths a ward round depends on:
 * sign in, admit a patient, save a round note.
 *
 * Runs in WebKit at iPhone 14 size and in Desktop Chrome (playwright.config.ts).
 * On every pull request the E2E workflow runs them against a throwaway local
 * Supabase loaded with supabase/seed.sql (fake hospital "E2E TEST HOSPITAL").
 *
 * Needs TEST_USER_EMAIL and TEST_USER_PASSWORD: a resident in unit OR1 of that
 * hospital. CI makes a random one per run; never put real logins here.
 */

import { test, expect, type Page } from '@playwright/test';

const EMAIL    = process.env.TEST_USER_EMAIL;
const PASSWORD = process.env.TEST_USER_PASSWORD;
if (!EMAIL || !PASSWORD) {
  throw new Error('TEST_USER_EMAIL and TEST_USER_PASSWORD env vars are required — do not hardcode credentials');
}

/** A patient from supabase/seed.sql, visible to the test resident (unit OR1). */
const SEEDED_PATIENT = 'E2E Patient One';

test.beforeEach(async ({ page }) => {
  // The "Add to Home Screen" banner (iPhone only) sits over the Add patient
  // button. Start each test as someone who has already dismissed it.
  await page.addInitScript(() => {
    try { localStorage.setItem('mediward_pwa_dismissed', String(Date.now())); } catch { /* private mode */ }
  });
});

// ── Helpers ──────────────────────────────────────────────────────────────────

/**
 * The page holds both the phone list and the desktop table; one of them is
 * always hidden by CSS. Match only what the user can actually see.
 */
function seededPatient(page: Page) {
  return page.getByText(SEEDED_PATIENT).filter({ visible: true }).first();
}

async function fillLogin(page: Page): Promise<void> {
  await page.goto('/#/login');
  await page.locator('input[type="email"]').fill(EMAIL!);
  await page.locator('input[type="password"]').fill(PASSWORD!);
  await page.locator('form button[type="submit"]').click();
}

/** Signs in and lands on the ward list, accepting the clinical disclaimer if it is asked for. */
async function signIn(page: Page): Promise<void> {
  await fillLogin(page);
  const accept = page.getByRole('button', { name: /accept & continue/i });
  const wardList = seededPatient(page);
  await expect(accept.or(wardList).first()).toBeVisible({ timeout: 30_000 });
  if (await accept.isVisible()) {
    await page.getByRole('checkbox').check();
    await accept.click();
  }
  await expect(wardList).toBeVisible({ timeout: 30_000 });
}

/** The input or textarea that follows a form label, e.g. "IP Number". */
function fieldAfterLabel(page: Page, label: string) {
  return page.locator(
    `xpath=//label[contains(normalize-space(.), "${label}")]/following-sibling::*[self::input or self::textarea][1]`,
  );
}

// ── SMOKE TEST 1: Sign in ────────────────────────────────────────────────────

test('1 · sign in → see own hospital\'s patients', async ({ page }) => {
  await fillLogin(page);

  // First sign-in of this login asks for the clinical disclaimer; later ones skip it.
  const accept = page.getByRole('button', { name: /accept & continue/i });
  const wardList = seededPatient(page);
  await expect(accept.or(wardList).first()).toBeVisible({ timeout: 30_000 });
  if (await accept.isVisible()) {
    await expect(accept).toBeDisabled();           // cannot skip without ticking the box
    await page.getByRole('checkbox').check();
    await accept.click();
  }

  // A seeded patient appears: sign-in worked AND the database let this user
  // read its own hospital's rows (row-level security).
  await expect(wardList).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('input[type="password"]')).toHaveCount(0);
});

// ── SMOKE TEST 2: Admit a patient ────────────────────────────────────────────

test('2 · admit new patient → it is saved and can be opened', async ({ page }) => {
  await signIn(page);

  await page.getByRole('button', { name: /add patient/i }).filter({ visible: true }).first().click();
  const form = page.getByRole('dialog', { name: 'Admit New Patient' });
  await expect(form).toBeVisible({ timeout: 10_000 });

  const ipNo = `TEST-E2E-${Date.now()}`;
  const name = `E2E Admitted ${ipNo.slice(-6)}`;

  // Step 1 — where: ward defaults to the first ward of the unit.
  await fieldAfterLabel(page, 'IP Number').fill(ipNo);
  await form.getByRole('button', { name: /next/i }).click();

  // Step 2 — who.
  await fieldAfterLabel(page, 'Patient Name').fill(name);
  await fieldAfterLabel(page, 'Age').fill('40');
  await fieldAfterLabel(page, 'Diagnosis').fill('Fake diagnosis for an automated test');
  await form.getByRole('button', { name: /next/i }).click();

  // Step 3 must be on screen with no consent dialog yet. "Next" on step 2 used
  // to submit the form in real browsers, opening consent over step 3 so the
  // patient could be admitted without its drug allergies (fixed in #133).
  await expect(form.getByText(/Drug Allergies/)).toBeVisible({ timeout: 5_000 });
  await expect(page.getByRole('dialog', { name: 'Patient Data Consent' })).toHaveCount(0);

  // Step 3 — the allergy question must be answered, then admit and record
  // consent (DPDP gate).
  await form.getByRole('button', { name: /admit patient/i }).click();
  await expect(form.getByText(/choose an answer for drug allergies/i)).toBeVisible();
  await form.getByRole('radio', { name: 'No known allergies' }).check();
  await form.getByRole('button', { name: /admit patient/i }).click();
  await page.getByRole('button', { name: /consent obtained/i }).click();
  await expect(form).toBeHidden({ timeout: 15_000 });

  // The patient's detail sheet, and the app's last-resort error screen. Opening
  // a just-admitted patient used to crash the app: the ward "Add patient"
  // button saved its click event as the admission source (fixed in #136).
  const detailSheet = page.getByRole('dialog', { name: 'Patient details' });
  const crashScreen = page.getByText('An unexpected error occurred');

  // 1. The way doctors open a patient: tap it in the ward list.
  await page.getByText(name).filter({ visible: true }).first().click();
  await expect(detailSheet.getByText(name).first()).toBeVisible({ timeout: 15_000 });
  await expect(crashScreen).toHaveCount(0);
  await page.goto('/#/dashboard'); // close the sheet
  await expect(detailSheet).toBeHidden({ timeout: 10_000 });

  // 2. Reload with the on-device copy of the ward list removed, so the list
  //    can only come from the database. The #136 bug kept a patient on screen
  //    that was never saved; it vanished on reload.
  await page.evaluate(() => {
    for (const key of Object.keys(localStorage)) {
      if (key.includes('patients_active_cache')) localStorage.removeItem(key);
    }
  });
  await page.reload();
  await expect(seededPatient(page)).toBeVisible({ timeout: 30_000 });

  // 3. Open it by its link (IP number) after the reload.
  await page.goto(`/#/dashboard/${ipNo}`);
  await expect(detailSheet.getByText(name).first()).toBeVisible({ timeout: 20_000 });
  await expect(crashScreen).toHaveCount(0);
});

// ── SMOKE TEST 3: Save a round note ──────────────────────────────────────────

test('3 · round mode → save a round note', async ({ page }) => {
  await signIn(page);

  await page.goto('/#/round-mode');
  await expect(page.getByRole('heading', { name: /start ward rounds/i })).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: /E2E Ward A/ }).filter({ visible: true }).first().click();

  const note = page.getByPlaceholder('Findings and plan…');
  await expect(note).toBeVisible({ timeout: 10_000 });
  // The round opens on the first bed of the strip; remember which one it is.
  const firstBed = await page.getByRole('button', { name: /^Jump to / }).first().getAttribute('aria-label');
  const text = `E2E smoke round note ${new Date().toISOString()}`;
  await note.fill(text);

  // "Done" saves this patient's note and moves to the next bed.
  await page.getByRole('button', { name: /^Done ·/ }).click();
  // Go back with the bed strip. (The "Previous patient" arrow ignores taps for
  // 0.4 s after a move, on purpose, so a double tap cannot skip a bed.)
  await page.getByRole('button', { name: firstBed!, exact: true }).click();

  // Back on the first patient: the server confirmed the note.
  await expect(page.getByPlaceholder('Findings and plan…')).toHaveValue(text, { timeout: 10_000 });
  await expect(page.getByRole('status').filter({ hasText: /^Saved/ })).toBeVisible({ timeout: 15_000 });
});
