import type { IDataTransport, QueryOptions } from './IDataTransport';
import { NeonTransport } from './NeonTransport';

/**
 * Transporte de dados do Motos03: API Neon (Worker `motos03`).
 * O nome FallbackTransport ficou do tempo do Supabase para não mexer
 * em todas as telas/repositórios; hoje ele só delega ao NeonTransport.
 * Não há mais leitura/escrita direta no Supabase: o que resta dele é
 * só o login (auth), conferido pela API a cada chamada.
 */
export const DATA_BACKEND = 'neon';

export class FallbackTransport implements IDataTransport {
  private neon = new NeonTransport();

  selectAll(table: string, options?: QueryOptions): Promise<unknown[]> {
    return this.neon.selectAll(table, options);
  }

  selectSingle(table: string, idColumn: string, idValue: unknown, columns?: string): Promise<unknown | null> {
    return this.neon.selectSingle(table, idColumn, idValue, columns);
  }

  insert(table: string, data: Record<string, unknown> | Record<string, unknown>[]): Promise<unknown> {
    return this.neon.insert(table, data);
  }

  update(table: string, data: Record<string, unknown>, match: Record<string, unknown>): Promise<unknown> {
    return this.neon.update(table, data, match);
  }

  delete(table: string, match: Record<string, unknown>): Promise<unknown> {
    return this.neon.delete(table, match);
  }

  invoke(functionName: string, body?: Record<string, unknown>): Promise<unknown> {
    return this.neon.invoke(functionName, body);
  }
}
