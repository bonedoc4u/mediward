/**
 * Regression (iPhone check, 11 Dec 2026): the "Add to Home Screen" banner
 * covered the Add patient button for as long as it showed. The banner now
 * publishes its height as --install-banner-height, which --fab-bottom and
 * --content-bottom-pad add, and removes it when it goes away.
 */
import React from 'react';
import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, act, fireEvent, screen } from '@testing-library/react';
import PwaInstallBanner, { BANNER_HEIGHT_VAR } from '../../components/PwaInstallBanner';

const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const root = document.documentElement;
const bannerHeight = () => root.style.getPropertyValue(BANNER_HEIGHT_VAR);

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  root.style.removeProperty(BANNER_HEIGHT_VAR);
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(IPHONE_UA);
  window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() });
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(132);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('PwaInstallBanner — makes room for the Add patient button', () => {
  it('publishes its height while it shows, so the button can move above it', () => {
    render(<PwaInstallBanner />);
    expect(bannerHeight()).toBe('');            // not shown yet

    act(() => { vi.advanceTimersByTime(8000); });

    expect(screen.getByRole('banner')).toBeTruthy();
    expect(bannerHeight()).toBe('132px');
  });

  it('removes it once dismissed, so the button drops back down', () => {
    render(<PwaInstallBanner />);
    act(() => { vi.advanceTimersByTime(8000); });

    fireEvent.click(screen.getByLabelText('Dismiss install banner'));

    expect(screen.queryByRole('banner')).toBeNull();
    expect(bannerHeight()).toBe('');
  });

  it('the Add patient button and the end of the list add the banner height', () => {
    // App.tsx and index.css are not loaded in jsdom; read the sources instead.
    for (const file of ['App.tsx', 'index.css']) {
      const src = readFileSync(file, 'utf8');
      expect(src).toMatch(/--fab-bottom: calc\([^;]*var\(--install-banner-height, 0px\)/);
      expect(src).toMatch(/--content-bottom-pad: calc\([^;]*var\(--install-banner-height, 0px\)/);
    }
  });
});
