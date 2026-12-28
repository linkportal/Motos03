import { useCallback, useState } from 'react';
import { apiNeon } from '@/lib/apiNeon';

const MARKETPLACES: { key: string; label: string }[] = [
  { key: 'nuvemshop', label: 'Nuvemshop' },
  { key: 'mercadolivre', label: 'Mercado Livre' },
  { key: 'shopee', label: 'Shopee' },
];

export interface SiteSyncResult {
  ok: boolean;
  price?: number | null;
  synced: string[];
  message: string;
}

/**
 * Envia um produto para o site após aplicar o preço de venda:
 * Wix (por produto) + canais de marketplace conectados.
 * É "best-effort": canais não conectados são simplesmente ignorados.
 */
export function useProductSiteSync() {
  const [syncing, setSyncing] = useState(false);

  const syncToSite = useCallback(async (productId: number, price?: number | null): Promise<SiteSyncResult> => {
    if (!productId) return { ok: false, synced: [], message: 'Produto inválido.' };
    setSyncing(true);
    const synced: string[] = [];
    try {
      // Wix — sincronização por produto (só faz sentido se o Wix estiver conectado).
      try {
        const { data, error } = await apiNeon.functions.invoke('wix-products', {
          body: { action: 'sync_product', product_id: productId, source: 'automatic' },
        });
        const err = (data as { error?: string } | null)?.error;
        if (!error && !err) synced.push('Wix');
      } catch {
        // Wix não conectado — ignora
      }

      // Nuvemshop / Mercado Livre / Shopee — envio do produto específico.
      for (const mp of MARKETPLACES) {
        try {
          const { data, error } = await apiNeon.functions.invoke('channel-sync', {
            body: { action: 'push_product', channel_key: mp.key, product_id: productId },
          });
          const err = (data as { error?: string } | null)?.error;
          if (!error && !err) synced.push(mp.label);
        } catch {
          // canal não conectado — ignora
        }
      }

      const priceTxt = price != null && price > 0
        ? `Preço de venda ${price.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })} aplicado. `
        : '';
      const message = synced.length
        ? `${priceTxt}Sincronizado com: ${synced.join(', ')}.`
        : `${priceTxt}Nenhum canal conectado ainda para sincronizar.`;

      return { ok: true, price: price ?? null, synced, message };
    } finally {
      setSyncing(false);
    }
  }, []);

  return { syncToSite, syncing };
}