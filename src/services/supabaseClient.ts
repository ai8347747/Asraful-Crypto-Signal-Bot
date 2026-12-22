/**
 * Browser-Safe Supabase Client (Postgres + Realtime)
 *
 * Reads public anon credentials ONLY from `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY`.
 * NEVER places or reads `SUPABASE_SERVICE_ROLE_KEY` in client code.
 * Access is protected by Row Level Security (public read-only for dashboard tables).
 */

import { createClient, type SupabaseClient } from '@supabase/supabase-js';

let browserClient: SupabaseClient | null = null;
let browserConfigKey = '';

function getSafeEnv(name: string): string {
  try {
    const meta = import.meta as unknown as { env?: Record<string, string | undefined> };
    return String(meta?.env?.[name] || '').trim();
  } catch {
    return '';
  }
}

export function getSupabaseBrowserConfig(): { url: string; anonKey: string; configured: boolean } {
  const rawUrl = getSafeEnv('VITE_SUPABASE_URL').replace(/\/+$/, '');
  const anonKey = getSafeEnv('VITE_SUPABASE_ANON_KEY');
  let validUrl = '';
  if (rawUrl) {
    try {
      const parsed = new URL(rawUrl);
      const isLocal =
        parsed.protocol === 'http:' &&
        (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
      if (parsed.protocol === 'https:' || isLocal) {
        validUrl = parsed.origin;
      }
    } catch {
      validUrl = '';
    }
  }
  return {
    url: validUrl,
    anonKey,
    configured: Boolean(validUrl && anonKey),
  };
}

export function isSupabaseBrowserConfigured(): boolean {
  return getSupabaseBrowserConfig().configured;
}

export function getSupabaseBrowserClient(): SupabaseClient | null {
  const cfg = getSupabaseBrowserConfig();
  if (!cfg.configured) return null;

  const sig = `${cfg.url}|${cfg.anonKey.slice(0, 12)}|${cfg.anonKey.length}`;
  if (browserClient && browserConfigKey === sig) {
    return browserClient;
  }

  browserClient = createClient(cfg.url, cfg.anonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
    realtime: {
      params: {
        eventsPerSecond: 10,
      },
    },
  });
  browserConfigKey = sig;
  return browserClient;
}
