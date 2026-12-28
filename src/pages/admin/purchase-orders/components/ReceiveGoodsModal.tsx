import { useEffect, useMemo, useState } from 'react';
import { usePurchasing } from '@/hooks/usePurchasing';
import type { PurchaseOrder } from '@/hooks/usePurchaseOrders';
import { apiNeon } from '@/lib/apiNeon';

interface ProductOption {
  id: number;
  name: string;
  stock: number;
}

interface ReceiveGoodsModalProps {
  order: PurchaseOrder;
  onClose: () => void;
  onDone: (text: string) => void;
}

export default function ReceiveGoodsModal({ order, onClose, onDone }: ReceiveGoodsModalProps) {
  const { receiveItems, linkPoItems } = usePurchasing();
  const [products, setProducts] = useState<ProductOption[]>([]);
  const [qtyByItem, setQtyByItem] = useState<Record<number, number>>({});
  const [productByItem, setProductByItem] = useState<Record<number, number | null>>({});
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { data, error } = await apiNeon
          .from('product_items')
          .select('id, name, stock')
          .eq('status', 'active')
          .order('name');
        if (!error && data && !cancelled) {
          setProducts(data as ProductOption[]);
        }
      } catch {
        // falha ao carregar produtos não bloqueia o recebimento
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const map: Record<number, number> = {};
    const pmap: Record<number, number | null> = {};
    for (const it of order.items || []) {
      map[it.id] = it.received_quantity ?? 0;
      pmap[it.id] = it.product_id ?? null;
    }
    setQtyByItem(map);
    setProductByItem(pmap);
  }, [order]);

  const overallReceived = useMemo(() => {
    const items = order.items || [];
    if (items.length === 0) return 0;
    const total = items.reduce((s, i) => s + i.quantity, 0);
    const got = items.reduce((s, i) => s + Math.min(qtyByItem[i.id] ?? 0, i.quantity), 0);
    return total > 0 ? Math.round((got / total) * 100) : 0;
  }, [order, qtyByItem]);

  const handleConfirm = async () => {
    const items = order.items || [];
    const receivePayload = items.map((it) => ({
      purchase_order_item_id: it.id,
      received_quantity: Math.max(0, Math.min(qtyByItem[it.id] ?? 0, it.quantity)),
    }));

    setBusy(true);
    setErrorMsg('');
    try {
      // 1) vincula produtos aos itens (para atualização de estoque)
      const linkPayload = items
        .filter((it) => productByItem[it.id] != null)
        .map((it) => ({
          purchase_order_item_id: it.id,
          product_id: productByItem[it.id] as number,
        }));
      if (linkPayload.length > 0) {
        const linkRes = await linkPoItems(linkPayload);
        if (!linkRes.ok) throw new Error(linkRes.error || 'Erro ao vincular produtos');
      }

      // 2) registra o recebimento e atualiza o estoque
      const res = await receiveItems(order.id, receivePayload);
      if (!res.ok) throw new Error(res.error || 'Erro ao receber mercadorias');

      onDone('Recebimento registrado! Estoque atualizado automaticamente.');
      onClose();
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Erro ao receber mercadorias');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 p-4 overflow-y-auto" onClick={onClose}>
      <div className="bg-background-50 rounded-xl w-full max-w-2xl my-8 shadow-lg border border-background-200/70" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-6 py-4 border-b border-background-200/70">
          <div>
            <h3 className="font-heading font-semibold text-foreground-900 text-base">Receber Mercadorias</h3>
            <p className="text-xs text-foreground-500">{order.order_number || `OC #${order.id}`}</p>
          </div>
          <button onClick={onClose} className="w-8 h-8 flex items-center justify-center rounded-md hover:bg-background-100 text-foreground-500 cursor-pointer">
            <i className="ri-close-line text-lg"></i>
          </button>
        </div>

        <div className="px-6 py-5">
          {/* Progresso geral */}
          <div className="mb-5">
            <div className="flex items-center justify-between mb-1.5">
              <p className="text-xs font-medium text-foreground-700">Progresso do recebimento</p>
              <p className="text-xs font-semibold text-foreground-800">{overallReceived}%</p>
            </div>
            <div className="h-2 bg-background-100 rounded-full overflow-hidden">
              <div className="h-full bg-primary-500 rounded-full transition-all" style={{ width: `${overallReceived}%` }}></div>
            </div>
          </div>

          <div className="space-y-3 max-h-[50vh] overflow-y-auto pr-1">
            {(order.items || []).map((item) => {
              const max = item.quantity;
              const current = qtyByItem[item.id] ?? 0;
              const linked = productByItem[item.id] != null;
              return (
                <div key={item.id} className="p-3 bg-background-100 rounded-lg">
                  <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium text-foreground-800 truncate">{item.product_name}</p>
                      <p className="text-[10px] text-foreground-400">Quantidade pedida: {item.quantity}</p>
                    </div>
                    <div className="w-full sm:w-40">
                      <label className="block text-[10px] font-medium text-foreground-500 mb-0.5">Quantidade recebida</label>
                      <input
                        type="number"
                        min={0}
                        max={max}
                        value={current}
                        onChange={(e) => setQtyByItem((p) => ({ ...p, [item.id]: Number(e.target.value) || 0 }))}
                        className="w-full px-3 py-2 text-sm border border-background-200/70 rounded-lg bg-background-50 text-foreground-900 focus:outline-none focus:border-primary-400"
                      />
                    </div>
                  </div>
                  <div className="mt-2.5">
                    <label className="block text-[10px] font-medium text-foreground-500 mb-1">
                      Vincular ao produto do catálogo {linked ? <span className="text-green-600 font-semibold">(atualiza estoque)</span> : <span className="text-foreground-400">(opcional — para dar baixa no estoque)</span>}
                    </label>
                    <select
                      value={productByItem[item.id] ?? ''}
                      onChange={(e) => setProductByItem((p) => ({ ...p, [item.id]: e.target.value ? Number(e.target.value) : null }))}
                      className="w-full px-3 py-2 text-sm border border-background-200/70 rounded-lg bg-background-50 text-foreground-900 focus:outline-none focus:border-primary-400 cursor-pointer"
                    >
                      <option value="">— Não vincular —</option>
                      {products.map((p) => (
                        <option key={p.id} value={p.id}>{p.name} (estoque: {p.stock})</option>
                      ))}
                    </select>
                  </div>
                </div>
              );
            })}
          </div>

          {errorMsg && (
            <div className="mt-4 px-3 py-2.5 rounded-lg text-xs font-medium bg-red-50 text-red-700 border border-red-200 flex items-center gap-2">
              <span className="w-4 h-4 flex items-center justify-center flex-shrink-0"><i className="ri-error-warning-line"></i></span>
              {errorMsg}
            </div>
          )}

          <div className="mt-5 flex items-center justify-end gap-3 pt-4 border-t border-background-200/70">
            <button onClick={onClose} className="px-4 py-2 text-sm font-medium text-foreground-600 hover:bg-background-100 rounded-lg transition-colors cursor-pointer whitespace-nowrap">
              Cancelar
            </button>
            <button
              onClick={handleConfirm}
              disabled={busy}
              className="inline-flex items-center gap-2 px-5 py-2 bg-primary-500 text-background-50 text-sm font-semibold rounded-lg hover:bg-primary-600 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
            >
              <span className="w-4 h-4 flex items-center justify-center"><i className="ri-check-double-line"></i></span>
              {busy ? 'Registrando...' : 'Registrar Recebimento'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}