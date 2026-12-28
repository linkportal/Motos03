import type { IDataTransport, QueryOptions } from './IDataTransport';
import { API_BASE_MOTOS, garantirPasseDesenvolvimento, headersAcessoAdmin } from '@/lib/acessoDesenvolvimento';
import { headersSessaoUsuario } from '@/lib/sessaoUsuario';

/**
 * Transporte Neon: fala com a API do Motos03 (api/core.js, local ou Worker),
 * que consulta o banco `motos` no Neon. Mesma interface do SupabaseTransport,
 * então repositórios, hooks e telas não mudam.
 *
 * Ligação por variáveis do front (públicas, sem segredo):
 *   VITE_DATA_BACKEND=neon          -> usa este transporte
 *   VITE_MOTOS_API_URL=https://...  -> endereço da API (Worker ou local)
 * O token Admin NÃO vai no front publicado: escrita pelo Admin usa o token
 * guardado só na sessão do navegador (sessionStorage 'motos-admin-token').
 * Em desenvolvimento, o passe do botão "Acesso direto" da tela de login
 * (sessionStorage 'motos-acesso-desenvolvimento') vai junto no header
 * X-Acesso-Desenvolvimento e libera leitura/escrita Admin; em produção
 * a API recusa o passe.
 */
export class NeonTransport implements IDataTransport {
  private base = API_BASE_MOTOS;

  private async chamar(caminho: string, corpo?: Record<string, unknown>): Promise<unknown> {
    await garantirPasseDesenvolvimento();
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...headersAcessoAdmin(),
      ...(await headersSessaoUsuario()),
    };
    const r = await fetch(this.base + caminho, {
      method: corpo ? 'POST' : 'GET',
      headers,
      body: corpo ? JSON.stringify(corpo) : undefined,
    });
    const dados = await r.json().catch(() => null);
    if (!r.ok) {
      const msg = (dados && ((dados as { erro?: string }).erro || (dados as { error?: string }).error)) || ('API Motos03 HTTP ' + r.status);
      throw new Error(msg);
    }
    return dados;
  }

  async selectAll(table: string, options?: QueryOptions): Promise<unknown[]> {
    const rows = await this.chamar('/api/dados/' + table, {
      acao: 'select',
      columns: options?.columns,
      eq: options?.eq,
      ilike: options?.ilike,
      in: options?.in,
      order: options?.order,
      ascending: options?.ascending,
      limit: options?.limit,
    });
    return (rows as unknown[]) || [];
  }

  async selectSingle(table: string, idColumn: string, idValue: unknown, columns = '*'): Promise<unknown | null> {
    const row = await this.chamar('/api/dados/' + table, {
      acao: 'select', columns, eq: { [idColumn]: idValue }, maybeSingle: true,
    });
    return (row as unknown) || null;
  }

  async insert(table: string, data: Record<string, unknown> | Record<string, unknown>[]): Promise<unknown> {
    return this.chamar('/api/dados/' + table, { acao: 'insert', dados: data });
  }

  async update(table: string, data: Record<string, unknown>, match: Record<string, unknown>): Promise<unknown> {
    return this.chamar('/api/dados/' + table, { acao: 'update', dados: data, match });
  }

  async delete(table: string, match: Record<string, unknown>): Promise<unknown> {
    return this.chamar('/api/dados/' + table, { acao: 'delete', match });
  }

  async invoke(functionName: string, body?: Record<string, unknown>): Promise<unknown> {
    return this.chamar('/api/invoke/' + functionName, body || {});
  }
}
