import type { IDataTransport } from './IDataTransport';
import { SupabaseTransport } from './SupabaseTransport';
import { RestTransport } from './RestTransport';
import { NeonTransport } from './NeonTransport';

/** Backend de dados: 'neon' usa a API nova; qualquer outro valor mantém Supabase. */
export const DATA_BACKEND = (import.meta.env.VITE_DATA_BACKEND as string) || 'supabase';

/**
 * Transporte robusto que tenta o supabase-js primeiro (com headers corretos),
 * e em caso de falha usa o RestTransport com X-Client-Info.
 * Implementa o padrão Polimorfismo: ambos os transportes implementam IDataTransport.
 */
export class FallbackTransport implements IDataTransport {
  private primary = new SupabaseTransport();
  private fallback = new RestTransport();
  private neon = DATA_BACKEND === 'neon' ? new NeonTransport() : null;

  private async tryBoth<T>(fn: (t: IDataTransport) => Promise<T>): Promise<T> {
    if (this.neon) return fn(this.neon);
    try {
      return await fn(this.primary);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      // Só faz fallback em erros de rede/autenticação do gateway (403, 401, 500)
      if (msg.includes('403') || msg.includes('401') || msg.includes('500') || msg.includes('fetch')) {
        return await fn(this.fallback);
      }
      throw err;
    }
  }

  async selectAll(table: string, options?: import('./IDataTransport').QueryOptions): Promise<unknown[]> {
    return this.tryBoth((t) => t.selectAll(table, options));
  }

  async selectSingle(table: string, idColumn: string, idValue: unknown, columns?: string): Promise<unknown | null> {
    return this.tryBoth((t) => t.selectSingle(table, idColumn, idValue, columns));
  }

  async insert(table: string, data: Record<string, unknown> | Record<string, unknown>[]): Promise<unknown> {
    return this.tryBoth((t) => t.insert(table, data));
  }

  async update(table: string, data: Record<string, unknown>, match: Record<string, unknown>): Promise<unknown> {
    return this.tryBoth((t) => t.update(table, data, match));
  }

  async delete(table: string, match: Record<string, unknown>): Promise<unknown> {
    return this.tryBoth((t) => t.delete(table, match));
  }

  async invoke(functionName: string, body?: Record<string, unknown>): Promise<unknown> {
    // Chamadas de Edge Function são especiais: o supabase-js esconde o corpo do
    // erro atrás de "Edge Function returned a non-2xx status code" e, em alguns
    // gateways, a própria requisição é barrada. Por isso tentamos o transporte
    // primário e, em QUALQUER falha, repetimos via fetch com os headers do
    // gateway. O erro que realmente importa é o do transporte que chegou ao
    // servidor (mensagem real da função).
    if (this.neon) return this.neon.invoke(functionName, body);
    try {
      return await this.primary.invoke(functionName, body);
    } catch (primaryErr) {
      try {
        return await this.fallback.invoke(functionName, body);
      } catch (fallbackErr) {
        const fbMsg = fallbackErr instanceof Error ? fallbackErr.message : '';
        const isGeneric = !fbMsg || /non-2xx/i.test(fbMsg);
        throw isGeneric ? primaryErr : fallbackErr;
      }
    }
  }
}