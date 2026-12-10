/**
 * Whether a phone's floating button should be its small round shape: while
 * the page scrolls down it shrinks so it stops covering what is underneath,
 * and grows back on the way up or near the top (fabCollapse.ts). Shared by
 * the ward list's "Add patient" and the procedure list's "Pending".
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
