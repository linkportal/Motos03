import { useCallback, useEffect, useState } from 'react';
import { apiNeon } from '@/lib/apiNeon';
import { extractErrorMessage } from '@/lib/db/utils';
import { DEFAULT_PURCHASE_CHANNELS } from '@/lib/purchaseChannels';

/**
 * Dados que são do CANAL (não da plataforma): país, moeda e observações.
 *
 * O canal é a linha de `channel_sites` — o mesmo registro que guarda nome, ID
 * e chave. Assim, "Wix invistatop" e "Wix olxshop" podem ter país e moeda
 * diferentes sem um mexer no outro.
 *
 * Ficam guardados em `settings` (chave `channel_meta_overrides`, JSON) com o
 * id do canal como chave.
 */
export const CHANNEL_META_KEY = 'channel_meta_overrides';

export interface ChannelMetaOverride {
  country?: string;
  currency?: string;
  notes?: string;
}

type MetaMap = Record<string, ChannelMetaOverride>;

/** País e moeda sugeridos pela plataforma do canal (ex.: Wix → Brasil/BRL). */
export function platformDefault(channelKey: string): { country: string; currency: string } {
  const found = DEFAULT_PURCHASE_CHANNELS.find((c) => c.id === channelKey);
  return {
    country: found?.country || 'Brasil',
    currency: found?.currency || 'BRL',
  };
}

export function useChannelMeta() {
  const [meta, setMeta] = useState<MetaMap>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { data, error: err } = await apiNeon
        .from('settings')
        .select('value')
        .eq('key', CHANNEL_META_KEY)
        .maybeSingle();
      if (err) throw err;
      const raw = data?.value as string | undefined;
      if (!raw) {
        setMeta({});
        return;
      }
      const parsed = JSON.parse(raw) as MetaMap;
      setMeta(parsed && typeof parsed === 'object' ? parsed : {});
    } catch (e) {
      setError(extractErrorMessage(e));
      setMeta({});
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  /** Salva país/moeda/observações de UM canal. */
  const save = useCallback(
    async (channelSiteId: number, patch: ChannelMetaOverride): Promise<{ ok: boolean; error?: string }> => {
      const key = String(channelSiteId);
      const next: MetaMap = { ...meta, [key]: { ...(meta[key] || {}), ...patch } };
      setMeta(next);
      try {
        const { error: err } = await apiNeon
          .from('settings')
          .upsert(
            { key: CHANNEL_META_KEY, value: JSON.stringify(next), updated_at: new Date().toISOString() },
            { onConflict: 'key' }
          );
        if (err) throw err;
        return { ok: true };
      } catch (e) {
        const msg = extractErrorMessage(e);
        setError(msg);
        return { ok: false, error: msg };
      }
    },
    [meta]
  );

  /** País e moeda efetivos do canal (o que ele definiu ou o padrão da plataforma). */
  const resolve = useCallback(
    (channelSiteId: number, channelKey: string): { country: string; currency: string; notes: string } => {
      const own = meta[String(channelSiteId)] || {};
      const base = platformDefault(channelKey);
      return {
        country: own.country || base.country,
        currency: own.currency || base.currency,
        notes: own.notes || '',
      };
    },
    [meta]
  );

  return { meta, loading, error, load, save, resolve };
}

export type { ChannelMetaOverride as ChannelMeta };