import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { apiNeon } from '@/lib/apiNeon';
import { extractErrorMessage } from '@/lib/db/utils';

/**
 * ESCOPO DE CANAL NA URL (`?channel_id=12`).
 *
 * Um módulo aberto a partir do painel do canal chega já filtrado: aqui lemos o
 * parâmetro da URL, buscamos o canal e a lista de registros que pertencem a ele
 * em cada uma das cinco tabelas.
 */
export const CHANNEL_PARAM = 'channel_id';

export interface ChannelScopeData {
  channelId: number | null;
  channelName: string;
  channelKey: string;
  loading: boolean;
  error: string | null;
  /** Vazio quando o canal não tem registro naquela tabela. */
  productIds: number[];
  contactIds: number[];
  orderIds: number[];
  interactionIds: number[];
  categoryIds: number[];
  counts: Record<string, number>;
  clear: () => void;
}

const EMPTY: Omit<ChannelScopeData, 'channelId' | 'channelName' | 'channelKey' | 'loading' | 'error' | 'clear'> = {
  productIds: [],
  contactIds: [],
  orderIds: [],
  interactionIds: [],
  categoryIds: [],
  counts: {},
};

export function useChannelScope(): ChannelScopeData {
  const [searchParams, setSearchParams] = useSearchParams();
  const raw = searchParams.get(CHANNEL_PARAM);
  const channelId = raw && Number.isFinite(Number(raw)) ? Number(raw) : null;

  const [channelName, setChannelName] = useState('');
  const [channelKey, setChannelKey] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ids, setIds] = useState(EMPTY);

  useEffect(() => {
    if (!channelId) {
      setChannelName('');
      setChannelKey('');
      setIds(EMPTY);
      setError(null);
      return;
    }
    let alive = true;
    setLoading(true);
    setError(null);

    (async () => {
      try {
        const [site, products, categories, contacts, orders, interactions] = await Promise.all([
          apiNeon
            .from('channel_sites')
            .select('id, name, channel_key')
            .eq('id', channelId)
            .maybeSingle(),
          apiNeon.from('product_channel_links').select('product_id').eq('channel_id', channelId).limit(2000),
          apiNeon.from('product_categories').select('id').eq('channel_id', channelId).limit(2000),
          apiNeon.from('contacts').select('id').eq('channel_id', channelId).limit(2000),
          apiNeon.from('order_headers').select('id').eq('channel_id', channelId).limit(2000),
          apiNeon.from('crm_interactions').select('id').eq('channel_id', channelId).limit(2000),
        ]);
        if (!alive) return;

        const toIds = (rows: unknown, key: string): number[] =>
          ((rows || []) as Record<string, unknown>[])
            .map((r) => Number(r[key]))
            .filter((n) => Number.isFinite(n) && n > 0);

        const productIds = toIds(products.data, 'product_id');
        const contactIds = toIds(contacts.data, 'id');
        const orderIds = toIds(orders.data, 'id');
        const interactionIds = toIds(interactions.data, 'id');
        const categoryIds = toIds(categories.data, 'id');

        setChannelName(String(site.data?.name || `Canal #${channelId}`));
        setChannelKey(String(site.data?.channel_key || ''));
        setIds({
          productIds,
          contactIds,
          orderIds,
          interactionIds,
          categoryIds,
          counts: {
            products: productIds.length,
            categories: categoryIds.length,
            contacts: contactIds.length,
            orders: orderIds.length,
            inbox: interactionIds.length,
          },
        });
      } catch (e) {
        if (!alive) return;
        setError(extractErrorMessage(e));
        setIds(EMPTY);
      } finally {
        if (alive) setLoading(false);
      }
    })();

    return () => {
      alive = false;
    };
  }, [channelId]);

  const clear = useCallback(() => {
    const next = new URLSearchParams(searchParams);
    next.delete(CHANNEL_PARAM);
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  return useMemo(
    () => ({
      channelId,
      channelName,
      channelKey,
      loading,
      error,
      ...ids,
      clear,
    }),
    [channelId, channelName, channelKey, loading, error, ids, clear]
  );
}