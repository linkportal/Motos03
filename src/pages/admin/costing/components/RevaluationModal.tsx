import { useEffect, useState } from 'react';
import { apiNeon } from '@/lib/apiNeon';
import { useBrand } from '@/hooks/useBrand';
import { extractErrorMessage } from '@/lib/db/utils';
import { REVALUATION_METHOD_LABELS } from '@/utils/costing';

interface POOption {
  id: number;
  order_number: string | null;
  status: string;
  total_amount: number;
  currency: string;
}

interface Props {
  onClose: () => void;
  onApply: (input: {
    purchaseOrderId: number;
    amount: number;
    method: string;
    reason: string;
  }) => Promise<{ ok: boolean; error?: string; affected?: number }>;
}

export default function RevaluationModal({ onClose, onApply }: Props) {
  const { brand } = useBrand();
  const [orders, setOrders] = useState<POOption[]>([]);
  const [orderId, setOrderId] = useState<number | ''>('');
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState('by_value');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    (async () => {
      const { data } = await apiNeon
        .from('purchase_orders')
        .select('id, order_number, status, total_amount, currency')
        .eq('store_code', brand)
        .order('created_at', { ascending: false })
        .limit(200);
      setOrders(
        (data || []).map((o) => ({
          id: Number(o.id),
          order_number: (o.order_number as string) ?? null,
          status: String(o.status || ''),
          total_amount: Number(o.total_amount || 0),
          currency: String(o.currency || 'BRL'),
        }))
      );
    })();
  }, [brand]);

  const submit = async () => {
    if (orderId === '') {
      setMsg({ type: 'error', text: 'Selecione uma ordem de compra.' });
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      const res = await onApply({
        purchaseOrderId: Number(orderId),
        amount: Number(amount) || 0,
        method,
        reason: reason.trim(),
      });
      if (!res.ok) {
        setMsg({ type: 'error', text: res.error || 'Erro ao reavaliar.' });
        return;
      }
      setMsg({ type: 'success', text: `Reavaliação aplicada em ${res.affected ?? 0} item(ns).` });
      setTimeout(onClose, 800);
    } catch (e) {
      setMsg({ type: 'error', text: extractErrorMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  const inputCls =
    'w-full px-3 py-2.5 text-sm bg-background-50 border border-background-200/70 rounded-lg focus:outline-none focus:border-primary-400 text-foreground-900';
  const labelCls = 'block text-xs font-semibold text-foreground-700 mb-1.5';

  return (
    <div className="fixed inset-0 z-[70] flex items-start justify-center bg-black/40 p-4 overflow-y-auto" onClick={onClose}>
      <div className="bg-background-50 rounded-xl w-full max-w-lg my-8 border border-background-200/70" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-6 py-4 border-b border-background-200/70">
          <h3 className="font-heading font-semibold text-foreground-900 text-base">Nova reavaliação de custo</h3>
          <button onClick={onClose} className="w-8 h-8 flex items-center justify-center rounded-md hover:bg-background-100 text-foreground-500 cursor-pointer">
            <i className="ri-close-line text-lg"></i>
          </button>
        </div>

        <div className="px-6 py-5 space-y-4">
          <div className="px-3.5 py-3 rounded-lg bg-secondary-100/50 border border-secondary-200/70 text-xs text-secondary-800 flex items-start gap-2">
            <span className="w-4 h-4 flex items-center justify-center flex-shrink-0 mt-0.5"><i className="ri-information-line"></i></span>
            <span>O valor informado é diluído no custo unitário do estoque dos produtos da ordem selecionada (reavaliação à moda do Odoo).</span>
          </div>

          <div>
            <label className={labelCls}>Ordem de compra / importação *</label>
            <select value={orderId} onChange={(e) => setOrderId(e.target.value ? Number(e.target.value) : '')} className={`${inputCls} cursor-pointer`}>
              <option value="">Selecione uma ordem...</option>
              {orders.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.order_number || `OC #${o.id}`} · {o.status}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className={labelCls}>Valor a reavaliar (R$) *</label>
              <input type="number" min="0" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} className={inputCls} placeholder="0,00" />
            </div>
            <div>
              <label className={labelCls}>Critério de rateio</label>
              <select value={method} onChange={(e) => setMethod(e.target.value)} className={`${inputCls} cursor-pointer`}>
                {Object.entries(REVALUATION_METHOD_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className={labelCls}>Motivo</label>
            <input type="text" value={reason} onChange={(e) => setReason(e.target.value)} className={inputCls} placeholder="Ex: frete internacional chegou depois do recebimento" />
          </div>

          {msg && (
            <div className={`px-4 py-2.5 rounded-lg text-sm font-medium ${
              msg.type === 'success' ? 'bg-green-50 text-green-700 border border-green-200' : 'bg-red-50 text-red-700 border border-red-200'
            }`}>
              {msg.text}
            </div>
          )}
        </div>

        <div className="px-6 py-4 border-t border-background-200/70 flex items-center justify-end gap-3">
          <button onClick={onClose} className="px-4 py-2.5 text-sm font-medium text-foreground-600 border border-background-200/70 rounded-lg hover:bg-background-100 transition-colors cursor-pointer whitespace-nowrap">
            Cancelar
          </button>
          <button onClick={submit} disabled={busy} className="px-5 py-2.5 text-sm font-semibold bg-primary-500 text-background-50 rounded-lg hover:bg-primary-600 transition-colors disabled:opacity-50 cursor-pointer whitespace-nowrap">
            {busy ? 'Aplicando...' : 'Aplicar reavaliação'}
          </button>
        </div>
      </div>
    </div>
  );
}