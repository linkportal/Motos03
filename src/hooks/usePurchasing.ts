import { useCallback, useMemo, useState } from 'react';
import { FallbackTransport } from '@/lib/db/transport/FallbackTransport';
import { extractErrorMessage } from '@/lib/db/utils';
import { useBrand } from '@/hooks/useBrand';
import { apiNeon } from '@/lib/apiNeon';

export interface SupplierLink {
  id: number;
  product_id: number;
  supplier_id: number;
  cost_price: number;
  markup_percentage: number;
  currency: string;
  supplier_sku: string | null;
  supplier_url: string | null;
  min_order_quantity: number | null;
  lead_time_days: number | null;
  is_primary: boolean;
  notes: string | null;
  exchange_rate: number;
  freight_cost: number;
  insurance_cost: number;
  other_import_costs: number;
  import_quantity: number;
  ii_percentage: number;
  ipi_percentage: number;
  icms_percentage: number;
  afrmm_percentage: number;
  landed_cost: number;
  supplier?: { id: number; name: string; country: string; platform: string } | null;
}

interface InvokeResult {
  ok: boolean;
  error?: string;
  links?: SupplierLink[];
  allReceived?: boolean;
  product_id?: number;
  price?: number | null;
}

async function callPurchasing(body: Record<string, unknown>, storeCode: string): Promise<InvokeResult> {
  const transport = new FallbackTransport();
  try {
    const data = (await transport.invoke('purchasing', { ...body, store_code: storeCode })) as InvokeResult;
    if (!data || data.ok === false) {
      return { ok: false, error: data?.error || 'Erro na operação' };
    }
    return data;
  } catch (e) {
    return { ok: false, error: extractErrorMessage(e) };
  }
}

export function usePurchasing() {
  const [links, setLinks] = useState<SupplierLink[]>([]);
  const [loadingLinks, setLoadingLinks] = useState(false);
  const [linksError, setLinksError] = useState<string | null>(null);
  const { brand } = useBrand();

  const loadLinks = useCallback(async () => {
    setLoadingLinks(true);
    setLinksError(null);
    try {
      const [linksRes, supRes] = await Promise.all([
        apiNeon.from('product_suppliers').select('*').eq('store_code', brand).order('product_id'),
        apiNeon.from('suppliers').select('*').eq('store_code', brand).order('name'),
      ]);
      if (linksRes.error) throw linksRes.error;
      const supMap = new Map<number, { id: number; name: string; country: string; platform: string }>();
      for (const s of supRes.data || []) {
        supMap.set(s.id as number, {
          id: s.id as number,
          name: String(s.name || ''),
          country: String(s.country || ''),
          platform: String(s.platform || ''),
        });
      }
      const enriched: SupplierLink[] = (linksRes.data || []).map((l) => ({
        id: l.id as number,
        product_id: l.product_id as number,
        supplier_id: l.supplier_id as number,
        cost_price: Number(l.cost_price || 0),
        markup_percentage: Number(l.markup_percentage || 0),
        currency: String(l.currency || 'BRL'),
        supplier_sku: l.supplier_sku as string | null,
        supplier_url: l.supplier_url as string | null,
        min_order_quantity: l.min_order_quantity as number | null,
        lead_time_days: l.lead_time_days as number | null,
        is_primary: Boolean(l.is_primary),
        notes: l.notes as string | null,
        exchange_rate: Number(l.exchange_rate ?? 1),
        freight_cost: Number(l.freight_cost || 0),
        insurance_cost: Number(l.insurance_cost || 0),
        other_import_costs: Number(l.other_import_costs || 0),
        import_quantity: Number(l.import_quantity || 1),
        ii_percentage: Number(l.ii_percentage || 0),
        ipi_percentage: Number(l.ipi_percentage || 0),
        icms_percentage: Number(l.icms_percentage || 0),
        afrmm_percentage: Number(l.afrmm_percentage || 0),
        landed_cost: Number(l.landed_cost || 0),
        supplier: supMap.get(l.supplier_id as number) || null,
      }));
      setLinks(enriched);
    } catch (e) {
      setLinksError(extractErrorMessage(e));
    } finally {
      setLoadingLinks(false);
    }
  }, [brand]);

  const receiveItems = useCallback(async (purchaseOrderId: number, items: { purchase_order_item_id: number; received_quantity: number }[]) => {
    return callPurchasing({ action: 'receive_items', purchase_order_id: purchaseOrderId, items }, brand);
  }, [brand]);

  const saveSupplierLink = useCallback(async (data: Record<string, unknown>) => {
    return callPurchasing({ action: 'save_supplier_link', ...data }, brand);
  }, [brand]);

  const deleteSupplierLink = useCallback(async (id: number) => {
    return callPurchasing({ action: 'delete_supplier_link', id }, brand);
  }, [brand]);

  const linkPoItems = useCallback(async (updates: { purchase_order_item_id: number; product_id: number | null }[]) => {
    return callPurchasing({ action: 'link_po_items', updates }, brand);
  }, [brand]);

  return useMemo(
    () => ({
      links,
      loadingLinks,
      linksError,
      loadLinks,
      receiveItems,
      saveSupplierLink,
      deleteSupplierLink,
      linkPoItems,
    }),
    [links, loadingLinks, linksError, loadLinks, receiveItems, saveSupplierLink, deleteSupplierLink, linkPoItems]
  );
}