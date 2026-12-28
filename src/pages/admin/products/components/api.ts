import supabase, { supabaseUrl, supabaseAnonKey } from '@/lib/supabase';
import { headersAcessoAdmin, lerPasseDesenvolvimento } from '@/lib/acessoDesenvolvimento';

export interface ApiResult {
  ok: boolean;
  id?: number;
  error?: string;
  created?: number;
  updated?: number;
  errors?: string[];
}

/**
 * Chama a função do backend (manage-products) de forma confiável.
 *
 * Por que um fetch manual em vez de supabase.functions.invoke?
 * O erro "invalid claim: missing sub claim" aparecia porque o header
 * Authorization chegava com a chave anônima (sem o campo "sub") em vez do
 * token de acesso do usuário logado. O supabase-js, na hora de invocar a
 * função, monta/sobrescreve o header de autorização com a chave que ele tem
 * em memória naquele momento — e quando a sessão não está carregada, ele
 * acaba enviando a chave anônima, que não identifica o usuário.
 *
 * Aqui fazemos o fetch HTTP direto ao endpoint da função, montando o header
 * Authorization com o token de acesso REAL da sessão (que sempre tem o "sub").
 */
export async function callManageProducts(body: Record<string, unknown>): Promise<ApiResult> {
  // Pega o token de acesso real do usuário logado. getSession() também
  // dispara a renovação automática quando o token está perto de vencer.
  let accessToken: string | null = null;
  try {
    const { data } = await supabase.auth.getSession();
    accessToken = data?.session?.access_token ?? null;
  } catch {
    accessToken = null;
  }

  // Backend Neon: cadastro grava na API nova (Worker motos03), que confere a
  // sessão e o papel de administrador. A função antiga do Supabase gravava
  // no banco aposentado e não conhecia as colunas da revisão nova.
  const backendNeon = (import.meta.env.VITE_DATA_BACKEND as string) === 'neon';
  const apiNeon = ((import.meta.env.VITE_MOTOS_API_URL as string) || '').replace(/\/+$/, '');
  // Desenvolvimento: sem login, o passe do acesso direto autentica o
  // cadastro na API Neon (header X-Acesso-Desenvolvimento).
  const passeDesenvolvimento = backendNeon ? lerPasseDesenvolvimento() : '';

  // Sem sessão (e sem passe de desenvolvimento), não dá para autenticar:
  // devolve erro claro para o usuário fazer login de novo, em vez de
  // mandar a chave anônima e falhar de forma confusa.
  if (!accessToken && !passeDesenvolvimento) {
    return { ok: false, error: 'Sua sessão expirou. Faça login novamente e tente de novo.' };
  }

  try {
    const res = await fetch(
      backendNeon && apiNeon ? `${apiNeon}/api/invoke/manage-products` : `${supabaseUrl}/functions/v1/manage-products`,
      {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(backendNeon ? { 'x-auth-url': supabaseUrl, ...headersAcessoAdmin() } : {}),
        apikey: supabaseAnonKey,
        // O gateway do backend sobrescreve o header Authorization com a chave
        // pública (que não tem o claim "sub"). Por isso enviamos o token REAL
        // da sessão num header customizado que o gateway não mexe. Sem login
        // (acesso direto de desenvolvimento), vai só o passe.
        ...(accessToken
          ? { 'x-user-token': accessToken, Authorization: `Bearer ${accessToken}` }
          : {}),
      },
      body: JSON.stringify(body),
      }
    );

    const responseText = await res.text();
    let parsed: { error?: string; message?: string; ok?: boolean } | null = null;
    try {
      parsed = responseText ? JSON.parse(responseText) : null;
    } catch {
      parsed = null;
    }

    if (!res.ok) {
      // Lê a mensagem real devolvida pela função (ex.: sessão expirada,
      // produto não encontrado, erro de banco).
      const realMsg = parsed?.error || parsed?.message || `Erro na operação (status ${res.status})`;
      return { ok: false, error: realMsg };
    }

    if (!parsed || !parsed.ok) {
      return { ok: false, error: parsed?.error || 'Erro na operação' };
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