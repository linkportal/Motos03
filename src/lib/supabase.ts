// SÓ LOGIN (auth). Dados, funções e mídia migraram para a API Neon
// (src/lib/apiNeon.ts + Worker motos03) em 28/12/2026. Este cliente
// resta porque o Neon não tem auth próprio: a API confere o token
// da sessão neste provedor e o papel em contacts (Neon).
import { createClient } from '@supabase/supabase-js';
import { fetchWithRetry, hadRecentAuthRefreshNetworkFailure } from '@/lib/db/fetchWithRetry';

const rawUrl = import.meta.env.VITE_PUBLIC_SUPABASE_URL as string;
export const supabaseUrl = (rawUrl || '').replace(/\/+$/, '');
export const supabaseAnonKey = import.meta.env.VITE_PUBLIC_SUPABASE_ANON_KEY as string;

/** Evento disparado quando a sessão salva no navegador se revela inválida. */
export const AUTH_SESSION_LOST_EVENT = 'readdy:auth-session-lost';

/**
 * Identifica os erros de renovação de sessão causados por refresh token
 * inválido/expirado. Esses são os únicos que queremos engolir em silêncio:
 * todo o resto de erro de auth (ex.: login/senha errados) segue normal.
 */
function isAuthRefreshError(message: string): boolean {
  return (
    message.includes('Invalid Refresh Token') ||
    message.includes('Refresh Token Not Found') ||
    message.includes('AuthSessionMissingError') ||
    message.includes('Invalid Grant')
  );
}

/** Falha de rede (não é token inválido): só precisa ser silenciada, sem deslogar. */
function isNetworkFailure(message: string): boolean {
  return /failed to fetch|networkerror|network request failed|load failed|fetch failed/i.test(
    message
  );
}

/** Chaves que guardam de fato a sessão (ignora code-verifier e similares). */
function isSessionStorageKey(key: string): boolean {
  if (!key.includes('auth-token')) return false;
  return !key.endsWith('-code-verifier') && !key.endsWith('-user');
}

/**
 * Remove do storage sessões "mutiladas" — sem refresh_token ou com JSON
 * corrompido. Se essa sessão ficasse lá, o supabase-js tentaria renovar o
 * token no boot e estouraria "Invalid Refresh Token: Refresh Token Not Found".
 * Limpar antes de criar o cliente evita o erro na raiz.
 */
export function purgeBrokenAuthStorage(): void {
  try {
    Object.keys(localStorage)
      .filter(isSessionStorageKey)
      .forEach((key) => {
        const raw = localStorage.getItem(key);
        if (!raw) return;
        let parsed: Record<string, unknown> | null = null;
        try {
          parsed = JSON.parse(raw) as Record<string, unknown>;
        } catch {
          localStorage.removeItem(key);
          return;
        }
        const session = (parsed?.currentSession ?? parsed) as
          | Record<string, unknown>
          | undefined;
        const refreshToken = session?.refresh_token;
        if (typeof refreshToken !== 'string' || refreshToken.trim() === '') {
          localStorage.removeItem(key);
        }
      });
  } catch {
    // storage bloqueado (navegação anônima, por exemplo): segue sem limpar
  }
}

/** Apaga toda a sessão salva no navegador. */
export function clearAuthStorage(): void {
  try {
    Object.keys(localStorage)
      .filter((key) => key.includes('auth-token'))
      .forEach((key) => localStorage.removeItem(key));
  } catch {
    // storage indisponível: nada a fazer
  }
}

/** Avisa a aplicação (AuthProvider) que a sessão local morreu. */
export function notifySessionLost(): void {
  try {
    window.dispatchEvent(new CustomEvent(AUTH_SESSION_LOST_EVENT));
  } catch {
    // ambiente sem window (SSR/build): ignora
  }
}

/**
 * Registro global feito ANTES do createClient. O supabase-js inicia a
 * renovação do token de forma assíncrona assim que o cliente é criado (ou
 * seja, na importação do módulo, antes do React montar). Se o refresh token
 * estiver inválido, essa renovação rejeita uma promise que ninguém espera,
 * virando uma "unhandled rejection" — e aí estoura erro na tela/monitor.
 *
 * Aqui a gente: limpa a sessão quebrada, desloga localmente e avisa o app,
 * em vez de deixar o erro subir.
 */
if (typeof window !== 'undefined') {
  purgeBrokenAuthStorage();

  const handleSessionDeath = () => {
    clearAuthStorage();
    notifySessionLost();
    try {
      // signOut local não precisa de rede e limpa o estado em memória do
      // cliente, evitando que ele tente renovar o mesmo token de novo.
      void supabase?.auth
        ?.signOut({ scope: 'local' })
        ?.catch(() => undefined);
    } catch {
      // cliente ainda não inicializado: o storage já foi limpo, suficiente
    }
  };

  window.addEventListener('unhandledrejection', (event) => {
    const reason = event?.reason as { message?: string } | undefined;
    const message = typeof reason?.message === 'string' ? reason.message : String(reason ?? '');
    if (isAuthRefreshError(message)) {
      event.preventDefault();
      handleSessionDeath();
      return;
    }

    // Blip de rede durante a renovação do token: a sessão continua válida.
    // Silencia o erro e mantém o usuário logado (o próximo ciclo renova).
    if (isNetworkFailure(message) && hadRecentAuthRefreshNetworkFailure()) {
      event.preventDefault();
    }
  });

  window.addEventListener('error', (event) => {
    const message = event?.message ?? '';
    if (isAuthRefreshError(message)) {
      event.preventDefault();
      handleSessionDeath();
      return;
    }
    if (isNetworkFailure(message) && hadRecentAuthRefreshNetworkFailure()) {
      event.preventDefault();
    }
  });
}

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: false,
  },
  // Todas as requisições do supabase-js (selects, auth, functions) passam por
  // aqui, ganhando retry automático em falhas de rede transitórias.
  global: {
    fetch: fetchWithRetry,
  },
});

export default supabase;