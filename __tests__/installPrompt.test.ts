/**
 * iPhone Safari showed two install prompts (iPhone check, 11 Dec 2026): a
 * banner after 8 s and a full-screen guide after 30 s that covered the screen
 * mid-round, each closed separately.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { installPromptDismissed, dismissInstallPrompt } from '../src/features/install/installPrompt';

const read = (f: string) => fs.readFileSync(path.resolve(__dirname, '..', f), 'utf8');

describe('install prompt', () => {
  beforeEach(() => localStorage.clear());

  it('is offered until closed', () => {
    expect(installPromptDismissed(localStorage)).toBe(false);
  });
  it('stays closed for good once closed', () => {
    dismissInstallPrompt(localStorage, 0); // long ago: no expiry
    expect(installPromptDismissed(localStorage)).toBe(true);
  });
  it('honours a close of the old full-screen guide', () => {
    localStorage.setItem('mediward_ios_install_dismissed', '1');
    expect(installPromptDismissed(localStorage)).toBe(true);
  });
  it('never opens the full-screen guide on a timer', () => {
    const app = read('App.tsx');
    expect(app).not.toContain('IosInstallModal');
    expect(app).not.toContain('setShowIosInstall');
  });
  it('opens the guide only from the banner, and closing it closes the banner too', () => {
    const banner = read('components/PwaInstallBanner.tsx');
    expect(banner).toContain('onClick={() => setShowGuide(true)}');
    expect(banner).toContain('<IosInstallModal onClose={handleDismiss} />');
  });
});
