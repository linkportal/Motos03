import { useState, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import Navbar from '@/components/feature/Navbar';
import Footer from '@/components/feature/Footer';
import { useAuth } from '@/hooks/useAuth';
import { apiNeon } from '@/lib/apiNeon';

interface OrderItem {
  id: number;
  product_id: string;
  product_name: string;
  quantity: number;
  unit_price: number;
  final_price: number;
  subtotal: number;
}

interface Order {
  id: number;
  status: string;
  currency: string;
  subtotal_items: number;
  shipping_total: number;
  payment_provider: string;
  recipient: Record<string, string>;
  customer_notes: string;
  created_at: string;
  order_items: OrderItem[];
}

const statusLabels: Record<string, string> = {
  pending_payment: 'Aguardando Pagamento',
  paid: 'Pago',
  processing: 'Em Processamento',
  shipped: 'Enviado',
  delivered: 'Entregue',
  cancelled: 'Cancelado',
  refunded: 'Reembolsado',
};

const statusIcons: Record<string, string> = {
  pending_payment: 'ri-time-line',
  paid: 'ri-check-double-line',
  processing: 'ri-settings-3-line',
  shipped: 'ri-truck-line',
  delivered: 'ri-checkbox-circle-line',
  cancelled: 'ri-close-circle-line',
  refunded: 'ri-refund-2-line',
};

const statusColors: Record<string, string> = {
  pending_payment: 'bg-secondary-100 text-secondary-700',
  paid: 'bg-primary-100 text-primary-700',
  processing: 'bg-accent-100 text-accent-700',
  shipped: 'bg-accent-100 text-accent-700',
  delivered: 'bg-primary-100 text-primary-700',
  cancelled: 'bg-foreground-100 text-foreground-500',
  refunded: 'bg-foreground-100 text-foreground-500',
};

export default function OrdersPage() {
  const { user, loading: authLoading } = useAuth();
  const navigate = useNavigate();

  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [expandedOrder, setExpandedOrder] = useState<number | null>(null);

  useEffect(() => {
    if (authLoading) return;

    if (!user) {
      navigate('/auth?redirect=/meus-pedidos', { replace: true });
      return;
    }

    let cancelled = false;

    const fetchOrders = async () => {
      try {
        setLoading(true);

        const { data: headers, error: headersError } = await apiNeon
          .from('order_headers')
          .select('*')
          .eq('customer_id', user.id)
          .order('created_at', { ascending: false });

        if (headersError) throw headersError;

        let combinedOrders: Order[] = [];
        if (headers && headers.length > 0) {
          const orderIds = headers.map((h: any) => h.id);
          const { data: itemsData, error: itemsError } = await apiNeon
            .from('order_items')
            .select('*')
            .in('order_id', orderIds);

          if (itemsError) throw itemsError;

          const itemsByOrder: Record<number, OrderItem[]> = {};
          (itemsData || []).forEach((item: any) => {
            if (!itemsByOrder[item.order_id]) itemsByOrder[item.order_id] = [];
            itemsByOrder[item.order_id].push(item as OrderItem);
          });

          combinedOrders = headers.map((order: any) => ({
            ...order,
            order_items: itemsByOrder[order.id] || [],
          }));
        } else {
          combinedOrders = [];
        }

        if (!cancelled) {
          setOrders(combinedOrders);
        }
      } catch (err) {
        if (!cancelled) {
          setLoadError(err instanceof Error ? err.message : 'Erro ao carregar pedidos.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    fetchOrders();
    return () => { cancelled = true; };
  }, [user, authLoading, navigate]);

  const formatDate = (dateStr: string) => {
    const d = new Date(dateStr);
    return d.toLocaleDateString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  if (authLoading || (loading && !user)) {
    return (
      <div className="min-h-screen bg-background-50 flex items-center justify-center">
        <span className="w-8 h-8 flex items-center justify-center animate-spin">
          <i className="ri-loader-4-line text-2xl text-foreground-300"></i>
        </span>
      </div>
    );
  }

  if (!user) return null;

  return (
    <div className="min-h-screen bg-background-50">
      <Navbar />

      <main className="pt-16 md:pt-18">
        <section className="bg-background-100 border-b border-background-200/70">
          <div className="max-w-7xl mx-auto px-4 md:px-6 py-8 md:py-12">
            <h1 className="font-heading font-bold text-2xl md:text-3xl text-foreground-900 mb-1">
              Meus Pedidos
            </h1>
            <p className="text-sm text-foreground-500">Acompanhe o status de todas as suas compras.</p>
          </div>
        </section>

        <div className="max-w-4xl mx-auto px-4 md:px-6 py-8">
          {loadError ? (
            <div className="text-center py-16">
              <span className="w-14 h-14 flex items-center justify-center mx-auto mb-3 rounded-full bg-accent-100">
                <i className="ri-error-warning-line text-2xl text-accent-600"></i>
              </span>
              <p className="text-sm text-foreground-500 mb-4">{loadError}</p>
              <button
                onClick={() => window.location.reload()}
                className="px-5 py-2.5 text-xs font-medium text-foreground-600 border border-background-200/70 rounded-lg hover:bg-background-100 transition-colors whitespace-nowrap cursor-pointer"
              >
                Tentar novamente
              </button>
            </div>
          ) : loading ? (
            <div className="flex items-center justify-center py-16">
              <span className="w-8 h-8 flex items-center justify-center animate-spin">
                <i className="ri-loader-4-line text-2xl text-foreground-300"></i>
              </span>
            </div>
          ) : orders.length === 0 ? (
            <div className="text-center py-16">
              <span className="w-16 h-16 flex items-center justify-center mx-auto mb-4">
                <i className="ri-shopping-bag-3-line text-4xl text-foreground-200"></i>
              </span>
              <h2 className="font-heading font-bold text-xl text-foreground-900 mb-2">Nenhum pedido ainda</h2>
              <p className="text-sm text-foreground-500 mb-6">Você ainda não realizou nenhuma compra. Que tal dar uma olhada nos nossos modelos?</p>
              <Link
                to="/produtos"
                className="inline-flex px-6 py-3 bg-primary-500 text-background-50 text-sm font-semibold rounded-lg hover:bg-primary-600 transition-colors whitespace-nowrap cursor-pointer"
              >
                Ver Catálogo
              </Link>
            </div>
          ) : (
            <div className="space-y-4">
              {orders.map((order) => {
                const isExpanded = expandedOrder === order.id;
                const statusLabel = statusLabels[order.status] || order.status;
                const statusIcon = statusIcons[order.status] || 'ri-information-line';
                const statusColor = statusColors[order.status] || 'bg-foreground-100 text-foreground-500';
                const totalAmount = (order.subtotal_items || 0) + (order.shipping_total || 0);
                const recipient = order.recipient || {};

                return (
                  <div
                    key={order.id}
                    className="bg-background-50 border border-background-200/70 rounded-lg overflow-hidden"
                  >
                    <div
                      onClick={() => setExpandedOrder(isExpanded ? null : order.id)}
                      className="p-4 md:p-5 flex items-center justify-between gap-4 cursor-pointer hover:bg-background-100/50 transition-colors"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="w-8 h-8 flex items-center justify-center rounded-full bg-background-100 flex-shrink-0">
                          <i className={`${statusIcon} text-foreground-600`}></i>
                        </span>
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-foreground-900 truncate">
                            Pedido #{String(order.id).padStart(6, '0')}
                          </p>
                          <p className="text-xs text-foreground-400">{formatDate(order.created_at)}</p>
                        </div>
                      </div>

                      <div className="flex items-center gap-3 flex-shrink-0">
                        <span className={`px-2.5 py-1 text-[10px] font-semibold rounded-full whitespace-nowrap ${statusColor}`}>
                          {statusLabel}
                        </span>
                        <span className="w-4 h-4 flex items-center justify-center transition-transform duration-200" style={{ transform: isExpanded ? 'rotate(180deg)' : 'rotate(0deg)' }}>
                          <i className="ri-arrow-down-s-line text-foreground-400"></i>
                        </span>
                      </div>
                    </div>

                    {isExpanded && (
                      <div className="border-t border-background-200/70 px-4 md:px-5 py-4 space-y-4">
                        <div>
                          <h4 className="text-xs font-semibold text-foreground-700 mb-2">Itens do Pedido</h4>
                          <div className="space-y-2">
                            {order.order_items?.map((item) => (
                              <div key={item.id} className="flex items-center justify-between gap-3">
                                <div className="min-w-0">
                                  <p className="text-sm text-foreground-800 truncate">{item.product_name}</p>
                                  <p className="text-[10px] text-foreground-400">Qtd: {item.quantity}</p>
                                </div>
                                <p className="text-sm font-semibold text-foreground-700 whitespace-nowrap">
                                  R$ {(item.subtotal ?? item.final_price * item.quantity).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
                                </p>
                              </div>
                            ))}
                          </div>
                        </div>

                        <div className="border-t border-background-200/70 pt-3 space-y-1.5">
                          <div className="flex justify-between text-xs">
                            <span className="text-foreground-500">Subtotal</span>
                            <span className="text-foreground-700">
                              R$ {(order.subtotal_items || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
                            </span>
                          </div>
                          <div className="flex justify-between text-xs">
                            <span className="text-foreground-500">Frete</span>
                            <span className={order.shipping_total === 0 ? 'text-primary-600' : 'text-foreground-700'}>
                              {order.shipping_total === 0 ? 'Grátis' : `R$ ${(order.shipping_total || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`}
                            </span>
                          </div>
                          <div className="flex justify-between text-sm pt-1 border-t border-background-200/70">
                            <span className="font-semibold text-foreground-900">Total</span>
                            <span className="font-heading font-bold text-foreground-900">
                              R$ {totalAmount.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
                            </span>
                          </div>
                        </div>

                        {recipient.name && (
                          <div className="border-t border-background-200/70 pt-3">
                            <h4 className="text-xs font-semibold text-foreground-700 mb-2">Endereço de Entrega</h4>
                            <p className="text-xs text-foreground-500 leading-relaxed">
                              {recipient.name}<br />
                              {recipient.address}{recipient.zip ? ` - CEP: ${recipient.zip}` : ''}<br />
                              {recipient.city} - {recipient.state}
                            </p>
                          </div>
                        )}

                        {order.customer_notes && (
                          <div className="border-t border-background-200/70 pt-3">
                            <h4 className="text-xs font-semibold text-foreground-700 mb-1">Informações Adicionais</h4>
                            <p className="text-xs text-foreground-500">{order.customer_notes}</p>
                          </div>
                        )}

                        {order.payment_provider && (
                          <div className="border-t border-background-200/70 pt-3">
                            <h4 className="text-xs font-semibold text-foreground-700 mb-1">Pagamento</h4>
                            <p className="text-xs text-foreground-500">
                              {order.payment_provider === 'credit' ? 'Cartão de Crédito' :
                               order.payment_provider === 'pix' ? 'PIX' :
                               order.payment_provider === 'boleto' ? 'Boleto Bancário' :
                               order.payment_provider === 'stripe' ? 'Stripe (PIX / Cartão)' :
                               order.payment_provider}
                            </p>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </main>

      <Footer />
    </div>
  );
}