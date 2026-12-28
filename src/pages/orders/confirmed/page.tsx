import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import Navbar from '@/components/feature/Navbar';
import Footer from '@/components/feature/Footer';
import { apiNeon } from '@/lib/apiNeon';
import { useSettings } from '@/hooks/useSettings';
import { trackPurchase } from '@/lib/tracking';

interface OrderSummary {
  id: number;
  status: string;
  payment_provider: string;
  subtotal_items: number | null;
  shipping_total: number | null;
  currency: string;
}

function formatBRL(value: number): string {
  return value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

export default function OrderConfirmed() {
  const [searchParams] = useSearchParams();
  const sessionId = searchParams.get('session_id');
  const orderId = searchParams.get('order_id');
  const method = searchParams.get('method');
  const { settings } = useSettings();
  const [loading, setLoading] = useState(true);
  const [order, setOrder] = useState<OrderSummary | null>(null);
  const [copied, setCopied] = useState(false);

  const isManual = !!orderId && (method === 'pix' || method === 'boleto');

  useEffect(() => {
    let cancelled = false;
    const fetchOrder = async () => {
      try {
        if (sessionId) {
          const { data } = await apiNeon
            .from('order_headers')
            .select('id,status,payment_provider,subtotal_items,shipping_total,currency')
            .eq('checkout_session_id', sessionId)
            .maybeSingle();
          if (!cancelled && data) {
            setOrder(data as OrderSummary);
            const total = (data.subtotal_items || 0) + (data.shipping_total || 0);
            trackPurchase(total, String(data.id));
          }
        } else if (orderId) {
          const { data } = await apiNeon
            .from('order_headers')
            .select('id,status,payment_provider,subtotal_items,shipping_total,currency')
            .eq('id', Number(orderId))
            .maybeSingle();
          if (!cancelled && data) {
            setOrder(data as OrderSummary);
          }
        }
      } catch {
        // Mesmo sem buscar o pedido, mostramos a página de sucesso
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    fetchOrder();
    return () => {
      cancelled = true;
    };
  }, [sessionId, orderId]);

  const copyPixKey = async () => {
    const key = (settings.pix_key || '').trim();
    if (!key) return;
    try {
      await navigator.clipboard.writeText(key);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard indisponível
    }
  };

  const total = order ? (order.subtotal_items || 0) + (order.shipping_total || 0) : 0;

  const renderManual = () => (
    <>
      <span className="w-20 h-20 flex items-center justify-center mx-auto mb-5 rounded-full bg-accent-100">
        <i className={`${method === 'pix' ? 'ri-qr-code-line' : 'ri-bank-card-line'} text-4xl text-accent-600`}></i>
      </span>
      <h1 className="font-heading font-bold text-2xl md:text-3xl text-foreground-900 mb-2">
        Pedido Recebido!
      </h1>
      {order && (
        <p className="text-sm text-foreground-600 mb-1">
          Pedido <strong className="text-foreground-900">#{String(order.id).padStart(6, '0')}</strong> criado com sucesso.
        </p>
      )}
      <p className="text-sm text-foreground-500 mb-2">
        Status:{' '}
        <span className="inline-flex px-2 py-0.5 rounded-full bg-yellow-100 text-yellow-700 text-xs font-semibold">
          Pagamento Pendente
        </span>
      </p>
      {total > 0 && (
        <p className="text-sm text-foreground-700 mb-6">
          Valor a pagar: <strong className="font-heading font-bold text-foreground-900">{formatBRL(total)}</strong>
        </p>
      )}

      <div className="text-left bg-background-50 border border-background-200/70 rounded-lg p-5 mb-6">
        {method === 'pix' ? (
          <>
            <h2 className="font-heading font-semibold text-foreground-900 text-sm mb-3 flex items-center gap-2">
              <span className="w-5 h-5 flex items-center justify-center">
                <i className="ri-qr-code-line text-primary-600"></i>
              </span>
              Pague com PIX à vista
            </h2>
            {settings.pix_key ? (
              <>
                <p className="text-xs text-foreground-500 mb-1.5">
                  Chave PIX ({settings.pix_key_type || 'PIX'}):
                </p>
                <div className="flex items-center gap-2 mb-4">
                  <code className="flex-1 px-3 py-2.5 bg-background-100 rounded-lg text-sm font-mono text-foreground-900 break-all">
                    {settings.pix_key}
                  </code>
                  <button
                    onClick={copyPixKey}
                    className="px-3 py-2.5 bg-secondary-500 text-background-50 text-xs font-semibold rounded-lg hover:bg-secondary-600 transition-colors cursor-pointer whitespace-nowrap flex items-center gap-1.5"
                  >
                    <span className="w-3.5 h-3.5 flex items-center justify-center">
                      <i className={copied ? 'ri-check-line' : 'ri-file-copy-line'}></i>
                    </span>
                    {copied ? 'Copiado!' : 'Copiar'}
                  </button>
                </div>
              </>
            ) : (
              <p className="text-xs text-foreground-500 mb-4">
                Os dados de PIX aparecerão aqui assim que a loja configurar.
              </p>
            )}
            {(settings.bank_name || settings.bank_branch || settings.bank_account) && (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 mb-4">
                {settings.bank_name && (
                  <div className="bg-background-100 rounded-lg p-3">
                    <p className="text-[10px] text-foreground-400 mb-0.5">Banco</p>
                    <p className="text-xs font-semibold text-foreground-800">{settings.bank_name}</p>
                  </div>
                )}
                {settings.bank_branch && (
                  <div className="bg-background-100 rounded-lg p-3">
                    <p className="text-[10px] text-foreground-400 mb-0.5">Agência</p>
                    <p className="text-xs font-semibold text-foreground-800">{settings.bank_branch}</p>
                  </div>
                )}
                {settings.bank_account && (
                  <div className="bg-background-100 rounded-lg p-3">
                    <p className="text-[10px] text-foreground-400 mb-0.5">Conta</p>
                    <p className="text-xs font-semibold text-foreground-800">{settings.bank_account}</p>
                  </div>
                )}
              </div>
            )}
            {(settings.bank_holder || settings.bank_document) && (
              <p className="text-xs text-foreground-600">
                Titular: <strong className="text-foreground-800">{settings.bank_holder || '—'}</strong>
                {settings.bank_document ? ` · ${settings.bank_document}` : ''}
              </p>
            )}
          </>
        ) : (
          <>
            <h2 className="font-heading font-semibold text-foreground-900 text-sm mb-3 flex items-center gap-2">
              <span className="w-5 h-5 flex items-center justify-center">
                <i className="ri-bank-card-line text-primary-600"></i>
              </span>
              Boleto parcelado
            </h2>
            {(settings.bank_name || settings.bank_branch || settings.bank_account) && (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 mb-4">
                {settings.bank_name && (
                  <div className="bg-background-100 rounded-lg p-3">
                    <p className="text-[10px] text-foreground-400 mb-0.5">Banco</p>
                    <p className="text-xs font-semibold text-foreground-800">{settings.bank_name}</p>
                  </div>
                )}
                {settings.bank_branch && (
                  <div className="bg-background-100 rounded-lg p-3">
                    <p className="text-[10px] text-foreground-400 mb-0.5">Agência</p>
                    <p className="text-xs font-semibold text-foreground-800">{settings.bank_branch}</p>
                  </div>
                )}
                {settings.bank_account && (
                  <div className="bg-background-100 rounded-lg p-3">
                    <p className="text-[10px] text-foreground-400 mb-0.5">Conta</p>
                    <p className="text-xs font-semibold text-foreground-800">{settings.bank_account}</p>
                  </div>
                )}
              </div>
            )}
            {settings.payment_instructions ? (
              <p className="text-xs text-foreground-600 leading-relaxed">{settings.payment_instructions}</p>
            ) : (
              <p className="text-xs text-foreground-500">
                Nossa equipe entrará em contato para emitir o boleto. O envio do produto acontece após a confirmação do pagamento.
              </p>
            )}
          </>
        )}
      </div>

      <p className="text-xs text-foreground-400 mb-8 leading-relaxed">
        Após o pagamento, o pedido será atualizado para{' '}
        <strong className="text-foreground-600">Pago</strong> assim que a loja confirmar a transferência.
      </p>

      <div className="flex flex-col sm:flex-row gap-3 justify-center">
        <Link
          to="/meus-pedidos"
          className="px-6 py-3 bg-primary-500 text-background-50 text-sm font-semibold rounded-lg hover:bg-primary-600 transition-colors whitespace-nowrap cursor-pointer flex items-center gap-2"
        >
          <span className="w-4 h-4 flex items-center justify-center">
            <i className="ri-list-check-3"></i>
          </span>
          Acompanhar Pedido
        </Link>
        <Link
          to="/produtos"
          className="px-6 py-3 border border-background-200/70 text-foreground-600 text-sm font-medium rounded-lg hover:bg-background-100 transition-colors whitespace-nowrap cursor-pointer"
        >
          Continuar Comprando
        </Link>
      </div>
    </>
  );

  return (
    <div className="min-h-screen bg-background-50">
      <Navbar />

      <main className="pt-16 md:pt-18 flex items-center justify-center min-h-[70vh] px-4">
        <div className="text-center px-4 max-w-lg w-full">
          {loading ? (
            <div className="flex items-center justify-center py-16">
              <span className="w-8 h-8 flex items-center justify-center animate-spin">
                <i className="ri-loader-4-line text-2xl text-foreground-300"></i>
              </span>
            </div>
          ) : isManual ? (
            renderManual()
          ) : sessionId ? (
            <>
              <span className="w-20 h-20 flex items-center justify-center mx-auto mb-5 rounded-full bg-primary-100">
                <i className="ri-check-double-line text-4xl text-primary-600"></i>
              </span>
              <h1 className="font-heading font-bold text-2xl md:text-3xl text-foreground-900 mb-3">
                Pagamento Confirmado!
              </h1>
              {order && (
                <p className="text-sm text-foreground-600 mb-2">
                  Pedido <strong className="text-foreground-900">#{String(order.id).padStart(6, '0')}</strong> registrado com sucesso.
                </p>
              )}
              <p className="text-sm text-foreground-500 mb-2">
                Seu pagamento foi processado com segurança pela Stripe. Nossa equipe já foi notificada e iniciará a preparação do seu pedido.
              </p>
              <p className="text-xs text-foreground-400 mb-8">
                Você receberá atualizações sobre o status da entrega por e-mail.
              </p>
              <div className="flex flex-col sm:flex-row gap-3 justify-center">
                <Link
                  to="/meus-pedidos"
                  className="px-6 py-3 bg-primary-500 text-background-50 text-sm font-semibold rounded-lg hover:bg-primary-600 transition-colors whitespace-nowrap cursor-pointer flex items-center gap-2"
                >
                  <span className="w-4 h-4 flex items-center justify-center">
                    <i className="ri-list-check-3"></i>
                  </span>
                  Acompanhar Pedido
                </Link>
                <Link
                  to="/produtos"
                  className="px-6 py-3 border border-background-200/70 text-foreground-600 text-sm font-medium rounded-lg hover:bg-background-100 transition-colors whitespace-nowrap cursor-pointer"
                >
                  Continuar Comprando
                </Link>
              </div>
            </>
          ) : (
            <>
              <span className="w-20 h-20 flex items-center justify-center mx-auto mb-5 rounded-full bg-accent-100">
                <i className="ri-error-warning-line text-4xl text-accent-600"></i>
              </span>
              <h1 className="font-heading font-bold text-2xl text-foreground-900 mb-2">Sessão não encontrada</h1>
              <p className="text-sm text-foreground-500 mb-6">
                Não foi possível identificar sua sessão de pagamento. Se você concluiu o pagamento, ele será confirmado em instantes.
              </p>
              <div className="flex flex-col sm:flex-row gap-3 justify-center">
                <Link
                  to="/meus-pedidos"
                  className="px-6 py-3 bg-primary-500 text-background-50 text-sm font-semibold rounded-lg hover:bg-primary-600 transition-colors whitespace-nowrap cursor-pointer"
                >
                  Meus Pedidos
                </Link>
                <Link
                  to="/"
                  className="px-6 py-3 border border-background-200/70 text-foreground-600 text-sm font-medium rounded-lg hover:bg-background-100 transition-colors whitespace-nowrap cursor-pointer"
                >
                  Voltar ao Início
                </Link>
              </div>
            </>
          )}
        </div>
      </main>

      <Footer />
    </div>
  );
}