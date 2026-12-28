import { test, expect } from '@playwright/test';

// Audit SEC-111: the app embeds no pages, so the browser must refuse any.
for (const tag of ['iframe', 'object'] as const) {
  test(`an embedded page is refused (${tag})`, async ({ page }) => {
    await page.goto('/');
    const blocked = await page.evaluate(
      name =>
        new Promise<string>(resolve => {
          document.addEventListener('securitypolicyviolation', e => resolve(e.effectiveDirective));
          setTimeout(() => resolve('not blocked'), 3000);
          const el = document.createElement(name);
          el.setAttribute(name === 'iframe' ? 'src' : 'data', '/manifest.webmanifest');
          document.body.appendChild(el);
        }),
      tag,
    );
    expect(blocked).toBe(tag === 'iframe' ? 'frame-src' : 'object-src');
  });
}
