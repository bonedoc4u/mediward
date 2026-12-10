/**
 * AddPatientFab — the phone ward list's "Add patient" button, in thumb reach
 * above the tab bar. It shrinks to a round ＋ while the list scrolls down (it
 * used to cover the card underneath) and grows back on the way up or at the
 * top. The accessible name is "Add patient" in both shapes.
 */
import React, { useEffect, useRef, useState } from 'react';
import { UserPlus } from 'lucide-react';
import { nextFabCollapsed } from './fabCollapse';

interface Props {
  onClick: () => void;
}

const AddPatientFab: React.FC<Props> = ({ onClick }) => {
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

  return (
    <button
      type="button"
      onClick={onClick}
      aria-label="Add patient"
      data-collapsed={collapsed || undefined}
      className={`md:hidden fixed right-4 z-30 h-14 flex items-center justify-center gap-2 rounded-full bg-accent hover:bg-accent-pressed active:bg-accent-pressed text-white font-semibold shadow-lg transition-[width,padding,background-color] duration-200 ease-out motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 ${
        collapsed ? 'w-14 px-0' : 'px-5'
      }`}
      style={{ bottom: 'var(--fab-bottom)' }}
    >
      <UserPlus className="w-5 h-5 shrink-0" aria-hidden="true" />
      {!collapsed && <span className="whitespace-nowrap">Add patient</span>}
    </button>
  );
};

export default AddPatientFab;
