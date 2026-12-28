import { apiNeon } from '@/lib/apiNeon';
import { extractErrorMessage } from '@/lib/db/utils';

/**
 * IMPORTAÇÃO POR CANAL.
 *
 * Recebe do canal as tabelas que ele abastece. Tudo o que vem é gravado com o
 * `channel_id` daquele canal, então "Wix invistatop" e "Wix olxshop" (mesma
 * plataforma, lojas diferentes) nunca se misturam.
 */
export type ChannelTableKey = 'products' | 'contacts' | 'orders' | 'inbox' | 'categories';

export interface ChannelImportResult {
  ok: boolean;
  products: number;
  contacts: number;
  orders: number;
  inbox: number;
  skipped: number;
  errors: string[];
}

interface InvokeResult {
  ok?: boolean;
  inserted?: number;
  updated?: number;
  skipped?: number;
  error?: string;
}

const TABLE_LABEL: Record<ChannelTableKey, string> = {
  products: 'Produtos',
  categories: 'Categorias',
  contacts: 'Contatos',
  orders: 'Pedidos',
  inbox: 'Inbox',
};

const WIX_ACTION: Partial<Record<ChannelTableKey, string>> = {
  products: 'pull',
  contacts: 'contacts',
  orders: 'orders',
  inbox: 'inbox',
};

async function invoke(fn: string, body: Record<string, unknown>): Promise<InvokeResult> {
  const { data, error } = await apiNeon.functions.invoke(fn, { body });
  if (error) {
    let message = error.message;
    try {
      const ctx = (error as { context?: Response }).context;
      if (ctx) {
        const text = await ctx.clone().text();
        if (text) {
          try {
            const parsed = JSON.parse(text) as { error?: string; message?: string };
            message = parsed?.error || parsed?.message || text.slice(0, 300);
          } catch {
            message = text.slice(0, 300);
          }
        }
      }
    } catch {
      // mantém a mensagem original
    }
    return { ok: false, error: message };
  }
  return (data || {}) as InvokeResult;
}

export function emptyImportResult(): ChannelImportResult {
  return { ok: true, products: 0, contacts: 0, orders: 0, inbox: 0, skipped: 0, errors: [] };
}

/** Recebe do canal apenas as tabelas pedidas (padrão: todas as que o Wix entrega). */
export async function importChannelTables(
  channelId: number,
  channelKey: string,
  tables: ChannelTableKey[] = ['products', 'contacts', 'orders', 'inbox']
): Promise<ChannelImportResult> {
  const result = emptyImportResult();
  if (!channelId) {
    return { ...result, ok: false, errors: ['Canal inválido.'] };
  }

  for (const table of tables) {
    // Categorias são criadas pelo próprio canal no momento em que o produto entra.
    if (table === 'categories') continue;

    try {
      if (channelKey === 'wix') {
        const action = WIX_ACTION[table];
        if (!action) continue;
        const fn = table === 'products' ? 'wix-products' : 'wix-integration';
        const r = await invoke(fn, { action, channel_id: channelId });
        if (r.error || r.ok === false) {
          result.errors.push(`${TABLE_LABEL[table]}: ${r.error || 'falha ao receber do Wix'}`);
          continue;
        }
        const inserted = r.inserted ?? 0;
        if (table === 'products') result.products += inserted;
        if (table === 'contacts') result.contacts += inserted;
        if (table === 'orders') result.orders += inserted;
        if (table === 'inbox') result.inbox += inserted;
        result.skipped += r.skipped ?? 0;
      } else if (table === 'products') {
        const r = await invoke('channel-sync', {
          action: 'pull',
          channel_key: channelKey,
          channel_id: channelId,
        });
        if (r.error || r.ok === false) {
          result.errors.push(`Produtos: ${r.error || 'falha ao receber do canal'}`);
          continue;
        }
        result.products += (r.inserted ?? 0) + (r.updated ?? 0);
        result.skipped += r.skipped ?? 0;
      }
    } catch (e) {
      result.errors.push(`${TABLE_LABEL[table]}: ${extractErrorMessage(e)}`);
    }
  }

  result.ok = result.errors.length === 0;
  return result;
}

/** Resumo legível do que entrou no canal. */
export function importSummary(r: ChannelImportResult): string {
  const parts = [
    r.products ? `${r.products} produto(s)` : '',
    r.contacts ? `${r.contacts} contato(s)` : '',
    r.orders ? `${r.orders} pedido(s)` : '',
    r.inbox ? `${r.inbox} conversa(s)` : '',
  ].filter(Boolean);
  if (!parts.length) return 'Nada novo para importar neste canal — ele já está em dia.';
  return `Recebido do canal: ${parts.join(', ')}.`;
}