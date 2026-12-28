import { useState, useEffect, useCallback, useMemo } from 'react';
import { SupplierRepository } from '@/lib/db/repository/SupplierRepository';
import { FallbackTransport } from '@/lib/db/transport/FallbackTransport';
import { extractErrorMessage } from '@/lib/db/utils';
import { useBrand } from '@/hooks/useBrand';
import { loadRecordChannelMap, readRecordChannel, saveRecordChannel } from '@/lib/recordChannels';
import type { Supplier as SupplierRow, ProductSupplier } from '@/lib/db/repository/SupplierRepository';

// Re-exporta tipos para compatibilidade
export type { ProductSupplier };

/** Fornecedor + o canal/moeda guardados no cadastro. */
export type Supplier = SupplierRow & { channel_key?: string | null; currency?: string | null };

export function useSuppliers() {
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const { brand } = useBrand();

  // Memoiza repositório para evitar recriação a cada render e loop infinito
  const repo = useMemo(() => new SupplierRepository(new FallbackTransport()), []);

  const fetchSuppliers = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [data, channelMap] = await Promise.all([repo.getAllActive(), loadRecordChannelMap()]);
      const enriched: Supplier[] = data.map((s) => {
        const info = readRecordChannel(channelMap, 'suppliers', s.id);
        return { ...s, channel_key: info?.channel_key || null, currency: info?.currency || 'BRL' };
      });
      setSuppliers(enriched);
    } catch (e) {
      setError(extractErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [repo]);

  useEffect(() => {
    fetchSuppliers();
  }, [fetchSuppliers]);

  const addSupplier = useCallback(async (data: {
    name: string;
    country: string;
    platform: string;
    rating?: number;
    logo?: string;
    contact_email?: string;
    contact_phone?: string;
    website_url?: string;
    notes?: string;
    active?: boolean;
    source_type?: string;
    supplier_type?: string;
    channel_key?: string;
    currency?: string;
  }) => {
    const apiNeon = (await import('@/lib/apiNeon')).default;
    const { channel_key, currency, ...row } = data;
    const { error: err, data: inserted } = await apiNeon
      .from('suppliers')
      .insert({
        ...row,
        rating: data.rating ?? 0,
        logo: data.logo || null,
        contact_email: data.contact_email || null,
        contact_phone: data.contact_phone || null,
        website_url: data.website_url || null,
        notes: data.notes || null,
        active: data.active ?? true,
        source_type: data.source_type || 'dropshipping_china',
        supplier_type: data.supplier_type || null,
        store_code: brand,
      })
      .select('id')
      .single();

    if (err) throw new Error(err.message || err.details || 'Erro desconhecido ao criar fornecedor');
    if (!inserted) throw new Error('Fornecedor não foi criado');

    if (inserted.id) {
      await saveRecordChannel('suppliers', inserted.id as number, {
        channel_key: channel_key || '',
        country: data.country,
        currency: currency || 'BRL',
      });
    }
    await fetchSuppliers();
  }, [fetchSuppliers, brand]);

  const updateSupplier = useCallback(async (
    id: number,
    data: Partial<{
      name: string;
      country: string;
      platform: string;
      rating: number;
      logo: string;
      contact_email: string;
      contact_phone: string;
      website_url: string;
      notes: string;
      active: boolean;
      source_type: string;
      supplier_type: string;
      channel_key: string;
      currency: string;
    }>
  ) => {
    const apiNeon = (await import('@/lib/apiNeon')).default;
    const { channel_key, currency, ...row } = data;
    const { error: err } = await apiNeon.from('suppliers').update(row).eq('id', id);
    if (err) throw err;

    if (channel_key !== undefined || currency !== undefined) {
      const current = readRecordChannel(await loadRecordChannelMap(), 'suppliers', id);
      await saveRecordChannel('suppliers', id, {
        channel_key: channel_key !== undefined ? channel_key : current?.channel_key || '',
        country: (data.country as string) || current?.country || 'Brasil',
        currency: currency !== undefined ? currency : current?.currency || 'BRL',
      });
    }
    await fetchSuppliers();
  }, [fetchSuppliers]);

  const deleteSupplier = useCallback(async (id: number) => {
    const apiNeon = (await import('@/lib/apiNeon')).default;
    const { error: err } = await apiNeon.from('suppliers').update({ active: false }).eq('id', id);
    if (err) throw err;
    await fetchSuppliers();
  }, [fetchSuppliers]);

  return { suppliers, loading, error, refetch: fetchSuppliers, addSupplier, updateSupplier, deleteSupplier };
}

export function useProductSuppliers() {
  const [links, setLinks] = useState<ProductSupplier[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const { brand } = useBrand();

  const repo = useMemo(() => new SupplierRepository(new FallbackTransport()), []);

  const fetchLinks = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await repo.getProductSuppliers(brand);
      setLinks(data);
    } catch (e) {
      setError(extractErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [repo, brand]);

  useEffect(() => {
    fetchLinks();
  }, [fetchLinks]);

  const updateLink = useCallback(async (
    linkId: number,
    updates: { cost_price?: number; markup_percentage?: number; supplier_sku?: string; supplier_url?: string; min_order_quantity?: number; lead_time_days?: number; is_primary?: boolean; notes?: string }
  ) => {
    const apiNeon = (await import('@/lib/apiNeon')).default;
    const { error: err } = await apiNeon.from('product_suppliers').update(updates).eq('id', linkId);
    if (err) throw err;
    await fetchLinks();
  }, [fetchLinks]);

  const deleteLink = useCallback(async (linkId: number) => {
    const apiNeon = (await import('@/lib/apiNeon')).default;
    const { error: err } = await apiNeon.from('product_suppliers').delete().eq('id', linkId);
    if (err) throw err;
    await fetchLinks();
  }, [fetchLinks]);

  const addLink = useCallback(async (data: {
    product_id: number;
    supplier_id: number;
    cost_price: number;
    markup_percentage: number;
    currency?: string;
    supplier_sku?: string;
    supplier_url?: string;
    min_order_quantity?: number;
    lead_time_days?: number;
    is_primary?: boolean;
    notes?: string;
  }) => {
    const apiNeon = (await import('@/lib/apiNeon')).default;
    const { error: err } = await apiNeon.from('product_suppliers').insert({
      ...data,
      currency: data.currency || 'BRL',
      is_primary: data.is_primary ?? false,
      store_code: brand,
    });
    if (err) throw err;
    await fetchLinks();
  }, [fetchLinks, brand]);

  return { links, loading, error, refetch: fetchLinks, updateLink, deleteLink, addLink };
}