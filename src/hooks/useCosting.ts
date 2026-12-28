import { useCallback, useEffect, useMemo, useState } from 'react';
import { apiNeon } from '@/lib/apiNeon';
import { extractErrorMessage } from '@/lib/db/utils';
import { useBrand } from '@/hooks/useBrand';
import { inventoryValue, marginPercent } from '@/utils/costing';

export interface ValuationRow {
  id: number;
  name: string;
  categoryName: string | null;
  taxProfileName: string | null;
  stock: number;
  costPrice: number;
  costMethod: string;
  price: number;
  value: number;
  margin: number;
}

export interface CostMovementRow {
  id: number;
  productId: number;
  productName: string;
  movementType: string;
  sourceType: string | null;
  sourceId: number | null;
  quantity: number;
  unitCost: number;
  direction: string | null;
  avgCostBefore: number;
  avgCostAfter: number;
  notes: string | null;
  createdAt: string;
}

export interface ValuationLayerRow {
  id: number;
  productId: number;
  productName: string;
  quantity: number;
  remainingQty: number;
  unitCost: number;
  sourceType: string | null;
  sourceId: number | null;
  createdAt: string;
}

export interface ClosingRow {
  id: number;
  period: string;
  method: string;
  productsCount: number;
  totalQty: number;
  totalValue: number;
  notes: string | null;
  createdAt: string;
}

export interface RevaluationRow {
  id: number;
  purchaseOrderId: number | null;
  amount: number;
  method: string;
  reason: string | null;
  itemsCount: number;
  appliedAt: string;
}

function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

/**
 * Gravações de custo passam pela função do Backend (service role), porque na
 * tabela de produtos o app só tem permissão de leitura — era por isso que a
 * edição da tabela de Custeio parecia "não salvar".
 */
async function callPurchasingAction(body: Record<string, unknown>): Promise<Record<string, unknown>> {
  const { data, error } = await apiNeon.functions.invoke('purchasing', { body });
  if (error) {
    const ctx = (error as { context?: { data?: unknown } }).context;
    const serverMsg =
      ctx?.data && typeof ctx.data === 'object'
        ? String((ctx.data as Record<string, unknown>).error || '')
        : '';
    throw new Error(serverMsg || error.message);
  }
  const res = (data || {}) as Record<string, unknown>;
  if (res.ok === false) throw new Error(String(res.error || 'Erro na operação'));
  return res;
}

export function useCosting() {
  const { brand } = useBrand();
  const [products, setProducts] = useState<ValuationRow[]>([]);
  const [movements, setMovements] = useState<CostMovementRow[]>([]);
  const [layers, setLayers] = useState<ValuationLayerRow[]>([]);
  const [closings, setClosings] = useState<ClosingRow[]>([]);
  const [revaluations, setRevaluations] = useState<RevaluationRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [prodRes, catRes, taxRes, movRes, layerRes, closeRes, revalRes] = await Promise.all([
        apiNeon
          .from('product_items')
          .select('id, name, stock, cost_price, price, cost_method, tax_profile_id, category_id')
          .eq('store_code', brand)
          .order('name'),
        apiNeon.from('product_categories').select('id, name').eq('store_code', brand),
        apiNeon.from('tax_profiles').select('id, name').eq('store_code', brand),
        apiNeon
          .from('product_cost_movements')
          .select('*')
          .eq('store_code', brand)
          .order('created_at', { ascending: false })
          .limit(500),
        apiNeon
          .from('stock_valuation_layers')
          .select('*')
          .eq('store_code', brand)
          .order('created_at', { ascending: false })
          .limit(500),
        apiNeon
          .from('cost_closings')
          .select('*')
          .eq('store_code', brand)
          .order('period', { ascending: false }),
        apiNeon
          .from('cost_revaluations')
          .select('*')
          .eq('store_code', brand)
          .order('created_at', { ascending: false })
          .limit(200),
      ]);

      const firstErr = prodRes.error || catRes.error || taxRes.error || movRes.error;
      if (firstErr) throw firstErr;

      const catMap = new Map<number, string>();
      (catRes.data || []).forEach((c) => catMap.set(Number(c.id), String(c.name)));
      const taxMap = new Map<number, string>();
      (taxRes.data || []).forEach((t) => taxMap.set(Number(t.id), String(t.name)));

      const nameById = new Map<number, string>();

      const rows: ValuationRow[] = (prodRes.data || []).map((p) => {
        const id = Number(p.id);
        const stock = num(p.stock);
        const cost = num(p.cost_price);
        const price = num(p.price);
        nameById.set(id, String(p.name));
        return {
          id,
          name: String(p.name),
          categoryName: p.category_id != null ? catMap.get(Number(p.category_id)) || null : null,
          taxProfileName: p.tax_profile_id != null ? taxMap.get(Number(p.tax_profile_id)) || null : null,
          stock,
          costPrice: cost,
          costMethod: String(p.cost_method || 'moving_average'),
          price,
          value: inventoryValue(stock, cost),
          margin: marginPercent(price, cost),
        };
      });
      setProducts(rows);

      const productName = (pid: unknown) => nameById.get(Number(pid)) || `Produto #${pid}`;

      setMovements(
        (movRes.data || []).map((m) => ({
          id: Number(m.id),
          productId: Number(m.product_id),
          productName: productName(m.product_id),
          movementType: String(m.movement_type || ''),
          sourceType: (m.source_type as string) ?? null,
          sourceId: m.source_id != null ? Number(m.source_id) : null,
          quantity: num(m.quantity),
          unitCost: num(m.unit_cost),
          direction: (m.direction as string) ?? null,
          avgCostBefore: num(m.avg_cost_before),
          avgCostAfter: num(m.avg_cost_after),
          notes: (m.notes as string) ?? null,
          createdAt: String(m.created_at || ''),
        }))
      );

      setLayers(
        (layerRes.data || []).map((l) => ({
          id: Number(l.id),
          productId: Number(l.product_id),
          productName: productName(l.product_id),
          quantity: num(l.quantity),
          remainingQty: num(l.remaining_qty),
          unitCost: num(l.unit_cost),
          sourceType: (l.source_type as string) ?? null,
          sourceId: l.source_id != null ? Number(l.source_id) : null,
          createdAt: String(l.created_at || ''),
        }))
      );

      setClosings(
        (closeRes.data || []).map((c) => ({
          id: Number(c.id),
          period: String(c.period || ''),
          method: String(c.method || 'moving_average'),
          productsCount: Number(c.products_count || 0),
          totalQty: num(c.total_qty),
          totalValue: num(c.total_value),
          notes: (c.notes as string) ?? null,
          createdAt: String(c.created_at || ''),
        }))
      );

      setRevaluations(
        (revalRes.data || []).map((r) => ({
          id: Number(r.id),
          purchaseOrderId: r.purchase_order_id != null ? Number(r.purchase_order_id) : null,
          amount: num(r.amount),
          method: String(r.method || 'by_value'),
          reason: (r.reason as string) ?? null,
          itemsCount: Number(r.items_count || 0),
          appliedAt: String(r.applied_at || r.created_at || ''),
        }))
      );
    } catch (e) {
      setError(extractErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [brand]);

  useEffect(() => {
    load();
  }, [load]);

  const updateProductCost = useCallback(
    async (
      productId: number,
      costPrice: number,
      costMethod: string,
      opts?: { markup?: number | null; applyPrice?: boolean }
    ): Promise<{ ok: boolean; error?: string; price?: number | null }> => {
      try {
        const res = await callPurchasingAction({
          action: 'update_product_cost',
          product_id: productId,
          cost_price: costPrice,
          cost_method: costMethod,
          markup_percentage: opts?.markup ?? null,
          apply_price: !!opts?.applyPrice,
          store_code: brand,
        });
        await load();
        return { ok: true, price: res.price != null ? num(res.price) : null };
      } catch (e) {
        return { ok: false, error: extractErrorMessage(e) };
      }
    },
    [brand, load]
  );

  /** Reavaliação (Landed Cost tardio): dilui um valor extra no custo dos itens de uma OC já recebida. */
  const applyRevaluation = useCallback(
    async (input: {
      purchaseOrderId: number;
      amount: number;
      method: string;
      reason: string;
    }): Promise<{ ok: boolean; error?: string; affected?: number }> => {
      try {
        const amount = num(input.amount);
        if (amount <= 0) return { ok: false, error: 'Informe um valor de reavaliação maior que zero.' };

        const res = await callPurchasingAction({
          action: 'apply_revaluation',
          purchase_order_id: input.purchaseOrderId,
          amount,
          method: input.method,
          reason: input.reason,
          store_code: brand,
        });

        await load();
        return { ok: true, affected: num(res.affected) };
      } catch (e) {
        return { ok: false, error: extractErrorMessage(e) };
      }
    },
    [brand, load]
  );

  /** Fechamento mensal de custo: consolida a valorização atual no período. */
  const runClosing = useCallback(
    async (period: string, method: string): Promise<{ ok: boolean; error?: string }> => {
      try {
        await callPurchasingAction({
          action: 'run_closing',
          period,
          method,
          store_code: brand,
        });
        await load();
        return { ok: true };
      } catch (e) {
        return { ok: false, error: extractErrorMessage(e) };
      }
    },
    [brand, load]
  );

  const kpis = useMemo(() => {
    const totalValue = products.reduce((s, p) => s + p.value, 0);
    const totalQty = products.reduce((s, p) => s + p.stock, 0);
    const withStock = products.filter((p) => p.stock > 0).length;
    const noCost = products.filter((p) => p.stock > 0 && p.costPrice <= 0).length;
    const avgMargin = products.length
      ? products.reduce((s, p) => s + p.margin, 0) / products.length
      : 0;
    const lastClosing = closings[0] || null;
    return { totalValue, totalQty, withStock, noCost, avgMargin, lastClosing };
  }, [products, closings]);

  return {
    products,
    movements,
    layers,
    closings,
    revaluations,
    kpis,
    loading,
    error,
    reload: load,
    updateProductCost,
    applyRevaluation,
    runClosing,
  };
}