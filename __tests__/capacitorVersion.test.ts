/**
 * Phone app framework (audit SEC-111).
 * Capacitor before 7.6.11 can load outside content as if it were the app
 * (GHSA-rvm3-566m-v7fv, completed by GHSA-jjx3-p5hf-mvvc).
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const read = (file: string) => fs.readFileSync(path.resolve(__dirname, '..', file), 'utf8');
const lockfile = read('pnpm-lock.yaml');

const installed = (name: string) =>
  [...lockfile.matchAll(new RegExp(`^  '@capacitor/${name}@(\\d+\\.\\d+\\.\\d+)[^']*':`, 'gm'))].map(m => m[1]);

const isSafe = (version: string) => {
  const [major, minor, patch] = version.split('.').map(Number);
  // Version 8 and later have their own fixed releases: check the notices, then update this test.
  return major === 7 && (minor > 6 || (minor === 6 && patch >= 11));
};

describe('Capacitor version', () => {
  it.each(['core', 'cli', 'android', 'ios'])('%s is 7.6.11 or a later 7.x', name => {
    const versions = installed(name);
    expect(versions.length).toBeGreaterThan(0);
    expect(versions.filter(v => !isSafe(v))).toEqual([]);
  });

  it.each([
    ['android', 'android/capacitor.settings.gradle'],
    ['ios', 'ios/App/Podfile'],
  ])('the %s project points at the installed version', (platform, file) => {
    const text = read(file);
    for (const name of [platform, 'core']) {
      const used = new Set([...text.matchAll(new RegExp(`@capacitor\\+${name}@(\\d+\\.\\d+\\.\\d+)`, 'g'))].map(m => m[1]));
      expect([...used]).toEqual([installed(name)[0]]);
    }
  });
});

describe('iPhone build check', () => {
  it('fails when the build fails', () => {
    const step = read('.github/workflows/ios-build.yml').split('Verify Xcode build')[1] ?? '';
    expect(step).toContain('set -o pipefail');
    expect(step).not.toContain('|| true');
  });
});
