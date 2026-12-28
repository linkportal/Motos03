import { useState, useEffect, useMemo } from 'react';
import { apiNeon } from '@/lib/apiNeon';
import { useBrand } from '@/hooks/useBrand';

const STATUS_OPTIONS = [
  'pending_payment',
  'paid',
  'processing',
  'shipped',
  'delivered',
  'cancelled',
  'refunded',
] as const;

const STATUS_LABELS: Record<string, string> = {
  pending_payment: 'Pagamento Pendente',
  paid: 'Pago',
  processing: 'Em Processamento',
  shipped: 'Enviado',
  delivered: 'Entregue',
  cancelled: 'Cancelado',
  refunded: 'Reembolsado',
};

const PAYMENT_OPTIONS = [
  { value: 'pix', label: 'PIX à vista' },
  { value: 'boleto', label: 'Boleto' },
  { value: 'stripe', label: 'Stripe (Cartão/PIX)' },
  { value: 'manual', label: 'Manual' },
];

const CURRENCY_OPTIONS = ['BRL', 'USD', 'EUR', 'CNY'];

const inputCls =
  'w-full px-3 py-2.5 text-sm bg-background-50 border border-background-200/70 rounded-lg focus:outline-none focus:border-primary-400 text-foreground-900 placeholder:text-foreground-400';
const selectCls = `${inputCls} cursor-pointer`;

function formatCurrency(value: number, currency: string): string {
  try {
    return value.toLocaleString('pt-BR', { style: 'currency', currency: currency || 'BRL' });
  } catch {
    return `$${value.toFixed(2)}`;
  }
}

export interface OrderFormOrder {
  id: number;
  status: string;
  currency: string;
  payment_provider: string;
  subtotal_items: number | null;
  shipping_total: number | null;
  tax_total: number | null;
  discount_price: number | null;
  recipient: Record<string, string> | null;
  customer_notes: string | null;
  admin_notes: string | null;
  tracking_number: string | null;
}

interface OrderFormModalProps {
  order?: OrderFormOrder | null;
  onClose: () => void;
  onSaved: () => void;
}

interface FormItem {
  product_name: string;
  quantity: number;
  unit_price: number;
}

const emptyItem = (): FormItem => ({ product_name: '', quantity: 1, unit_price: 0 });

export default function OrderFormModal({ order, onClose, onSaved }: OrderFormModalProps) {
  const { brand } = useBrand();
  const isEdit = !!order;
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [country, setCountry] = useState('Brasil');
  const [state, setState] = useState('');
  const [city, setCity] = useState('');
  const [zip, setZip] = useState('');
  const [address, setAddress] = useState('');
  const [status, setStatus] = useState(order?.status || 'pending_payment');
  const [currency, setCurrency] = useState(order?.currency || 'BRL');
  const [paymentProvider, setPaymentProvider] = useState(order?.payment_provider || 'pix');
  const [shippingTotal, setShippingTotal] = useState(String(order?.shipping_total ?? 0));
  const [taxTotal, setTaxTotal] = useState(String(order?.tax_total ?? 0));
  const [discountPrice, setDiscountPrice] = useState(String(order?.discount_price ?? 0));
  const [customerNotes, setCustomerNotes] = useState(order?.customer_notes || '');
  const [adminNotes, setAdminNotes] = useState(order?.admin_notes || '');
  const [trackingNumber, setTrackingNumber] = useState(order?.tracking_number || '');
  const [items, setItems] = useState<FormItem[]>([emptyItem()]);
  const [loadingItems, setLoadingItems] = useState(isEdit);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (!order) return;
    const orderId = order.id;
    const r = order.recipient || {};
    setName(r.name || '');
    setEmail(r.email || '');
    setPhone(r.phone || '');
    setCountry(r.country || 'Brasil');
    setState(r.state || '');
    setCity(r.city || '');
    setZip(r.zip || '');
    setAddress(r.address || '');
    (async () => {
      try {
        const { data, error } = await apiNeon.from('order_items').select('*').eq('order_id', orderId);
        if (error) throw error;
        if (data && data.length > 0) {
          setItems(data.map((i) => ({ product_name: i.product_name, quantity: i.quantity, unit_price: Number(i.unit_price) })));
        }
      } catch (e) {
        setErrorMsg(e instanceof Error ? e.message : 'Erro ao carregar itens do pedido');
      } finally {
        setLoadingItems(false);
      }
    })();
  }, [order]);

  const subtotal = useMemo(() => items.reduce((s, i) => s + i.quantity * i.unit_price, 0), [items]);
  const total = subtotal + (Number(shippingTotal) || 0) + (Number(taxTotal) || 0) - (Number(discountPrice) || 0);

  const addItem = () => setItems((prev) => [...prev, emptyItem()]);

  const removeItem = (idx: number) => {
    if (items.length <= 1) return;
    setItems((prev) => prev.filter((_, i) => i !== idx));
  };

  const updateItem = (idx: number, field: keyof FormItem, value: string | number) => {
    setItems((prev) => prev.map((it, i) => (i === idx ? { ...it, [field]: value } : it)));
  };

  const handleSubmit = async () => {
    if (items.length === 0 || items.some((i) => !i.product_name.trim() || i.quantity <= 0)) {
      setErrorMsg('Adicione pelo menos um item com nome e quantidade válidos.');
      return;
    }
    setSaving(true);
    setErrorMsg('');
    try {
      const payload = {
        status,
        currency,
        payment_provider: paymentProvider,
        subtotal_items: subtotal,
        shipping_total: Number(shippingTotal) || 0,
        tax_total: Number(taxTotal) || 0,
        discount_price: Number(discountPrice) || 0,
        recipient: { name, email, phone, country, state, city, zip, address },
        customer_notes: customerNotes || null,
        admin_notes: adminNotes || null,
        tracking_number: trackingNumber || null,
      };

      let orderId: number | null = null;
      if (order) {
        const { error } = await apiNeon.from('order_headers').update(payload).eq('id', order.id);
        if (error) throw error;
        const { error: delErr } = await apiNeon.from('order_items').delete().eq('order_id', order.id);
        if (delErr) throw delErr;
        orderId = order.id;
      } else {
        const { data, error } = await apiNeon
          .from('order_headers')
          .insert({ ...payload, customer_id: null, store_code: brand })
          .select('id')
          .single();
        if (error) throw error;
        orderId = data?.id ?? null;
      }

      if (orderId != null) {
        const { error: itemsErr } = await apiNeon.from('order_items').insert(
          items.map((i) => ({
            order_id: orderId,
            product_id: '',
            product_name: i.product_name.trim(),
            quantity: i.quantity,
            unit_price: i.unit_price,
            final_price: i.unit_price,
            subtotal: i.quantity * i.unit_price,
          }))
        );
        if (itemsErr) throw itemsErr;
      }

      onSaved();
      onClose();
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Erro ao salvar pedido');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 p-4 overflow-y-auto" onClick={onClose}>
      <div
        className="bg-background-50 rounded-xl w-full max-w-3xl my-8 shadow-lg border border-background-200/70"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-6 py-4 border-b border-background-200/70">
          <div>
            <h3 className="font-heading font-semibold text-foreground-900 text-base">
              {isEdit && order ? `Editar Pedido #${order.id}` : 'Novo Pedido'}
            </h3>
            <p className="text-xs text-foreground-500">
              {isEdit ? 'Altere os dados do pedido e salve as alterações' : 'Crie um pedido manualmente sem depender da loja'}
            </p>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 flex items-center justify-center rounded-md hover:bg-background-100 text-foreground-500 cursor-pointer"
          >
            <i className="ri-close-line text-lg"></i>
          </button>
        </div>

        <div className="px-6 py-5 space-y-5 max-h-[70vh] overflow-y-auto">
          {/* Cliente */}
          <div>
            <h4 className="font-heading font-semibold text-foreground-900 text-sm mb-3">Dados do Cliente</h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Nome completo" className={inputCls} />
              <input value={email} onChange={(e) => setEmail(e.target.value)} type="email" placeholder="E-mail" className={inputCls} />
              <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Telefone" className={inputCls} />
              <input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Endereço" className={inputCls} />
              <input value={city} onChange={(e) => setCity(e.target.value)} placeholder="Cidade" className={inputCls} />
              <input value={state} onChange={(e) => setState(e.target.value)} placeholder="Estado" className={inputCls} />
              <input value={zip} onChange={(e) => setZip(e.target.value)} placeholder="CEP" className={inputCls} />
              <input value={country} onChange={(e) => setCountry(e.target.value)} placeholder="País" className={inputCls} />
            </div>
          </div>

          {/* Itens */}
          <div>
            <div className="flex items-center justify-between mb-3">
              <h4 className="font-heading font-semibold text-foreground-900 text-sm">Itens do Pedido</h4>
              <button
                onClick={addItem}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-primary-600 hover:bg-primary-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
              >
                <span className="w-3.5 h-3.5 flex items-center justify-center"><i className="ri-add-line"></i></span>
                Adicionar Item
              </button>
            </div>
            {loadingItems ? (
              <p className="text-xs text-foreground-400">Carregando itens...</p>
            ) : (
              <div className="space-y-2">
                {items.map((item, idx) => (
                  <div key={idx} className="flex flex-col sm:flex-row items-start sm:items-center gap-2 p-3 bg-background-100 rounded-lg">
                    <input
                      value={item.product_name}
                      onChange={(e) => updateItem(idx, 'product_name', e.target.value)}
                      placeholder="Nome do produto"
                      className={`${inputCls} flex-1 w-full`}
                    />
                    <input
                      type="number"
                      value={item.quantity}
                      onChange={(e) => updateItem(idx, 'quantity', Number(e.target.value))}
                      min="1"
                      className={`${inputCls} w-full sm:w-20`}
                    />
                    <input
                      type="number"
                      value={item.unit_price}
                      onChange={(e) => updateItem(idx, 'unit_price', Number(e.target.value))}
                      min="0"
                      step="0.01"
                      className={`${inputCls} w-full sm:w-28`}
                    />
                    <span className="text-xs font-semibold text-foreground-700 whitespace-nowrap">
                      {formatCurrency(item.quantity * item.unit_price, currency)}
                    </span>
                    <button
                      onClick={() => removeItem(idx)}
                      className="w-8 h-8 flex items-center justify-center rounded-md hover:bg-background-200 text-foreground-400 hover:text-red-500 transition-colors cursor-pointer flex-shrink-0"
                    >
                      <i className="ri-delete-bin-line"></i>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Configurações */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-medium text-foreground-700 mb-1">Status</label>
              <select value={status} onChange={(e) => setStatus(e.target.value)} className={selectCls}>
                {STATUS_OPTIONS.map((s) => (
                  <option key={s} value={s}>{STATUS_LABELS[s]}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-foreground-700 mb-1">Pagamento</label>
              <select value={paymentProvider} onChange={(e) => setPaymentProvider(e.target.value)} className={selectCls}>
                {PAYMENT_OPTIONS.map((p) => (
                  <option key={p.value} value={p.value}>{p.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-foreground-700 mb-1">Moeda</label>
              <select value={currency} onChange={(e) => setCurrency(e.target.value)} className={selectCls}>
                {CURRENCY_OPTIONS.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-foreground-700 mb-1">Nº Rastreio</label>
              <input value={trackingNumber} onChange={(e) => setTrackingNumber(e.target.value)} placeholder="Opcional" className={inputCls} />
            </div>
            <div>
              <label className="block text-xs font-medium text-foreground-700 mb-1">Frete</label>
              <input type="number" value={shippingTotal} onChange={(e) => setShippingTotal(e.target.value)} min="0" step="0.01" className={inputCls} />
            </div>
            <div>
              <label className="block text-xs font-medium text-foreground-700 mb-1">Impostos</label>
              <input type="number" value={taxTotal} onChange={(e) => setTaxTotal(e.target.value)} min="0" step="0.01" className={inputCls} />
            </div>
            <div>
              <label className="block text-xs font-medium text-foreground-700 mb-1">Desconto</label>
              <input type="number" value={discountPrice} onChange={(e) => setDiscountPrice(e.target.value)} min="0" step="0.01" className={inputCls} />
            </div>
          </div>

          {/* Observações */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-foreground-700 mb-1">Obs. do Cliente</label>
              <textarea value={customerNotes} onChange={(e) => setCustomerNotes(e.target.value)} rows={3} maxLength={500} placeholder="Notas deixadas pelo cliente" className={`${inputCls} resize-none`} />
            </div>
            <div>
              <label className="block text-xs font-medium text-foreground-700 mb-1">Obs. Internas (Admin)</label>
              <textarea value={adminNotes} onChange={(e) => setAdminNotes(e.target.value)} rows={3} maxLength={500} placeholder="Notas internas da loja" className={`${inputCls} resize-none`} />
            </div>
          </div>

          {/* Totais */}
          <div className="flex justify-end border-t border-background-200/70 pt-4">
            <div className="text-right">
              <p className="text-xs text-foreground-500">Subtotal: {formatCurrency(subtotal, currency)}</p>
              {Number(shippingTotal) > 0 && <p className="text-xs text-foreground-500">Frete: {formatCurrency(Number(shippingTotal) || 0, currency)}</p>}
              {Number(discountPrice) > 0 && <p className="text-xs text-foreground-500">Desconto: -{formatCurrency(Number(discountPrice) || 0, currency)}</p>}
              <p className="font-heading font-bold text-lg text-foreground-900 mt-1">{formatCurrency(total, currency)}</p>
            </div>
          </div>
        </div>

        {errorMsg && (
          <div className="px-6 pb-4">
            <div className="px-3 py-2.5 rounded-lg text-xs font-medium bg-red-50 text-red-700 border border-red-200 flex items-center gap-2">
              <span className="w-4 h-4 flex items-center justify-center flex-shrink-0"><i className="ri-error-warning-line"></i></span>
              {errorMsg}
            </div>
          </div>
        )}

        <div className="flex items-center justify-end gap-2 px-6 py-4 border-t border-background-200/70">
          <button onClick={onClose} className="px-4 py-2 text-sm font-medium text-foreground-600 hover:bg-background-100 rounded-lg transition-colors cursor-pointer whitespace-nowrap">
            Cancelar
          </button>
          <button
            onClick={handleSubmit}
            disabled={saving}
            className="px-6 py-2 bg-primary-500 text-background-50 text-sm font-semibold rounded-lg hover:bg-primary-600 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
          >
            {saving ? 'Salvando...' : isEdit ? 'Salvar Alterações' : 'Criar Pedido'}
          </button>
        </div>
      </div>
    </div>
  );
}