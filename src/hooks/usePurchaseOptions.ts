import { useCallback, useEffect, useState } from 'react';
import { apiNeon } from '@/lib/apiNeon';
import { extractErrorMessage } from '@/lib/db/utils';
import {
  PURCHASE_OPTION_KEYS,
  PURCHASE_OPTION_LISTS,
  parsePurchaseOptions,
  type PurchaseOption,
  type PurchaseOptionListKey,
} from '@/config/purchaseOptions';

export type PurchaseOptionLists = Record<PurchaseOptionListKey, PurchaseOption[]>;

const EMPTY: PurchaseOptionLists = {
  purchase_currencies: PURCHASE_OPTION_LISTS.purchase_currencies.defaults,
  purchase_shipping_methods: PURCHASE_OPTION_LISTS.purchase_shipping_methods.defaults,
  purchase_payment_terms: PURCHASE_OPTION_LISTS.purchase_payment_terms.defaults,
  purchase_supplier_names: PURCHASE_OPTION_LISTS.purchase_supplier_names.defaults,
  purchase_supplier_types: PURCHASE_OPTION_LISTS.purchase_supplier_types.defaults,
};

function normalizeLabel(label: string): string {
  return label
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .replace(/\s+/g, ' ');
}

/**
 * Listas configuráveis usadas nas compras: moedas, métodos de envio e
 * condições de pagamento.
 */
export function usePurchaseOptions() {
  const [lists, setLists] = useState<PurchaseOptionLists>(EMPTY);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchLists = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { data, error: err } = await apiNeon
        .from('settings')
        .select('key,value')
        .in('key', PURCHASE_OPTION_KEYS);
      if (err) throw err;
      const map: Record<string, string> = {};
      for (const row of (data || []) as Array<{ key: string; value: string }>) map[row.key] = row.value;
      const next: PurchaseOptionLists = { ...EMPTY };
      for (const key of PURCHASE_OPTION_KEYS) {
        next[key] = parsePurchaseOptions(map[key], PURCHASE_OPTION_LISTS[key].defaults);
      }
      setLists(next);
    } catch (e) {
      setError(extractErrorMessage(e));
      setLists(EMPTY);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchLists();
  }, [fetchLists]);

  const persist = useCallback(async (key: PurchaseOptionListKey, next: PurchaseOption[]) => {
    const { error: err } = await apiNeon
      .from('settings')
      .upsert({ key, value: JSON.stringify(next), updated_at: new Date().toISOString() }, { onConflict: 'key' });
    if (err) throw err;
    setLists((prev) => ({ ...prev, [key]: next }));
  }, []);

  const addOption = useCallback(async (key: PurchaseOptionListKey, label: string) => {
    const clean = normalizeLabel(label);
    if (!clean) return;
    const current = lists[key];
    if (current.some((o) => o.label.toLowerCase() === clean.toLowerCase())) return;
    await persist(key, [...current, { value: clean, label: clean }]);
  }, [lists, persist]);

  const updateOption = useCallback(async (key: PurchaseOptionListKey, value: string, label: string) => {
    const clean = normalizeLabel(label);
    if (!clean) return;
    await persist(key, lists[key].map((o) => (o.value === value ? { ...o, label: clean } : o)));
  }, [lists, persist]);

  const moveOption = useCallback(async (key: PurchaseOptionListKey, value: string, direction: -1 | 1) => {
    const current = [...lists[key]];
    const index = current.findIndex((o) => o.value === value);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= current.length) return;
    const tmp = current[index];
    current[index] = current[target];
    current[target] = tmp;
    await persist(key, current);
  }, [lists, persist]);

  const deleteOption = useCallback(async (key: PurchaseOptionListKey, value: string) => {
    if (lists[key].length <= 1) return;
    await persist(key, lists[key].filter((o) => o.value !== value));
  }, [lists, persist]);

  return {
    lists,
    currencies: lists.purchase_currencies,
    shippingMethods: lists.purchase_shipping_methods,
    paymentTerms: lists.purchase_payment_terms,
    supplierNames: lists.purchase_supplier_names,
    supplierTypes: lists.purchase_supplier_types,
    loading,
    error,
    refetch: fetchLists,
    addOption,
    updateOption,
    moveOption,
    deleteOption,
  };
}