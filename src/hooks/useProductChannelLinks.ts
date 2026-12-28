import { useCallback, useEffect, useState } from 'react';
import { apiNeon } from '@/lib/apiNeon';
import { extractErrorMessage } from '@/lib/db/utils';

/** productId -> lista de canais onde o produto já existe (ex.: ['wix','nuvemshop']). */
export type ProductChannelLinks = Record<number, string[]>;

interface LinkRow {
  product_id: number | string | null;
  channel_key: string | null;
}

/**
 * Vínculos produto × canal de venda.
 *
 * Um mesmo produto pode existir no Wix E no Nuvemshop ao mesmo tempo — essa
 * tabela guarda um vínculo por canal (o `external_source/external_id` antigo
 * continua sendo só o vínculo "principal"). Aqui só lemos.
 */
export function useProductChannelLinks() {
  const [links, setLinks] = useState<ProductChannelLinks>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { data, error: err } = await apiNeon
        .from('product_channel_links')
        .select('product_id, channel_key');
      if (err) throw err;
      const map: ProductChannelLinks = {};
      for (const row of (data || []) as LinkRow[]) {
        const id = Number(row.product_id);
        const key = String(row.channel_key || '');
        if (!id || !key) continue;
        if (!map[id]) map[id] = [];
        if (!map[id].includes(key)) map[id].push(key);
      }
      setLinks(map);
    } catch (e) {
      setError(extractErrorMessage(e));
      setLinks({});
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return { links, loading, error, reload: load };
}