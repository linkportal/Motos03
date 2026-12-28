import { useCallback, useEffect, useState } from 'react';
import { apiNeon } from '@/lib/apiNeon';
import { extractErrorMessage } from '@/lib/db/utils';
import { useBrand } from '@/hooks/useBrand';

export interface OutreachItem {
  product_name: string;
  quantity: number;
  unit_price: number;
  total_price: number;
}

export interface OutreachOC {
  id: number;
  order_number: string | null;
  status: string;
  supplier_id: number;
  supplier_name: string;
  supplier_email: string;
  supplier_phone: string;
  supplier_website: string;
  total: number;
  currency: string;
  source_order_id: number | null;
  created_at: string;
  items: OutreachItem[];
}

export interface ContactPatch {
  contact_email?: string;
  contact_phone?: string;
  website_url?: string;
}

/**
 * Fila de Acionamento: carrega as Ordens de Compra (OCs) com seus fornecedores
 * e itens, permitindo acionar o fornecedor em 1 clique e completar contatos.
 */
export function useOutreachQueue() {
  const { brand } = useBrand();
  const [items, setItems] = useState<OutreachOC[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { data: pos, error: e1 } = await apiNeon
        .from('purchase_orders')
        .select('id, order_number, status, supplier_id, total_amount, currency, source_order_id, created_at')
        .eq('store_code', brand)
        .order('created_at', { ascending: false });
      if (e1) throw e1;

      const orders = (pos || []) as Array<Record<string, unknown>>;
      const supplierIds = [...new Set(orders.map((o) => Number(o.supplier_id)).filter(Boolean))];
      const poIds = orders.map((o) => Number(o.id));

      const [supRes, itemRes] = await Promise.all([
        apiNeon
          .from('suppliers')
          .select('id, name, contact_email, contact_phone, website_url')
          .in('id', supplierIds),
        apiNeon
          .from('purchase_order_items')
          .select('purchase_order_id, product_name, quantity, unit_price, total_price')
          .in('purchase_order_id', poIds),
      ]);

      const supMap = new Map<number, Record<string, unknown>>();
      for (const s of (supRes.data || []) as Array<Record<string, unknown>>) {
        supMap.set(Number(s.id), s);
      }

      const itemsByPo = new Map<number, OutreachItem[]>();
      for (const it of (itemRes.data || []) as Array<Record<string, unknown>>) {
        const k = Number(it.purchase_order_id);
        if (!itemsByPo.has(k)) itemsByPo.set(k, []);
        itemsByPo.get(k)!.push({
          product_name: String(it.product_name || ''),
          quantity: Number(it.quantity || 0),
          unit_price: Number(it.unit_price || 0),
          total_price: Number(it.total_price || 0),
        });
      }

      const mapped: OutreachOC[] = orders.map((o) => {
        const s = supMap.get(Number(o.supplier_id));
        return {
          id: Number(o.id),
          order_number: (o.order_number as string) ?? null,
          status: String(o.status || ''),
          supplier_id: Number(o.supplier_id),
          supplier_name: (s?.name as string) || `Fornecedor #${o.supplier_id}`,
          supplier_email: (s?.contact_email as string) || '',
          supplier_phone: (s?.contact_phone as string) || '',
          supplier_website: (s?.website_url as string) || '',
          total: Number(o.total_amount || 0),
          currency: String(o.currency || 'BRL'),
          source_order_id: o.source_order_id ? Number(o.source_order_id) : null,
          created_at: String(o.created_at || ''),
          items: itemsByPo.get(Number(o.id)) || [],
        };
      });

      setItems(mapped);
    } catch (e) {
      setError(extractErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [brand]);

  useEffect(() => {
    load();
  }, [load]);

  const updateStatus = useCallback(async (id: number, status: string) => {
    const { error: err } = await apiNeon
      .from('purchase_orders')
      .update({ status, updated_at: new Date().toISOString() })
      .eq('id', id);
    if (err) throw err;
    setItems((prev) => prev.map((o) => (o.id === id ? { ...o, status } : o)));
  }, []);

  const markAsSent = useCallback((id: number) => updateStatus(id, 'enviada'), [updateStatus]);
  const markAsDraft = useCallback((id: number) => updateStatus(id, 'rascunho'), [updateStatus]);

  const saveContact = useCallback(async (supplierId: number, patch: ContactPatch) => {
    const { error: err } = await apiNeon.from('suppliers').update(patch).eq('id', supplierId);
    if (err) throw err;
    setItems((prev) =>
      prev.map((o) =>
        o.supplier_id === supplierId
          ? {
              ...o,
              supplier_email: patch.contact_email ?? o.supplier_email,
              supplier_phone: patch.contact_phone ?? o.supplier_phone,
              supplier_website: patch.website_url ?? o.supplier_website,
            }
          : o
      )
    );
  }, []);

  return { items, loading, error, reload: load, markAsSent, markAsDraft, saveContact };
}