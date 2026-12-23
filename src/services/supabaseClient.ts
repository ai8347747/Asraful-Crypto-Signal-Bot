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
    return String(meta?.env?.[name] ?? '').trim();
  } catch {
    return '';
  }
}

function stripWrappingQuotes(value: string): string {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function isPlaceholderValue(value: string): boolean {
  if (!value) return true;
  return /^(your[_-]|my[_-]|replace[_-]|placeholder|xxx+)/i.test(value);
}

export interface SupabaseBrowserConfig {
  url: string;
  anonKey: string;
  configured: boolean;
  issue?: string;
}

export function getSupabaseBrowserConfig(): SupabaseBrowserConfig {
  const rawUrl = stripWrappingQuotes(getSafeEnv('VITE_SUPABASE_URL')).replace(/\/+$/, '');
  const anonKey = stripWrappingQuotes(getSafeEnv('VITE_SUPABASE_ANON_KEY'));

  if (!rawUrl && !anonKey) {
    return {
      url: '',
      anonKey: '',
      configured: false,
      issue: 'VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY are not set in the browser bundle (using /api/acsb/signals server proxy).',
    };
  }
  if (!rawUrl || isPlaceholderValue(rawUrl)) {
    return {
      url: '',
      anonKey: '',
      configured: false,
      issue: 'VITE_SUPABASE_URL is missing or still a placeholder value.',
    };
  }
  if (!anonKey || isPlaceholderValue(anonKey)) {
    return {
      url: '',
      anonKey: '',
      configured: false,
      issue: 'VITE_SUPABASE_ANON_KEY is missing or still a placeholder value.',
    };
  }

  let validUrl = '';
  try {
    const parsed = new URL(rawUrl);
    const isLocal =
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
    if (parsed.protocol !== 'https:' && !isLocal) {
      return {
        url: '',
        anonKey: '',
        configured: false,
        issue: `VITE_SUPABASE_URL must use https:// (got ${parsed.protocol}//${parsed.host}).`,
      };
    }
    validUrl = parsed.origin;
  } catch {
    return {
      url: '',
      anonKey: '',
      configured: false,
      issue: 'VITE_SUPABASE_URL is not a valid URL (expected https://<project-ref>.supabase.co).',
    };
  }

  return {
    url: validUrl,
    anonKey,
    configured: true,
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
