// @ts-nocheck — Deno runtime; types not available in the Node/tsc toolchain
/**
 * parse-admission-slip — Supabase Edge Function
 * Reads a photographed case sheet cover with the Claude Vision API.
 * This file only connects things; the rules are in handle.ts (unit-tested).
 *
 * Environment variables required (set via Supabase Dashboard → Settings → Edge Functions):
 *   ANTHROPIC_API_KEY — Anthropic API key (server-side only, never in client bundle)
 *
 * Deploy:
 *   npx supabase functions deploy parse-admission-slip --no-verify-jwt
 *   (the login is verified in handle.ts)
 */

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { handleSlip } from './handle.ts';
import { readSlip } from './readSlip.ts';

const ALLOWED_ORIGINS = [
  'https://mediward.vercel.app',
  'https://mediward.app',
  'capacitor://localhost',   // iOS Capacitor
  'https://localhost',       // Android Capacitor (Capacitor v5+)
  'http://localhost',        // Android Capacitor (older / some configs)
  'http://localhost:5173',   // Vite dev server
  'http://localhost:3000',
];

function getCorsHeaders(origin: string | null): Record<string, string> {
  // Allow any localhost variant (covers all Capacitor WebView origins)
  const isAllowed = origin != null && (
    ALLOWED_ORIGINS.includes(origin) ||
    /^https?:\/\/localhost(:\d+)?$/.test(origin)
  );
  const allowedOrigin = isAllowed ? origin! : ALLOWED_ORIGINS[0];
  return {
    'Access-Control-Allow-Origin': allowedOrigin,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin',
  };
}

Deno.serve(async (req: Request) => {
  const cors = getCorsHeaders(req.headers.get('origin'));
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });

  const url = Deno.env.get('SUPABASE_URL')!;
  const options = { auth: { autoRefreshToken: false, persistSession: false } };
  // As the caller: the database decides who they are and what they may do.
  const asCaller = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, {
    ...options, global: { headers: { Authorization: req.headers.get('authorization') ?? '' } },
  });
  // Only to count scans: most staff may not read the audit log.
  const asServer = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, options);

  const { status, body } = await handleSlip(req, {
    callerId: async () => (await asCaller.auth.getUser()).data.user?.id ?? null,
    mayAdmit: async () => {
      const { data, error } = await asCaller.rpc('current_user_can', { p_permission: 'patient:add' });
      if (error) throw new Error('permission check failed');
      return data === true;
    },
    scansSince: async (userId, since) => {
      const { count, error } = await asServer.from('audit_log').select('id', { count: 'exact', head: true })
        .eq('user_id', userId).eq('entity', 'admission_slip').gte('created_at', since.toISOString());
      if (error || count === null) throw new Error('scan count failed');
      return count;
    },
    logScan: async details => {
      const { error } = await asCaller.rpc('insert_audit_event', {
        p_action: 'EXPORT', p_entity: 'admission_slip', p_entity_id: '', p_details: details,
      });
      if (error) throw new Error('audit log failed');
    },
    read: (photo, comorbidityMap) => readSlip(photo, comorbidityMap, Deno.env.get('ANTHROPIC_API_KEY'), fetch),
  });
  return new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
});
