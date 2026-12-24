/**
 * e2e/takenBed.spec.ts — a bed someone is already in (audit F9).
 *
 * Two patients could be put in one bed without a word. Patient One (A1) and
 * Patient Two (A2) are in E2E Ward A, and
 * so is a patient of unit OR2 (A7) whom the test resident does not see. No test here leaves a patient moved.
 */
import { test, expect, type Page } from '@playwright/test';
import { fieldAfterLabel, signIn } from './helpers';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    try { localStorage.setItem('mediward_pwa_dismissed', String(Date.now())); } catch { /* private mode */ }
  });
  await signIn(page);
});

const question = (page: Page) => page.getByRole('dialog', { name: /^Bed .* is taken$/ });

async function openTwo(page: Page) {
  await page.goto('/#/dashboard/TEST-E2E-002');
  await expect(page.getByRole('dialog', { name: 'Patient details' })).toBeVisible({ timeout: 20_000 });
}

async function moveTwoTo(page: Page, bed: string) {
  await page.getByRole('button', { name: 'More actions' }).filter({ visible: true }).last().click();
  await page.getByRole('menuitem', { name: 'Move bed' }).click();
  await page.getByPlaceholder('Bed number').fill(bed);
  await page.getByRole('button', { name: 'Confirm move' }).click();
}

test('Move bed: says who is in it, and moves nobody until answered', async ({ page }) => {
  const saves: string[] = [];
  page.on('request', r => { if (r.url().includes('/rest/v1/') && r.method() === 'PATCH') saves.push(r.url()); });
  await openTwo(page);
  await moveTwoTo(page, 'a01');
  await expect(question(page)).toContainText('E2E Patient One, 45 M, E2E Ward A bed A1');
  await page.getByRole('button', { name: 'Choose another bed' }).click(); // a real tap, over the open patient sheet
  await expect(question(page)).toBeHidden();
  await expect(page.getByRole('button', { name: 'Confirm move' })).toBeVisible();
  expect(saves).toEqual([]);
});

test('Move bed: another unit\'s patient holds the bed, but is not named', async ({ page }) => {
  await openTwo(page);
  await moveTwoTo(page, 'A7');
  await expect(question(page)).toContainText('a patient in unit OR2');
  await expect(page.getByText('E2E Patient Four')).toHaveCount(0);
});

test('Move bed: with no signal it still checks the patients on this phone', async ({ page, context }) => {
  await openTwo(page);
  await context.setOffline(true);
  await moveTwoTo(page, 'A1');
  await expect(question(page)).toContainText('E2E Patient One');
  await context.setOffline(false);
});

test('Admission: a taken bed is said on the first step', async ({ page }) => {
  await page.getByRole('button', { name: /add patient/i }).filter({ visible: true }).first().click();
  await fieldAfterLabel(page, 'IP Number').fill('TEST-BED-CHECK');
  await fieldAfterLabel(page, 'Bed').fill('A1');
  await page.getByRole('button', { name: /next/i }).click();
  await expect(question(page)).toContainText('E2E Patient One');
  await page.getByRole('button', { name: 'Choose another bed' }).click();
  await expect(page.getByText('Choose another bed.')).toBeVisible();
  await expect(fieldAfterLabel(page, 'IP Number')).toHaveValue('TEST-BED-CHECK');
});
