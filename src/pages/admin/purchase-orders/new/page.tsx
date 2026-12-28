import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import AdminLayout from '@/components/feature/AdminLayout';
import { usePurchaseOrders } from '@/hooks/usePurchaseOrders';
import { useSuppliers } from '@/hooks/useSuppliers';
import { usePurchaseKinds } from '@/hooks/usePurchaseKinds';
import { usePurchaseStatuses } from '@/hooks/usePurchaseStatuses';
import { usePurchaseOptions } from '@/hooks/usePurchaseOptions';
import { isDraftSupplier } from '@/lib/draftSupplier';
import { apiNeon } from '@/lib/apiNeon';

interface OrderItem {
  product_name: string;
  product_id: number | null;
  quantity: number;
  unit_price: number;
  notes: string;
}

interface ProductOption {
  id: number;
  name: string;
  stock: number;
}

export default function NewPurchaseOrder() {
  const navigate = useNavigate();
  const { createOrder } = usePurchaseOrders();
  const { suppliers } = useSuppliers();
  const { kinds: purchaseKinds } = usePurchaseKinds();
  const { statuses: purchaseStatuses } = usePurchaseStatuses();
  const { currencies, shippingMethods, paymentTerms: paymentTermOptions } = usePurchaseOptions();
  const supplierOptions = useMemo(() => suppliers.filter((s) => !isDraftSupplier(s)), [suppliers]);

  const [supplierId, setSupplierId] = useState('');
  const [kind, setKind] = useState('compra');
  const [status, setStatus] = useState('rascunho');
  const [orderNumber, setOrderNumber] = useState('');
  const [currency, setCurrency] = useState('USD');
  const [orderDate, setOrderDate] = useState(new Date().toISOString().split('T')[0]);
  const [expectedDelivery, setExpectedDelivery] = useState('');
  const [paymentTerms, setPaymentTerms] = useState('');
  const [shippingMethod, setShippingMethod] = useState('');
  const [notes, setNotes] = useState('');
  const [shippingCost, setShippingCost] = useState(0);
  const [insuranceCost, setInsuranceCost] = useState(0);
  const [customsCost, setCustomsCost] = useState(0);
  const [otherCosts, setOtherCosts] = useState(0);
  const [items, setItems] = useState<OrderItem[]>([{ product_name: '', product_id: null, quantity: 1, unit_price: 0, notes: '' }]);
  const [products, setProducts] = useState<ProductOption[]>([]);
  const [statusMsg, setStatusMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [paymentConditions, setPaymentConditions] = useState<{ id: number; name: string; installments: number; interest_rate: number }[]>([]);
  const [paymentConditionId, setPaymentConditionId] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { data, error } = await apiNeon.functions.invoke('admin-finance', { body: { action: 'list' } });
        if (error || !data) return;
        const conds = (data as { conditions?: { id: number; name: string; installments: number; interest_rate: number }[] })?.conditions || [];
        if (!cancelled) setPaymentConditions(conds);
      } catch {
        // falha ao carregar condições não bloqueia a criação da ordem
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const subtotal = items.reduce((s, i) => s + i.quantity * i.unit_price, 0);
  const total = subtotal + shippingCost + insuranceCost + customsCost + otherCosts;

  const selectedCondition = useMemo(
    () => paymentConditions.find((c) => c.id === paymentConditionId) || null,
    [paymentConditions, paymentConditionId]
  );
  const payablePreview = useMemo(() => {
    if (!selectedCondition || total <= 0) return [];
    const n = Math.max(1, Math.floor(selectedCondition.installments));
    const base = Math.round((total / n) * 100) / 100;
    const out: number[] = [];
    let acc = 0;
    for (let i = 0; i < n; i++) {
      const v = i === n - 1 ? Math.round((total - acc) * 100) / 100 : base;
      out.push(v);
      acc += v;
    }
    return out;
  }, [selectedCondition, total]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { data, error } = await apiNeon.from('product_items').select('id, name, stock').eq('status', 'active').order('name');
        if (!error && data && !cancelled) setProducts(data as ProductOption[]);
      } catch {
        // falha ao carregar produtos não bloqueia a criação
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const addItem = () => {
    setItems([...items, { product_name: '', product_id: null, quantity: 1, unit_price: 0, notes: '' }]);
  };

  const removeItem = (index: number) => {
    if (items.length <= 1) return;
    setItems(items.filter((_, i) => i !== index));
  };

  const updateItem = (index: number, field: keyof OrderItem, value: string | number) => {
    const updated = [...items];
    updated[index] = { ...updated[index], [field]: value };
    setItems(updated);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();

    setSubmitting(true);
    setStatusMsg(null);
    try {
      const filledItems = items.filter((i) => i.product_name.trim() && i.quantity > 0);
      const orderId = await createOrder({
        supplier_id: supplierId ? Number(supplierId) : null,
        order_number: orderNumber || undefined,
        kind,
        status,
        currency,
        order_date: orderDate,
        expected_delivery_date: expectedDelivery || undefined,
        payment_terms: paymentTerms || undefined,
        shipping_method: shippingMethod || undefined,
        notes: notes || undefined,
        shipping_cost: shippingCost,
        insurance_cost: insuranceCost,
        customs_cost: customsCost,
        other_costs: otherCosts,
        items: filledItems.map((i) => ({
          product_name: i.product_name,
          product_id: i.product_id ?? null,
          quantity: i.quantity,
          unit_price: i.unit_price,
          notes: i.notes || undefined,
        })),
      });

      // Compra parcelada: gera a conta a pagar com as parcelas automaticamente
      if (paymentConditionId && total > 0) {
        const supplier = suppliers.find((s) => s.id === Number(supplierId));
        const cond = paymentConditions.find((c) => c.id === paymentConditionId);
        const { error: payErr } = await apiNeon.functions.invoke('admin-finance', {
          body: {
            action: 'createPayable',
            description: orderNumber || `Ordem de compra - ${supplier?.name || ''}`,
            supplier_name: supplier?.name || null,
            total_amount: total,
            payment_condition_id: paymentConditionId,
            account_id: null,
            first_due_date: new Date().toISOString().slice(0, 10),
            source_type: 'purchase_order',
            source_id: String(orderId),
            notes: `Ordem de compra #${orderId} (${currency}). Condição: ${cond?.name || ''}.`,
          },
        });
        if (payErr) {
          setStatusMsg({ type: 'success', text: 'Ordem criada, mas falhou ao gerar as parcelas a pagar. Crie manualmente em Financeiro → A Pagar.' });
        }
      }

      setStatusMsg({ type: 'success', text: 'Compra criada! Ela já aparece na tabela de Compras para você completar pela folha de edição.' });
      setTimeout(() => navigate('/admin/purchasing?view=grid'), 800);
    } catch (err) {
      setStatusMsg({ type: 'error', text: err instanceof Error ? err.message : 'Erro ao criar ordem' });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AdminLayout>
      <div className="px-4 md:px-6 py-6 md:py-8 max-w-4xl">
        <div className="mb-6">
          <button
            onClick={() => navigate('/admin/purchasing?view=grid')}
            className="inline-flex items-center gap-1.5 text-sm text-foreground-500 hover:text-foreground-700 transition-colors mb-3 cursor-pointer whitespace-nowrap"
          >
            <span className="w-4 h-4 flex items-center justify-center">
              <i className="ri-arrow-left-line"></i>
            </span>
            Voltar
          </button>
          <h1 className="font-heading font-bold text-2xl md:text-3xl text-foreground-900 mb-1">Nova Compra</h1>
          <p className="text-sm text-foreground-500">Compra, importação, dropshipping ou fabricação — tudo no mesmo cadastro</p>
          <p className="text-xs text-foreground-400 mt-1.5 inline-flex items-center gap-1.5">
            <span className="w-3.5 h-3.5 flex items-center justify-center"><i className="ri-information-line"></i></span>
            Pode salvar em branco ou faltando informação — a compra fica em <strong className="font-semibold text-foreground-600">Rascunho</strong>.
          </p>
        </div>

        {statusMsg && (
          <div className={`mb-4 px-4 py-3 rounded-lg text-sm font-medium flex items-center gap-2 ${
            statusMsg.type === 'success' ? 'bg-green-50 text-green-700 border border-green-200' : 'bg-red-50 text-red-700 border border-red-200'
          }`}>
            <span className="w-4 h-4 flex items-center justify-center">
              <i className={statusMsg.type === 'success' ? 'ri-checkbox-circle-line' : 'ri-error-warning-line'}></i>
            </span>
            {statusMsg.text}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-6">
          {/* Basic Info */}
          <div className="bg-background-50 border border-background-200/70 rounded-lg p-5">
            <h2 className="font-heading font-semibold text-foreground-900 text-sm mb-4">Informações Básicas</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-foreground-700 mb-1">Tipo</label>
                <select
                  value={kind}
                  onChange={(e) => setKind(e.target.value)}
                  className="w-full px-3 py-2.5 text-sm border border-background-200/70 rounded-lg bg-background-50 text-foreground-900 focus:outline-none focus:border-primary-400 cursor-pointer"
                >
                  {purchaseKinds.map((k) => (
                    <option key={k.value} value={k.value}>{k.label}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-foreground-700 mb-1">Fornecedor</label>
                <select
                  value={supplierId}
                  onChange={(e) => setSupplierId(e.target.value)}
                  className="w-full px-3 py-2.5 text-sm border border-background-200/70 rounded-lg bg-background-50 text-foreground-900 focus:outline-none focus:border-primary-400 cursor-pointer"
                >
                  <option value="">Sem fornecedor (rascunho)</option>
                  {supplierOptions.map((s) => (
                    <option key={s.id} value={s.id}>{s.name} ({s.country} · {s.platform})</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-foreground-700 mb-1">Status</label>
                <select
                  value={status}
                  onChange={(e) => setStatus(e.target.value)}
                  className="w-full px-3 py-2.5 text-sm border border-background-200/70 rounded-lg bg-background-50 text-foreground-900 focus:outline-none focus:border-primary-400 cursor-pointer"
                >
                  {purchaseStatuses.map((s) => (
                    <option key={s.status_key} value={s.status_key}>{s.label}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-foreground-700 mb-1">Nº da Ordem</label>
                <input
                  type="text"
                  value={orderNumber}
                  onChange={(e) => setOrderNumber(e.target.value)}
                  placeholder="Ex: OC-2026-006"
                  className="w-full px-3 py-2.5 text-sm border border-background-200/70 rounded-lg bg-background-50 text-foreground-900 focus:outline-none focus:border-primary-400 placeholder:text-foreground-400"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-foreground-700 mb-1">Moeda</label>
                <select
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value)}
                  className="w-full px-3 py-2.5 text-sm border border-background-200/70 rounded-lg bg-background-50 text-foreground-900 focus:outline-none focus:border-primary-400 cursor-pointer"
                >
                  {currencies.some((c) => c.value === currency) ? null : (
                    <option value={currency}>{currency}</option>
                  )}
                  {currencies.map((c) => (
                    <option key={c.value} value={c.value}>{c.label}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-foreground-700 mb-1">Data do Pedido</label>
                <input
                  type="date"
                  value={orderDate}
                  onChange={(e) => setOrderDate(e.target.value)}
                  className="w-full px-3 py-2.5 text-sm border border-background-200/70 rounded-lg bg-background-50 text-foreground-900 focus:outline-none focus:border-primary-400 cursor-pointer"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-foreground-700 mb-1">Previsão de Entrega</label>
                <input
                  type="date"
                  value={expectedDelivery}
                  onChange={(e) => setExpectedDelivery(e.target.value)}
                  className="w-full px-3 py-2.5 text-sm border border-background-200/70 rounded-lg bg-background-50 text-foreground-900 focus:outline-none focus:border-primary-400 cursor-pointer"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-foreground-700 mb-1">Condições de Pagamento</label>
                <select
                  value={paymentTerms}
                  onChange={(e) => setPaymentTerms(e.target.value)}
                  className="w-full px-3 py-2.5 text-sm border border-background-200/70 rounded-lg bg-background-50 text-foreground-900 focus:outline-none focus:border-primary-400 cursor-pointer"
                >
                  <option value="">Selecionar...</option>
                  {paymentTerms && !paymentTermOptions.some((p) => p.value === paymentTerms) ? (
                    <option value={paymentTerms}>{paymentTerms}</option>
                  ) : null}
                  {paymentTermOptions.map((p) => (
                    <option key={p.value} value={p.value}>{p.label}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-foreground-700 mb-1">Parcelamento automático</label>
                <select
                  value={paymentConditionId ?? ''}
                  onChange={(e) => setPaymentConditionId(e.target.value ? Number(e.target.value) : null)}
                  className="w-full px-3 py-2.5 text-sm border border-background-200/70 rounded-lg bg-background-50 text-foreground-900 focus:outline-none focus:border-primary-400 cursor-pointer"
                >
                  <option value="">Sem parcelamento (à vista)</option>
                  {paymentConditions.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} — {c.installments}x {c.interest_rate > 0 ? `(juros ${c.interest_rate}% a.m.)` : '(sem juros)'}
                    </option>
                  ))}
                </select>
                {selectedCondition && (
                  <div className="mt-2 bg-background-100 rounded-md p-2">
                    <p className="text-[10px] font-semibold text-foreground-500 uppercase tracking-wide mb-1.5">Gera conta a pagar em {payablePreview.length}x</p>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                      {payablePreview.map((v, i) => (
                        <div key={i} className="bg-background-50 border border-background-200/60 rounded px-2 py-1">
                          <p className="text-[10px] text-foreground-400">Parcela {i + 1}</p>
                          <p className="text-xs font-semibold text-foreground-800 whitespace-nowrap">{currency === 'BRL' ? 'R$' : '$'} {v.toFixed(2)}</p>
                        </div>
                      ))}
                    </div>
                    <p className="text-[10px] text-foreground-500 mt-1.5">Ao salvar, o pagamento parcelado é criado em Financeiro → A Pagar.</p>
                  </div>
                )}
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-foreground-700 mb-1">Método de Envio</label>
                <select
                  value={shippingMethod}
                  onChange={(e) => setShippingMethod(e.target.value)}
                  className="w-full px-3 py-2.5 text-sm border border-background-200/70 rounded-lg bg-background-50 text-foreground-900 focus:outline-none focus:border-primary-400 cursor-pointer"
                >
                  <option value="">Selecionar...</option>
                  {shippingMethod && !shippingMethods.some((m) => m.value === shippingMethod) ? (
                    <option value={shippingMethod}>{shippingMethod}</option>
                  ) : null}
                  {shippingMethods.map((m) => (
                    <option key={m.value} value={m.value}>{m.label}</option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-foreground-700 mb-1">Observações</label>
                <textarea
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  rows={3}
                  placeholder="Detalhes sobre a negociação, condições especiais..."
                  maxLength={500}
                  className="w-full px-3 py-2.5 text-sm border border-background-200/70 rounded-lg bg-background-50 text-foreground-900 focus:outline-none focus:border-primary-400 placeholder:text-foreground-400 resize-none"
                />
                <p className="text-[10px] text-foreground-400 mt-1">{notes.length}/500</p>
              </div>
            </div>
          </div>

          {/* Items */}
          <div className="bg-background-50 border border-background-200/70 rounded-lg p-5">
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-heading font-semibold text-foreground-900 text-sm">Itens do Pedido</h2>
              <button
                type="button"
                onClick={addItem}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-primary-600 hover:bg-primary-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
              >
                <span className="w-3.5 h-3.5 flex items-center justify-center">
                  <i className="ri-add-line"></i>
                </span>
                Adicionar Item
              </button>
            </div>

            <div className="space-y-3">
              {items.map((item, index) => (
                <div key={index} className="flex flex-col sm:flex-row items-start sm:items-end gap-3 p-3 bg-background-100 rounded-lg">
                  <div className="flex-1 w-full">
                    <label className="block text-[10px] font-medium text-foreground-500 mb-0.5">Produto *</label>
                    <input
                      type="text"
                      value={item.product_name}
                      onChange={(e) => updateItem(index, 'product_name', e.target.value)}
                      placeholder="Nome do produto"
                      className="w-full px-3 py-2 text-sm border border-background-200/70 rounded-lg bg-background-50 text-foreground-900 focus:outline-none focus:border-primary-400 placeholder:text-foreground-400"
                    />
                    <select
                      value={item.product_id ?? ''}
                      onChange={(e) => {
                        const pid = e.target.value ? Number(e.target.value) : null;
                        const selected = products.find((p) => p.id === pid);
                        if (selected && !item.product_name.trim()) {
                          updateItem(index, 'product_name', selected.name);
                        }
                        updateItem(index, 'product_id', pid);
                      }}
                      className="w-full px-3 py-2 mt-1.5 text-xs border border-background-200/70 rounded-lg bg-background-50 text-foreground-700 focus:outline-none focus:border-primary-400 cursor-pointer"
                    >
                      <option value="">— Vincular ao catálogo (opcional) —</option>
                      {products.map((p) => (
                        <option key={p.id} value={p.id}>{p.name} (estoque: {p.stock})</option>
                      ))}
                    </select>
                  </div>
                  <div className="w-full sm:w-24">
                    <label className="block text-[10px] font-medium text-foreground-500 mb-0.5">Qtd *</label>
                    <input
                      type="number"
                      value={item.quantity}
                      onChange={(e) => updateItem(index, 'quantity', Number(e.target.value))}
                      min="1"
                      className="w-full px-3 py-2 text-sm border border-background-200/70 rounded-lg bg-background-50 text-foreground-900 focus:outline-none focus:border-primary-400"
                    />
                  </div>
                  <div className="w-full sm:w-32">
                    <label className="block text-[10px] font-medium text-foreground-500 mb-0.5">Preço Unit. *</label>
                    <input
                      type="number"
                      value={item.unit_price}
                      onChange={(e) => updateItem(index, 'unit_price', Number(e.target.value))}
                      min="0"
                      step="0.01"
                      className="w-full px-3 py-2 text-sm border border-background-200/70 rounded-lg bg-background-50 text-foreground-900 focus:outline-none focus:border-primary-400"
                      required
                    />
                  </div>
                  <div className="w-full sm:w-32 text-right">
                    <p className="text-[10px] text-foreground-400">Subtotal</p>
                    <p className="text-sm font-semibold text-foreground-800 whitespace-nowrap">
                      {currency === 'BRL' ? 'R$' : '$'} {(item.quantity * item.unit_price).toFixed(2)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => removeItem(index)}
                    className="w-8 h-8 flex items-center justify-center rounded-md hover:bg-background-200 text-foreground-400 hover:text-red-500 transition-colors cursor-pointer flex-shrink-0"
                  >
                    <i className="ri-delete-bin-line"></i>
                  </button>
                </div>
              ))}
            </div>

            {/* Totals */}
            <div className="mt-4 pt-4 border-t border-background-200/70 flex justify-end">
              <div className="text-right">
                <p className="text-xs text-foreground-500">Subtotal dos Itens</p>
                <p className="font-heading font-bold text-xl text-foreground-900">
                  {currency === 'BRL' ? 'R$' : '$'} {subtotal.toFixed(2)}
                </p>
                <p className="text-[10px] text-foreground-400">{items.length} {items.length === 1 ? 'item' : 'itens'}</p>
              </div>
            </div>
          </div>

          {/* Custos */}
          <div className="bg-background-50 border border-background-200/70 rounded-lg p-5">
            <h2 className="font-heading font-semibold text-foreground-900 text-sm mb-4">Custos e Total</h2>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <div>
                <label className="block text-xs font-medium text-foreground-700 mb-1">Frete</label>
                <input type="number" value={shippingCost} onChange={(e) => setShippingCost(Number(e.target.value) || 0)} min="0" step="0.01" className="w-full px-3 py-2.5 text-sm border border-background-200/70 rounded-lg bg-background-50 text-foreground-900 focus:outline-none focus:border-primary-400" />
              </div>
              <div>
                <label className="block text-xs font-medium text-foreground-700 mb-1">Seguro</label>
                <input type="number" value={insuranceCost} onChange={(e) => setInsuranceCost(Number(e.target.value) || 0)} min="0" step="0.01" className="w-full px-3 py-2.5 text-sm border border-background-200/70 rounded-lg bg-background-50 text-foreground-900 focus:outline-none focus:border-primary-400" />
              </div>
              <div>
                <label className="block text-xs font-medium text-foreground-700 mb-1">Desp. Aduaneiro</label>
                <input type="number" value={customsCost} onChange={(e) => setCustomsCost(Number(e.target.value) || 0)} min="0" step="0.01" className="w-full px-3 py-2.5 text-sm border border-background-200/70 rounded-lg bg-background-50 text-foreground-900 focus:outline-none focus:border-primary-400" />
              </div>
              <div>
                <label className="block text-xs font-medium text-foreground-700 mb-1">Outros Custos</label>
                <input type="number" value={otherCosts} onChange={(e) => setOtherCosts(Number(e.target.value) || 0)} min="0" step="0.01" className="w-full px-3 py-2.5 text-sm border border-background-200/70 rounded-lg bg-background-50 text-foreground-900 focus:outline-none focus:border-primary-400" />
              </div>
            </div>
            <div className="mt-4 pt-4 border-t border-background-200/70 flex justify-end">
              <div className="text-right space-y-1">
                <div className="flex justify-between gap-8 text-xs">
                  <span className="text-foreground-500">Subtotal</span>
                  <span className="text-foreground-700 font-medium">{currency === 'BRL' ? 'R$' : '$'} {subtotal.toFixed(2)}</span>
                </div>
                <div className="flex justify-between gap-8 text-xs">
                  <span className="text-foreground-500">Custos (frete + seguro + aduana + outros)</span>
                  <span className="text-foreground-700 font-medium">{currency === 'BRL' ? 'R$' : '$'} {(shippingCost + insuranceCost + customsCost + otherCosts).toFixed(2)}</span>
                </div>
                <div className="flex justify-between gap-8 text-sm font-semibold pt-1.5 border-t border-background-200/70">
                  <span className="text-foreground-800">Total</span>
                  <span className="text-foreground-900">{currency === 'BRL' ? 'R$' : '$'} {total.toFixed(2)}</span>
                </div>
              </div>
            </div>
          </div>

          {/* Submit */}
          <div className="flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={() => navigate('/admin/purchasing?view=grid')}
              className="px-4 py-2.5 text-sm font-medium text-foreground-600 hover:bg-background-100 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-6 py-2.5 bg-primary-500 text-background-50 text-sm font-semibold rounded-lg hover:bg-primary-600 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
            >
              {submitting ? 'Criando...' : 'Criar Compra'}
            </button>
          </div>
        </form>
      </div>
    </AdminLayout>
  );
}