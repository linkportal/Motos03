import { useEffect, useMemo, useState } from 'react';
import AdminLayout from '@/components/feature/AdminLayout';
import Grid, { type GridColumn } from '@/components/feature/Grid';
import ConfirmDialog from '@/components/base/ConfirmDialog';
import { usePurchasing, type SupplierLink } from '@/hooks/usePurchasing';
import { useSuppliers, type Supplier } from '@/hooks/useSuppliers';
import { useBrand } from '@/hooks/useBrand';
import { apiNeon } from '@/lib/apiNeon';
import { useMissingSupplierProducts } from '@/hooks/useMissingSupplierProducts';
import { useProductSiteSync } from '@/hooks/useProductSiteSync';
import MissingSupplierPanel from './components/MissingSupplierPanel';
import { suggestedSalePrice } from '@/utils/landedCost';

interface ProductOption {
  id: number;
  name: string;
  price: number;
  stock: number;
  cost_price: number | null;
}

interface LinkRow extends SupplierLink {
  product?: ProductOption | null;
}

const emptyLink = {
  id: 0,
  product_id: 0,
  supplier_id: 0,
  cost_price: 0,
  markup_percentage: 0,
  currency: 'BRL',
  supplier_sku: '',
  supplier_url: '',
  min_order_quantity: 0,
  lead_time_days: 0,
  is_primary: false,
  notes: '',
  exchange_rate: 1,
  freight_cost: 0,
  insurance_cost: 0,
  other_import_costs: 0,
  import_quantity: 1,
  ii_percentage: 0,
  ipi_percentage: 0,
  icms_percentage: 0,
  afrmm_percentage: 0,
};

function fmt(value: number | null, currency: string): string {
  const n = Number(value || 0);
  return currency === 'BRL'
    ? n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
    : n.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
}

export default function SupplierComparator() {
  const { links, loadingLinks, linksError, loadLinks, saveSupplierLink, deleteSupplierLink } = usePurchasing();
  const { suppliers } = useSuppliers();
  const { brand } = useBrand();
  const siteSync = useProductSiteSync();
  const {
    products: missingProducts,
    loading: missingLoading,
    error: missingError,
    reload: reloadMissing,
  } = useMissingSupplierProducts();
  const [products, setProducts] = useState<ProductOption[]>([]);
  const [statusMsg, setStatusMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [saving, setSaving] = useState(false);

  // Modal form
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState({ ...emptyLink });
  const [editingLink, setEditingLink] = useState<SupplierLink | null>(null);
  const [applyPrice, setApplyPrice] = useState(true);
  const [deleteTarget, setDeleteTarget] = useState<SupplierLink | null>(null);

  useEffect(() => {
    loadLinks();
  }, [loadLinks]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { data, error } = await apiNeon
          .from('product_items')
          .select('id, name, price, stock, cost_price')
          .eq('status', 'active')
          .eq('store_code', brand)
          .order('name');
        if (!error && data && !cancelled) setProducts(data as ProductOption[]);
      } catch {
        // falha ao carregar produtos
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [brand]);

  const productMap = useMemo(() => {
    const m = new Map<number, ProductOption>();
    for (const p of products) m.set(p.id, p);
    return m;
  }, [products]);

  const rows: LinkRow[] = useMemo(
    () => links.map((l) => ({ ...l, product: productMap.get(l.product_id) || null })),
    [links, productMap]
  );

  const selectedRealCost = Number(productMap.get(form.product_id)?.cost_price) || 0;
  const formRate = form.currency === 'BRL' ? 1 : Number(form.exchange_rate) || 1;
  const formSalePrice =
    (Number(form.cost_price) || 0) * formRate * (1 + (Number(form.markup_percentage) || 0) / 100);

  const openNew = () => {
    setEditingLink(null);
    setForm({ ...emptyLink });
    setModalOpen(true);
  };

  const openLinkForProduct = (productId: number) => {
    setEditingLink(null);
    setForm({ ...emptyLink, product_id: productId });
    setModalOpen(true);
  };

  const openEdit = (l: SupplierLink) => {
    setEditingLink(l);
    setForm({
      id: l.id,
      product_id: l.product_id,
      supplier_id: l.supplier_id,
      cost_price: l.cost_price,
      markup_percentage: l.markup_percentage,
      currency: l.currency,
      supplier_sku: l.supplier_sku || '',
      supplier_url: l.supplier_url || '',
      min_order_quantity: l.min_order_quantity || 0,
      lead_time_days: l.lead_time_days || 0,
      is_primary: l.is_primary,
      notes: l.notes || '',
      exchange_rate: l.exchange_rate ?? 1,
      freight_cost: l.freight_cost || 0,
      insurance_cost: l.insurance_cost || 0,
      other_import_costs: l.other_import_costs || 0,
      import_quantity: l.import_quantity || 1,
      ii_percentage: l.ii_percentage || 0,
      ipi_percentage: l.ipi_percentage || 0,
      icms_percentage: l.icms_percentage || 0,
      afrmm_percentage: l.afrmm_percentage || 0,
    });
    setModalOpen(true);
  };

  const handleSave = async () => {
    if (!form.product_id || !form.supplier_id) {
      setStatusMsg({ type: 'error', text: 'Selecione produto e fornecedor.' });
      return;
    }
    setSaving(true);
    setStatusMsg(null);
    try {
      const res = await saveSupplierLink({
        id: form.id || undefined,
        product_id: form.product_id,
        supplier_id: form.supplier_id,
        cost_price: form.cost_price,
        markup_percentage: form.markup_percentage,
        currency: form.currency,
        supplier_sku: form.supplier_sku || undefined,
        supplier_url: form.supplier_url || undefined,
        min_order_quantity: form.min_order_quantity || undefined,
        lead_time_days: form.lead_time_days || undefined,
        is_primary: form.is_primary,
        notes: form.notes || undefined,
        exchange_rate: form.exchange_rate,
        freight_cost: form.freight_cost,
        insurance_cost: form.insurance_cost,
        other_import_costs: form.other_import_costs,
        import_quantity: form.import_quantity,
        ii_percentage: form.ii_percentage,
        ipi_percentage: form.ipi_percentage,
        icms_percentage: form.icms_percentage,
        afrmm_percentage: form.afrmm_percentage,
        landed_cost: 0,
        apply_price: applyPrice,
      });
      if (!res.ok) throw new Error(res.error || 'Erro ao salvar');
      setModalOpen(false);
      const baseMsg = editingLink ? 'Ligação atualizada!' : 'Ligação criada!';
      if (applyPrice && form.product_id) {
        const sync = await siteSync.syncToSite(form.product_id, res.price ?? null);
        setStatusMsg({ type: 'success', text: `${baseMsg} ${sync.message}` });
      } else {
        setStatusMsg({ type: 'success', text: baseMsg });
      }
      await loadLinks();
      await reloadMissing();
    } catch (e) {
      setStatusMsg({ type: 'error', text: e instanceof Error ? e.message : 'Erro ao salvar' });
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setSaving(true);
    try {
      const res = await deleteSupplierLink(deleteTarget.id);
      if (!res.ok) throw new Error(res.error || 'Erro ao excluir');
      setStatusMsg({ type: 'success', text: 'Ligação removida.' });
      setDeleteTarget(null);
      await loadLinks();
      await reloadMissing();
    } catch (e) {
      setStatusMsg({ type: 'error', text: e instanceof Error ? e.message : 'Erro ao excluir' });
    } finally {
      setSaving(false);
    }
  };

  const columns: GridColumn<LinkRow>[] = [
    {
      key: 'product',
      label: 'Produto',
      width: 220,
      sortable: true,
      sortValue: (r) => r.product?.name || '',
      render: (r) => <span className="text-foreground-800 whitespace-nowrap">{r.product?.name || `#${r.product_id}`}</span>,
    },
    {
      key: 'supplier',
      label: 'Fornecedor',
      width: 200,
      sortable: true,
      sortValue: (r) => r.supplier?.name || '',
      render: (r) => (
        <>
          <p className="text-foreground-700 whitespace-nowrap">{r.supplier?.name || `#${r.supplier_id}`}</p>
          <p className="text-[10px] text-foreground-400">{r.supplier?.country} · {r.supplier?.platform}</p>
        </>
      ),
    },
    {
      key: 'cost_price',
      label: 'Custo Fornecedor',
      width: 130,
      align: 'right',
      sortable: true,
      sortValue: (r) => r.cost_price,
      render: (r) => <span className="text-foreground-700 whitespace-nowrap">{fmt(r.cost_price, r.currency)}</span>,
    },
    {
      key: 'real_cost',
      label: 'Custo Real',
      width: 120,
      align: 'right',
      sortable: true,
      sortValue: (r) => Number(r.product?.cost_price) || 0,
      render: (r) => {
        const c = Number(r.product?.cost_price) || 0;
        return (
          <div className="text-right">
            <p className="font-medium text-foreground-800 whitespace-nowrap">
              {c > 0 ? c.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) : '—'}
            </p>
            <p className="text-[10px] text-foreground-400 whitespace-nowrap">custo médio</p>
          </div>
        );
      },
    },
    {
      key: 'markup_percentage',
      label: 'Markup',
      width: 90,
      align: 'right',
      sortable: true,
      sortValue: (r) => r.markup_percentage,
      render: (r) => <span className="text-foreground-700 whitespace-nowrap">{r.markup_percentage}%</span>,
    },
    {
      key: 'suggested',
      label: 'Preço Sugerido',
      width: 140,
      align: 'right',
      sortable: true,
      sortValue: (r) => suggestedSalePrice(Number(r.product?.cost_price) || 0, r.markup_percentage),
      render: (r) => (
        <span className="font-semibold text-primary-700 whitespace-nowrap">
          {suggestedSalePrice(Number(r.product?.cost_price) || 0, r.markup_percentage).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}
        </span>
      ),
    },
    {
      key: 'lead_time_days',
      label: 'Prazo',
      width: 90,
      align: 'right',
      sortable: true,
      sortValue: (r) => r.lead_time_days || 0,
      render: (r) => <span className="text-foreground-600 whitespace-nowrap">{r.lead_time_days ? `${r.lead_time_days} dias` : '—'}</span>,
    },
    {
      key: 'is_primary',
      label: 'Principal',
      width: 90,
      align: 'center',
      sortable: true,
      render: (r) => (
        r.is_primary ? (
          <span className="inline-flex w-5 h-5 items-center justify-center text-primary-600"><i className="ri-check-line"></i></span>
        ) : (
          <span className="inline-flex w-5 h-5 items-center justify-center text-foreground-300"><i className="ri-circle-line text-xs"></i></span>
        )
      ),
    },
    {
      key: 'actions',
      label: '',
      width: 90,
      align: 'right',
      render: (r) => (
        <div className="flex items-center justify-end gap-1">
          <button onClick={() => openEdit(r)} className="w-7 h-7 flex items-center justify-center rounded-md hover:bg-background-100 text-foreground-500 cursor-pointer" title="Editar">
            <i className="ri-pencil-line text-sm"></i>
          </button>
          <button onClick={() => setDeleteTarget(r)} className="w-7 h-7 flex items-center justify-center rounded-md hover:bg-red-50 text-red-500 cursor-pointer" title="Excluir">
            <i className="ri-delete-bin-line text-sm"></i>
          </button>
        </div>
      ),
    },
  ];

  const inputCls = 'w-full px-3 py-2.5 text-sm bg-background-50 border border-background-200/70 rounded-lg focus:outline-none focus:border-primary-400 text-foreground-900';

  return (
    <AdminLayout>
      <div className="px-4 md:px-6 py-6 md:py-8 max-w-7xl">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-4">
          <div>
            <h1 className="font-heading font-bold text-2xl md:text-3xl text-foreground-900 mb-1">Comparador de Fornecedores</h1>
            <p className="text-sm text-foreground-500">Compare custo, prazo e mínimos de cada fornecedor por produto</p>
          </div>
          <button
            onClick={openNew}
            className="inline-flex items-center gap-2 px-4 py-2.5 bg-primary-500 text-background-50 text-sm font-semibold rounded-lg hover:bg-primary-600 transition-colors whitespace-nowrap cursor-pointer"
          >
            <span className="w-4 h-4 flex items-center justify-center"><i className="ri-add-line"></i></span>
            Nova Ligação
          </button>
        </div>


        {statusMsg && (
          <div className={`mb-4 px-4 py-3 rounded-lg text-sm font-medium flex items-center gap-2 ${
            statusMsg.type === 'success' ? 'bg-green-50 text-green-700 border border-green-200' : 'bg-red-50 text-red-700 border border-red-200'
          }`}>
            <span className="w-4 h-4 flex items-center justify-center"><i className={statusMsg.type === 'success' ? 'ri-checkbox-circle-line' : 'ri-error-warning-line'}></i></span>
            {statusMsg.text}
            <button onClick={() => setStatusMsg(null)} className="ml-auto w-5 h-5 flex items-center justify-center cursor-pointer"><i className="ri-close-line"></i></button>
          </div>
        )}

        {linksError && (
          <div className="mb-4 px-4 py-3 rounded-lg text-sm font-medium bg-red-50 text-red-700 border border-red-200 flex items-center gap-2">
            <span className="w-4 h-4 flex items-center justify-center"><i className="ri-error-warning-line"></i></span>
            {linksError}
            <button onClick={loadLinks} className="ml-auto px-3 py-1 bg-red-600 text-white text-xs rounded-md cursor-pointer whitespace-nowrap">Tentar Novamente</button>
          </div>
        )}

        <MissingSupplierPanel
          products={missingProducts}
          loading={missingLoading}
          error={missingError}
          onLink={openLinkForProduct}
          onReload={reloadMissing}
        />

        <Grid
          columns={columns}
          rows={rows}
          rowKey={(r) => r.id}
          density="compact"
          loading={loadingLinks}
          searchable
          searchPlaceholder="Buscar produto ou fornecedor..."
          searchKeys={(r) => [r.product?.name || '', r.supplier?.name || '', r.supplier_sku || '']}
          initialSort={{ key: 'product', direction: 'asc' }}
          emptyMessage="Nenhuma ligação cadastrada"
          emptyHint="Crie uma ligação para comparar fornecedores."
        />
      </div>

      {/* Form Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 p-4 overflow-y-auto" onClick={() => setModalOpen(false)}>
          <div className="bg-background-50 rounded-xl w-full max-w-xl my-8 shadow-lg border border-background-200/70" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between px-6 py-4 border-b border-background-200/70">
              <h3 className="font-heading font-semibold text-foreground-900 text-base">
                {editingLink ? 'Editar Ligação' : 'Nova Ligação Produto ↔ Fornecedor'}
              </h3>
              <button onClick={() => setModalOpen(false)} className="w-8 h-8 flex items-center justify-center rounded-md hover:bg-background-100 text-foreground-500 cursor-pointer">
                <i className="ri-close-line text-lg"></i>
              </button>
            </div>
            <div className="px-6 py-5 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-foreground-700 mb-1.5">Produto *</label>
                <select
                  value={form.product_id || ''}
                  onChange={(e) => setForm((p) => ({ ...p, product_id: Number(e.target.value) || 0 }))}
                  className={`${inputCls} cursor-pointer`}
                >
                  <option value="">Selecionar produto...</option>
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>{p.name} (estoque: {p.stock})</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-foreground-700 mb-1.5">Fornecedor *</label>
                <select
                  value={form.supplier_id || ''}
                  onChange={(e) => setForm((p) => ({ ...p, supplier_id: Number(e.target.value) || 0 }))}
                  className={`${inputCls} cursor-pointer`}
                >
                  <option value="">Selecionar fornecedor...</option>
                  {suppliers.map((s: Supplier) => (
                    <option key={s.id} value={s.id}>{s.name} ({s.country} · {s.platform})</option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-foreground-700 mb-1.5">Custo (preço de compra) *</label>
                  <input type="number" min="0" step="0.01" value={form.cost_price} onChange={(e) => setForm((p) => ({ ...p, cost_price: Number(e.target.value) || 0 }))} className={inputCls} />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-foreground-700 mb-1.5">Markup (%)</label>
                  <input type="number" min="0" step="0.01" value={form.markup_percentage} onChange={(e) => setForm((p) => ({ ...p, markup_percentage: Number(e.target.value) || 0 }))} className={inputCls} />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-foreground-700 mb-1.5">Moeda</label>
                  <select value={form.currency} onChange={(e) => setForm((p) => ({ ...p, currency: e.target.value }))} className={`${inputCls} cursor-pointer`}>
                    <option value="BRL">BRL</option>
                    <option value="USD">USD</option>
                    <option value="CNY">CNY</option>
                    <option value="EUR">EUR</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-foreground-700 mb-1.5">Prazo (dias)</label>
                  <input type="number" min="0" value={form.lead_time_days} onChange={(e) => setForm((p) => ({ ...p, lead_time_days: Number(e.target.value) || 0 }))} className={inputCls} />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-foreground-700 mb-1.5">Qtd. mínima</label>
                  <input type="number" min="0" value={form.min_order_quantity} onChange={(e) => setForm((p) => ({ ...p, min_order_quantity: Number(e.target.value) || 0 }))} className={inputCls} />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-foreground-700 mb-1.5">SKU do fornecedor</label>
                  <input type="text" value={form.supplier_sku} onChange={(e) => setForm((p) => ({ ...p, supplier_sku: e.target.value }))} placeholder="Ex: ME-2710" className={inputCls} />
                </div>
                <div className="col-span-2">
                  <label className="block text-xs font-semibold text-foreground-700 mb-1.5">URL do produto</label>
                  <input type="text" value={form.supplier_url} onChange={(e) => setForm((p) => ({ ...p, supplier_url: e.target.value }))} placeholder="https://..." className={inputCls} />
                </div>
                <div className="col-span-2">
                  <label className="flex items-center gap-2 text-sm text-foreground-700 cursor-pointer">
                    <input type="checkbox" checked={form.is_primary} onChange={(e) => setForm((p) => ({ ...p, is_primary: e.target.checked }))} className="accent-primary-500 w-4 h-4" />
                    Fornecedor principal deste produto
                  </label>
                </div>
                <div className="col-span-2">
                  <label className="block text-xs font-semibold text-foreground-700 mb-1.5">Observações</label>
                  <textarea value={form.notes} onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))} rows={2} maxLength={300} placeholder="Notas sobre a negociação..." className={`${inputCls} resize-none`} />
                </div>
              </div>

              <div className="px-3 py-3 rounded-lg bg-accent-100/60 border border-accent-200/70 space-y-2">
                <label className="flex items-start gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={applyPrice}
                    onChange={(e) => setApplyPrice(e.target.checked)}
                    className="mt-0.5 accent-primary-500 w-4 h-4 cursor-pointer flex-shrink-0"
                  />
                  <span className="text-xs text-foreground-700 leading-relaxed">
                    Aplicar o preço de venda no produto (custo do fornecedor + markup) e sincronizar com o site ao salvar.
                  </span>
                </label>
                {formSalePrice > 0 && (
                  <div className="flex items-center justify-between pt-2 border-t border-accent-200/70">
                    <span className="text-xs text-foreground-600">Preço de venda a aplicar</span>
                    <span className="font-bold text-accent-700 whitespace-nowrap">
                      {formSalePrice.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}
                    </span>
                  </div>
                )}
              </div>

              {selectedRealCost > 0 && (
                <div className="px-3 py-3 rounded-lg bg-primary-100/70 border border-primary-200/70 space-y-2 text-sm">
                  <div className="flex items-center justify-between">
                    <span className="text-foreground-600">Custo real (média das entradas)</span>
                    <span className="font-medium text-foreground-800">{selectedRealCost.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-foreground-600">Markup ({form.markup_percentage}%)</span>
                    <span className="text-foreground-500">+ {(suggestedSalePrice(selectedRealCost, form.markup_percentage) - selectedRealCost).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}</span>
                  </div>
                  <div className="flex items-center justify-between pt-2 border-t border-primary-200/70">
                    <span className="font-semibold text-foreground-800">Preço de venda sugerido</span>
                    <span className="font-bold text-primary-700 text-base whitespace-nowrap">{suggestedSalePrice(selectedRealCost, form.markup_percentage).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}</span>
                  </div>
                  <p className="text-[10px] text-foreground-400">O custo real vem das Ordens de Compra / Importação recebidas (custo médio).</p>
                </div>
              )}
            </div>
            <div className="px-6 py-4 border-t border-background-200/70 flex items-center justify-end gap-3">
              <button onClick={() => setModalOpen(false)} className="px-4 py-2.5 text-sm font-medium text-foreground-600 border border-background-200/70 rounded-lg hover:bg-background-100 transition-colors cursor-pointer whitespace-nowrap">
                Cancelar
              </button>
              <button onClick={handleSave} disabled={saving} className="px-5 py-2.5 text-sm font-semibold bg-primary-500 text-background-50 rounded-lg hover:bg-primary-600 transition-colors disabled:opacity-50 cursor-pointer whitespace-nowrap">
                {saving ? 'Salvando...' : editingLink ? 'Atualizar' : 'Criar Ligação'}
              </button>
            </div>
          </div>
        </div>
      )}

      {deleteTarget && (
        <ConfirmDialog
          title="Excluir ligação"
          message={`Remover a ligação do produto "${deleteTarget.product?.name || '#' + deleteTarget.product_id}" com "${deleteTarget.supplier?.name || '#' + deleteTarget.supplier_id}"? Essa ação não pode ser desfeita.`}
          confirmLabel="Excluir"
          busy={saving}
          onConfirm={handleDelete}
          onClose={() => setDeleteTarget(null)}
        />
      )}
    </AdminLayout>
  );
}