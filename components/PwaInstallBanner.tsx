/**
 * PwaInstallBanner.tsx
 *
 * Prompts users to install MediWard as a PWA (home screen app).
 * Handles two distinct flows:
 *
 *   Android / Chrome / Edge — captures the `beforeinstallprompt` event and
 *   shows a one-tap install button.
 *
 *   iOS Safari — `beforeinstallprompt` is never fired on iOS. Instead we
 *   detect the platform and show a manual instruction banner ("Tap Share →
 *   Add to Home Screen").
 *
 * This is the only install prompt. On iPhone, "Show me how" opens the
 * step-by-step guide (IosInstallModal). Closing the banner or the guide
 * stops both for good (installPrompt.ts); never shown when already installed.
 *
 * While it shows, the banner publishes its height as --install-banner-height
 * on <html>. --fab-bottom and --content-bottom-pad (App.tsx) add it, so the
 * Add patient button and the end of the list move up above the banner instead
 * of sitting under it (iPhone check, 11 Dec 2026).
 */

import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { X, Download, Share } from 'lucide-react';
import IosInstallModal from './IosInstallModal';
import { installPromptDismissed, dismissInstallPrompt } from '../src/features/install/installPrompt';

// ─── platform detection ────────────────────────────────────────────────────

function isIos(): boolean {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) && !(window as any).MSStream;
}

function isStandalone(): boolean {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (window.navigator as any).standalone === true
  );
}

export const BANNER_HEIGHT_VAR = '--install-banner-height';

/** Keep --install-banner-height equal to the element's height while it is on screen. */
function usePublishHeight(ref: React.RefObject<HTMLElement | null>, active: boolean): void {
  useLayoutEffect(() => {
    const el = ref.current;
    const root = document.documentElement;
    if (!active || !el) return;
    // offsetHeight is 0 while hidden (md:hidden on tablets and computers).
    const publish = () => root.style.setProperty(BANNER_HEIGHT_VAR, `${el.offsetHeight}px`);
    publish();
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(publish) : null;
    observer?.observe(el);
    return () => {
      observer?.disconnect();
      root.style.removeProperty(BANNER_HEIGHT_VAR);
    };
  }, [ref, active]);
}

// ─── component ────────────────────────────────────────────────────────────

const PwaInstallBanner: React.FC = () => {
  // Android: deferred native install prompt
  const [deferredPrompt, setDeferredPrompt] = useState<any>(null);
  // Which banner type to show: null = hidden
  const [mode, setMode] = useState<'android' | 'ios' | null>(null);
  // iPhone: the step-by-step guide, opened from the banner
  const [showGuide, setShowGuide] = useState(false);
  const bannerRef = useRef<HTMLDivElement>(null);
  usePublishHeight(bannerRef, !!mode && !showGuide);

  useEffect(() => {
    // Never show if already installed or dismissed
    if (isStandalone() || installPromptDismissed(localStorage)) return;

    if (isIos()) {
      // Show iOS manual instructions after a short delay
      const t = setTimeout(() => setMode('ios'), 8000);
      return () => clearTimeout(t);
    }

    // Android / Chrome: listen for the browser's install prompt
    const handler = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e);
      // Show after 20 s to avoid being intrusive on first load
      setTimeout(() => setMode('android'), 20000);
    };

    window.addEventListener('beforeinstallprompt', handler);

    // Hide once actually installed
    const onInstalled = () => {
      setMode(null);
      setDeferredPrompt(null);
    };
    window.addEventListener('appinstalled', onInstalled);

    return () => {
      window.removeEventListener('beforeinstallprompt', handler);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const handleInstall = async () => {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') setMode(null);
    setDeferredPrompt(null);
  };

  const handleDismiss = () => {
    dismissInstallPrompt(localStorage);
    setShowGuide(false);
    setMode(null);
  };

  if (!mode) return null;
  if (showGuide) return <IosInstallModal onClose={handleDismiss} />;

  return (
    <div
      ref={bannerRef}
      className="md:hidden fixed left-0 right-0 z-[45] px-3 pb-2"
      style={{ bottom: 'calc(var(--bottom-nav-height) + var(--safe-area-bottom))' }}
      role="banner"
      aria-live="polite"
    >
      <div className="bg-teal-800 text-white rounded-xl shadow-xl p-3.5 flex items-start gap-3 animate-in slide-in-from-bottom-4 duration-300">

        {/* Icon */}
        <div className="shrink-0 mt-0.5">
          {mode === 'android'
            ? <Download className="w-5 h-5 text-teal-200" />
            : <Share className="w-5 h-5 text-teal-200" />}
        </div>

        {/* Content */}
        <div className="flex-1 min-w-0">
          {mode === 'android' ? (
            <>
              <p className="text-sm font-bold leading-snug">Install MediWard</p>
              <p className="text-xs text-teal-200 mt-0.5 leading-snug">
                Add to your home screen for instant bedside access, even offline.
              </p>
              <button
                onClick={handleInstall}
                className="mt-2 px-3 py-1 bg-white text-teal-800 text-xs font-bold rounded-lg hover:bg-teal-50 active:scale-95 transition-all"
              >
                Add to Home Screen
              </button>
            </>
          ) : (
            <>
              <p className="text-sm font-bold leading-snug">Add to Home Screen</p>
              <p className="text-xs text-teal-200 mt-0.5 leading-snug">
                Tap <span className="font-bold">Share</span> then{' '}
                <span className="font-bold">"Add to Home Screen"</span> for the best bedside experience.
              </p>
              <button
                onClick={() => setShowGuide(true)}
                className="mt-1.5 -ml-1 min-h-11 px-1 inline-flex items-center gap-1.5 text-teal-100 text-xs font-bold underline underline-offset-2"
              >
                <Share className="w-3.5 h-3.5" aria-hidden="true" /> Show me how
              </button>
            </>
          )}
        </div>

        {/* Dismiss */}
        <button
          onClick={handleDismiss}
          aria-label="Dismiss install banner"
          className="shrink-0 -m-2 min-w-11 min-h-11 flex items-center justify-center text-teal-300 hover:text-white hover:bg-teal-700 rounded-lg transition-colors"
        >
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
};

export default PwaInstallBanner;
