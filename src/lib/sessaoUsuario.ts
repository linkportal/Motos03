import supabase, { supabaseUrl, supabaseAnonKey } from '@/lib/supabase';

/**
 * Headers da sessão do login atual para a API Neon conferir quem é
 * (cliente lê/grava só o que é dele; login com papel admin em
 * contacts vale como Admin em produção). O login em si continua no
 * provedor de autenticação — o Neon não tem auth próprio.
 */
export async function headersSessaoUsuario(): Promise<Record<string, string>> {
  try {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (!token || !supabaseUrl) return {};
    return {
      'X-User-Token': token,
      'X-Auth-Url': supabaseUrl,
      apikey: supabaseAnonKey,
    };
  } catch {
    return {};
  }
}
