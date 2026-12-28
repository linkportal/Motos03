import { useCallback, useMemo, useState } from 'react';
import { FallbackTransport } from '@/lib/db/transport/FallbackTransport';
import { extractErrorMessage } from '@/lib/db/utils';
import { useBrand } from '@/hooks/useBrand';
import { apiNeon } from '@/lib/apiNeon';

export interface Competitor {
  id: number;
  name: string;
  store_url: string | null;
  platform: string | null;
  country: string | null;
  notes: string | null;
  active: boolean;
}

export interface CompetitorLink {
  id: number;
  competitor_id: number;
  product_id: number | null;
  product_name: string | null;
  competitor_product_name: string | null;
  competitor_sku: string | null;
  competitor_url: string | null;
  competitor_price: number;
  currency: string;
  ranking_position: number | null;
  stock_note: string | null;
  notes: string | null;
  last_checked_at: string | null;
  competitor?: Competitor | null;
  /** Meu preço de venda atual (vem de product_items). */
  my_price?: number;
}

export interface PricePoint {
  id: number;
  competitor_product_id: number;
  price: number;
  recorded_at: string;
}

export interface ProductOption {
  id: number;
  name: string;
  price: number;
  status: string;
}

interface ActionResult {
  ok: boolean;
  error?: string;
  id?: number;
}

async function callCompetitors(body: Record<string, unknown>, storeCode: string): Promise<ActionResult> {
  const transport = new FallbackTransport();
  try {
    const data = (await transport.invoke('admin-competitors', { ...body, store_code: storeCode })) as ActionResult;
    if (!data || data.ok === false) {
      return { ok: false, error: data?.error || 'Erro na operação' };
    }
    return data;
  } catch (e) {
    return { ok: false, error: extractErrorMessage(e) };
  }
}

/**
 * Módulo de Inteligência de Mercado — cadastro de concorrentes,
 * comparação de preços por produto e histórico de preço.
 */
export function useCompetitors() {
  const { brand } = useBrand();
  const [competitors, setCompetitors] = useState<Competitor[]>([]);
  const [links, setLinks] = useState<CompetitorLink[]>([]);
  const [history, setHistory] = useState<PricePoint[]>([]);
  const [products, setProducts] = useState<ProductOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [compRes, linkRes, histRes, prodRes] = await Promise.all([
        apiNeon.from('competitors').select('*').eq('store_code', brand).order('name'),
        apiNeon.from('competitor_products').select('*').eq('store_code', brand).order('product_name'),
        apiNeon.from('competitor_price_history').select('*').eq('store_code', brand).order('recorded_at', { ascending: true }),
        apiNeon.from('product_items').select('id, name, price, status').eq('store_code', brand).order('name'),
      ]);
      if (compRes.error) throw compRes.error;
      if (linkRes.error) throw linkRes.error;
      if (histRes.error) throw histRes.error;

      const compList: Competitor[] = (compRes.data || []).map((c) => ({
        id: c.id as number,
        name: String(c.name || ''),
        store_url: (c.store_url as string) || null,
        platform: (c.platform as string) || null,
        country: (c.country as string) || null,
        notes: (c.notes as string) || null,
        active: Boolean(c.active),
      }));
      const compMap = new Map<number, Competitor>();
      for (const c of compList) compMap.set(c.id, c);

      const prodList: ProductOption[] = (prodRes.data || []).map((p) => ({
        id: p.id as number,
        name: String(p.name || ''),
        price: Number(p.price || 0),
        status: String(p.status || ''),
      }));
      const priceMap = new Map<number, number>();
      for (const p of prodList) priceMap.set(p.id, p.price);

      const linkList: CompetitorLink[] = (linkRes.data || []).map((l) => ({
        id: l.id as number,
        competitor_id: l.competitor_id as number,
        product_id: (l.product_id as number) ?? null,
        product_name: (l.product_name as string) || null,
        competitor_product_name: (l.competitor_product_name as string) || null,
        competitor_sku: (l.competitor_sku as string) || null,
        competitor_url: (l.competitor_url as string) || null,
        competitor_price: Number(l.competitor_price || 0),
        currency: String(l.currency || 'BRL'),
        ranking_position: (l.ranking_position as number) ?? null,
        stock_note: (l.stock_note as string) || null,
        notes: (l.notes as string) || null,
        last_checked_at: (l.last_checked_at as string) || null,
        competitor: compMap.get(l.competitor_id as number) || null,
        my_price: l.product_id ? priceMap.get(l.product_id as number) : undefined,
      }));

      const histList: PricePoint[] = (histRes.data || []).map((h) => ({
        id: h.id as number,
        competitor_product_id: h.competitor_product_id as number,
        price: Number(h.price || 0),
        recorded_at: String(h.recorded_at || ''),
      }));

      setCompetitors(compList);
      setProducts(prodList);
      setLinks(linkList);
      setHistory(histList);
    } catch (e) {
      setError(extractErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [brand]);

  const saveCompetitor = useCallback((data: Record<string, unknown>) => callCompetitors({ action: 'save_competitor', ...data }, brand), [brand]);
  const deleteCompetitor = useCallback((id: number) => callCompetitors({ action: 'delete_competitor', id }, brand), [brand]);
  const saveLink = useCallback((data: Record<string, unknown>) => callCompetitors({ action: 'save_link', ...data }, brand), [brand]);
  const deleteLink = useCallback((id: number) => callCompetitors({ action: 'delete_link', id }, brand), [brand]);
  const recordPrice = useCallback((id: number, price: number) => callCompetitors({ action: 'record_price', id, competitor_price: price }, brand), [brand]);

  return useMemo(
    () => ({
      competitors,
      links,
      history,
      products,
      loading,
      error,
      loadAll,
      saveCompetitor,
      deleteCompetitor,
      saveLink,
      deleteLink,
      recordPrice,
    }),
    [competitors, links, history, products, loading, error, loadAll, saveCompetitor, deleteCompetitor, saveLink, deleteLink, recordPrice]
  );
}