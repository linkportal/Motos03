import { createContext, useContext, useState, useCallback, useEffect, useRef, type ReactNode } from 'react';
import type { MotorcycleProduct } from '@/types/product';
import { trackAddToCart } from '@/lib/tracking';
import { apiNeon } from '@/lib/apiNeon';
import { useAuth } from '@/hooks/useAuth';

export interface CartItem {
  motorcycle: MotorcycleProduct;
  quantity: number;
}

interface CartContextType {
  items: CartItem[];
  addItem: (motorcycle: MotorcycleProduct, quantity?: number) => void;
  removeItem: (motorcycleId: number) => void;
  updateQuantity: (motorcycleId: number, quantity: number) => void;
  clearCart: () => void;
  totalItems: number;
  subtotal: number;
}

const CartContext = createContext<CartContextType | null>(null);

// Mescla o carrinho do banco com o carrinho local (ex.: itens adicionados antes do login)
function mergeCarts(dbItems: CartItem[], localItems: CartItem[]): CartItem[] {
  const map = new Map<number, CartItem>();
  [...dbItems, ...localItems].forEach((item) => {
    const existing = map.get(item.motorcycle.id);
    if (existing) {
      const stock = item.motorcycle.stock || existing.motorcycle.stock || 99;
      map.set(item.motorcycle.id, {
        ...existing,
        quantity: Math.min(stock, existing.quantity + item.quantity),
      });
    } else {
      map.set(item.motorcycle.id, item);
    }
  });
  return Array.from(map.values());
}

async function persistCart(userId: string, items: CartItem[]) {
  try {
    await apiNeon
      .from('carts')
      .upsert(
        {
          user_id: userId,
          items,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'user_id' }
      );
  } catch {
    // Falha silenciosa: o carrinho continua funcionando em memória
  }
}

async function loadCart(userId: string): Promise<CartItem[]> {
  const { data } = await apiNeon
    .from('carts')
    .select('items')
    .eq('user_id', userId)
    .maybeSingle();
  const raw = data?.items;
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (i: unknown): i is CartItem =>
      !!i && typeof i === 'object' && 'motorcycle' in (i as CartItem) && 'quantity' in (i as CartItem)
  );
}

export function CartProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const [items, setItems] = useState<CartItem[]>([]);
  const itemsRef = useRef<CartItem[]>([]);
  const userRef = useRef(user);
  const lastUserIdRef = useRef<string | null>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  userRef.current = user;

  // Grava o carrinho no banco com um pequeno atraso para evitar escritas excessivas
  const scheduleSave = useCallback((payload: CartItem[]) => {
    const userId = userRef.current?.id;
    if (!userId) return;
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      persistCart(userId, payload);
      saveTimerRef.current = null;
    }, 400);
  }, []);

  // Ao montar ou quando o login/logout muda: carrega o carrinho salvo do cliente
  useEffect(() => {
    const currentUserId = user?.id ?? null;
    const hadUser = !!lastUserIdRef.current;

    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }

    if (!currentUserId) {
      // Logout: salva qualquer item ainda em memória no carrinho do usuário anterior
      // e limpa o carrinho da sessão (o carrinho do banco fica salvo pra próxima sessão)
      if (hadUser && lastUserIdRef.current) {
        persistCart(lastUserIdRef.current, itemsRef.current);
      }
      lastUserIdRef.current = null;
      itemsRef.current = [];
      setItems([]);
      return;
    }

    lastUserIdRef.current = currentUserId;

    let cancelled = false;
    loadCart(currentUserId).then((dbItems) => {
      if (cancelled) return;
      const local = itemsRef.current;
      const merged = mergeCarts(dbItems, local);
      itemsRef.current = merged;
      setItems(merged);
      // Se havia itens locais (adicionados antes do login), salva a versão mesclada no banco
      if (local.length > 0) {
        persistCart(currentUserId, merged);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [user?.id]);

  const addItem = useCallback(
    (motorcycle: MotorcycleProduct, quantity = 1) => {
      trackAddToCart({ id: String(motorcycle.id), name: motorcycle.name, value: motorcycle.price, quantity });
      const current = itemsRef.current;
      const existing = current.find((i) => i.motorcycle.id === motorcycle.id);
      let next: CartItem[];
      if (existing) {
        const stock = motorcycle.stock || 99;
        next = current.map((i) =>
          i.motorcycle.id === motorcycle.id
            ? { ...i, quantity: Math.min(stock, i.quantity + quantity) }
            : i
        );
      } else {
        next = [...current, { motorcycle, quantity }];
      }
      itemsRef.current = next;
      setItems(next);
      scheduleSave(next);
    },
    [scheduleSave]
  );

  const removeItem = useCallback(
    (motorcycleId: number) => {
      const next = itemsRef.current.filter((i) => i.motorcycle.id !== motorcycleId);
      itemsRef.current = next;
      setItems(next);
      scheduleSave(next);
    },
    [scheduleSave]
  );

  const updateQuantity = useCallback(
    (motorcycleId: number, quantity: number) => {
      if (quantity <= 0) {
        const next = itemsRef.current.filter((i) => i.motorcycle.id !== motorcycleId);
        itemsRef.current = next;
        setItems(next);
        scheduleSave(next);
        return;
      }
      const next = itemsRef.current.map((i) =>
        i.motorcycle.id === motorcycleId
          ? { ...i, quantity: Math.min(i.motorcycle.stock || 99, quantity) }
          : i
      );
      itemsRef.current = next;
      setItems(next);
      scheduleSave(next);
    },
    [scheduleSave]
  );

  const clearCart = useCallback(() => {
    itemsRef.current = [];
    setItems([]);
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const userId = userRef.current?.id;
    if (userId) persistCart(userId, []);
  }, []);

  const totalItems = items.reduce((sum, i) => sum + i.quantity, 0);
  const subtotal = items.reduce((sum, i) => sum + i.motorcycle.price * i.quantity, 0);

  return (
    <CartContext.Provider
      value={{ items, addItem, removeItem, updateQuantity, clearCart, totalItems, subtotal }}
    >
      {children}
    </CartContext.Provider>
  );
}

export function useCart() {
  const ctx = useContext(CartContext);
  if (!ctx) {
    throw new Error('useCart must be used within CartProvider');
  }
  return ctx;
}