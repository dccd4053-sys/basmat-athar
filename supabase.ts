import { createClient, SupabaseClient } from '@supabase/supabase-js';

export type SupabaseConfigState =
  | 'ready'
  | 'unconfigured'
  | 'partial'
  | 'invalid_url'
  | 'rejected_secret_key';

export type SupabaseKeySource = 'publishable' | 'anon' | 'none';

export interface SupabaseConfigStatus {
  state: SupabaseConfigState;
  configured: boolean;
  hasConfigError: boolean;
  keySource: SupabaseKeySource;
  projectRef: string | null;
  message: string;
}

export interface SupabaseConnectionCheckResult {
  ok: boolean;
  state: 'connected' | 'unconfigured' | 'config_error' | 'unreachable';
  latencyMs: number | null;
  keySource: SupabaseKeySource;
  projectRef: string | null;
  message: string;
}

interface ResolvedSupabaseConfig {
  url: string;
  key: string;
  status: SupabaseConfigStatus;
}

function decodeJwtRole(token: string): string | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const decoded =
      typeof atob === 'function'
        ? atob(padded)
        : Buffer.from(padded, 'base64').toString('utf8');
    const parsed = JSON.parse(decoded) as Record<string, unknown>;
    return typeof parsed.role === 'string' ? parsed.role.toLowerCase() : null;
  } catch {
    return null;
  }
}

function isForbiddenSecretKey(key: string): boolean {
  const trimmed = key.trim();
  if (!trimmed) return false;
  if (/^sb_secret_/i.test(trimmed)) return true;
  if (/service[_-]?role/i.test(trimmed)) return true;
  const jwtRole = decodeJwtRole(trimmed);
  return jwtRole === 'service_role' || jwtRole === 'supabase_admin';
}

function parseSupabaseProjectRef(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    const match = /^([a-z0-9-]+)\.supabase\.(?:co|in)$/i.exec(parsed.hostname);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

function isValidSupabaseUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === 'https:') return Boolean(parsed.hostname);
    if (
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function resolveSupabaseConfig(env: {
  url?: string;
  publishableKey?: string;
  anonKey?: string;
}): ResolvedSupabaseConfig {
  const url = (env.url || '').trim();
  const publishableKey = (env.publishableKey || '').trim();
  const anonKey = (env.anonKey || '').trim();

  const key = publishableKey || anonKey;
  const keySource: SupabaseKeySource = publishableKey
    ? 'publishable'
    : anonKey
    ? 'anon'
    : 'none';

  if (!url && !key) {
    return {
      url: '',
      key: '',
      status: {
        state: 'unconfigured',
        configured: false,
        hasConfigError: false,
        keySource: 'none',
        projectRef: null,
        message: 'لم تُضبط متغيرات Supabase بعد؛ يعمل التطبيق حالياً في وضع المعاينة المحلية.',
      },
    };
  }

  if (!url || !key) {
    return {
      url: '',
      key: '',
      status: {
        state: 'partial',
        configured: false,
        hasConfigError: true,
        keySource,
        projectRef: url && isValidSupabaseUrl(url) ? parseSupabaseProjectRef(url) : null,
        message: !url
          ? 'إعداد Supabase غير مكتمل: متغير VITE_SUPABASE_URL مفقود.'
          : 'إعداد Supabase غير مكتمل: يرجى توفير VITE_SUPABASE_PUBLISHABLE_KEY أو VITE_SUPABASE_ANON_KEY.',
      },
    };
  }

  if (!isValidSupabaseUrl(url)) {
    return {
      url: '',
      key: '',
      status: {
        state: 'invalid_url',
        configured: false,
        hasConfigError: true,
        keySource,
        projectRef: null,
        message: 'قيمة VITE_SUPABASE_URL غير صالحة. يجب أن تبدأ بـ https://.',
      },
    };
  }

  const projectRef = parseSupabaseProjectRef(url);

  if (isForbiddenSecretKey(key)) {
    return {
      url: '',
      key: '',
      status: {
        state: 'rejected_secret_key',
        configured: false,
        hasConfigError: true,
        keySource: 'none',
        projectRef,
        message:
          'تم حجب التهيئة لحماية البيانات: يُمنع وضع مفتاح service_role أو أي مفتاح سري في متغيرات الواجهة. استخدم المفتاح العام فقط.',
      },
    };
  }

  return {
    url,
    key,
    status: {
      state: 'ready',
      configured: true,
      hasConfigError: false,
      keySource,
      projectRef,
      message:
        keySource === 'publishable'
          ? 'إعداد Supabase جاهز (باستخدام المفتاح العام VITE_SUPABASE_PUBLISHABLE_KEY).'
          : 'إعداد Supabase جاهز (باستخدام المفتاح العام المتوافق VITE_SUPABASE_ANON_KEY).',
    },
  };
}

const viteEnv =
  ((import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env) ?? {};

const resolvedConfig = resolveSupabaseConfig({
  url: viteEnv.VITE_SUPABASE_URL,
  publishableKey: viteEnv.VITE_SUPABASE_PUBLISHABLE_KEY,
  anonKey: viteEnv.VITE_SUPABASE_ANON_KEY,
});

export const supabaseConfigStatus: SupabaseConfigStatus = resolvedConfig.status;
export const isSupabaseConfigured: boolean = resolvedConfig.status.configured;
export const hasSupabaseConfigError: boolean = resolvedConfig.status.hasConfigError;

export const supabase: SupabaseClient | null = resolvedConfig.status.configured
  ? createClient(resolvedConfig.url, resolvedConfig.key, {
      auth: {
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: true,
      },
    })
  : null;

export async function checkSupabaseConnection(): Promise<SupabaseConnectionCheckResult> {
  if (supabaseConfigStatus.hasConfigError) {
    return {
      ok: false,
      state: 'config_error',
      latencyMs: null,
      keySource: supabaseConfigStatus.keySource,
      projectRef: supabaseConfigStatus.projectRef,
      message: supabaseConfigStatus.message,
    };
  }

  if (!supabase || !isSupabaseConfigured) {
    return {
      ok: false,
      state: 'unconfigured',
      latencyMs: null,
      keySource: 'none',
      projectRef: null,
      message: 'لا توجد إعدادات Supabase مفعّلة في هذه البيئة (المعاينة المحلية فقط).',
    };
  }

  const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
  try {
    const { error } = await supabase.rpc('get_app_settings');
    const finishedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const latencyMs = Math.max(0, Math.round(finishedAt - startedAt));

    if (error) {
      return {
        ok: false,
        state: 'unreachable',
        latencyMs,
        keySource: supabaseConfigStatus.keySource,
        projectRef: supabaseConfigStatus.projectRef,
        message: `تعذر التحقق من دالة get_app_settings في قاعدة البيانات: ${error.message}`,
      };
    }

    return {
      ok: true,
      state: 'connected',
      latencyMs,
      keySource: supabaseConfigStatus.keySource,
      projectRef: supabaseConfigStatus.projectRef,
      message: `الاتصال بقاعدة Supabase ناجح (${latencyMs} مللي ثانية).`,
    };
  } catch (err) {
    const finishedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const latencyMs = Math.max(0, Math.round(finishedAt - startedAt));
    return {
      ok: false,
      state: 'unreachable',
      latencyMs,
      keySource: supabaseConfigStatus.keySource,
      projectRef: supabaseConfigStatus.projectRef,
      message:
        err instanceof Error
          ? `فشل الاتصال بخادم Supabase: ${err.message}`
          : 'فشل الاتصال بخادم Supabase.',
    };
  }
}
