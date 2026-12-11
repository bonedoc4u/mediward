/**
 * The build-time env check must keep refusing a non-Supabase database URL in
 * production builds. Only browser-test builds (`--mode e2e`) may point at
 * http://localhost, where `vite preview` forwards to a throwaway local stack.
 */
import { describe, it, expect } from 'vitest';
import type { ResolvedConfig } from 'vite';
import { envCheckPlugin } from '../plugins/vite-plugin-env-check';

const JWT = 'eyJ' + 'a'.repeat(120);

function runCheck(url: string, allowLocalSupabase?: boolean) {
  const plugin = envCheckPlugin(allowLocalSupabase === undefined ? undefined : { allowLocalSupabase });
  const config = {
    command: 'build',
    env: { VITE_SUPABASE_URL: url, VITE_SUPABASE_ANON_KEY: JWT },
    logger: { info: () => {} },
  } as unknown as ResolvedConfig;
  const hook = plugin.configResolved as (c: ResolvedConfig) => void;
  return () => hook(config);
}

describe('envCheckPlugin', () => {
  it('accepts a hosted Supabase URL', () => {
    expect(runCheck('https://abc.supabase.co')).not.toThrow();
  });

  it('rejects localhost by default (production builds)', () => {
    expect(runCheck('http://localhost:4173')).toThrow(/VITE_SUPABASE_URL/);
  });

  it('accepts http://localhost:<port> only when allowLocalSupabase is on', () => {
    expect(runCheck('http://localhost:4173', true)).not.toThrow();
  });

  it('still rejects other hosts even with allowLocalSupabase on', () => {
    expect(runCheck('http://evil.example.com', true)).toThrow(/VITE_SUPABASE_URL/);
    expect(runCheck('http://localhost.evil.com:80', true)).toThrow(/VITE_SUPABASE_URL/);
  });
});
