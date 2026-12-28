/**
 * superAdminService.ts
 * Super-admin operations: list all hospitals, approve/reject/suspend/reactivate.
 * All functions require role = 'superadmin' — enforced by RLS + is_superadmin().
 */

import { supabase } from '../lib/supabase';

export interface HospitalRow {
  id: string;
  name: string;
  slug: string | null;
  plan: string;
  status: string;
  trialEndsAt: string | null;
  createdAt: string;
  adminEmail?: string;
  adminName?: string;
  department?: string;
}

/** Fetch all hospitals with their admin user's name and email. */
export async function fetchAllHospitals(): Promise<HospitalRow[]> {
  const { data, error } = await supabase
    .from('hospitals')
    .select('id, name, slug, plan, status, trial_ends_at, created_at')
    .order('created_at', { ascending: false });

  if (error) throw new Error(`fetchAllHospitals: ${error.message}`);

  const hospitals = (data ?? []) as Array<{
    id: string; name: string; slug: string | null; plan: string;
    status: string; trial_ends_at: string | null; created_at: string;
  }>;

  // Fetch the admin user for each hospital
  const { data: users } = await supabase
    .from('app_users')
    .select('hospital_id, email, name')
    .eq('role', 'admin');

  const adminByHospital: Record<string, { email: string; name: string }> = {};
  for (const u of users ?? []) {
    const row = u as { hospital_id: string; email: string; name: string };
    if (!adminByHospital[row.hospital_id]) {
      adminByHospital[row.hospital_id] = { email: row.email, name: row.name };
    }
  }

  // Fetch department from hospital_config per hospital
  const { data: configs } = await supabase
    .from('hospital_config')
    .select('hospital_id, department');
  const deptByHospital: Record<string, string> = {};
  for (const c of configs ?? []) {
    const row = c as { hospital_id: string; department: string };
    if (row.hospital_id) deptByHospital[row.hospital_id] = row.department;
  }

  return hospitals.map(h => ({
    id:          h.id,
    name:        h.name,
    slug:        h.slug,
    plan:        h.plan,
    status:      h.status,
    trialEndsAt: h.trial_ends_at,
    createdAt:   h.created_at,
    adminEmail:  adminByHospital[h.id]?.email,
    adminName:   adminByHospital[h.id]?.name,
    department:  deptByHospital[h.id],
  }));
}

export type HospitalStatus = 'active' | 'suspended' | 'rejected';

/** Open or stop a hospital's access. The database enforces it (get_my_hospital_id). */
export async function setHospitalStatus(hospitalId: string, status: HospitalStatus): Promise<void> {
  const { data, error } = await supabase
    .from('hospitals')
    .update({ status })
    .eq('id', hospitalId)
    .select('id');
  if (error) throw new Error(`setHospitalStatus: ${error.message}`);
  // The rules refuse by changing nothing, without an error.
  if (!data?.length) throw new Error('The hospital was not changed.');
}
