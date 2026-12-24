# Browser smoke tests (Playwright)

Tests of what a ward round depends on: **sign in**, **admit a patient**,
**save a round note** (`smoke.spec.ts`), and two people changing one patient at
the same time or with one phone offline (`twoPeople.spec.ts`). Each runs twice:

| Project         | Engine                     | Screen          |
|-----------------|----------------------------|-----------------|
| `iphone-webkit` | WebKit (Safari's engine)   | iPhone 14       |
| `chromium`      | Chromium                   | Desktop Chrome  |

## On every pull request

`.github/workflows/e2e.yml` does it all inside the CI machine and throws it away
afterwards — it never touches production or the dev project:

1. starts a local Supabase built from `supabase/migrations/`;
2. creates one login with a random email and password (hidden from the logs);
3. loads the fake data in `supabase/seed.sql` ("E2E TEST HOSPITAL (fake data)");
4. builds the app with `vite build --mode e2e`;
5. runs the tests. If one fails, screenshots and videos are attached to the run
   as `playwright-report`.

`--mode e2e` changes two things, and only in that mode: the build accepts
`http://localhost:<port>` as the database address, and `vite preview` forwards
`/auth`, `/rest`, `/storage`, `/functions` and `/realtime` to the local
Supabase. The app therefore only ever calls its own address, so the security
policy (CSP) in `index.html` stays exactly as in production.

## Limits

Playwright's WebKit on Linux is Safari's engine, not an iPhone: it catches
layout, CSS and JavaScript differences, but not iOS-only things such as the
on-screen keyboard or the home-screen app.

## Running on your Mac

Needs a local Supabase with the seed and a login (same steps as the workflow),
then:

```bash
pnpm exec playwright install webkit chromium
VITE_SUPABASE_URL=http://localhost:4173 VITE_SUPABASE_ANON_KEY=<local anon key> pnpm exec vite build --mode e2e
TEST_USER_EMAIL=<login> TEST_USER_PASSWORD=<password> pnpm exec playwright test --project=iphone-webkit
```

If your local Supabase is not on port 54321, set `E2E_SUPABASE_TARGET`
(e.g. `http://127.0.0.1:55321`). To run against a deployed site instead, set
`PLAYWRIGHT_BASE_URL`; Playwright then starts no server of its own.
