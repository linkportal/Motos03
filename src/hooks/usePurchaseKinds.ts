import { useCallback, useEffect, useMemo, useState } from 'react';
import { apiNeon } from '@/lib/apiNeon';
import { extractErrorMessage } from '@/lib/db/utils';
import { purchaseBadge } from '@/config/purchaseColors';
import {
  DEFAULT_PURCHASE_KINDS,
  withBadge,
  type PurchaseKindDisplay,
  type PurchaseKindOption,
} from '@/config/purchaseKinds';

/**
 * Tipos de compra configuráveis pelo admin — mesmo modelo dos status.
 * Salvos na tabela `settings` (chave `purchase_kinds`) como JSON.
 */
const SETTINGS_KEY = 'purchase_kinds';

function slugify(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
}

function parseKinds(raw: string | null | undefined): PurchaseKindOption[] {
  if (!raw) return DEFAULT_PURCHASE_KINDS;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed) || parsed.length === 0) return DEFAULT_PURCHASE_KINDS;
    const list = parsed
      .map((item) => {
        const row = item as Record<string, unknown>;
        const value = String(row.value || row.kind_key || row.key || '').trim();
        const label = String(row.label || '').trim();
        if (!value || !label) return null;
        return {
          value,
          label,
          icon: String(row.icon || 'ri-shopping-bag-line'),
          color: String(row.color || 'primary'),
        } as PurchaseKindOption;
      })
      .filter((k): k is PurchaseKindOption => k !== null);
    return list.length > 0 ? list : DEFAULT_PURCHASE_KINDS;
  } catch {
    return DEFAULT_PURCHASE_KINDS;
  }
}

export function usePurchaseKinds() {
  const [kinds, setKinds] = useState<PurchaseKindOption[]>(DEFAULT_PURCHASE_KINDS);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchKinds = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { data, error: err } = await apiNeon
        .from('settings')
        .select('value')
        .eq('key', SETTINGS_KEY)
        .maybeSingle();
      if (err) throw err;
      setKinds(parseKinds((data as { value?: string } | null)?.value));
    } catch (e) {
      setError(extractErrorMessage(e));
      setKinds(DEFAULT_PURCHASE_KINDS);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchKinds();
  }, [fetchKinds]);

  const persist = useCallback(async (next: PurchaseKindOption[]) => {
    const { error: err } = await apiNeon
      .from('settings')
      .upsert(
        { key: SETTINGS_KEY, value: JSON.stringify(next), updated_at: new Date().toISOString() },
        { onConflict: 'key' }
      );
    if (err) throw err;
    setKinds(next);
  }, []);

  const addKind = useCallback(
    async (label: string, color: string, icon: string) => {
      const trimmed = label.trim();
      if (!trimmed) return;
      const base = slugify(trimmed) || `tipo_${Date.now()}`;
      let value = base;
      let n = 2;
      while (kinds.some((k) => k.value === value)) {
        value = `${base}_${n}`;
        n += 1;
      }
      await persist([...kinds, { value, label: trimmed, icon, color }]);
    },
    [kinds, persist]
  );

  const updateKind = useCallback(
    async (value: string, updates: Partial<Pick<PurchaseKindOption, 'label' | 'color' | 'icon'>>) => {
      await persist(kinds.map((k) => (k.value === value ? { ...k, ...updates } : k)));
    },
    [kinds, persist]
  );

  const moveKind = useCallback(
    async (value: string, direction: -1 | 1) => {
      const index = kinds.findIndex((k) => k.value === value);
      const target = index + direction;
      if (index < 0 || target < 0 || target >= kinds.length) return;
      const copy = [...kinds];
      const tmp = copy[index];
      copy[index] = copy[target];
      copy[target] = tmp;
      await persist(copy);
    },
    [kinds, persist]
  );

  const deleteKind = useCallback(
    async (value: string) => {
      if (kinds.length <= 1) return;
      await persist(kinds.filter((k) => k.value !== value));
    },
    [kinds, persist]
  );

  const kindOf = useCallback(
    (value: string | null | undefined): PurchaseKindDisplay => {
      const found = kinds.find((k) => k.value === value) || kinds[0] || DEFAULT_PURCHASE_KINDS[0];
      return withBadge(found);
    },
    [kinds]
  );

  const labels = useMemo<Record<string, string>>(() => {
    const map: Record<string, string> = {};
    kinds.forEach((k) => { map[k.value] = k.label; });
    return map;
  }, [kinds]);

  const badgeOf = useCallback(
    (value: string | null | undefined) => {
      const found = kinds.find((k) => k.value === value);
      return purchaseBadge(found?.color);
    },
    [kinds]
  );

  return {
    kinds: kinds.map(withBadge),
    rawKinds: kinds,
    labels,
    loading,
    error,
    refetch: fetchKinds,
    addKind,
    updateKind,
    moveKind,
    deleteKind,
    kindOf,
    badgeOf,
  };
}