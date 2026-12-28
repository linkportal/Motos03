import { useCallback, useState } from 'react';
import { apiNeon } from '@/lib/apiNeon';
import { extractErrorMessage } from '@/lib/db/utils';
import type { SyncHistoryRow } from '@/hooks/useChannelSync';

interface FnResponse {
  ok?: boolean;
  history?: SyncHistoryRow[];
  error?: string;
}

/**
 * Histórico de sincronizações UNIFICADO: lê o `sync_history` de todos os canais
 * de uma vez (Wix, Nuvemshop, Shopee, Mercado Livre e WhatsApp) para a Grade
 * mostrar a coluna "Canal".
 */
export function useSyncHistory() {
  const [history, setHistory] = useState<SyncHistoryRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (limit = 200): Promise<boolean> => {
    setLoading(true);
    setError(null);
    try {
      const { data, error: fnError } = await apiNeon.functions.invoke('channel-sync', {
        body: { action: 'history', limit },
      });
      if (fnError) {
        setError(fnError.message);
        return false;
      }
      const d = (data || {}) as FnResponse;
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
      setLoading(false);
    }
  }, []);

  return { history, loading, error, setError, load };
}