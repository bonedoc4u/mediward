/**
 * e2e/twoPeople.spec.ts — two people, two browsers, one patient (audit F3).
 *
 * A phone that saved late used to put its older copy over a colleague's work
 * while saying "All offline changes synced". The audit's own tests, kept for
 * good: whatever either person did must be in the database at the end.
 */
import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { signIn } from './helpers';

const PATIENT = { ipNo: 'TEST-E2E-002', bed: 'A2' };
interface Person { ctx: BrowserContext; page: Page; stored: () => Promise<Record<string, unknown>> }

async function person(browser: Browser): Promise<Person> {
  const ctx = await browser.newContext();
  await ctx.addInitScript(() => {
    try { localStorage.setItem('mediward_pwa_dismissed', String(Date.now())); } catch { /* private mode */ }
  });
  const page = await ctx.newPage();
  // The app's own sign-in headers, to read what the database really holds.
  let headers: Record<string, string> = {};
  page.on('request', r => {
    const h = r.headers();
    if (r.url().includes('/rest/v1/patients') && h.authorization) headers = { apikey: h.apikey, authorization: h.authorization };
  });
  await signIn(page);
  const stored = async () => {
    const url = `/rest/v1/patients?ip_no=eq.${PATIENT.ipNo}&select=mobile,comorbidities,todos`;
    // Playwright's own request can hang on a reused connection; the app is not involved.
    const read = () => ctx.request.get(url, { headers, timeout: 3_000 });
    const answer = await read().catch(read);
    return (await answer.json())[0] as Record<string, unknown>;
  };
  return { ctx, page, stored };
}

async function openInRoundMode(page: Page) {
  await page.goto('/#/round-mode');
  await page.getByRole('button', { name: /E2E Ward A/ }).filter({ visible: true }).first().click();
  await page.getByRole('button', { name: new RegExp(`^Jump to .*${PATIENT.bed}`) }).first().click();
  await expect(page.getByText('E2E Patient Two').filter({ visible: true }).first()).toBeVisible();
}

async function openPatient(page: Page) {
  await page.goto(`/#/dashboard/${PATIENT.ipNo}`);
  const sheet = page.getByRole('dialog', { name: 'Patient details' });
  await expect(sheet).toBeVisible({ timeout: 20_000 });
  return sheet;
}

const orderBox = (page: Page) => page.getByPlaceholder('New order / task…');
const orders = async (p: Person) => (((await p.stored()).todos ?? []) as { task: string }[]).map(t => t.task);

// Long enough for a second try of `stored`.
const SOON = { timeout: 15_000 };

test('orders: one phone was offline → both orders are kept', async ({ browser }) => {
  const [a, b] = [await person(browser), await person(browser)];
  await openInRoundMode(a.page); await openInRoundMode(b.page);
  const id = Date.now();

  await a.ctx.setOffline(true);
  await orderBox(b.page).fill(`Withhold anticoagulant ${id}`); await orderBox(b.page).press('Enter');
  await expect.poll(() => orders(b), SOON).toContain(`Withhold anticoagulant ${id}`);
  await orderBox(a.page).fill(`Repeat Hb ${id}`); await orderBox(a.page).press('Enter');
  await expect(a.page.getByText(`Repeat Hb ${id}`).filter({ visible: true }).first()).toBeVisible();
  await a.ctx.setOffline(false);

  await expect.poll(() => orders(b), { timeout: 45_000 }).toContain(`Repeat Hb ${id}`);
  expect(await orders(b)).toContain(`Withhold anticoagulant ${id}`);
  await a.ctx.close(); await b.ctx.close();
});

test('orders: both online at the same moment → none is lost', async ({ browser }) => {
  const [a, b] = [await person(browser), await person(browser)];
  await openInRoundMode(a.page); await openInRoundMode(b.page);
  const id = Date.now();
  const all: string[] = [];
  for (let i = 0; i < 3; i++) {
    const [mine, theirs] = [`A${i} ${id}`, `B${i} ${id}`];
    all.push(mine, theirs);
    await orderBox(a.page).fill(mine); await orderBox(b.page).fill(theirs);
    await Promise.all([orderBox(a.page).press('Enter'), orderBox(b.page).press('Enter')]);
    await expect.poll(() => orders(a), { timeout: 20_000 }).toEqual(expect.arrayContaining(all));
  }
  await a.ctx.close(); await b.ctx.close();
});

test('an offline change of the mobile number → a colleague\'s other changes stay', async ({ browser }) => {
  const [a, b] = [await person(browser), await person(browser)];
  const [sheetA, sheetB] = [await openPatient(a.page), await openPatient(b.page)];
  const comorbidity = `Fake condition ${Date.now()}`;
  const mobile = `9${String(Date.now()).slice(-9)}`;

  await a.ctx.setOffline(true);
  await sheetB.getByLabel('Edit Comorbidities & allergies').click();
  await sheetB.getByPlaceholder('Add custom comorbidity…').fill(comorbidity);
  await sheetB.getByRole('radio', { name: 'No known allergies' }).check();
  await sheetB.getByRole('button', { name: 'Save', exact: true }).click();
  await expect.poll(async () => (await b.stored()).comorbidities, SOON).toContain(comorbidity);

  await sheetA.getByLabel('Edit Demographics & admission').click();
  await sheetA.getByPlaceholder('Mobile (optional)').fill(mobile);
  await sheetA.getByRole('button', { name: 'Save', exact: true }).click();
  await a.ctx.setOffline(false);

  await expect.poll(async () => (await b.stored()).mobile, { timeout: 45_000 }).toBe(mobile);
  expect((await b.stored()).comorbidities).toContain(comorbidity);
  await a.ctx.close(); await b.ctx.close();
});
