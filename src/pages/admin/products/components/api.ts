import { API_BASE_MOTOS, headersAcessoAdmin, lerPasseDesenvolvimento } from '@/lib/acessoDesenvolvimento';
import { headersSessaoUsuario } from '@/lib/sessaoUsuario';

export interface ApiResult {
  ok: boolean;
  id?: number;
  error?: string;
  created?: number;
  updated?: number;
  errors?: string[];
}

/**
 * Cadastro de produtos/categorias pela API Neon
 * (POST /api/invoke/manage-products no Worker motos03).
 * Autenticação: passe de desenvolvimento, token Admin da sessão ou
 * login com papel admin — a API confere a cada chamada.
 */
export async function callManageProducts(body: Record<string, unknown>): Promise<ApiResult> {
  const sessao = await headersSessaoUsuario();
  const temSessao = Boolean(sessao['X-User-Token']);
  if (!temSessao && !lerPasseDesenvolvimento() && !headersAcessoAdmin()['X-Admin-Token']) {
    return { ok: false, error: 'Sua sessão expirou. Faça login novamente e tente de novo.' };
  }
  try {
    const res = await fetch(API_BASE_MOTOS + '/api/invoke/manage-products', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...headersAcessoAdmin(),
        ...sessao,
      },
      body: JSON.stringify(body),
    });
    const parsed = (await res.json().catch(() => null)) as
      { error?: string; erro?: string; message?: string; ok?: boolean; id?: number; created?: number; updated?: number; errors?: string[] } | null;
    if (!res.ok) {
      return {
        ok: false,
        error: parsed?.erro || parsed?.error || parsed?.message ||
          `Erro na operação (status ${res.status})`,
      };
    }
    if (!parsed || !parsed.ok) {
      return { ok: false, error: parsed?.erro || parsed?.error || 'Erro na operação' };
    }
    return {
      ok: true,
      id: parsed.id,
      created: parsed.created,
      updated: parsed.updated,
      errors: parsed.errors,
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Erro de conexão com o servidor.' };
  }
}
