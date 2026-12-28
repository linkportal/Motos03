import { useCallback, useState } from 'react';
import { apiNeon } from '@/lib/apiNeon';
import { extractErrorMessage } from '@/lib/db/utils';

export interface SyncCounts {
  inserted: number;
  updated: number;
  pushed: number;
  failed: number;
  total: number;
}

export interface SyncHistoryRow {
  id: number;
  channel_key: string;
  scope: string;
  source: string;
  inserted: number;
  updated: number;
  pushed: number;
  failed: number;
  total: number;
  status: string;
  message: string | null;
  triggered_by: string | null;
  created_at: string;
  action?: string | null;
  affected_table?: string | null;
  pending?: number | null;
}

export interface PreviewItem {
  external_id: string;
  name: string;
  sku: string | null;
  price: number;
  stock: number | null;
  image: string | null;
  match: 'new' | 'existing' | 'reconciled';
  local_id: number | null;
  local_name: string;
  suggested: 'create' | 'update';
}

export type ReviewAction = 'create' | 'keep' | 'update' | 'delete';

interface FnResponse {
  ok?: boolean;
  configured?: boolean;
  inserted?: number;
  updated?: number;
  pushed?: number;
  failed?: number;
  total?: number;
  skipped?: number;
  reconciled?: number;
  categoriesCreated?: number;
  lastError?: string | null;
  history?: SyncHistoryRow[];
  items?: PreviewItem[];
  created?: number;
  kept?: number;
  deleted?: number;
  pending?: number;
  timedOut?: boolean;
  sent?: number;
  variantFallbacks?: number;
  details?: { order_id: number; ok: boolean; message: string }[];
  error?: string;
}

export interface OrderPushResult {
  sent: number;
  skipped: number;
  failed: number;
  lastError: string | null;
  details: { order_id: number; ok: boolean; message: string }[];
}

async function invoke(body: Record<string, unknown>): Promise<FnResponse> {
  const { data, error } = await apiNeon.functions.invoke('channel-sync', { body });
  if (error) {
    // A plataforma devolve mensagens genéricas ("non-2xx status code"). Aqui lemos
    // o corpo real da resposta para mostrar o erro de verdade que o canal enviou.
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
  return (data || {}) as FnResponse;
}

function toCounts(d: FnResponse): SyncCounts {
  return {
    inserted: d.inserted ?? 0,
    updated: d.updated ?? 0,
    pushed: d.pushed ?? 0,
    failed: d.failed ?? 0,
    total: d.total ?? 0,
  };
}

/**
 * Sincronização com Nuvemshop, Shopee e Mercado Livre:
 * teste de conexão real, importação do catálogo e envio de produtos,
 * além do histórico de sincronizações do canal.
 */
export function useChannelSync(channelKey: string, storeCode?: string, channelId?: number) {
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [checking, setChecking] = useState(false);
  const [busy, setBusy] = useState<'pull' | 'push' | 'wipe' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [history, setHistory] = useState<SyncHistoryRow[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);

  const check = useCallback(async (): Promise<boolean> => {
    setChecking(true);
    setError(null);
    try {
      const d = await invoke({ action: 'test', channel_key: channelKey, store_code: storeCode, channel_id: channelId });
      if (d.error) {
        setConfigured(!!d.configured);
        setError(d.error);
        return false;
      }
      setConfigured(d.configured ?? false);
      return true;
    } catch (e) {
      setError(extractErrorMessage(e));
      setConfigured(false);
      return false;
    } finally {
      setChecking(false);
    }
  }, [channelKey, storeCode]);

  const pull = useCallback(async (): Promise<boolean> => {
    setBusy('pull');
    setError(null);
    setNotice(null);
    try {
      const d = await invoke({ action: 'pull', channel_key: channelKey, store_code: storeCode, channel_id: channelId });
      if (d.error) {
        setError(d.error);
        return false;
      }
      const c = toCounts(d);
      if (c.total === 0) {
        setNotice('Nenhum produto encontrado no canal para importar.');
      } else {
        const reconciled = d.reconciled ?? 0;
        setNotice(
          `Importação concluída: ${c.inserted} novo(s), ${c.updated} atualizado(s), ${reconciled} conciliado(s) por SKU.`
        );
      }
      return true;
    } catch (e) {
      setError(extractErrorMessage(e));
      return false;
    } finally {
      setBusy(null);
    }
  }, [channelKey, storeCode]);

  // Busca o catálogo do canal SEM gravar nada — devolve para o usuário revisar.
  const previewPull = useCallback(async (): Promise<PreviewItem[] | null> => {
    setBusy('pull');
    setError(null);
    setNotice(null);
    try {
      const d = await invoke({ action: 'preview_pull', channel_key: channelKey, store_code: storeCode, channel_id: channelId });
      if (d.error) {
        setError(d.error);
        return null;
      }
      return d.items || [];
    } catch (e) {
      setError(extractErrorMessage(e));
      return null;
    } finally {
      setBusy(null);
    }
  }, [channelKey, storeCode]);

  // Aplica a revisão (manter / atualizar / excluir / importar).
  const applyPull = useCallback(
    async (decisions: { external_id: string; action: ReviewAction }[]): Promise<boolean> => {
      setBusy('pull');
      setError(null);
      setNotice(null);
      try {
        const d = await invoke({ action: 'apply_pull', channel_key: channelKey, store_code: storeCode, channel_id: channelId, decisions });
        if (d.error) {
          setError(d.error);
          return false;
        }
        setNotice(
          `Importação concluída: ${d.created ?? 0} novo(s), ${d.updated ?? 0} atualizado(s), ${d.kept ?? 0} mantido(s), ${d.deleted ?? 0} excluído(s).`
        );
        return true;
      } catch (e) {
        setError(extractErrorMessage(e));
        return false;
      } finally {
        setBusy(null);
      }
    },
    [channelKey]
  );

  const push = useCallback(async (): Promise<boolean> => {
    setBusy('push');
    setError(null);
    setNotice(null);
    try {
      const d = await invoke({ action: 'push', channel_key: channelKey, store_code: storeCode, channel_id: channelId });
      if (d.error) {
        setError(d.error);
        return false;
      }
      const c = toCounts(d);
      const cats = d.categoriesCreated ?? 0;
      if (c.total === 0) {
        setNotice(
          'Nenhum produto da loja ativa foi enviado. Confira se a loja selecionada no topo é a mesma dos produtos e se as categorias estão liberadas na matriz Categoria × Canal.'
        );
        return true;
      }
      const summary = `Envio: ${c.pushed} produto(s) enviado(s) ao canal${c.failed > 0 ? `, ${c.failed} falha(s)` : ''}${cats > 0 ? `, ${cats} categoria(s) criada(s)` : ''}.`;
      if (d.timedOut && (d.pending ?? 0) > 0) {
        setError(`${summary} Ainda faltam ${d.pending} produto(s) — clique em "Enviar para o canal" de novo que o envio continua de onde parou.`);
      } else if (d.lastError) {
        setError(`${summary} ${d.lastError}`);
      } else {
        setNotice(summary);
      }
      return true;
    } catch (e) {
      setError(extractErrorMessage(e));
      return false;
    } finally {
      setBusy(null);
    }
  }, [channelKey, storeCode]);

  // Exclui TODOS os produtos do canal (irreversível) e limpa os vínculos locais.
  const wipe = useCallback(async (): Promise<boolean> => {
    setBusy('wipe');
    setError(null);
    setNotice(null);
    try {
      const d = await invoke({ action: 'wipe_channel', channel_key: channelKey, store_code: storeCode, channel_id: channelId });
      if (d.error) {
        setError(d.error);
        return false;
      }
      const del = d.deleted ?? 0;
      const pend = d.pending ?? 0;
      const summary = `Exclusão no canal: ${del} produto(s) removido(s)${pend > 0 ? `, ${pend} pendente(s)` : ''}.`;
      if (d.timedOut && pend > 0) {
        setError(`${summary} Clique em "Excluir do canal" de novo que a exclusão continua de onde parou.`);
      } else if (del === 0) {
        setNotice('Nenhum produto encontrado no canal para excluir.');
      } else {
        setNotice(summary);
      }
      return true;
    } catch (e) {
      setError(extractErrorMessage(e));
      return false;
    } finally {
      setBusy(null);
    }
  }, [channelKey, storeCode]);

  // Envia pedidos aprovados para o canal (hoje só o Bling cria pedido de venda).
  const pushOrders = useCallback(
    async (orderIds: number[] = [], force = false): Promise<OrderPushResult> => {
      const empty: OrderPushResult = { sent: 0, skipped: 0, failed: 0, lastError: null, details: [] };
      setBusy('push');
      setError(null);
      setNotice(null);
      try {
        const d = await invoke({
          action: 'push_orders',
          channel_key: channelKey,
          store_code: storeCode,
          channel_id: channelId,
          order_ids: orderIds,
          force,
        });
        if (d.error) {
          setError(d.error);
          return { ...empty, failed: 1, lastError: d.error };
        }
        const result: OrderPushResult = {
          sent: d.sent ?? 0,
          skipped: d.skipped ?? 0,
          failed: d.failed ?? 0,
          lastError: d.lastError ?? null,
          details: d.details ?? [],
        };
        const summary = `Pedidos: ${result.sent} criado(s) no canal, ${result.skipped} já enviado(s)${result.failed > 0 ? `, ${result.failed} falha(s)` : ''}.`;
        if (result.failed > 0 && result.lastError) setError(`${summary} ${result.lastError}`);
        else setNotice(summary);
        return result;
      } catch (e) {
        const msg = extractErrorMessage(e);
        setError(msg);
        return { ...empty, failed: 1, lastError: msg };
      } finally {
        setBusy(null);
      }
    },
    [channelKey, storeCode, channelId]
  );

  const loadHistory = useCallback(
    async (limit = 50): Promise<boolean> => {
      setHistoryLoading(true);
      setError(null);
      try {
        const d = await invoke({ action: 'history', channel_key: channelKey, store_code: storeCode, channel_id: channelId, limit });
        if (d.error) {
          setError(d.error);
          return false;
        }
        setHistory(d.history || []);
        return true;
      } catch (e) {
        setError(extractErrorMessage(e));
        return false;
      } finally {
        setHistoryLoading(false);
      }
    },
    [channelKey]
  );

  return {
    configured,
    checking,
    busy,
    error,
    notice,
    setNotice,
    setError,
    history,
    historyLoading,
    check,
    pull,
    previewPull,
    applyPull,
    push,
    pushOrders,
    wipe,
    loadHistory,
  };
}