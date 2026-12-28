import { useState, useEffect, useCallback } from 'react';
import { apiNeon } from '@/lib/apiNeon';
import { extractErrorMessage } from '@/lib/db/utils';
import { useBrand } from '@/hooks/useBrand';

export type RecoveryStatus = 'pendente' | 'em_contato' | 'recuperado';

export interface RecoveryProfile {
  id: string;
  role: string | null;
  name: string | null;
  email: string | null;
  phone: string | null;
  cpf: string | null;
  city: string | null;
  state: string | null;
  created_at: string;
}

export interface CartItemSnapshot {
  motorcycle: {
    id: number;
    name: string;
    brand?: string;
    price: number;
    image?: string;
    stock?: number;
  };
  quantity: number;
}

export interface CartRecovery {
  status: RecoveryStatus;
  notes: string | null;
  contacted_at: string | null;
  recovered_at: string | null;
  updated_at: string;
}

export interface RecoveryCart {
  id: number;
  user_id: string | null;
  items: CartItemSnapshot[];
  created_at: string;
  updated_at: string;
  profile: RecoveryProfile | null;
  recovery: CartRecovery | null;
  orderCount: number;
  checkoutStarted: boolean;
  hasCompletedOrder: boolean;
  total: number;
  itemCount: number;
}

export interface RecoveryCustomer extends RecoveryProfile {
  orderCount: number;
  orderTotal: number;
  hasCart: boolean;
}

export const RECOVERY_STATUS_LABELS: Record<RecoveryStatus, string> = {
  pendente: 'Pendente',
  em_contato: 'Em Contato',
  recuperado: 'Recuperado',
};

export const RECOVERY_STATUS_COLORS: Record<RecoveryStatus, string> = {
  pendente: 'bg-yellow-100 text-yellow-700',
  em_contato: 'bg-secondary-100 text-secondary-700',
  recuperado: 'bg-green-100 text-green-700',
};

interface OrderRow {
  id: number;
  customer_id: string | null;
  status: string;
  subtotal_items: number | null;
  shipping_total: number | null;
  tax_total: number | null;
  discount_price: number | null;
  created_at: string;
}

function orderAmount(o: OrderRow): number {
  return (o.subtotal_items || 0) + (o.shipping_total || 0) + (o.tax_total || 0) - (o.discount_price || 0);
}

function parseCartItems(raw: unknown): CartItemSnapshot[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(
      (i): i is CartItemSnapshot =>
        !!i && typeof i === 'object' && 'motorcycle' in (i as CartItemSnapshot) && 'quantity' in (i as CartItemSnapshot)
    )
    .map((i) => ({
      motorcycle: {
        id: Number((i.motorcycle as Record<string, unknown>).id || 0),
        name: String((i.motorcycle as Record<string, unknown>).name || 'Produto'),
        brand: (i.motorcycle as Record<string, unknown>).brand ? String((i.motorcycle as Record<string, unknown>).brand) : undefined,
        price: Number((i.motorcycle as Record<string, unknown>).price || 0),
        image: (i.motorcycle as Record<string, unknown>).image ? String((i.motorcycle as Record<string, unknown>).image) : undefined,
        stock: (i.motorcycle as Record<string, unknown>).stock != null ? Number((i.motorcycle as Record<string, unknown>).stock) : undefined,
      },
      quantity: Math.max(1, Number(i.quantity || 1)),
    }));
}

async function invokeRecovery(body: Record<string, unknown>): Promise<Record<string, unknown>> {
  const { data, error } = await apiNeon.functions.invoke('admin-recovery', { body });
  if (error) {
    const ctx = (error as { context?: { data?: unknown } }).context;
    const serverMsg =
      ctx?.data && typeof ctx.data === 'object'
        ? String((ctx.data as Record<string, unknown>).error || '')
        : '';
    throw new Error(serverMsg || 'Falha ao acessar a recuperação de carrinhos.');
  }
  return (data as Record<string, unknown>) || {};
}

/**
 * Hook de recuperação de carrinhos abandonados e clientes cadastrados.
 * Toda a leitura/escrita passa pela Edge Function admin-recovery (service role),
 * já que as tabelas carts e profiles são protegidas por RLS (cada usuário só vê o próprio).
 */
export function useRecovery() {
  const [carts, setCarts] = useState<RecoveryCart[]>([]);
  const [customers, setCustomers] = useState<RecoveryCustomer[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<number | null>(null);
  const { brand } = useBrand();

  const fetchData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await invokeRecovery({ action: 'list', store_code: brand });
      const rawCarts = (Array.isArray(res.carts) ? res.carts : []) as Array<Record<string, unknown>>;
      const rawProfiles = (Array.isArray(res.profiles) ? res.profiles : []) as RecoveryProfile[];
      const rawOrders = (Array.isArray(res.orders) ? res.orders : []) as OrderRow[];
      const rawRecoveries = (Array.isArray(res.recoveries) ? res.recoveries : []) as Array<Record<string, unknown>>;

      const profileMap = new Map<string, RecoveryProfile>();
      for (const p of rawProfiles) profileMap.set(p.id, p);

      const recoveryMap = new Map<number, CartRecovery>();
      for (const r of rawRecoveries) {
        recoveryMap.set(Number(r.cart_id), {
          status: (r.status as RecoveryStatus) || 'pendente',
          notes: (r.notes as string | null) ?? null,
          contacted_at: (r.contacted_at as string | null) ?? null,
          recovered_at: (r.recovered_at as string | null) ?? null,
          updated_at: (r.updated_at as string) || new Date().toISOString(),
        });
      }

      const ordersByUser = new Map<string, OrderRow[]>();
      for (const o of rawOrders) {
        if (!o.customer_id) continue;
        const list = ordersByUser.get(o.customer_id) || [];
        list.push(o);
        ordersByUser.set(o.customer_id, list);
      }

      const cartOwnerIds = new Set<string>();
      const parsedCarts: RecoveryCart[] = [];
      for (const c of rawCarts) {
        const userId = (c.user_id as string | null) ?? null;
        const items = parseCartItems(c.items);
        const itemCount = items.reduce((s, i) => s + i.quantity, 0);
        if (itemCount === 0) continue;
        if (userId) cartOwnerIds.add(userId);
        const total = items.reduce((s, i) => s + (i.motorcycle.price || 0) * i.quantity, 0);
        const userOrders = userId ? ordersByUser.get(userId) || [] : [];
        parsedCarts.push({
          id: Number(c.id),
          user_id: userId,
          items,
          created_at: String(c.created_at || ''),
          updated_at: String(c.updated_at || c.created_at || ''),
          profile: userId ? profileMap.get(userId) || null : null,
          recovery: recoveryMap.get(Number(c.id)) || null,
          orderCount: userOrders.length,
          checkoutStarted: userOrders.some((o) => o.status === 'pending_payment'),
          hasCompletedOrder: userOrders.some((o) => !['pending_payment', 'cancelled', 'refunded'].includes(o.status)),
          total,
          itemCount,
        });
      }
      parsedCarts.sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime());

      const parsedCustomers: RecoveryCustomer[] = rawProfiles
        .filter((p) => p.role !== 'admin')
        .map((p) => {
          const userOrders = ordersByUser.get(p.id) || [];
          return {
            ...p,
            orderCount: userOrders.length,
            orderTotal: userOrders.reduce((s, o) => s + orderAmount(o), 0),
            hasCart: cartOwnerIds.has(p.id),
          };
        })
        .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

      setCarts(parsedCarts);
      setCustomers(parsedCustomers);
    } catch (e) {
      setError(extractErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [brand]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const updateStatus = useCallback(
    async (cartId: number, status: RecoveryStatus) => {
      setSavingId(cartId);
      try {
        await invokeRecovery({ action: 'updateRecovery', cartId, status, store_code: brand });
        await fetchData();
      } finally {
        setSavingId(null);
      }
    },
    [fetchData, brand]
  );

  const deleteCart = useCallback(
    async (cartId: number) => {
      setSavingId(cartId);
      try {
        await invokeRecovery({ action: 'deleteCart', cartId, store_code: brand });
        await fetchData();
      } finally {
        setSavingId(null);
      }
    },
    [fetchData, brand]
  );

  return { carts, customers, loading, error, savingId, refetch: fetchData, updateStatus, deleteCart };
}

/** Mensagem pronta de recuperação de carrinho (WhatsApp / e-mail / copiar). */
export function buildRecoveryMessage(cart: RecoveryCart): string {
  const firstName = cart.profile?.name?.trim()?.split(' ')[0] || 'Cliente';
  const total = cart.total.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const itemLabel = cart.itemCount === 1 ? '1 item' : `${cart.itemCount} itens`;
  const names = cart.items.slice(0, 3).map((i) => i.motorcycle.name).join(', ');
  const detail = cart.items.length > 1 ? ` (${names}...)` : ` (${names})`;
  return `Olá ${firstName}, tudo bem? Aqui é da E-Moto. Vimos que você deixou ${itemLabel} no carrinho${detail}, no valor de ${total}. Quer ajuda para finalizar a compra? É só responder esta mensagem.`;
}

/** Mensagem genérica para clientes cadastrados. */
export function buildCustomerMessage(customer: RecoveryCustomer): string {
  const firstName = customer.name?.trim()?.split(' ')[0] || 'Cliente';
  return `Olá ${firstName}, tudo bem? Aqui é da E-Moto. Passando para saber se você precisa de ajuda com algum produto ou com seu pedido. É só chamar!`;
}

/** "há X dias" amigável. */
export function timeAgo(dateStr: string): string {
  const diff = Date.now() - new Date(dateStr).getTime();
  const days = Math.floor(diff / 86400000);
  if (days <= 0) return 'hoje';
  if (days === 1) return 'há 1 dia';
  return `há ${days} dias`;
}