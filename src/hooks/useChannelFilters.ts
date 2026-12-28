import { useCallback, useEffect, useState } from 'react';
import { apiNeon } from '@/lib/apiNeon';
import { extractErrorMessage } from '@/lib/db/utils';

/**
 * Matriz de aprovação (Categoria × Canal) — quais categorias sincronizam em
 * cada canal. Fica na tabela `settings` (chave/valor), sem alterar o banco.
 */
export type ChannelFilterMatrix = Record<string, Record<string, boolean>>;

export const SYNC_CHANNEL_KEYS = ['wix', 'nuvemshop', 'shopee', 'mercadolivre'] as const;

interface FiltersResponse {
  ok?: boolean;
  filters?: ChannelFilterMatrix;
  last_sync?: Record<string, string>;
  error?: string;
}

async function invoke(body: Record<string, unknown>): Promise<FiltersResponse> {
  const { data, error } = await apiNeon.functions.invoke('channel-sync', { body });
  if (error) return { ok: false, error: error.message };
  return (data || {}) as FiltersResponse;
}

export function useChannelFilters() {
  const [filters, setFilters] = useState<ChannelFilterMatrix>({});
  const [lastSync, setLastSync] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const d = await invoke({ action: 'filters' });
      if (d.error) throw new Error(d.error);
      setFilters(d.filters || {});
      setLastSync(d.last_sync || {});
    } catch (e) {
      setError(extractErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const isAllowed = useCallback(
    (channelKey: string, categoryId: number): boolean => {
      const channel = filters[channelKey];
      if (!channel) return true;
      const v = channel[String(categoryId)];
      return v === undefined ? true : v;
    },
    [filters]
  );

  const toggleCell = useCallback((channelKey: string, categoryId: number) => {
    setFilters((prev) => {
      const channel = { ...(prev[channelKey] || {}) };
      const current = channel[String(categoryId)] === undefined ? true : channel[String(categoryId)];
      channel[String(categoryId)] = !current;
      return { ...prev, [channelKey]: channel };
    });
  }, []);

  const setChannelAll = useCallback(
    (channelKey: string, categoryIds: number[], value: boolean) => {
      setFilters((prev) => {
        const channel = { ...(prev[channelKey] || {}) };
        categoryIds.forEach((id) => {
          channel[String(id)] = value;
        });
        return { ...prev, [channelKey]: channel };
      });
    },
    []
  );

  const save = useCallback(async (): Promise<boolean> => {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const d = await invoke({ action: 'save_filters', filters });
      if (d.error) throw new Error(d.error);
      setNotice('Filtros salvos. O envio para os canais já respeita esta configuração.');
      return true;
    } catch (e) {
      setError(extractErrorMessage(e));
      return false;
    } finally {
      setSaving(false);
    }
  }, [filters]);

  return {
    filters,
    lastSync,
    loading,
    saving,
    error,
    notice,
    setError,
    setNotice,
    load,
    isAllowed,
    toggleCell,
    setChannelAll,
    save,
  };
}