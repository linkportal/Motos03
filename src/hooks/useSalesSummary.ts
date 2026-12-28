import { useCallback, useEffect, useMemo, useState } from 'react';
import { apiNeon } from '@/lib/apiNeon';
import { extractErrorMessage } from '@/lib/db/utils';
import { useSettings } from '@/hooks/useSettings';

export interface SalesOrderRow {
  id: number;
  status: string;
  currency: string;
  subtotal_items: number | null;
  shipping_total: number | null;
  tax_total: number | null;
  discount_price: number | null;
  payment_provider: string;
  recipient: Record<string, string> | null;
  created_at: string;
  store_code?: string | null;
}

const CONFIRMED_STATUSES = new Set(['paid', 'processing', 'shipped', 'delivered']);
const PENDING_STATUSES = new Set(['pending_payment']);

export function calcOrderTotal(o: Pick<SalesOrderRow, 'subtotal_items' | 'shipping_total' | 'tax_total' | 'discount_price'>): number {
  return (o.subtotal_items || 0) + (o.shipping_total || 0) + (o.tax_total || 0) - (o.discount_price || 0);
}

export interface DayBucket {
  key: string;
  label: string;
  confirmed: number;
}

export interface SalesSummary {
  today: { confirmed: number; pending: number; revenue: number };
  month: { confirmed: number; revenue: number };
  ticketAvg: number;
  pendingCount: number;
  recent: SalesOrderRow[];
  last7Days: DayBucket[];
  goal: number;
}

const DEFAULT_GOAL = 1;

function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

export function useSalesSummary(goal = DEFAULT_GOAL) {
  const [summary, setSummary] = useState<SalesSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { data, error: err } = await apiNeon
        .from('order_headers')
        .select('id,status,currency,subtotal_items,shipping_total,tax_total,discount_price,payment_provider,recipient,created_at,store_code')
        .order('created_at', { ascending: false })
        .limit(500);
      if (err) throw err;

      const rows = (data || []) as SalesOrderRow[];
      const now = new Date();
      const todayStart = startOfDay(now);
      const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);

      let todayConfirmed = 0;
      let todayPending = 0;
      let todayRevenue = 0;
      let monthConfirmed = 0;
      let monthRevenue = 0;
      let pendingCount = 0;

      const buckets = new Map<string, DayBucket>();
      for (let i = 6; i >= 0; i--) {
        const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
        const key = d.toISOString().slice(0, 10);
        const label = d.toLocaleDateString('pt-BR', { weekday: 'short' }).replace('.', '');
        buckets.set(key, { key, label, confirmed: 0 });
      }

      for (const o of rows) {
        const created = new Date(o.created_at);
        const isConfirmed = CONFIRMED_STATUSES.has(o.status);
        const isPending = PENDING_STATUSES.has(o.status);
        const total = calcOrderTotal(o);

        if (isPending) pendingCount += 1;

        if (created >= todayStart) {
          if (isConfirmed) {
            todayConfirmed += 1;
            todayRevenue += total;
          }
          if (isPending) todayPending += 1;
        }

        if (created >= monthStart && isConfirmed) {
          monthConfirmed += 1;
          monthRevenue += total;
        }

        const dayKey = created.toISOString().slice(0, 10);
        const bucket = buckets.get(dayKey);
        if (bucket && isConfirmed) bucket.confirmed += 1;
      }

      setSummary({
        today: { confirmed: todayConfirmed, pending: todayPending, revenue: todayRevenue },
        month: { confirmed: monthConfirmed, revenue: monthRevenue },
        ticketAvg: monthConfirmed > 0 ? monthRevenue / monthConfirmed : 0,
        pendingCount,
        recent: rows.slice(0, 5),
        last7Days: Array.from(buckets.values()),
        goal,
      });
    } catch (e) {
      setError(extractErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [goal]);

  useEffect(() => {
    load();
  }, [load]);

  return { summary, loading, error, refetch: load };
}

export interface ReadinessItem {
  key: string;
  label: string;
  hint: string;
  ok: boolean;
  to: string;
  cta: string;
}

export function useSalesReadiness() {
  const { settings } = useSettings();
  const [counts, setCounts] = useState({ products: 0, categories: 0, channels: 0 });
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [products, categories, channels] = await Promise.all([
          apiNeon.from('product_items').select('id', { count: 'exact', head: true }).eq('status', 'active'),
          apiNeon.from('product_categories').select('id', { count: 'exact', head: true }),
          apiNeon.from('channel_sites').select('id', { count: 'exact', head: true }).eq('channel_type', 'sales'),
        ]);
        if (cancelled) return;
        setCounts({
          products: products.count || 0,
          categories: categories.count || 0,
          channels: channels.count || 0,
        });
      } catch {
        // mantém zeros; o checklist mostra o que falta
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const items = useMemo<ReadinessItem[]>(() => [
    {
      key: 'products',
      label: 'Produtos publicados',
      hint: counts.products > 0 ? `${counts.products} produto(s) ativo(s) na vitrine` : 'Nenhum produto ativo — a loja está vazia',
      ok: counts.products > 0,
      to: '/admin/products',
      cta: 'Produtos',
    },
    {
      key: 'categories',
      label: 'Categorias organizadas',
      hint: counts.categories > 0 ? `${counts.categories} categoria(s)` : 'Crie categorias para organizar o catálogo',
      ok: counts.categories > 0,
      to: '/admin/categories',
      cta: 'Categorias',
    },
    {
      key: 'shipping',
      label: 'Frete configurado',
      hint: settings.shipping_origin_cep && (settings.shipping_flat_rate || settings.shipping_origin_cep)
        ? 'Origem e taxa de frete definidas'
        : 'Informe o CEP de origem e a taxa de frete',
      ok: !!(settings.shipping_origin_cep && settings.shipping_flat_rate),
      to: '/admin/settings',
      cta: 'Frete',
    },
    {
      key: 'payment',
      label: 'Pagamento configurado',
      hint: settings.pix_key
        ? 'PIX à vista disponível'
        : (settings.bank_name ? 'Boleto disponível' : 'Configure PIX ou boleto para receber'),
      ok: !!(settings.pix_key || settings.bank_name),
      to: '/admin/settings',
      cta: 'Pagamento',
    },
    {
      key: 'contact',
      label: 'Contato da loja',
      hint: (settings.contact_email || settings.contact_phone) ? 'Cliente consegue falar com você' : 'Preencha e-mail e telefone de contato',
      ok: !!(settings.contact_email || settings.contact_phone),
      to: '/admin/settings',
      cta: 'Contato',
    },
    {
      key: 'channels',
      label: 'Canal de vendas conectado',
      hint: counts.channels > 0 ? `${counts.channels} canal(is) conectado(s)` : 'Conecte um canal (ex.: Wix) para vender em outros lugares',
      ok: counts.channels > 0,
      to: '/admin/channels',
      cta: 'Canais',
    },
  ], [counts, settings]);

  const done = items.filter((i) => i.ok).length;

  return { items, done, total: items.length, loading };
}