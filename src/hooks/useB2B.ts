import { useCallback, useMemo, useState } from 'react';
import { FallbackTransport } from '@/lib/db/transport/FallbackTransport';
import { extractErrorMessage } from '@/lib/db/utils';
import { useBrand } from '@/hooks/useBrand';
import { apiNeon } from '@/lib/apiNeon';

export interface B2BCustomer {
  id: number;
  name: string;
  document: string | null;
  contact_name: string | null;
  email: string | null;
  phone: string | null;
  city: string | null;
  state: string | null;
  country: string | null;
  address: string | null;
  payment_terms: string | null;
  credit_limit: number;
  min_order_value: number;
  status: string;
  notes: string | null;
  /** Canal do cliente (vazio = veio do site/CRM, sem canal). */
  channel_key?: string | null;
  currency?: string | null;
}

export interface B2BPriceItem {
  id: number;
  customer_id: number;
  product_id: number | null;
  product_name: string | null;
  sku: string | null;
  discount_percentage: number;
  unit_price: number;
  min_quantity: number;
  min_value: number;
  active: boolean;
  notes: string | null;
  customer?: B2BCustomer | null;
  /** Preço de tabela atual do produto (vem de product_items). */
  list_price?: number;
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

async function callB2B(body: Record<string, unknown>, storeCode: string): Promise<ActionResult> {
  const transport = new FallbackTransport();
  try {
    const data = (await transport.invoke('admin-b2b', { ...body, store_code: storeCode })) as ActionResult;
    if (!data || data.ok === false) {
      return { ok: false, error: data?.error || 'Erro na operação' };
    }
    return data;
  } catch (e) {
    return { ok: false, error: extractErrorMessage(e) };
  }
}

/**
 * Módulo B2B / Atacado — cadastro de clientes atacadistas e suas
 * tabelas de preço negociadas (desconto, quantidade e valor mínimos).
 */
export function useB2B() {
  const { brand } = useBrand();
  const [customers, setCustomers] = useState<B2BCustomer[]>([]);
  const [priceItems, setPriceItems] = useState<B2BPriceItem[]>([]);
  const [products, setProducts] = useState<ProductOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [custRes, priceRes, prodRes] = await Promise.all([
        apiNeon.from('contacts').select('*').eq('store_code', brand).ilike('plataforma', '%B2B%').order('name'),
        apiNeon.from('b2b_price_items').select('*').eq('store_code', brand).order('product_name'),
        apiNeon.from('product_items').select('id, name, price, status').eq('store_code', brand).order('name'),
      ]);
      if (custRes.error) throw custRes.error;
      if (priceRes.error) throw priceRes.error;

      const custList: B2BCustomer[] = (custRes.data || []).map((c) => ({
        id: c.id as number,
        name: String(c.name || ''),
        document: (c.document as string) || null,
        contact_name: (c.contact_name as string) || null,
        email: (c.email as string) || null,
        phone: (c.phone as string) || null,
        city: (c.city as string) || null,
        state: (c.state as string) || null,
        country: (c.country as string) || null,
        address: (c.address as string) || null,
        payment_terms: (c.payment_terms as string) || null,
        credit_limit: Number(c.credit_limit || 0),
        min_order_value: Number(c.min_order_value || 0),
        status: String(c.status || 'active'),
        notes: (c.notes as string) || null,
        channel_key: String(c.canal || '').trim() || null,
        currency: (c.currency as string) || 'BRL',
      }));
      const custMap = new Map<number, B2BCustomer>();
      for (const c of custList) custMap.set(c.id, c);

      const prodList: ProductOption[] = (prodRes.data || []).map((p) => ({
        id: p.id as number,
        name: String(p.name || ''),
        price: Number(p.price || 0),
        status: String(p.status || ''),
      }));
      const priceMap = new Map<number, number>();
      for (const p of prodList) priceMap.set(p.id, p.price);

      const priceList: B2BPriceItem[] = (priceRes.data || []).map((p) => ({
        id: p.id as number,
        customer_id: p.customer_id as number,
        product_id: (p.product_id as number) ?? null,
        product_name: (p.product_name as string) || null,
        sku: (p.sku as string) || null,
        discount_percentage: Number(p.discount_percentage || 0),
        unit_price: Number(p.unit_price || 0),
        min_quantity: Number(p.min_quantity || 0),
        min_value: Number(p.min_value || 0),
        active: Boolean(p.active),
        notes: (p.notes as string) || null,
        customer: custMap.get(p.customer_id as number) || null,
        list_price: p.product_id ? priceMap.get(p.product_id as number) : undefined,
      }));

      setCustomers(custList);
      setProducts(prodList);
      setPriceItems(priceList);
    } catch (e) {
      setError(extractErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [brand]);

  const saveCustomer = useCallback(async (data: Record<string, unknown>): Promise<ActionResult> => {
    const res = await callB2B({ action: 'save_customer', ...data }, brand);
    if (res.ok) {
      const id = Number(data.id || res.id || 0);
      if (id) {
        await apiNeon.from('contacts').update({ canal: String(data.channel_key || '') }).eq('id', id);
      }
    }
    return res;
  }, [brand]);
  const deleteCustomer = useCallback((id: number) => callB2B({ action: 'delete_customer', id }, brand), [brand]);
  const savePriceItem = useCallback((data: Record<string, unknown>) => callB2B({ action: 'save_price_item', ...data }, brand), [brand]);
  const deletePriceItem = useCallback((id: number) => callB2B({ action: 'delete_price_item', id }, brand), [brand]);

  return useMemo(
    () => ({
      customers,
      priceItems,
      products,
      loading,
      error,
      loadAll,
      saveCustomer,
      deleteCustomer,
      savePriceItem,
      deletePriceItem,
    }),
    [customers, priceItems, products, loading, error, loadAll, saveCustomer, deleteCustomer, savePriceItem, deletePriceItem]
  );
}