import { useState, useEffect, useCallback, useMemo } from 'react';
import { OrderRepository } from '@/lib/db/repository/OrderRepository';
import { SupplierRepository } from '@/lib/db/repository/SupplierRepository';
import { FallbackTransport } from '@/lib/db/transport/FallbackTransport';
import { extractErrorMessage } from '@/lib/db/utils';
import { useBrand } from '@/hooks/useBrand';
import type { PurchaseOrder, PurchaseOrderItem, ImportTracking } from '@/lib/db/repository/OrderRepository';

// Re-exporta constantes e tipos mantidos pelos componentes existentes
export type { PurchaseOrder, PurchaseOrderItem, ImportTracking };
export { STATUS_LABELS, STATUS_COLORS, formatCurrency } from '@/lib/db/repository/OrderRepository';

export interface PurchaseOrderItemInput {
  product_name: string;
  quantity: number;
  unit_price: number;
  product_id?: number | null;
  received_quantity?: number;
  notes?: string;
}

export interface PurchaseOrderFullUpdate {
  supplier_id: number | null;
  order_number?: string | null;
  kind: string;
  status: string;
  currency: string;
  order_date: string;
  expected_delivery_date?: string | null;
  payment_terms?: string | null;
  shipping_method?: string | null;
  tracking_number?: string | null;
  notes?: string | null;
  shipping_cost: number;
  insurance_cost: number;
  customs_cost: number;
  other_costs: number;
  is_import?: boolean;
  source_country?: string | null;
  ii_amount?: number;
  ipi_amount?: number;
  icms_amount?: number;
  afrmm_amount?: number;
  taxes_total?: number;
  items: PurchaseOrderItemInput[];
}

export function usePurchaseOrders() {
  const [orders, setOrders] = useState<PurchaseOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const { brand } = useBrand();

  // Memoiza repositório para evitar loop infinito
  const repo = useMemo(() => new OrderRepository(new FallbackTransport()), []);

  const fetchOrders = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await repo.getAllWithDetails(brand);
      const apiNeon = (await import('@/lib/apiNeon')).default;
      const { data: supplierRows } = await apiNeon
        .from('suppliers')
        .select('id, name, country, platform, contact_email')
        .eq('store_code', brand);
      const supplierById = new Map<number, NonNullable<PurchaseOrder['supplier']>>();
      for (const row of (supplierRows || []) as unknown as NonNullable<PurchaseOrder['supplier']>[]) {
        supplierById.set(Number(row.id), row);
      }
      setOrders(data.map((order) => ({ ...order, supplier: supplierById.get(Number(order.supplier_id)) || null })));
    } catch (e) {
      setError(extractErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [repo, brand]);

  useEffect(() => {
    fetchOrders();
  }, [fetchOrders]);

  const createOrder = useCallback(async (order: {
    supplier_id?: number | null;
    order_number?: string;
    kind?: string;
    status?: string;
    order_date?: string;
    expected_delivery_date?: string;
    currency?: string;
    payment_terms?: string;
    shipping_method?: string;
    notes?: string;
    shipping_cost?: number;
    insurance_cost?: number;
    customs_cost?: number;
    other_costs?: number;
    items: { product_name: string; quantity: number; unit_price: number; product_id?: number | null; notes?: string }[];
  }) => {
    const subtotal = order.items.reduce((s, i) => s + i.quantity * i.unit_price, 0);
    const shipping_cost = order.shipping_cost || 0;
    const insurance_cost = order.insurance_cost || 0;
    const customs_cost = order.customs_cost || 0;
    const other_costs = order.other_costs || 0;
    const total_amount = subtotal + shipping_cost + insurance_cost + customs_cost + other_costs;
    const finalSupplierId = order.supplier_id ? Number(order.supplier_id) : null;
    const { data, error: err } = await (await import('@/lib/apiNeon')).default
      .from('purchase_orders')
      .insert({
        supplier_id: finalSupplierId,
        order_number: order.order_number || null,
        kind: order.kind || 'compra',
        status: order.status || 'rascunho',
        order_date: order.order_date || new Date().toISOString().split('T')[0],
        expected_delivery_date: order.expected_delivery_date || null,
        currency: order.currency || 'USD',
        subtotal,
        total_amount,
        shipping_cost,
        insurance_cost,
        customs_cost,
        other_costs,
        payment_terms: order.payment_terms || null,
        shipping_method: order.shipping_method || null,
        notes: order.notes || null,
        store_code: brand,
      })
      .select('id')
      .single();

    if (err) throw err;
    const orderId = (data as { id: number }).id;

    if (order.items.length > 0) {
      const items = order.items.map((item) => ({
        purchase_order_id: orderId,
        product_name: item.product_name,
        product_id: item.product_id ?? null,
        quantity: item.quantity,
        unit_price: item.unit_price,
        total_price: item.quantity * item.unit_price,
        received_quantity: 0,
        notes: item.notes || null,
        store_code: brand,
      }));
      const { error: itemsErr } = await (await import('@/lib/apiNeon')).default
        .from('purchase_order_items')
        .insert(items);
      if (itemsErr) throw itemsErr;
    }

    await fetchOrders();
    return orderId;
  }, [fetchOrders, brand]);

  const updateOrderStatus = useCallback(async (orderId: number, status: string) => {
    const apiNeon = (await import('@/lib/apiNeon')).default;
    const { error: err } = await apiNeon
      .from('purchase_orders')
      .update({ status, updated_at: new Date().toISOString() })
      .eq('id', orderId);
    if (err) throw err;
    await fetchOrders();
  }, [fetchOrders]);

  const updateOrder = useCallback(async (orderId: number, updates: Record<string, unknown>) => {
    const apiNeon = (await import('@/lib/apiNeon')).default;
    const { error: err } = await apiNeon
      .from('purchase_orders')
      .update({ ...updates, updated_at: new Date().toISOString() })
      .eq('id', orderId);
    if (err) throw err;
    await fetchOrders();
  }, [fetchOrders]);

  const updateOrderFull = useCallback(async (orderId: number, data: PurchaseOrderFullUpdate) => {
    const apiNeon = (await import('@/lib/apiNeon')).default;
    const subtotal = data.items.reduce((s, i) => s + i.quantity * i.unit_price, 0);
    const taxes_total = data.taxes_total
      ?? ((data.ii_amount || 0) + (data.ipi_amount || 0) + (data.icms_amount || 0) + (data.afrmm_amount || 0));
    const total_amount = subtotal + data.shipping_cost + data.insurance_cost + data.customs_cost + data.other_costs + taxes_total;
    const finalSupplierId = data.supplier_id ? Number(data.supplier_id) : null;

    const { error: err } = await apiNeon
      .from('purchase_orders')
      .update({
        supplier_id: finalSupplierId,
        order_number: data.order_number || null,
        kind: data.kind || 'compra',
        status: data.status,
        currency: data.currency,
        order_date: data.order_date,
        expected_delivery_date: data.expected_delivery_date || null,
        payment_terms: data.payment_terms || null,
        shipping_method: data.shipping_method || null,
        tracking_number: data.tracking_number || null,
        notes: data.notes || null,
        subtotal,
        shipping_cost: data.shipping_cost,
        insurance_cost: data.insurance_cost,
        customs_cost: data.customs_cost,
        other_costs: data.other_costs,
        is_import: data.is_import ?? false,
        source_country: data.source_country || null,
        ii_amount: data.ii_amount || 0,
        ipi_amount: data.ipi_amount || 0,
        icms_amount: data.icms_amount || 0,
        afrmm_amount: data.afrmm_amount || 0,
        taxes_total,
        total_amount,
        updated_at: new Date().toISOString(),
      })
      .eq('id', orderId)
      .eq('store_code', brand);
    if (err) throw err;

    const { error: delErr } = await apiNeon.from('purchase_order_items').delete().eq('purchase_order_id', orderId).eq('store_code', brand);
    if (delErr) throw delErr;

    if (data.items.length > 0) {
      const rows = data.items.map((i) => ({
        purchase_order_id: orderId,
        product_name: i.product_name,
        product_id: i.product_id ?? null,
        quantity: i.quantity,
        unit_price: i.unit_price,
        total_price: i.quantity * i.unit_price,
        received_quantity: i.received_quantity ?? 0,
        notes: i.notes || null,
        store_code: brand,
      }));
      const { error: insErr } = await apiNeon.from('purchase_order_items').insert(rows);
      if (insErr) throw insErr;
    }

    await fetchOrders();
  }, [fetchOrders, brand]);

  const addTracking = useCallback(async (tracking: {
    purchase_order_id: number;
    status: string;
    event_date?: string;
    location?: string;
    description?: string;
    customs_status?: string;
    di_number?: string;
    estimated_arrival?: string;
    actual_arrival?: string;
    notes?: string;
  }) => {
    await repo.addTracking({ ...tracking, store_code: brand });
    await fetchOrders();
  }, [repo, fetchOrders, brand]);

  const deleteOrder = useCallback(async (orderId: number) => {
    const apiNeon = (await import('@/lib/apiNeon')).default;
    const { error: trErr } = await apiNeon.from('import_trackings').delete().eq('purchase_order_id', orderId).eq('store_code', brand);
    if (trErr) throw trErr;
    const { error: itErr } = await apiNeon.from('purchase_order_items').delete().eq('purchase_order_id', orderId).eq('store_code', brand);
    if (itErr) throw itErr;
    const { error: err } = await apiNeon.from('purchase_orders').delete().eq('id', orderId).eq('store_code', brand);
    if (err) throw err;
    await fetchOrders();
  }, [fetchOrders, brand]);

  const updateTracking = useCallback(async (trackingId: number, updates: Record<string, unknown>) => {
    const apiNeon = (await import('@/lib/apiNeon')).default;
    const { error: err } = await apiNeon.from('import_trackings').update(updates).eq('id', trackingId);
    if (err) throw err;
    await fetchOrders();
  }, [fetchOrders]);

  const deleteTracking = useCallback(async (trackingId: number) => {
    const apiNeon = (await import('@/lib/apiNeon')).default;
    const { error: err } = await apiNeon.from('import_trackings').delete().eq('id', trackingId);
    if (err) throw err;
    await fetchOrders();
  }, [fetchOrders]);

  return { orders, loading, error, refetch: fetchOrders, createOrder, updateOrderStatus, updateOrder, updateOrderFull, addTracking, updateTracking, deleteTracking, deleteOrder };
}