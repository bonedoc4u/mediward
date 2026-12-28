/**
 * How the Android app reaches phones. The first release process changed the live
 * database on every release, without a backup or approval, and published a
 * release even when the app had failed to build.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(__dirname, '..');
const read = (file: string) => fs.readFileSync(path.join(root, file), 'utf8');
const folder = '.github/workflows';
const workflows = fs.readdirSync(path.join(root, folder)).map(f => [f, read(`${folder}/${f}`)] as const);
const release = read(`${folder}/android-release.yml`);
/** The text of one job, up to the next one. */
const job = (name: string) => new RegExp(`\\n  ${name}:\\n([\\s\\S]*?)(?=\\n  \\w+:\\n|$)`).exec(release)?.[1] ?? '';

describe('GitHub workflows', () => {
  it.each(workflows)('%s never changes a hosted database', (_file, text) => {
    expect(text).not.toMatch(/supabase\s+(db push|link|migration up)|PROD_DB_PASSWORD|SUPABASE_ACCESS_TOKEN/);
  });

  it.each(workflows.filter(([, t]) => t.includes('gradlew')))('%s builds with Java 21, as Capacitor 7 needs', (_file, text) => {
    expect(text.match(/java-version: '(\d+)'/g)).toEqual(["java-version: '21'"]);
  });

  it('test builds, which reach the live database, are not handed out', () => {
    expect(read(`${folder}/android-build.yml`)).not.toContain('upload-artifact');
  });
});

describe('Android release', () => {
  it('is only signed after every check and the phone test passed', () => {
    expect(job('build')).toContain('needs: [checks, phone]');
    expect(job('phone')).toContain('android-phone-test.yml');
    expect(job('draft')).toContain('needs: build');
    expect(release).not.toContain('continue-on-error');
  });

  it('checks the finished app, and stays a draft until someone publishes it', () => {
    expect(job('build')).toContain('scripts/android/check-apk.sh');
    expect(job('draft')).toContain('--draft');
  });

  it('signing keys cannot be committed', () => {
    const ignored = read('android/.gitignore').split('\n');
    for (const rule of ['*.jks', '*.keystore', '*.p12', 'keystore.properties']) expect(ignored).toContain(rule);
  });
});
