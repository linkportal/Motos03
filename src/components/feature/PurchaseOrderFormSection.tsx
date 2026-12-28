import { useEffect, useMemo, useState } from 'react';
import type { Supplier } from '@/hooks/useSuppliers';
import { formatCurrency, type PurchaseOrderFullUpdate } from '@/hooks/usePurchaseOrders';
import { usePurchaseStatuses } from '@/hooks/usePurchaseStatuses';
import { usePurchaseKinds } from '@/hooks/usePurchaseKinds';
import { usePurchaseOptions } from '@/hooks/usePurchaseOptions';
import { isDraftSupplier } from '@/lib/draftSupplier';
import { apiNeon } from '@/lib/apiNeon';

interface ProductOption {
  id: number;
  name: string;
  stock: number;
}

const inputCls =
  'w-full px-3 py-2.5 text-sm bg-background-50 border border-background-200/70 rounded-lg focus:outline-none focus:border-primary-400 text-foreground-900 placeholder:text-foreground-400';
const selectCls = `${inputCls} cursor-pointer`;

interface PurchaseOrderFormItem {
  product_name: string;
  product_id: number | null;
  quantity: number;
  unit_price: number;
  received_quantity: number;
  notes: string;
}

interface PurchaseOrderFormSectionProps {
  suppliers: Supplier[];
  initial: {
    supplier_id: number | null;
    order_number: string | null;
    kind?: string;
    status: string;
    currency: string;
    order_date: string;
    expected_delivery_date: string | null;
    payment_terms: string | null;
    shipping_method: string | null;
    tracking_number: string | null;
    notes: string | null;
    shipping_cost: number;
    insurance_cost: number;
    customs_cost: number;
    other_costs: number;
    is_import?: boolean;
    source_country?: string | null;
    ii_amount?: number;
    ipi_amount?: number;
    icms_amount?: number;
    afrmm_amount?: number;
    items?: {
      product_name: string;
      product_id?: number | null;
      quantity: number;
      unit_price: number;
      received_quantity: number | null;
      notes: string | null;
    }[];
  };
  submitLabel?: string;
  onSave: (payload: PurchaseOrderFullUpdate) => Promise<void>;
  onSaved?: () => void;
}

export default function PurchaseOrderFormSection({
  suppliers,
  initial,
  submitLabel = 'Salvar Alterações',
  onSave,
  onSaved,
}: PurchaseOrderFormSectionProps) {
  const { statuses: purchaseStatuses } = usePurchaseStatuses();
  const { kinds: purchaseKinds } = usePurchaseKinds();
  const { currencies, shippingMethods, paymentTerms: paymentTermOptions, supplierNames } = usePurchaseOptions();
  const supplierOptions = useMemo(() => suppliers.filter((s) => !isDraftSupplier(s)), [suppliers]);
  const draftSupplierId = useMemo(() => suppliers.find((s) => isDraftSupplier(s))?.id ?? null, [suppliers]);
  const [supplierId, setSupplierId] = useState<number | ''>(initial.supplier_id ?? '');

  // Compra criada em branco usa o fornecedor técnico "Sem fornecedor".
  // Aqui ele é mostrado como "Sem fornecedor (rascunho)" para o usuário.
  useEffect(() => {
    if (draftSupplierId !== null && supplierId === draftSupplierId) setSupplierId('');
  }, [draftSupplierId, supplierId]);
  const [orderNumber, setOrderNumber] = useState(initial.order_number || '');
  const [kind, setKind] = useState(initial.kind || 'compra');
  const [status, setStatus] = useState(initial.status || 'rascunho');
  const [currency, setCurrency] = useState(initial.currency || 'USD');
  const [orderDate, setOrderDate] = useState(initial.order_date || new Date().toISOString().split('T')[0]);
  const [expectedDelivery, setExpectedDelivery] = useState(initial.expected_delivery_date || '');
  const [paymentTerms, setPaymentTerms] = useState(initial.payment_terms || '');
  const [shippingMethod, setShippingMethod] = useState(initial.shipping_method || '');
  const [trackingNumber, setTrackingNumber] = useState(initial.tracking_number || '');
  const [notes, setNotes] = useState(initial.notes || '');
  const [shippingCost, setShippingCost] = useState(initial.shipping_cost || 0);
  const [insuranceCost, setInsuranceCost] = useState(initial.insurance_cost || 0);
  const [customsCost, setCustomsCost] = useState(initial.customs_cost || 0);
  const [otherCosts, setOtherCosts] = useState(initial.other_costs || 0);
  const [iiAmount, setIiAmount] = useState(initial.ii_amount || 0);
  const [ipiAmount, setIpiAmount] = useState(initial.ipi_amount || 0);
  const [icmsAmount, setIcmsAmount] = useState(initial.icms_amount || 0);
  const [afrmmAmount, setAfrmmAmount] = useState(initial.afrmm_amount || 0);
  const [defaultTaxes, setDefaultTaxes] = useState({ ii: 18, ipi: 35, icms: 18, afrmm: 8 });
  const [items, setItems] = useState<PurchaseOrderFormItem[]>(() => {
    const mapped = (initial.items || []).map((i) => ({
      product_name: i.product_name,
      product_id: i.product_id ?? null,
      quantity: i.quantity,
      unit_price: i.unit_price,
      received_quantity: i.received_quantity ?? 0,
      notes: i.notes || '',
    }));
    // Compra em branco (sem itens) abre com uma linha pronta para preencher.
    return mapped.length > 0
      ? mapped
      : [{ product_name: '', product_id: null, quantity: 1, unit_price: 0, received_quantity: 0, notes: '' }];
  });
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [products, setProducts] = useState<ProductOption[]>([]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { data, error } = await apiNeon
          .from('product_items')
          .select('id, name, stock')
          .eq('status', 'active')
          .order('name');
        if (!error && data && !cancelled) setProducts(data as ProductOption[]);
      } catch {
        // falha ao carregar produtos não bloqueia o formulário
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { data } = await apiNeon.from('settings').select('key,value');
        if (cancelled || !data) return;
        const map: Record<string, string> = {};
        for (const row of data as Array<{ key: string; value: string }>) map[row.key] = row.value;
        setDefaultTaxes({
          ii: Number(map.default_import_ii) || 18,
          ipi: Number(map.default_import_ipi) || 35,
          icms: Number(map.default_import_icms) || 18,
          afrmm: Number(map.default_import_afrmm) || 8,
        });
      } catch {
        // mantém os padrões embutidos
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const subtotal = useMemo(() => items.reduce((s, i) => s + i.quantity * i.unit_price, 0), [items]);
  const taxesTotal = iiAmount + ipiAmount + icmsAmount + afrmmAmount;
  const total = subtotal + shippingCost + insuranceCost + customsCost + otherCosts + taxesTotal;

  const supplier = useMemo(() => suppliers.find((s) => s.id === Number(supplierId)), [suppliers, supplierId]);
  const isImport = useMemo(() => {
    if (kind === 'importacao') return true;
    const c = (supplier?.country || '').trim().toLowerCase();
    if (!c) return false;
    return !['brasil', 'brazil', 'br'].includes(c);
  }, [supplier, kind]);

  const applyDefaultTaxes = () => {
    const base = subtotal;
    const ii = base * (defaultTaxes.ii / 100);
    const ipi = (base + ii) * (defaultTaxes.ipi / 100);
    const icmsBase = base + ii + ipi + customsCost + otherCosts;
    const icms = defaultTaxes.icms < 100 ? (icmsBase * (defaultTaxes.icms / 100)) / (1 - defaultTaxes.icms / 100) : 0;
    const afrmm = shippingCost * (defaultTaxes.afrmm / 100);
    setIiAmount(Number(ii.toFixed(2)));
    setIpiAmount(Number(ipi.toFixed(2)));
    setIcmsAmount(Number(icms.toFixed(2)));
    setAfrmmAmount(Number(afrmm.toFixed(2)));
  };

  const addItem = () => {
    setItems((prev) => [...prev, { product_name: '', product_id: null, quantity: 1, unit_price: 0, received_quantity: 0, notes: '' }]);
  };

  const removeItem = (idx: number) => {
    if (items.length <= 1) return;
    setItems((prev) => prev.filter((_, i) => i !== idx));
  };

  const updateItem = (idx: number, field: keyof PurchaseOrderFormItem, value: string | number) => {
    setItems((prev) => prev.map((it, i) => (i === idx ? { ...it, [field]: value } : it)));
  };

  const handleSave = async () => {
    setBusy(true);
    setErrorMsg('');
    try {
      const filledItems = items.filter((i) => i.product_name.trim());
      await onSave({
        supplier_id: supplierId ? Number(supplierId) : null,
        order_number: orderNumber || null,
        kind,
        status,
        currency,
        order_date: orderDate,
        expected_delivery_date: expectedDelivery || null,
        payment_terms: paymentTerms || null,
        shipping_method: shippingMethod || null,
        tracking_number: trackingNumber || null,
        notes: notes || null,
        shipping_cost: shippingCost,
        insurance_cost: insuranceCost,
        customs_cost: customsCost,
        other_costs: otherCosts,
        is_import: isImport,
        source_country: supplier?.country || null,
        ii_amount: iiAmount,
        ipi_amount: ipiAmount,
        icms_amount: icmsAmount,
        afrmm_amount: afrmmAmount,
        taxes_total: taxesTotal,
        items: filledItems.map((i) => ({
          product_name: i.product_name.trim(),
          product_id: i.product_id ?? null,
          quantity: i.quantity,
          unit_price: i.unit_price,
          received_quantity: i.received_quantity,
          notes: i.notes || undefined,
        })),
      });
      onSaved?.();
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Erro ao salvar alterações');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Informações Básicas */}
      <div>
        <h4 className="font-heading font-semibold text-foreground-900 text-sm mb-3">Informações Básicas</h4>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-foreground-700 mb-1">Tipo</label>
            <select value={kind} onChange={(e) => setKind(e.target.value)} className={selectCls}>
              {purchaseKinds.map((k) => (
                <option key={k.value} value={k.value}>{k.label}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-foreground-700 mb-1">Fornecedor</label>
            <select value={supplierId} onChange={(e) => setSupplierId(Number(e.target.value) || '')} className={selectCls}>
              <option value="">Sem fornecedor (rascunho)</option>
              {supplierOptions.map((s) => (
                <option key={s.id} value={s.id}>{s.name} ({s.country} · {s.platform})</option>
              ))}
            </select>
            <p className="text-[10px] text-foreground-400 mt-1">Pode salvar em branco — a compra fica em Rascunho.</p>
            {supplierNames.length > 0 && (
              <div className="flex flex-wrap items-center gap-1 mt-1.5">
                <span className="text-[9px] uppercase tracking-wide text-foreground-400 mr-0.5">Rápido</span>
                {supplierNames.map((option) => {
                  const match = supplierOptions.find(
                    (s) => s.name.trim().toLowerCase() === option.label.trim().toLowerCase()
                  );
                  const isActive = match ? Number(supplierId) === match.id : false;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      disabled={!match}
                      onClick={() => { if (match) setSupplierId(match.id); }}
                      title={match ? `Usar ${match.name}` : 'Fornecedor ainda não cadastrado'}
                      className={`px-2 py-0.5 rounded-full text-[10px] font-medium border transition-colors whitespace-nowrap ${
                        isActive
                          ? 'bg-primary-500 text-background-50 border-primary-500 cursor-pointer'
                          : match
                            ? 'bg-background-50 text-foreground-600 border-background-200/70 hover:bg-primary-50 hover:text-primary-700 cursor-pointer'
                            : 'bg-background-100 text-foreground-400 border-background-200/70 cursor-not-allowed'
                      }`}
                    >
                      {option.label}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
          <div>
            <label className="block text-xs font-medium text-foreground-700 mb-1">Nº da Ordem</label>
            <input value={orderNumber} onChange={(e) => setOrderNumber(e.target.value)} placeholder="Ex: OC-2026-006" className={inputCls} />
          </div>
          <div>
            <label className="block text-xs font-medium text-foreground-700 mb-1">Status</label>
            <select value={status} onChange={(e) => setStatus(e.target.value)} className={selectCls}>
              {purchaseStatuses.map((s) => (
                <option key={s.status_key} value={s.status_key}>{s.label}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-foreground-700 mb-1">Moeda</label>
            <select value={currency} onChange={(e) => setCurrency(e.target.value)} className={selectCls}>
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
            <input type="date" value={orderDate} onChange={(e) => setOrderDate(e.target.value)} className={`${inputCls} cursor-pointer`} />
          </div>
          <div>
            <label className="block text-xs font-medium text-foreground-700 mb-1">Previsão de Entrega</label>
            <input type="date" value={expectedDelivery} onChange={(e) => setExpectedDelivery(e.target.value)} className={`${inputCls} cursor-pointer`} />
          </div>
          <div>
            <label className="block text-xs font-medium text-foreground-700 mb-1">Condições de Pagamento</label>
            <select value={paymentTerms} onChange={(e) => setPaymentTerms(e.target.value)} className={selectCls}>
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
            <label className="block text-xs font-medium text-foreground-700 mb-1">Método de Envio</label>
            <select value={shippingMethod} onChange={(e) => setShippingMethod(e.target.value)} className={selectCls}>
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
            <label className="block text-xs font-medium text-foreground-700 mb-1">Nº de Rastreio</label>
            <input value={trackingNumber} onChange={(e) => setTrackingNumber(e.target.value)} placeholder="Ex: MSCU1234567" className={inputCls} />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-foreground-700 mb-1">Observações</label>
            <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} maxLength={500} placeholder="Detalhes da negociação, condições especiais..." className={`${inputCls} resize-none`} />
            <p className="text-[10px] text-foreground-400 mt-1">{notes.length}/500</p>
          </div>
        </div>
      </div>

      {/* Itens */}
      <div>
        <div className="flex items-center justify-between mb-3">
          <h4 className="font-heading font-semibold text-foreground-900 text-sm">Itens da Ordem</h4>
          <button
            onClick={addItem}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-primary-600 hover:bg-primary-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
          >
            <span className="w-3.5 h-3.5 flex items-center justify-center"><i className="ri-add-line"></i></span>
            Adicionar Item
          </button>
        </div>
        <div className="space-y-2">
          {items.map((item, idx) => (
            <div key={idx} className="p-3 bg-background-100 rounded-lg space-y-2">
              <div className="flex flex-col sm:flex-row items-start sm:items-center gap-2">
                <input
                  value={item.product_name}
                  onChange={(e) => updateItem(idx, 'product_name', e.target.value)}
                  placeholder="Nome do produto *"
                  className={`${inputCls} flex-1 w-full`}
                />
                <input
                  type="number"
                  value={item.quantity}
                  onChange={(e) => updateItem(idx, 'quantity', Number(e.target.value))}
                  min="1"
                  title="Quantidade"
                  className={`${inputCls} w-full sm:w-20`}
                />
                <input
                  type="number"
                  value={item.unit_price}
                  onChange={(e) => updateItem(idx, 'unit_price', Number(e.target.value))}
                  min="0"
                  step="0.01"
                  title="Preço unitário"
                  className={`${inputCls} w-full sm:w-28`}
                />
                <input
                  type="number"
                  value={item.received_quantity}
                  onChange={(e) => updateItem(idx, 'received_quantity', Number(e.target.value))}
                  min="0"
                  title="Quantidade recebida"
                  className={`${inputCls} w-full sm:w-20`}
                />
                <span className="text-xs font-semibold text-foreground-700 whitespace-nowrap">
                  {formatCurrency(item.quantity * item.unit_price, currency)}
                </span>
                <button
                  onClick={() => removeItem(idx)}
                  className="w-8 h-8 flex items-center justify-center rounded-md hover:bg-background-200 text-foreground-400 hover:text-red-500 transition-colors cursor-pointer flex-shrink-0"
                  title="Remover item"
                >
                  <i className="ri-delete-bin-line"></i>
                </button>
              </div>
              <select
                value={item.product_id ?? ''}
                onChange={(e) => {
                  const pid = e.target.value ? Number(e.target.value) : null;
                  const selected = products.find((p) => p.id === pid);
                  if (selected && !item.product_name.trim()) {
                    updateItem(idx, 'product_name', selected.name);
                  }
                  updateItem(idx, 'product_id', pid);
                }}
                className={`${selectCls} text-xs py-2`}
              >
                <option value="">— Vincular a um produto do catálogo (opcional) —</option>
                {products.map((p) => (
                  <option key={p.id} value={p.id}>{p.name} (estoque: {p.stock})</option>
                ))}
              </select>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  value={item.notes}
                  onChange={(e) => updateItem(idx, 'notes', e.target.value)}
                  placeholder="Observações do item (opcional)"
                  className={`${inputCls} text-xs py-2 flex-1`}
                />
                <div className="flex items-center gap-1.5 text-[10px] text-foreground-400 whitespace-nowrap">
                  <span className="w-3.5 h-3.5 flex items-center justify-center"><i className="ri-stack-line"></i></span>
                  Recebido
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Custos */}
      <div>
        <div className="flex items-center justify-between mb-3">
          <h4 className="font-heading font-semibold text-foreground-900 text-sm">
            Custos e Total
          </h4>
          {isImport && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-accent-100 text-accent-800 whitespace-nowrap">
              <span className="w-3 h-3 flex items-center justify-center"><i className="ri-ship-2-line text-[9px]"></i></span>
              Importação ({supplier?.country})
            </span>
          )}
        </div>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label className="block text-xs font-medium text-foreground-700 mb-1">Frete</label>
            <input type="number" value={shippingCost} onChange={(e) => setShippingCost(Number(e.target.value) || 0)} min="0" step="0.01" className={inputCls} />
          </div>
          <div>
            <label className="block text-xs font-medium text-foreground-700 mb-1">Seguro</label>
            <input type="number" value={insuranceCost} onChange={(e) => setInsuranceCost(Number(e.target.value) || 0)} min="0" step="0.01" className={inputCls} />
          </div>
          <div>
            <label className="block text-xs font-medium text-foreground-700 mb-1">Desp. Aduaneiro</label>
            <input type="number" value={customsCost} onChange={(e) => setCustomsCost(Number(e.target.value) || 0)} min="0" step="0.01" className={inputCls} />
          </div>
          <div>
            <label className="block text-xs font-medium text-foreground-700 mb-1">Outros Custos</label>
            <input type="number" value={otherCosts} onChange={(e) => setOtherCosts(Number(e.target.value) || 0)} min="0" step="0.01" className={inputCls} />
          </div>
        </div>

        {/* Impostos da ordem (importação) / nota (nacional) */}
        <div className="mt-4 rounded-lg border border-background-200/70 bg-background-100/60 p-3">
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground-800">
              <span className="w-4 h-4 flex items-center justify-center"><i className="ri-percent-line"></i></span>
              {isImport ? 'Impostos de Importação' : 'Impostos da Nota / Compra'}
            </div>
            <button
              type="button"
              onClick={applyDefaultTaxes}
              className="inline-flex items-center gap-1 text-xs font-medium text-primary-600 hover:text-primary-700 cursor-pointer whitespace-nowrap"
            >
              <span className="w-3.5 h-3.5 flex items-center justify-center"><i className="ri-magic-line"></i></span>
              Aplicar padrão
            </button>
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-medium text-foreground-700 mb-1">II (R$)</label>
              <input type="number" value={iiAmount} onChange={(e) => setIiAmount(Number(e.target.value) || 0)} min="0" step="0.01" className={inputCls} />
            </div>
            <div>
              <label className="block text-xs font-medium text-foreground-700 mb-1">IPI (R$)</label>
              <input type="number" value={ipiAmount} onChange={(e) => setIpiAmount(Number(e.target.value) || 0)} min="0" step="0.01" className={inputCls} />
            </div>
            <div>
              <label className="block text-xs font-medium text-foreground-700 mb-1">ICMS (R$)</label>
              <input type="number" value={icmsAmount} onChange={(e) => setIcmsAmount(Number(e.target.value) || 0)} min="0" step="0.01" className={inputCls} />
            </div>
            <div>
              <label className="block text-xs font-medium text-foreground-700 mb-1">AFRMM (R$)</label>
              <input type="number" value={afrmmAmount} onChange={(e) => setAfrmmAmount(Number(e.target.value) || 0)} min="0" step="0.01" className={inputCls} />
            </div>
          </div>
          <p className="text-[10px] text-foreground-400 mt-2">
            Padrão atual: II {defaultTaxes.ii}% · IPI {defaultTaxes.ipi}% · ICMS {defaultTaxes.icms}% · AFRMM {defaultTaxes.afrmm}%.
            Ajuste os padrões em Configurações do sistema.
          </p>
        </div>

        <div className="mt-4 pt-3 border-t border-background-200/70 flex justify-end">
          <div className="text-right space-y-1">
            <div className="flex justify-between gap-8 text-xs">
              <span className="text-foreground-500">Subtotal</span>
              <span className="text-foreground-700 font-medium">{formatCurrency(subtotal, currency)}</span>
            </div>
            {(shippingCost > 0 || insuranceCost > 0 || customsCost > 0 || otherCosts > 0) && (
              <div className="flex justify-between gap-8 text-xs">
                <span className="text-foreground-500">Custos (frete + seguro + aduana + outros)</span>
                <span className="text-foreground-700 font-medium">{formatCurrency(shippingCost + insuranceCost + customsCost + otherCosts, currency)}</span>
              </div>
            )}
            {taxesTotal > 0 && (
              <div className="flex justify-between gap-8 text-xs">
                <span className="text-foreground-500">Impostos (II + IPI + ICMS + AFRMM)</span>
                <span className="text-foreground-700 font-medium">{formatCurrency(taxesTotal, currency)}</span>
              </div>
            )}
            <div className="flex justify-between gap-8 text-sm font-semibold pt-1.5 border-t border-background-200/70">
              <span className="text-foreground-800">Total</span>
              <span className="text-foreground-900">{formatCurrency(total, currency)}</span>
            </div>
          </div>
        </div>
      </div>

      {errorMsg && (
        <div className="px-3 py-2.5 rounded-lg text-xs font-medium bg-red-50 text-red-700 border border-red-200 flex items-center gap-2">
          <span className="w-4 h-4 flex items-center justify-center flex-shrink-0"><i className="ri-error-warning-line"></i></span>
          {errorMsg}
        </div>
      )}

      <div className="flex items-center justify-end">
        <button
          onClick={handleSave}
          disabled={busy}
          className="inline-flex items-center gap-2 px-6 py-2.5 bg-primary-500 text-background-50 text-sm font-semibold rounded-lg hover:bg-primary-600 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
        >
          <span className="w-4 h-4 flex items-center justify-center"><i className="ri-check-line"></i></span>
          {busy ? 'Salvando...' : submitLabel}
        </button>
      </div>
    </div>
  );
}