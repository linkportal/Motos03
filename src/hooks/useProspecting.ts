import { useCallback, useMemo, useState } from 'react';
import { FallbackTransport } from '@/lib/db/transport/FallbackTransport';
import { extractErrorMessage } from '@/lib/db/utils';
import { useBrand } from '@/hooks/useBrand';
import { apiNeon } from '@/lib/apiNeon';

export interface SupplierListing {
  id: number;
  supplier_id: number | null;
  product_name: string;
  sku: string | null;
  price: number | null;
  currency: string;
  url: string | null;
  platform: string;
  source_type: string;
  min_order_qty: number | null;
  lead_time_days: number | null;
  status: string;
  product_id: number | null;
  notes: string | null;
  created_at: string;
  supplier?: {
    id: number;
    name: string;
    country: string;
    platform: string;
    source_type: string;
    rating: number;
  } | null;
}

export interface ProspectProduct {
  id: number;
  name: string;
  price: number;
  stock: number;
  category_id: number | null;
}

export interface ProspectSupplier {
  id: number;
  name: string;
  country: string;
  platform: string;
  source_type: string;
  rating: number;
  active: boolean;
}

interface InvokeResult {
  ok: boolean;
  error?: string;
  listings?: SupplierListing[];
  products?: ProspectProduct[];
  suppliers?: ProspectSupplier[];
  id?: number;
  purchase_order_id?: number;
}

async function callProspecting(body: Record<string, unknown>, storeCode: string): Promise<InvokeResult> {
  const transport = new FallbackTransport();
  try {
    const data = (await transport.invoke('admin-prospecting', { ...body, store_code: storeCode })) as InvokeResult;
    if (!data || data.ok === false) {
      return { ok: false, error: data?.error || 'Erro na operação' };
    }
    return data;
  } catch (e) {
    return { ok: false, error: extractErrorMessage(e) };
  }
}

export function useProspecting() {
  const [listings, setListings] = useState<SupplierListing[]>([]);
  const [products, setProducts] = useState<ProspectProduct[]>([]);
  const [suppliers, setSuppliers] = useState<ProspectSupplier[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { brand } = useBrand();

  const loadListings = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { data, error } = await apiNeon
        .from('supplier_listings')
        .select('*, supplier:suppliers(id, name, country, platform, source_type, rating)')
        .eq('store_code', brand)
        .order('created_at', { ascending: false });
      if (error) throw error;
      setListings((data || []) as SupplierListing[]);
    } catch (e) {
      setError(extractErrorMessage(e));
    } finally {
      setLoading(false);
    }
    return undefined;
  }, [brand]);

  const loadOptions = useCallback(async () => {
    const [pRes, sRes] = await Promise.all([
      apiNeon
        .from('product_items')
        .select('id, name, price, stock, category_id')
        .eq('status', 'active')
        .eq('store_code', brand)
        .order('name', { ascending: true }),
      apiNeon
        .from('suppliers')
        .select('id, name, country, platform, source_type, rating, active')
        .eq('active', true)
        .eq('store_code', brand)
        .order('name', { ascending: true }),
    ]);
    if (!pRes.error) setProducts((pRes.data || []) as ProspectProduct[]);
    if (!sRes.error) setSuppliers((sRes.data || []) as ProspectSupplier[]);
  }, [brand]);

  const saveListing = useCallback(async (data: Record<string, unknown>) => {
    return callProspecting({ action: 'save', ...data }, brand);
  }, [brand]);

  const deleteListing = useCallback(async (id: number) => {
    return callProspecting({ action: 'delete', id }, brand);
  }, [brand]);

  const linkListing = useCallback(async (id: number, productId: number | null) => {
    return callProspecting({ action: 'link', id, product_id: productId }, brand);
  }, [brand]);

  const linkToComparador = useCallback(async (id: number, productId: number, markup: number) => {
    return callProspecting({ action: 'link_to_comparador', id, product_id: productId, markup_percentage: markup }, brand);
  }, [brand]);

  const createPurchaseOrder = useCallback(async (id: number, quantity: number) => {
    return callProspecting({ action: 'create_purchase_order', id, quantity }, brand);
  }, [brand]);

  const saveSupplierSource = useCallback(async (id: number, sourceType: string, tags?: string) => {
    return callProspecting({ action: 'save_supplier_source', id, source_type: sourceType, tags }, brand);
  }, [brand]);

  return useMemo(
    () => ({
      listings,
      products,
      suppliers,
      loading,
      error,
      loadListings,
      loadOptions,
      saveListing,
      deleteListing,
      linkListing,
      linkToComparador,
      createPurchaseOrder,
      saveSupplierSource,
    }),
    [listings, products, suppliers, loading, error, loadListings, loadOptions, saveListing, deleteListing, linkListing, linkToComparador, createPurchaseOrder, saveSupplierSource]
  );
}