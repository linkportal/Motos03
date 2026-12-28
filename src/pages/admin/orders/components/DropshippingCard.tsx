import { useCallback, useEffect, useState } from 'react';
import { apiNeon } from '@/lib/apiNeon';
import { DetailCard, DetailLabel } from '@/components/feature/DetailPanel';
import { buildWhatsAppLink, COMPANY_NAME } from '@/utils/whatsapp';

interface PoItem {
  product_name: string;
  quantity: number;
  unit_price: number;
  total_price: number;
}

interface GeneratedPo {
  po_id: number;
  order_number: string;
  supplier_id?: number;
  supplier_name: string;
  supplier_email?: string;
  supplier_phone?: string;
  supplier_website?: string;
  status: string;
  total: number;
  items?: PoItem[];
}

interface ItemBreakdown {
  product_id: number;
  product_name: string;
  quantity: number;
  operation_model: string;
  has_primary_supplier: boolean;
  fulfilled_by: string;
  missing_supplier: boolean;
  sale_price?: number;
  real_cost?: number;
  drop_cost?: number;
  margin_percent?: number;
}

interface StatusResult {
  order_status: string;
  items: ItemBreakdown[];
  generated: GeneratedPo[];
  replenishment: GeneratedPo[];
  missing_supplier_items: string[];
}

function formatBRL(v: number): string {
  return v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

const MODEL_LABELS: Record<string, string> = {
  dropshipping: 'Dropshipping',
  own_stock: 'Estoque Próprio',
};

const STATUS_LABELS: Record<string, string> = {
  rascunho: 'Rascunho',
  enviada: 'Enviada ao Fornecedor',
};

function buildSupplierMessage(po: GeneratedPo, orderId: number): string {
  const lines = (po.items || [])
    .map((i) => `• ${i.quantity}x ${i.product_name}`)
    .join('\n');
  const header = `Olá${po.supplier_name ? ` ${po.supplier_name}` : ''}, aqui é da ${COMPANY_NAME}.`;
  const body = `Segue a ordem de compra ${po.order_number || `OC #${po.po_id}`} (venda #${orderId} — dropshipping, envio direto ao cliente):`;
  const footer = `Total: ${formatBRL(po.total)}. Pode confirmar o processamento e o envio? Obrigado!`;
  return [header, '', body, lines ? `\n${lines}\n` : '', footer].filter(Boolean).join('\n');
}

export default function DropshippingCard({ orderId }: { orderId: number }) {
  const [status, setStatus] = useState<StatusResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [processing, setProcessing] = useState(false);
  const [copiedId, setCopiedId] = useState<number | null>(null);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { data, error: err } = await apiNeon.functions.invoke('dropshipping-trigger', {
        body: { action: 'status', order_id: orderId },
      });
      if (err) throw err;
      setStatus((data as StatusResult) || {
        order_status: '',
        items: [],
        generated: [],
        replenishment: [],
        missing_supplier_items: [],
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Erro ao carregar fulfillment');
    } finally {
      setLoading(false);
    }
  }, [orderId]);

  useEffect(() => {
    loadStatus();
  }, [loadStatus]);

  const handleProcess = async () => {
    setProcessing(true);
    setError(null);
    try {
      const { data, error: err } = await apiNeon.functions.invoke('dropshipping-trigger', {
        body: { action: 'processOrder', order_id: orderId },
      });
      if (err) throw err;
      await loadStatus();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Erro ao processar fulfillment');
    } finally {
      setProcessing(false);
    }
  };

  const handleCopy = async (po: GeneratedPo) => {
    try {
      await navigator.clipboard.writeText(buildSupplierMessage(po, orderId));
      setCopiedId(po.po_id);
      window.setTimeout(() => setCopiedId(null), 2500);
    } catch {
      setError('Não foi possível copiar a mensagem.');
    }
  };

  const isPaid = status?.order_status === 'paid';
  const hasGenerated = (status?.generated?.length || 0) > 0;
  const hasReplenishment = (status?.replenishment?.length || 0) > 0;
  const hasMissing = (status?.missing_supplier_items?.length || 0) > 0;
  const ownStockItems = (status?.items || []).filter((i) => i.operation_model === 'own_stock');
  const dropshippingItems = (status?.items || []).filter((i) => i.operation_model === 'dropshipping');

  const renderOutreach = (po: GeneratedPo) => {
    const waLink = po.supplier_phone ? buildWhatsAppLink(po.supplier_phone, buildSupplierMessage(po, orderId)) : '';
    const mailLink = po.supplier_email
      ? `mailto:${po.supplier_email}?subject=${encodeURIComponent(`OC ${po.order_number || `#${po.po_id}`} — ${COMPANY_NAME}`)}&body=${encodeURIComponent(buildSupplierMessage(po, orderId))}`
      : '';
    const hasContact = Boolean(waLink || mailLink);

    return (
      <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
        {waLink && (
          <a
            href={waLink}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[10px] font-semibold bg-primary-100 text-primary-700 hover:bg-primary-200 transition-colors cursor-pointer whitespace-nowrap"
          >
            <span className="w-3 h-3 flex items-center justify-center"><i className="ri-whatsapp-line"></i></span>
            WhatsApp
          </a>
        )}
        {mailLink && (
          <a
            href={mailLink}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[10px] font-semibold bg-secondary-100 text-secondary-800 hover:bg-secondary-200 transition-colors cursor-pointer whitespace-nowrap"
          >
            <span className="w-3 h-3 flex items-center justify-center"><i className="ri-mail-send-line"></i></span>
            E-mail
          </a>
        )}
        <button
          type="button"
          onClick={() => handleCopy(po)}
          className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[10px] font-semibold bg-background-100 text-foreground-600 hover:bg-background-200 transition-colors cursor-pointer whitespace-nowrap"
        >
          <span className="w-3 h-3 flex items-center justify-center">
            <i className={copiedId === po.po_id ? 'ri-check-line' : 'ri-file-copy-line'}></i>
          </span>
          {copiedId === po.po_id ? 'Copiado' : 'Copiar'}
        </button>
        {!hasContact && (
          <span className="text-[9px] text-accent-600">
            Sem contato cadastrado — copie a mensagem ou cadastre no fornecedor.
          </span>
        )}
      </div>
    );
  };

  const renderPo = (po: GeneratedPo) => (
    <div key={po.po_id} className="bg-background-50 border border-background-200/60 rounded-md p-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-foreground-800 whitespace-nowrap">
          {po.order_number || `OC #${po.po_id}`}
        </span>
        <span className="text-xs font-semibold text-foreground-800 whitespace-nowrap">{formatBRL(po.total)}</span>
      </div>
      <div className="flex items-center justify-between gap-2 mt-0.5">
        <span className="text-[10px] text-foreground-500 truncate">{po.supplier_name}</span>
        <span className={`text-[9px] font-semibold px-1.5 py-0.5 rounded-full whitespace-nowrap ${po.status === 'enviada' ? 'bg-primary-100 text-primary-700' : 'bg-secondary-100 text-secondary-700'}`}>
          {STATUS_LABELS[po.status] || po.status}
        </span>
      </div>
      {renderOutreach(po)}
    </div>
  );

  const renderItemRow = (item: ItemBreakdown) => (
    <div key={item.product_id} className="flex items-center justify-between gap-2 py-1">
      <div className="min-w-0">
        <p className="text-xs text-foreground-800 truncate">{item.product_name}</p>
        <p className="text-[10px] text-foreground-400">Qtd: {item.quantity}</p>
        {(item.drop_cost ?? 0) > 0 && (
          <p className="text-[10px] text-foreground-500 mt-0.5 whitespace-nowrap">
            Custo fornecedor+frete: {formatBRL(item.drop_cost || 0)}
            {item.sale_price ? ` · Margem: ${(item.margin_percent ?? 0).toFixed(1)}%` : ''}
          </p>
        )}
      </div>
      <span
        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9px] font-semibold whitespace-nowrap flex-shrink-0 ${
          item.operation_model === 'own_stock' ? 'bg-secondary-100 text-secondary-800' : 'bg-primary-100 text-primary-800'
        }`}
      >
        <span className="w-3 h-3 flex items-center justify-center">
          <i className={item.operation_model === 'own_stock' ? 'ri-store-line text-[9px]' : 'ri-send-plane-line text-[9px]'}></i>
        </span>
        {MODEL_LABELS[item.operation_model] || item.operation_model}
      </span>
    </div>
  );

  return (
    <DetailCard>
      <div className="flex items-center justify-between mb-2">
        <DetailLabel icon="ri-ship-2-line">Fulfillment (entrega)</DetailLabel>
        <button
          type="button"
          onClick={handleProcess}
          disabled={processing}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold bg-primary-500 text-background-50 rounded-lg hover:bg-primary-600 disabled:opacity-60 disabled:cursor-not-allowed transition-colors whitespace-nowrap cursor-pointer"
        >
          {processing ? (
            <>
              <span className="w-3 h-3 flex items-center justify-center animate-spin"><i className="ri-loader-4-line"></i></span>
              Processando...
            </>
          ) : (
            <>
              <span className="w-3 h-3 flex items-center justify-center"><i className="ri-flashlight-line"></i></span>
              Processar agora
            </>
          )}
        </button>
      </div>

      {loading ? (
        <p className="text-xs text-foreground-400 flex items-center gap-2">
          <span className="w-3.5 h-3.5 flex items-center justify-center"><i className="ri-loader-4-line animate-spin"></i></span>
          Verificando...
        </p>
      ) : error ? (
        <p className="text-xs text-accent-600">{error}</p>
      ) : (
        <div className="space-y-3">
          {/* Itens e modelo de operação */}
          {(status?.items?.length || 0) > 0 && (
            <div className="bg-background-100/50 rounded-md px-3 py-2 space-y-0.5">
              <p className="text-[10px] font-semibold text-foreground-500 mb-1">Itens do pedido</p>
              {status?.items.map(renderItemRow)}
            </div>
          )}

          {/* Dropshipping gerado */}
          {hasGenerated ? (
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-primary-700">
                <span className="w-4 h-4 flex items-center justify-center"><i className="ri-send-plane-line"></i></span>
                OC de dropshipping criada para o fornecedor
              </div>
              {status?.generated.map(renderPo)}
            </div>
          ) : dropshippingItems.length > 0 && (
            <p className="text-xs text-foreground-600">
              {isPaid
                ? 'Produtos de dropshipping ainda não geraram OC ao fornecedor. Vincule fornecedor primário ou clique em Processar agora.'
                : 'Produtos de dropshipping geram OC ao fornecedor automaticamente assim que o pedido ficar Pago.'}
            </p>
          )}

          {/* Reposição de estoque próprio */}
          {hasReplenishment ? (
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-secondary-700">
                <span className="w-4 h-4 flex items-center justify-center"><i className="ri-store-line"></i></span>
                OC de reposição (estoque próprio)
              </div>
              {status?.replenishment.map(renderPo)}
            </div>
          ) : ownStockItems.length > 0 && isPaid && (
            <p className="text-xs text-foreground-600">
              <span className="inline-flex items-center gap-1 text-secondary-700 font-medium">
                <span className="w-3.5 h-3.5 flex items-center justify-center"><i className="ri-checkbox-circle-line"></i></span>
                Estoque baixado na venda.
              </span>{' '}
              {ownStockItems.length} produto(s) de estoque próprio. Se algum ficou abaixo do mínimo, a OC de reposição é
              gerada automaticamente.
            </p>
          )}

          {/* Aviso de pedido ainda não pago */}
          {!isPaid && (status?.items?.length || 0) > 0 && (
            <p className="text-[10px] text-foreground-500">
              O pedido ainda não está com status <strong className="text-foreground-800">Pago</strong>. O processamento
              automático (baixa de estoque e/ou OC ao fornecedor) acontece quando o pagamento for confirmado.
            </p>
          )}

          {hasMissing && (
            <div className="mt-1 bg-accent-50 border border-accent-200/70 rounded-md p-2">
              <p className="text-[10px] font-semibold text-accent-700 mb-1">Sem fornecedor primário:</p>
              <ul className="space-y-0.5">
                {status?.missing_supplier_items.map((n) => (
                  <li key={n} className="text-[10px] text-accent-700 truncate">{n}</li>
                ))}
              </ul>
              <p className="text-[10px] text-accent-600 mt-1">
                Vincule um fornecedor primário a esses produtos (Comparador de Fornecedores) para o fulfillment funcionar.
              </p>
            </div>
          )}
        </div>
      )}
    </DetailCard>
  );
}