/**
 * Whether a phone's floating button should be its small round shape: while
 * the page scrolls down it shrinks so it stops covering what is underneath,
 * and grows back on the way up or near the top (fabCollapse.ts). Used by
 * the procedure list's "Pending". (The ward list's "Add patient" is always
 * round now, so it no longer needs this.)
 */
import { useEffect, useRef, useState } from 'react';
import { nextFabCollapsed } from './fabCollapse';

export function useFabCollapsed(): boolean {
  const [collapsed, setCollapsed] = useState(false);
  const lastY = useRef(0);

  useEffect(() => {
    lastY.current = window.scrollY;
    let frame = 0;
    const onScroll = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const y = window.scrollY;
        setCollapsed(was => nextFabCollapsed(lastY.current, y, was));
        lastY.current = y;
      });
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => { window.removeEventListener('scroll', onScroll); cancelAnimationFrame(frame); };
  }, []);

  return collapsed;
}
