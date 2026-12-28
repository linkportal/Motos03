import { useState, useEffect, useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import AdminLayout from '@/components/feature/AdminLayout';
import SectionShell, { type SectionView } from '@/components/feature/SectionShell';
import ImportCsvModal, { type ImportSummary } from '@/components/feature/ImportCsvModal';
import { exportCsv, getCell, csvNumber, parseItemsCell } from '@/utils/csv';
import { apiNeon } from '@/lib/apiNeon';
import { FallbackTransport } from '@/lib/db/transport/FallbackTransport';
import OrderFormModal, { type OrderFormOrder } from './components/OrderFormModal';
import ConfirmDialog from '@/components/base/ConfirmDialog';
import { useRecovery } from '@/hooks/useRecovery';
import AbandonedCartsTab from './components/AbandonedCartsTab';
import CustomersTab from './components/CustomersTab';
import OrdersListSection, {
  type OrderHeader,
  type OrderItem,
  STATUS_LABELS,
  calcTotal,
  formatDate,
  normalizeOrderStatus,
} from './components/OrdersListSection';
import { platformLabel } from '@/components/feature/PlatformBadge';
import { useChannelScope } from '@/hooks/useChannelScope';
import ChannelScopeBar from '@/components/feature/ChannelScopeBar';
import SalesGoalStrip from './components/SalesGoalStrip';
import BlingOrderPushModal from './components/BlingOrderPushModal';
import { useBrand } from '@/hooks/useBrand';

const ORDER_IMPORT_COLUMNS = [
  { key: 'cliente', label: 'cliente', example: 'João da Silva' },
  { key: 'email', label: 'email', example: 'joao@email.com' },
  { key: 'telefone', label: 'telefone', example: '+55 11 99999-9999' },
  { key: 'cidade', label: 'cidade', example: 'São Paulo' },
  { key: 'estado', label: 'estado', example: 'SP' },
  { key: 'cep', label: 'cep', example: '01310-100' },
  { key: 'endereco', label: 'endereco', example: 'Av. Paulista, 1000' },
  { key: 'pais', label: 'pais', example: 'Brasil' },
  { key: 'status', label: 'status', example: 'pago' },
  { key: 'moeda', label: 'moeda', example: 'BRL' },
  { key: 'subtotal', label: 'subtotal', example: '14500' },
  { key: 'frete', label: 'frete', example: '180' },
  { key: 'impostos', label: 'impostos', example: '0' },
  { key: 'desconto', label: 'desconto', example: '0' },
  { key: 'pagamento', label: 'pagamento', example: 'stripe' },
  { key: 'observacoes', label: 'observacoes', example: 'Cliente solicitou nota fiscal' },
  { key: 'itens', label: 'itens', example: 'Volt R1|1|14500' },
];

export default function AdminOrders() {
  const [orders, setOrders] = useState<OrderHeader[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [orderItems, setOrderItems] = useState<Record<number, OrderItem[]>>({});
  const [itemsLoading, setItemsLoading] = useState<Record<number, boolean>>({});
  const [statusMsg, setStatusMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [updatingStatus, setUpdatingStatus] = useState<number | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [orderFormOpen, setOrderFormOpen] = useState(false);
  const [editingOrder, setEditingOrder] = useState<OrderFormOrder | null>(null);
  const [deletingOrder, setDeletingOrder] = useState<OrderHeader | null>(null);
  const [blingPushOpen, setBlingPushOpen] = useState(false);
  const [searchParams, setSearchParams] = useSearchParams();
  const tabParam = searchParams.get('tab');
  const tab: 'orders' | 'carts' | 'customers' =
    tabParam === 'carts' ? 'carts' : tabParam === 'customers' ? 'customers' : 'orders';
  const view: SectionView = searchParams.get('view') === 'grid' ? 'grid' : 'dashboard';
  const setView = (v: SectionView) => {
    const next = new URLSearchParams(searchParams);
    if (v === 'grid') next.set('view', 'grid');
    else next.delete('view');
    setSearchParams(next);
  };
  /** Abre a grelha sem perder o filtro de canal que veio na URL. */
  const openGrid = () => {
    const next = new URLSearchParams(searchParams);
    next.set('view', 'grid');
    setSearchParams(next);
  };
  // Quando a página é aberta pelo painel do canal, já vem filtrada por ele.
  const scope = useChannelScope();
  const recovery = useRecovery();
  const { config: brandConfig } = useBrand();

  const fetchOrders = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      let data: OrderHeader[] | null = null;
      try {
        // Caminho confiável: FallbackTransport OOP com headers corretos
        const transport = new FallbackTransport();
        const rows = await transport.selectAll('order_headers', { order: 'created_at', ascending: false });
        data = rows as OrderHeader[];
      } catch {
        // Leitura direta pela API Neon
        const { data: sdkData, error: err } = await apiNeon
          .from('order_headers')
          .select('*')
          .order('created_at', { ascending: false });
        if (!err) {
          data = sdkData || [];
        }
      }

      setOrders(data || []);
    } catch (e) {
      const raw = e as { message?: unknown; details?: unknown; hint?: unknown };
      const msg =
        (typeof raw?.message === 'string' && raw.message) ||
        (typeof raw?.details === 'string' && raw.details) ||
        (typeof raw?.hint === 'string' && raw.hint) ||
        '';
      setError(msg || 'Erro ao carregar pedidos');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchOrders();
  }, [fetchOrders]);

  const fetchOrderItems = useCallback(async (orderId: number) => {
    if (orderItems[orderId]) return;
    setItemsLoading((prev) => ({ ...prev, [orderId]: true }));
    try {
      const { data, error: err } = await apiNeon
        .from('order_items')
        .select('*')
        .eq('order_id', orderId);

      if (err) throw err;
      setOrderItems((prev) => ({ ...prev, [orderId]: data || [] }));
    } catch (e) {
      console.error('Error fetching order items:', e);
    } finally {
      setItemsLoading((prev) => ({ ...prev, [orderId]: false }));
    }
  }, [orderItems]);

  const handleSelect = (orderId: number) => {
    if (selectedId === orderId) {
      setSelectedId(null);
    } else {
      setSelectedId(orderId);
      fetchOrderItems(orderId);
    }
  };

  const handleStatusUpdate = async (orderId: number, newStatus: string) => {
    setUpdatingStatus(orderId);
    setStatusMsg(null);
    try {
      const { error: err } = await apiNeon
        .from('order_headers')
        .update({ status: newStatus })
        .eq('id', orderId);

      if (err) throw err;

      setOrders((prev) =>
        prev.map((o) => (o.id === orderId ? { ...o, status: newStatus } : o))
      );
      setStatusMsg({ type: 'success', text: 'Status atualizado com sucesso!' });

      // Mensagem automática de "pedido pago" (só dispara se o evento estiver ligado
      // em CRM → WhatsApp e se houver número do cliente).
      if (newStatus === 'paid') {
        const order = orders.find((o) => o.id === orderId);
        const phone = order?.recipient?.phone || '';
        if (phone) {
          const total = order ? calcTotal(order) : 0;
          apiNeon.functions
            .invoke('whatsapp', {
              body: {
                action: 'notify',
                event: 'order_paid',
                to: phone,
                name: order?.recipient?.name || 'cliente',
                storeCode: order?.store_code || undefined,
                context: {
                  ref: String(orderId),
                  valor: total.toLocaleString('pt-BR', {
                    style: 'currency',
                    currency: order?.currency || 'BRL',
                  }),
                  loja: brandConfig?.name || 'nossa loja',
                },
              },
            })
            .catch(() => undefined);
        }
      }
    } catch (e) {
      setStatusMsg({ type: 'error', text: e instanceof Error ? e.message : 'Erro ao atualizar status' });
    } finally {
      setUpdatingStatus(null);
    }
  };

  const handleExport = () => {
    exportCsv('pedidos.csv', orders.map((o) => ({
      id: o.id,
      cliente: o.recipient?.name || '',
      departamento: platformLabel(o.store_code),
      email: o.recipient?.email || '',
      telefone: o.recipient?.phone || '',
      cidade: o.recipient?.city || '',
      estado: o.recipient?.state || '',
      cep: o.recipient?.zip || '',
      endereco: o.recipient?.address || '',
      pais: o.recipient?.country || '',
      status: STATUS_LABELS[o.status] || o.status,
      moeda: o.currency,
      subtotal: o.subtotal_items ?? 0,
      frete: o.shipping_total ?? 0,
      impostos: o.tax_total ?? 0,
      desconto: o.discount_price ?? 0,
      total: calcTotal(o),
      pagamento: o.payment_provider,
      observacoes: o.customer_notes || '',
      itens: (orderItems[o.id] || []).map((i) => `${i.product_name}|${i.quantity}|${i.unit_price}`).join(';'),
    })));
  };

  const handleImport = async (rows: Record<string, string>[]): Promise<ImportSummary> => {
    let created = 0;
    let updated = 0;
    const errors: string[] = [];
    let index = 0;
    for (const r of rows) {
      index++;
      try {
        const recipient = {
          name: getCell(r, ['cliente', 'customer']),
          email: getCell(r, ['email']),
          phone: getCell(r, ['telefone', 'phone']),
          country: getCell(r, ['pais', 'country']) || 'Brasil',
          state: getCell(r, ['estado', 'state']),
          city: getCell(r, ['cidade', 'city']),
          zip: getCell(r, ['cep', 'zip']),
          address: getCell(r, ['endereco', 'address']),
        };
        const status = normalizeOrderStatus(getCell(r, ['status']));
        const currency = (getCell(r, ['moeda', 'currency']) || 'BRL').toUpperCase();
        const items = parseItemsCell(getCell(r, ['itens', 'items']));
        const rawId = getCell(r, ['id']);
        if (rawId && orders.some((o) => String(o.id) === rawId)) {
          await apiNeon.from('order_headers').update({ status }).eq('id', Number(rawId));
          updated++;
        } else {
          const { data, error: err } = await apiNeon
            .from('order_headers')
            .insert({
              customer_id: null,
              status,
              currency,
              subtotal_items: csvNumber(getCell(r, ['subtotal'])) ?? 0,
              shipping_total: csvNumber(getCell(r, ['frete', 'shipping'])) ?? 0,
              tax_total: csvNumber(getCell(r, ['impostos', 'tax'])) ?? 0,
              discount_price: csvNumber(getCell(r, ['desconto', 'discount'])) ?? 0,
              payment_provider: getCell(r, ['pagamento', 'payment_provider']) || 'manual',
              customer_notes: getCell(r, ['observacoes', 'notes']) || null,
              recipient,
            })
            .select('id')
            .single();
          if (err) throw err;
          if (!data) throw new Error('Falha ao criar pedido.');
          if (items.length > 0) {
            const { error: err2 } = await apiNeon.from('order_items').insert(
              items.map((it) => ({
                order_id: data.id,
                product_id: '',
                product_name: it.product_name,
                quantity: it.quantity,
                unit_price: it.unit_price,
                final_price: it.unit_price,
                subtotal: it.quantity * it.unit_price,
              }))
            );
            if (err2) throw err2;
          }
          created++;
        }
      } catch (e) {
        errors.push(`Linha ${index}: ${e instanceof Error ? e.message : 'erro'}`);
      }
    }
    await fetchOrders();
    return { created, updated, errors };
  };

  const handleDeleteOrder = async () => {
    if (!deletingOrder) return;
    setStatusMsg(null);
    try {
      const { error: itemsErr } = await apiNeon.from('order_items').delete().eq('order_id', deletingOrder.id);
      if (itemsErr) throw itemsErr;
      const { error: err } = await apiNeon.from('order_headers').delete().eq('id', deletingOrder.id);
      if (err) throw err;
      setOrders((prev) => prev.filter((o) => o.id !== deletingOrder.id));
      setOrderItems((prev) => {
        const next = { ...prev };
        delete next[deletingOrder.id];
        return next;
      });
      setStatusMsg({ type: 'success', text: `Pedido #${deletingOrder.id} excluído com sucesso!` });
      setDeletingOrder(null);
    } catch (e) {
      setStatusMsg({ type: 'error', text: e instanceof Error ? e.message : 'Erro ao excluir pedido' });
      setDeletingOrder(null);
    }
  };

  const scopedOrders = useMemo(() => {
    if (!scope.channelId) return orders;
    const allowed = new Set(scope.orderIds);
    return orders.filter((o) => allowed.has(Number(o.id)));
  }, [orders, scope.channelId, scope.orderIds]);

  /** Pedidos aprovados (pagamento confirmado) que podem ir para o Bling. */
  const approvedOrderIds = useMemo(
    () =>
      scopedOrders
        .filter((o) => ['paid', 'processing', 'shipped'].includes(o.status))
        .map((o) => Number(o.id)),
    [scopedOrders]
  );

  const orderStats = useMemo(() => {
    const total = orders.length;
    const pending = orders.filter((o) => o.status === 'pending_payment').length;
    const inProgress = orders.filter((o) => ['paid', 'processing', 'shipped'].includes(o.status)).length;
    const delivered = orders.filter((o) => o.status === 'delivered').length;
    const received = orders.filter((o) => ['paid', 'processing', 'shipped', 'delivered'].includes(o.status)).length;
    const revenue = orders
      .filter((o) => ['paid', 'processing', 'shipped', 'delivered'].includes(o.status))
      .reduce((s, o) => s + calcTotal(o), 0);
    const pendingList = orders.filter((o) => o.status === 'pending_payment');
    return { total, pending, inProgress, delivered, received, revenue, pendingList };
  }, [orders]);

  const orderInputCls = 'inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-foreground-600 border border-background-200/70 rounded-lg hover:bg-background-100 transition-colors cursor-pointer whitespace-nowrap';

  const ordersDashboard = (
    <div className="space-y-6">
      <SalesGoalStrip />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-background-50 border border-background-200/70 rounded-lg p-4 flex items-center gap-3">
          <span className="w-11 h-11 rounded-lg bg-primary-100 text-primary-700 flex items-center justify-center"><i className="ri-shopping-bag-line"></i></span>
          <span className="min-w-0">
            <span className="block text-xs text-foreground-500">Total de Pedidos</span>
            <span className="block font-heading font-bold text-lg text-foreground-900">{orderStats.total}</span>
            <span className="block text-[10px] text-foreground-400">{orderStats.received} confirmados</span>
          </span>
        </div>
        <div className="bg-background-50 border border-background-200/70 rounded-lg p-4 flex items-center gap-3">
          <span className="w-11 h-11 rounded-lg bg-accent-100 text-accent-700 flex items-center justify-center"><i className="ri-time-line"></i></span>
          <span className="min-w-0">
            <span className="block text-xs text-foreground-500">Pagamento Pendente</span>
            <span className="block font-heading font-bold text-lg text-foreground-900">{orderStats.pending}</span>
            <span className="block text-[10px] text-foreground-400">aguardando confirmação</span>
          </span>
        </div>
        <div className="bg-background-50 border border-background-200/70 rounded-lg p-4 flex items-center gap-3">
          <span className="w-11 h-11 rounded-lg bg-secondary-100 text-secondary-700 flex items-center justify-center"><i className="ri-truck-line"></i></span>
          <span className="min-w-0">
            <span className="block text-xs text-foreground-500">Em Andamento</span>
            <span className="block font-heading font-bold text-lg text-foreground-900">{orderStats.inProgress}</span>
            <span className="block text-[10px] text-foreground-400">{orderStats.delivered} entregues</span>
          </span>
        </div>
        <div className="bg-background-50 border border-background-200/70 rounded-lg p-4 flex items-center gap-3">
          <span className="w-11 h-11 rounded-lg bg-green-100 text-green-700 flex items-center justify-center"><i className="ri-money-dollar-circle-line"></i></span>
          <span className="min-w-0">
            <span className="block text-xs text-foreground-500">Receita Confirmada</span>
            <span className="block font-heading font-bold text-lg text-foreground-900 whitespace-nowrap">
              {orderStats.revenue.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}
            </span>
            <span className="block text-[10px] text-foreground-400">pedidos pagos</span>
          </span>
        </div>
      </div>

      <div className="bg-background-50 border border-background-200/70 rounded-lg p-5">
        <div className="flex items-center gap-2 mb-4">
          <span className="w-7 h-7 rounded-lg bg-accent-100 text-accent-700 flex items-center justify-center"><i className="ri-alarm-line text-sm"></i></span>
          <h2 className="font-heading font-semibold text-foreground-900 text-sm">Lembretes de pedidos</h2>
        </div>
        {orderStats.pendingList.length === 0 ? (
          <p className="text-sm text-foreground-500 py-6 text-center">Nada pendente — nenhum pagamento aguardando confirmação.</p>
        ) : (
          <div className="space-y-2">
            {orderStats.pendingList.slice(0, 6).map((o) => (
              <button key={o.id} onClick={() => { setSelectedId(o.id); fetchOrderItems(o.id); openGrid(); }} className="w-full flex items-center gap-3 p-2.5 rounded-lg hover:bg-background-100 text-left cursor-pointer">
                <span className="w-8 h-8 rounded-lg bg-accent-100 text-accent-700 flex items-center justify-center flex-shrink-0"><i className="ri-time-line"></i></span>
                <span className="flex-1 min-w-0">
                  <span className="block text-sm font-medium text-foreground-800 truncate">Pedido #{o.id} · {o.recipient?.name || 'Cliente não identificado'}</span>
                  <span className="block text-[11px] text-foreground-400">Pagamento pendente — {formatDate(o.created_at)}</span>
                </span>
                <span className="text-[11px] text-primary-600 font-semibold whitespace-nowrap">Abrir →</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );

  return (
    <AdminLayout>
      {tab === 'orders' && (
        <SectionShell
          title="Pedidos"
          subtitle="Gerencie os pedidos — resumo nos lembretes, lista completa na grelha"
          dashboardLabel="Lembretes"
          gridLabel="Tabela"
          view={view}
          onViewChange={setView}
          actions={
            <>
              <button
                onClick={() => { setEditingOrder(null); setOrderFormOpen(true); }}
                className="inline-flex items-center gap-2 px-4 py-2.5 bg-primary-500 text-background-50 text-sm font-semibold rounded-lg hover:bg-primary-600 transition-colors cursor-pointer whitespace-nowrap"
              >
                <span className="w-4 h-4 flex items-center justify-center"><i className="ri-add-line"></i></span>
                Novo Pedido
              </button>
              <button
                onClick={() => setBlingPushOpen(true)}
                disabled={approvedOrderIds.length === 0}
                className={`${orderInputCls} disabled:opacity-50 disabled:cursor-not-allowed`}
                title="Criar pedido de venda no Bling com os pedidos aprovados"
              >
                <span className="w-4 h-4 flex items-center justify-center"><i className="ri-send-plane-line"></i></span>
                Enviar ao Bling
                {approvedOrderIds.length > 0 && (
                  <span className="px-1.5 py-0.5 rounded-full bg-primary-100 text-primary-700 text-[10px] font-semibold">
                    {approvedOrderIds.length}
                  </span>
                )}
              </button>
              <button onClick={handleExport} disabled={orders.length === 0} className={`${orderInputCls} disabled:opacity-50 disabled:cursor-not-allowed`}>
                <span className="w-4 h-4 flex items-center justify-center"><i className="ri-download-2-line"></i></span>
                Exportar
              </button>
              <button onClick={() => setImportOpen(true)} className={orderInputCls}>
                <span className="w-4 h-4 flex items-center justify-center"><i className="ri-upload-2-line"></i></span>
                Importar
              </button>
              <button onClick={fetchOrders} className={orderInputCls}>
                <span className="w-4 h-4 flex items-center justify-center"><i className="ri-refresh-line"></i></span>
                Atualizar
              </button>
            </>
          }
          dashboard={ordersDashboard}
          grid={
            <>
              {statusMsg && (
                <div className={`mb-4 px-4 py-3 rounded-lg text-sm font-medium flex items-center gap-2 ${
                  statusMsg.type === 'success' ? 'bg-green-50 text-green-700 border border-green-200' : 'bg-red-50 text-red-700 border border-red-200'
                }`}>
                  <span className="w-4 h-4 flex items-center justify-center"><i className={statusMsg.type === 'success' ? 'ri-checkbox-circle-line' : 'ri-error-warning-line'}></i></span>
                  {statusMsg.text}
                  <button onClick={() => setStatusMsg(null)} className="ml-auto w-5 h-5 flex items-center justify-center cursor-pointer"><i className="ri-close-line"></i></button>
                </div>
              )}
              <ChannelScopeBar scope={scope} keys={['orders']} />
              <OrdersListSection
                orders={scopedOrders}
                loading={loading}
                error={error}
                onRetry={fetchOrders}
                statusFilter={statusFilter}
                onStatusFilterChange={setStatusFilter}
                selectedId={selectedId}
                onSelect={handleSelect}
                orderItems={orderItems}
                itemsLoading={itemsLoading}
                updatingStatus={updatingStatus}
                onStatusUpdate={handleStatusUpdate}
                onEdit={(order) => { setEditingOrder(order as OrderFormOrder); setOrderFormOpen(true); }}
                onDelete={(order) => setDeletingOrder(order)}
              />
            </>
          }
        />
      )}

      {tab === 'carts' && (
        <div className="px-4 md:px-6 py-6 md:py-8 max-w-7xl">
          {statusMsg && (
            <div className={`mb-4 px-4 py-3 rounded-lg text-sm font-medium flex items-center gap-2 ${
              statusMsg.type === 'success' ? 'bg-green-50 text-green-700 border border-green-200' : 'bg-red-50 text-red-700 border border-red-200'
            }`}>
              <span className="w-4 h-4 flex items-center justify-center"><i className={statusMsg.type === 'success' ? 'ri-checkbox-circle-line' : 'ri-error-warning-line'}></i></span>
              {statusMsg.text}
              <button onClick={() => setStatusMsg(null)} className="ml-auto w-5 h-5 flex items-center justify-center cursor-pointer"><i className="ri-close-line"></i></button>
            </div>
          )}
          <AbandonedCartsTab
            carts={recovery.carts}
            loading={recovery.loading}
            error={recovery.error}
            savingId={recovery.savingId}
            onRefresh={recovery.refetch}
            onUpdateStatus={recovery.updateStatus}
            onDeleteCart={recovery.deleteCart}
          />
        </div>
      )}

      {tab === 'customers' && (
        <div className="px-4 md:px-6 py-6 md:py-8 max-w-7xl">
          <CustomersTab
            customers={recovery.customers}
            loading={recovery.loading}
            error={recovery.error}
            onRefresh={recovery.refetch}
          />
        </div>
      )}

      {importOpen && (
        <ImportCsvModal
          title="Importar Pedidos"
          description="Crie ou atualize pedidos em lote a partir de um arquivo CSV"
          templateName="pedidos-modelo.csv"
          columns={ORDER_IMPORT_COLUMNS}
          onImport={handleImport}
          onClose={() => setImportOpen(false)}
        />
      )}

      {orderFormOpen && (
        <OrderFormModal
          order={editingOrder}
          onClose={() => { setOrderFormOpen(false); setEditingOrder(null); }}
          onSaved={fetchOrders}
        />
      )}

      {blingPushOpen && (
        <BlingOrderPushModal
          orderIds={approvedOrderIds}
          onClose={() => setBlingPushOpen(false)}
          onSent={fetchOrders}
        />
      )}

      {deletingOrder && (
        <ConfirmDialog
          title="Excluir pedido"
          message={`Tem certeza que deseja excluir o pedido #${deletingOrder.id}? Essa ação não pode ser desfeita.`}
          confirmLabel="Excluir Pedido"
          onConfirm={handleDeleteOrder}
          onClose={() => setDeletingOrder(null)}
        />
      )}
    </AdminLayout>
  );
}