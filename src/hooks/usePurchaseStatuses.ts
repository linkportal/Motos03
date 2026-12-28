import { useCallback, useEffect, useMemo, useState } from 'react';
import { apiNeon } from '@/lib/apiNeon';
import { extractErrorMessage } from '@/lib/db/utils';
import {
  PURCHASE_BADGE_CLASSES,
  PURCHASE_COLOR_OPTIONS,
  PURCHASE_DOT_CLASSES,
  purchaseBadge,
} from '@/config/purchaseColors';

/**
 * Status de compras configuráveis pelo admin.
 *
 * Ficam salvos na tabela `settings` (chave `purchase_statuses`) como JSON — o
 * mesmo modelo de etapas configuráveis usado no funil do CRM. Se a chave ainda
 * não existir, o sistema usa a lista padrão abaixo (que já é a coluna Status
 * usada historicamente pelas compras).
 *
 * `alert_days` é o alerta de atraso: quando a previsão de entrega já passou há
 * X dias e a compra continua neste status, a tabela marca a compra como
 * atrasada. 0 desliga o alerta daquele status.
 */
export interface PurchaseStatus {
  status_key: string;
  label: string;
  color: string;
  sort_order: number;
  is_final: boolean;
  alert_days: number;
}

export const DEFAULT_PURCHASE_STATUSES: PurchaseStatus[] = [
  { status_key: 'rascunho', label: 'Rascunho', color: 'foreground', sort_order: 1, is_final: false, alert_days: 0 },
  { status_key: 'enviada', label: 'Enviada ao Fornecedor', color: 'secondary', sort_order: 2, is_final: false, alert_days: 30 },
  { status_key: 'confirmada', label: 'Confirmada', color: 'primary', sort_order: 3, is_final: false, alert_days: 30 },
  { status_key: 'em_producao', label: 'Em Produção', color: 'accent', sort_order: 4, is_final: false, alert_days: 20 },
  { status_key: 'em_transito', label: 'Em Trânsito', color: 'secondary', sort_order: 5, is_final: false, alert_days: 10 },
  { status_key: 'chegou_porto', label: 'Chegou no Porto', color: 'accent', sort_order: 6, is_final: false, alert_days: 7 },
  { status_key: 'na_alfandega', label: 'Na Alfândega', color: 'yellow', sort_order: 7, is_final: false, alert_days: 7 },
  { status_key: 'liberada', label: 'Liberada', color: 'primary', sort_order: 8, is_final: false, alert_days: 5 },
  { status_key: 'transporte_nacional', label: 'Em Transporte Nacional', color: 'secondary', sort_order: 9, is_final: false, alert_days: 5 },
  { status_key: 'entregue', label: 'Entregue', color: 'green', sort_order: 10, is_final: true, alert_days: 0 },
  { status_key: 'cancelada', label: 'Cancelada', color: 'red', sort_order: 11, is_final: true, alert_days: 0 },
];

export const STATUS_COLOR_OPTIONS = PURCHASE_COLOR_OPTIONS;
export const STATUS_BADGE_CLASSES = PURCHASE_BADGE_CLASSES;
export const STATUS_DOT_CLASSES = PURCHASE_DOT_CLASSES;

const SETTINGS_KEY = 'purchase_statuses';

function slugify(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
}

function parseStatuses(raw: string | null | undefined): PurchaseStatus[] {
  if (!raw) return DEFAULT_PURCHASE_STATUSES;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed) || parsed.length === 0) return DEFAULT_PURCHASE_STATUSES;
    const list = parsed
      .map((item, index) => {
        const row = item as Record<string, unknown>;
        const key = String(row.status_key || row.key || '').trim();
        const label = String(row.label || '').trim();
        if (!key || !label) return null;
        return {
          status_key: key,
          label,
          color: String(row.color || 'secondary'),
          sort_order: Number(row.sort_order) || index + 1,
          is_final: Boolean(row.is_final),
          alert_days: Number(row.alert_days) >= 0 ? Number(row.alert_days) : 0,
        } as PurchaseStatus;
      })
      .filter((s): s is PurchaseStatus => s !== null);
    return list.length > 0 ? list.sort((a, b) => a.sort_order - b.sort_order) : DEFAULT_PURCHASE_STATUSES;
  } catch {
    return DEFAULT_PURCHASE_STATUSES;
  }
}

export function usePurchaseStatuses() {
  const [statuses, setStatuses] = useState<PurchaseStatus[]>(DEFAULT_PURCHASE_STATUSES);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchStatuses = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { data, error: err } = await apiNeon
        .from('settings')
        .select('value')
        .eq('key', SETTINGS_KEY)
        .maybeSingle();
      if (err) throw err;
      setStatuses(parseStatuses((data as { value?: string } | null)?.value));
    } catch (e) {
      setError(extractErrorMessage(e));
      setStatuses(DEFAULT_PURCHASE_STATUSES);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchStatuses();
  }, [fetchStatuses]);

  const persist = useCallback(async (next: PurchaseStatus[]) => {
    const normalized = next.map((s, index) => ({ ...s, sort_order: index + 1 }));
    const { error: err } = await apiNeon
      .from('settings')
      .upsert({ key: SETTINGS_KEY, value: JSON.stringify(normalized), updated_at: new Date().toISOString() }, { onConflict: 'key' });
    if (err) throw err;
    setStatuses(normalized);
  }, []);

  const addStatus = useCallback(async (label: string, color: string) => {
    const trimmed = label.trim();
    if (!trimmed) return;
    const base = slugify(trimmed) || `status_${Date.now()}`;
    let key = base;
    let n = 2;
    while (statuses.some((s) => s.status_key === key)) {
      key = `${base}_${n}`;
      n += 1;
    }
    await persist([...statuses, { status_key: key, label: trimmed, color, sort_order: statuses.length + 1, is_final: false, alert_days: 0 }]);
  }, [statuses, persist]);

  const updateStatus = useCallback(async (
    key: string,
    updates: Partial<Pick<PurchaseStatus, 'label' | 'color' | 'is_final' | 'alert_days'>>
  ) => {
    await persist(statuses.map((s) => (s.status_key === key ? { ...s, ...updates } : s)));
  }, [statuses, persist]);

  const moveStatus = useCallback(async (key: string, direction: -1 | 1) => {
    const sorted = [...statuses].sort((a, b) => a.sort_order - b.sort_order);
    const index = sorted.findIndex((s) => s.status_key === key);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= sorted.length) return;
    const copy = [...sorted];
    const tmp = copy[index];
    copy[index] = copy[target];
    copy[target] = tmp;
    await persist(copy);
  }, [statuses, persist]);

  const deleteStatus = useCallback(async (key: string) => {
    if (statuses.length <= 1) return;
    await persist(statuses.filter((s) => s.status_key !== key));
  }, [statuses, persist]);

  const labels = useMemo<Record<string, string>>(() => {
    const map: Record<string, string> = {};
    statuses.forEach((s) => { map[s.status_key] = s.label; });
    return map;
  }, [statuses]);

  const badgeOf = useCallback((key: string) => {
    const found = statuses.find((s) => s.status_key === key);
    return purchaseBadge(found?.color);
  }, [statuses]);

  const colorOf = useCallback((key: string) => {
    const found = statuses.find((s) => s.status_key === key);
    return found?.color || 'secondary';
  }, [statuses]);

  /**
   * Dias de atraso de uma compra, considerando o alerta configurado no status.
   * Retorna `null` quando a compra não está atrasada (ou o alerta está desligado).
   */
  const lateDaysOf = useCallback((statusKey: string, expected: string | null | undefined): number | null => {
    if (!expected) return null;
    const found = statuses.find((s) => s.status_key === statusKey);
    if (!found || found.is_final || !found.alert_days) return null;
    const due = new Date(`${expected}T00:00:00`).getTime();
    if (Number.isNaN(due)) return null;
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const diff = Math.floor((today.getTime() - due) / 86400000);
    if (diff < found.alert_days) return null;
    return diff;
  }, [statuses]);

  return {
    statuses,
    labels,
    loading,
    error,
    refetch: fetchStatuses,
    addStatus,
    updateStatus,
    moveStatus,
    deleteStatus,
    badgeOf,
    colorOf,
    lateDaysOf,
  };
}