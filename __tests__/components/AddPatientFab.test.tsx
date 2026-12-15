/**
 * The phone ward list's floating "Add patient" button.
 * Before: a 175px-wide "Add patient" pill that shrank only while scrolling
 * down and grew back at the top, where it covered the third patient's card
 * and their Labs button on the first screen.
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import AddPatientFab from '../../src/features/ward/AddPatientFab';

describe('Add patient button (phone ward list)', () => {
  it('is a round 56px button with no words, still named "Add patient"', () => {
    render(<AddPatientFab onClick={() => {}} />);
    const btn = screen.getByRole('button', { name: 'Add patient' });
    expect(btn.className).toContain('w-14');
    expect(btn.className).toContain('h-14');
    expect(btn.className).toContain('rounded-full');
    expect(btn.textContent).toBe('');                          // icon only
    expect(btn.className).toContain('md:hidden');
  });

  it('stays round at the top of the list and after scrolling back up', () => {
    render(<AddPatientFab onClick={() => {}} />);
    act(() => {
      Object.defineProperty(window, 'scrollY', { value: 600, configurable: true });
      window.dispatchEvent(new Event('scroll'));
      Object.defineProperty(window, 'scrollY', { value: 0, configurable: true });
      window.dispatchEvent(new Event('scroll'));
    });
    const btn = screen.getByRole('button', { name: 'Add patient' });
    expect(btn.className).toContain('w-14');
    expect(btn.textContent).toBe('');
  });

  it('opens Add patient when tapped', () => {
    const onClick = vi.fn();
    render(<AddPatientFab onClick={onClick} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add patient' }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});
