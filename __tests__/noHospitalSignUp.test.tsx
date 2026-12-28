/**
 * Audit SEC-109: hospital sign-up was taken out of the app in June 2026, but its
 * leftovers still reached a live server function that was never in this repo.
 */
import React from 'react';
import fs from 'fs';
import path from 'path';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';

const h = vi.hoisted(() => ({ fetchAllHospitals: vi.fn() }));
vi.mock('../contexts/AppContext', () => ({ useAuth: () => ({ user: { name: 'Test Owner' }, logout: vi.fn() }) }));
vi.mock('../lib/supabase', () => ({ supabase: {} }));
vi.mock('../services/superAdminService', () => ({
  fetchAllHospitals: h.fetchAllHospitals, approveHospital: vi.fn(), rejectHospital: vi.fn(), toggleSuspendHospital: vi.fn(),
}));

import SuperAdminPanel from '../components/SuperAdminPanel';

const SKIP = new Set(['node_modules', 'dist', 'android', 'ios', '.git', '.claude', 'docs', 'audit', 'supabase', '__tests__', 'e2e']);
const sourceFiles = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap(f =>
  SKIP.has(f.name) || f.isSymbolicLink() ? []
    : f.isDirectory() ? sourceFiles(path.join(dir, f.name))
    : /\.tsx?$/.test(f.name) ? [path.join(dir, f.name)] : []);

describe('no hospital sign-up in the app', () => {
  it('nothing calls the sign-up function or creates invite codes', () => {
    const files = sourceFiles(process.cwd());
    expect(files.length).toBeGreaterThan(100);
    const leftovers = files.filter(f => /register-hospital|register_hospital|from\(\s*['"]invites['"]/.test(fs.readFileSync(f, 'utf-8')));
    expect(leftovers.map(f => path.relative(process.cwd(), f))).toEqual([]);
  });

  describe('the superadmin panel', () => {
    beforeEach(() => {
      h.fetchAllHospitals.mockReset().mockResolvedValue([
        { id: 'h1', name: 'Fake Hospital', department: 'DEPARTMENT OF FAKE', status: 'active', plan: 'trial', createdAt: '2026-03-02T00:00:00Z' },
      ]);
    });
    const show = async () => { await act(async () => { render(<SuperAdminPanel />); }); };

    it('offers no invites, and still lists the hospitals', async () => {
      await show();
      expect(screen.queryByText(/invite/i)).toBeNull();
      expect(screen.getByText('Fake Hospital')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: /Templates/ }));
      expect(screen.getAllByText(/\d+ Departments/).length).toBeGreaterThan(0);
    });

    it('Refresh reads the hospitals again', async () => {
      await show();
      await act(async () => { fireEvent.click(screen.getByTitle('Refresh')); });
      expect(h.fetchAllHospitals).toHaveBeenCalledTimes(2);
    });
  });
});
