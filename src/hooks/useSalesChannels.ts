import { useState, useCallback } from 'react';
import { apiNeon } from '@/lib/apiNeon';
import { extractErrorMessage } from '@/lib/db/utils';

export interface SalesChannel {
  key: string;
  name: string;
  siteUrl: string;
  siteId: string;
  apiKeyLast4: string;
  hasKey: boolean;
  enabled: boolean;
  updatedAt: string | null;
}

interface ChannelResponse {
  ok?: boolean;
  channels?: SalesChannel[];
  error?: string;
  catalogVersion?: string;
}

async function invoke(
  action: 'list' | 'save' | 'clear_key' | 'test',
  payload: Record<string, unknown> = {}
): Promise<ChannelResponse> {
  const { data, error } = await apiNeon.functions.invoke('sales-channels', {
    body: { action, ...payload },
  });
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
  return (data || {}) as ChannelResponse;
}

/** Gerencia os canais de venda (endereço do site e chave de API por plataforma). */
export function useSalesChannels() {
  const [channels, setChannels] = useState<SalesChannel[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await invoke('list');
      if (!res.ok) {
        setError(res.error || 'Não foi possível carregar os canais.');
      } else {
        setChannels(res.channels || []);
      }
    } catch (e) {
      setError(extractErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }, []);

  const save = useCallback(
    async (key: string, name: string, siteUrl: string, siteId: string, apiKey?: string): Promise<boolean> => {
      const res = await invoke('save', {
        channel_key: key,
        name,
        site_url: siteUrl,
        site_id: siteId,
        ...(apiKey ? { api_key: apiKey } : {}),
      });
      if (!res.ok) throw new Error(res.error || 'Não foi possível salvar.');
      await load();
      return true;
    },
    [load]
  );

  const clearKey = useCallback(
    async (key: string): Promise<void> => {
      const res = await invoke('clear_key', { channel_key: key });
      if (!res.ok) throw new Error(res.error || 'Não foi possível remover a chave.');
      await load();
    },
    [load]
  );

  const test = useCallback(async (key: string): Promise<{ ok: boolean; error?: string; catalogVersion?: string }> => {
    // O Wix é validado pela função sales-channels; os demais canais usam a
    // função channel-sync, que fala de verdade com Nuvemshop, Shopee e Mercado Livre.
    if (key !== 'wix') {
      const { data, error } = await apiNeon.functions.invoke('channel-sync', {
        body: { action: 'test', channel_key: key },
      });
      if (error) return { ok: false, error: error.message };
      const d = (data || {}) as { ok?: boolean; error?: string };
      if (!d.ok) return { ok: false, error: d.error || 'Falha ao testar o site.' };
      return { ok: true };
    }
    const res = await invoke('test', { channel_key: key });
    if (!res.ok) return { ok: false, error: res.error || 'Falha ao testar o site.' };
    return { ok: true, catalogVersion: res.catalogVersion };
  }, []);

  return { channels, loading, error, load, save, clearKey, test };
}