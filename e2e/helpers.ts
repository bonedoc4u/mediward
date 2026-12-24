/** Shared by the browser tests. Needs a test login; see README.md. */
import { expect, type Page } from '@playwright/test';

const EMAIL    = process.env.TEST_USER_EMAIL;
const PASSWORD = process.env.TEST_USER_PASSWORD;
if (!EMAIL || !PASSWORD) {
  throw new Error('TEST_USER_EMAIL and TEST_USER_PASSWORD env vars are required — do not hardcode credentials');
}

/** A patient from supabase/seed.sql, visible to the test resident (unit OR1). */
const SEEDED_PATIENT = 'E2E Patient One';

/**
 * The page holds both the phone list and the desktop table; one of them is
 * always hidden by CSS. Match only what the user can actually see.
 */
export function seededPatient(page: Page) {
  return page.getByText(SEEDED_PATIENT).filter({ visible: true }).first();
}

export async function fillLogin(page: Page): Promise<void> {
  await page.goto('/#/login');
  await page.locator('input[type="email"]').fill(EMAIL!);
  await page.locator('input[type="password"]').fill(PASSWORD!);
  await page.locator('form button[type="submit"]').click();
}

/** Signs in and lands on the ward list, accepting the clinical disclaimer if it is asked for. */
export async function signIn(page: Page): Promise<void> {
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
export function fieldAfterLabel(page: Page, label: string) {
  return page.locator(
    `xpath=//label[contains(normalize-space(.), "${label}")]/following-sibling::*[self::input or self::textarea][1]`,
  );
}
