import { createBrowserClient } from '@supabase/ssr';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;
const configuredCookieDomain = (
  import.meta.env.VITE_SSO_COOKIE_DOMAIN || '.hpacademy.com.br'
).trim();

// Validação Rígida (BD-Perfect): falha ruidosa em caso de build mal configurado
if (!supabaseUrl || !supabaseAnonKey) {
  const missing: string[] = [];
  if (!supabaseUrl) missing.push('VITE_SUPABASE_URL');
  if (!supabaseAnonKey) missing.push('VITE_SUPABASE_ANON_KEY');

  const errorMsg = `[CRÍTICO - BD-PERFECT] Variáveis de ambiente obrigatórias não encontradas: ${missing.join(', ')}. Verifique seu .env.local ou as variáveis de build (ARG) no Coolify/Docker.`;
  console.error(errorMsg);
  throw new Error(errorMsg);
}

function resolveCookieOptions() {
  const isBrowser = typeof window !== 'undefined';
  const hostname = isBrowser ? window.location.hostname.toLowerCase() : '';
  const isHttps = isBrowser ? window.location.protocol === 'https:' : true;

  const cleanDomain = configuredCookieDomain.replace(/^\./, '').toLowerCase();
  const matchesRootDomain =
    Boolean(cleanDomain) &&
    (hostname === cleanDomain || hostname.endsWith(`.${cleanDomain}`));

  return {
    path: '/',
    sameSite: 'lax' as const,
    secure: isHttps,
    ...(matchesRootDomain ? { domain: `.${cleanDomain}` } : {}),
  };
}

export const HUB_URL = (
  import.meta.env.VITE_HUB_URL || 'https://hub.hpacademy.com.br'
).replace(/\/+$/, '');

export function isRunningOnHpDomain(): boolean {
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname.toLowerCase();
  return host === 'hpacademy.com.br' || host.endsWith('.hpacademy.com.br');
}

export const supabase = createBrowserClient(supabaseUrl, supabaseAnonKey, {
  cookieOptions: resolveCookieOptions(),
});

export const hubDb = () => supabase.schema('hub');
export const admDb = () => supabase.schema('adm');
export const crmDb = () => supabase.schema('crm');
