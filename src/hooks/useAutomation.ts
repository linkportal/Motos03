import { useState, useCallback, useEffect } from 'react';
import { apiNeon } from '@/lib/apiNeon';
import { extractErrorMessage } from '@/lib/db/utils';
import { useBrand } from '@/hooks/useBrand';

export interface AutomationConfig {
  replenishment_enabled: boolean;
  default_min_stock: number;
  auto_create_orders: boolean;
  payment_sync_enabled: boolean;
  payment_allocation_percent: number;
  payment_source_account_id: number | null;
}

export interface ReplenishmentProduct {
  id: number;
  name: string;
  stock: number;
  min_stock_set: number | null;
  effective_min_stock: number;
  needs_order: boolean;
  suggested_quantity: number;
  currency: string;
  price: number;
  media: { url?: string }[];
  supplier: (Record<string, unknown> & { supplier?: Record<string, unknown> | null }) | null;
  supplier_count: number;
}

export interface SupplierOption {
  id: number;
  name: string;
  country: string;
  platform: string;
}

export interface CreatedOrder {
  id: number;
  order_number: string;
  supplier_name: string;
  items: number;
  total: number;
}

export interface ReceiptItem {
  id: number;
  amount: number;
  paid_at: string | null;
  due_date: string | null;
  receivable_id: number;
  description: string;
}

export interface PendingPayable {
  id: number;
  payable_id: number;
  installment_number: number;
  due_date: string | null;
  amount: number;
  remaining: number;
  description: string;
  supplier_name: string | null;
}

export interface PayPlanItem {
  installment_id: number;
  amount: number;
  payable_id: number;
  description: string;
}

export interface PaymentAccount {
  id: number;
  name: string;
  bank_name: string | null;
  currency: string;
}

export interface UnlinkedListing {
  id: number;
  product_name: string;
  sku: string | null;
  price: number;
  currency: string;
  url: string | null;
  platform: string;
  source_type: string;
  min_order_qty: number | null;
  lead_time_days: number | null;
  supplier: Record<string, unknown> | null;
}

export interface CategoryOption {
  id: number;
  name: string;
}

export interface AutomationState {
  config: AutomationConfig | null;
  replenishment: { products: ReplenishmentProduct[]; needs_order: ReplenishmentProduct[] };
  unlinked: UnlinkedListing[];
  categories: CategoryOption[];
  receipts: ReceiptItem[];
  pendingPayables: PendingPayable[];
  plan: PayPlanItem[];
  accounts: PaymentAccount[];
  totals: { received: number; allocatable: number; total_pending: number };
  suppliers: SupplierOption[];
}

const EMPTY: AutomationState = {
  config: null,
  replenishment: { products: [], needs_order: [] },
  unlinked: [],
  categories: [],
  receipts: [],
  pendingPayables: [],
  plan: [],
  accounts: [],
  totals: { received: 0, allocatable: 0, total_pending: 0 },
  suppliers: [],
};

async function invokeAutomation(body: Record<string, unknown>): Promise<Record<string, unknown>> {
  const { data, error } = await apiNeon.functions.invoke('automation', { body });
  if (error) {
    const ctx = (error as { context?: { data?: unknown } }).context;
    const serverMsg =
      ctx?.data && typeof ctx.data === 'object'
        ? String((ctx.data as Record<string, unknown>).error || '')
        : '';
    throw new Error(serverMsg || 'Falha ao acessar as automações.');
  }
  return (data as Record<string, unknown>) || {};
}

export function useAutomation() {
  const { brand } = useBrand();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [state, setState] = useState<AutomationState>(EMPTY);

  const fetchAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [configRes, replRes, payRes, prodRes] = await Promise.all([
        invokeAutomation({ action: 'getConfig', store_code: brand }),
        invokeAutomation({ action: 'getReplenishment', store_code: brand }),
        invokeAutomation({ action: 'getPaymentSync', store_code: brand }),
        invokeAutomation({ action: 'getProductCreation', store_code: brand }),
      ]);

      const suppliers = collectSuppliers(replRes);

      setState({
        config: (configRes.config as AutomationConfig) || null,
        replenishment: {
          products: (replRes.products as ReplenishmentProduct[]) || [],
          needs_order: (replRes.needs_order as ReplenishmentProduct[]) || [],
        },
        unlinked: (prodRes.unlinked as UnlinkedListing[]) || [],
        categories: (prodRes.categories as CategoryOption[]) || [],
        receipts: (payRes.received as ReceiptItem[]) || [],
        pendingPayables: (payRes.pending as PendingPayable[]) || [],
        plan: (payRes.plan as PayPlanItem[]) || [],
        accounts: (payRes.accounts as PaymentAccount[]) || [],
        totals: {
          received: Number(payRes.total_received) || 0,
          allocatable: Number(payRes.allocatable) || 0,
          total_pending: Number(payRes.total_pending) || 0,
        },
        suppliers,
      });
    } catch (e) {
      setError(extractErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [brand]);

  useEffect(() => {
    fetchAll();
  }, [fetchAll]);

  function collectSuppliers(res: Record<string, unknown>): SupplierOption[] {
    const map = new Map<number, SupplierOption>();
    const products = (res.products as ReplenishmentProduct[]) || [];
    for (const p of products) {
      const s = p.supplier?.supplier as Record<string, unknown> | null | undefined;
      if (s && s.id != null) {
        map.set(Number(s.id), {
          id: Number(s.id),
          name: String(s.name || ''),
          country: String(s.country || ''),
          platform: String(s.platform || ''),
        });
      }
    }
    return [...map.values()];
  }

  const saveConfig = useCallback(
    async (config: Partial<AutomationConfig>) => {
      setSaving(true);
      try {
        await invokeAutomation({ action: 'saveConfig', store_code: brand, config });
      } finally {
        setSaving(false);
      }
    },
    [brand]
  );

  const setProductMinStock = useCallback(
    async (productId: number, minStock: number | null) => {
      await invokeAutomation({ action: 'setProductMinStock', store_code: brand, product_id: productId, min_stock: minStock });
    },
    [brand]
  );

  const createReplenishmentOrders = useCallback(
    async (orders: { supplier_id: number; currency?: string; status?: string; items: { product_id: number; product_name: string; quantity: number; unit_price: number }[] }[]) => {
      const res = await invokeAutomation({ action: 'createReplenishmentOrders', store_code: brand, orders });
      return (res.created as CreatedOrder[]) || [];
    },
    [brand]
  );

  const createProductFromListing = useCallback(
    async (listingId: number, categoryId: number | null, markup: number) => {
      const res = await invokeAutomation({
        action: 'createProductFromListing',
        store_code: brand,
        listing_id: listingId,
        category_id: categoryId,
        markup_percentage: markup,
      });
      return { product_id: Number(res.product_id) || null, product_name: String(res.product_name || '') };
    },
    [brand]
  );

  const applyPaymentSync = useCallback(
    async (payments: { installment_id: number; amount: number }[], accountId: number) => {
      const res = await invokeAutomation({ action: 'applyPaymentSync', store_code: brand, payments, account_id: accountId });
      return (res.paid as { id: number; amount: number; description: string }[]) || [];
    },
    [brand]
  );

  return {
    state,
    loading,
    error,
    saving,
    refetch: fetchAll,
    saveConfig,
    setProductMinStock,
    createReplenishmentOrders,
    createProductFromListing,
    applyPaymentSync,
  };
}