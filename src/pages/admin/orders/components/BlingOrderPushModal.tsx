import { useEffect, useState } from 'react';
import { apiNeon } from '@/lib/apiNeon';
import { extractErrorMessage } from '@/lib/db/utils';
import { channelMeta } from '@/config/salesChannels';

/**
 * ENVIO DE PEDIDOS PARA O BLING
 *
 * Os pedidos aprovados no site viram pedido de venda no Bling. O vínculo entre
 * os dois fica guardado no Backend, então repetir o envio não duplica pedidos:
 * o que já foi enviado aparece como "já enviado".
 */
interface BlingOrderPushModalProps {
  orderIds: number[];
  onClose: () => void;
  onSent: () => void;
}

interface ChannelRow {
  id: number;
  channel_key: string;
  name: string;
  api_key_last4: string | null;
}

interface OrderDetail {
  order_id: number;
  ok: boolean;
  message: string;
}

interface PushResult {
  ok: boolean;
  text: string;
  details: OrderDetail[];
}

export default function BlingOrderPushModal({ orderIds, onClose, onSent }: BlingOrderPushModalProps) {
  const [channels, setChannels] = useState<ChannelRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<number | null>(null);
  const [results, setResults] = useState<Record<number, PushResult>>({});

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const { data } = await apiNeon
          .from('channel_sites')
          .select('id, channel_key, name, api_key_last4, is_primary')
          .eq('channel_type', 'sales')
          .eq('channel_key', 'bling')
          .order('is_primary', { ascending: false })
          .order('id');
        if (!alive) return;
        setChannels((data || []) as ChannelRow[]);
      } catch {
        if (alive) setChannels([]);
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const send = async (channel: ChannelRow) => {
    setBusy(channel.id);
    setResults((prev) => ({ ...prev, [channel.id]: { ok: true, text: 'Enviando...', details: [] } }));
    try {
      const { data, error } = await apiNeon.functions.invoke('channel-sync', {
        body: {
          action: 'push_orders',
          channel_key: 'bling',
          channel_id: channel.id,
          order_ids: orderIds,
        },
      });
      if (error) throw new Error(error.message);
      const body = (data || {}) as {
        sent?: number;
        skipped?: number;
        failed?: number;
        lastError?: string | null;
        details?: OrderDetail[];
      };
      const sent = body.sent ?? 0;
      const skipped = body.skipped ?? 0;
      const failed = body.failed ?? 0;
      const parts = [`${sent} criado(s) no Bling`];
      if (skipped > 0) parts.push(`${skipped} já enviado(s)`);
      if (failed > 0) parts.push(`${failed} falha(s)`);
      setResults((prev) => ({
        ...prev,
        [channel.id]: {
          ok: failed === 0,
          text: `${parts.join(' · ')}${body.lastError ? ` — ${body.lastError}` : ''}`,
          details: body.details || [],
        },
      }));
      onSent();
    } catch (e) {
      setResults((prev) => ({
        ...prev,
        [channel.id]: { ok: false, text: extractErrorMessage(e), details: [] },
      }));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="bg-background-50 w-full max-w-lg rounded-xl overflow-hidden">
        <div className="flex items-start gap-3 px-5 py-4 border-b border-background-200/70">
          <span className="w-9 h-9 rounded-lg bg-primary-100 text-primary-700 flex items-center justify-center flex-shrink-0">
            <i className="ri-file-list-3-line"></i>
          </span>
          <div className="min-w-0 flex-1">
            <h3 className="font-heading font-semibold text-foreground-900 text-sm">Enviar pedidos ao Bling</h3>
            <p className="text-[11px] text-foreground-500">
              {orderIds.length} pedido(s) aprovado(s) na lista atual
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-7 h-7 flex items-center justify-center rounded-md text-foreground-400 hover:bg-background-100 hover:text-foreground-700 transition-colors cursor-pointer"
            aria-label="Fechar"
          >
            <i className="ri-close-line"></i>
          </button>
        </div>

        <div className="p-4 max-h-[60vh] overflow-y-auto">
          {loading ? (
            <p className="text-xs text-foreground-500 text-center py-6">
              <i className="ri-loader-4-line animate-spin mr-1"></i> Carregando canais...
            </p>
          ) : channels.length === 0 ? (
            <p className="text-xs text-foreground-500 text-center py-6">
              Nenhum canal Bling cadastrado. Cadastre em Canais de Vendas.
            </p>
          ) : (
            <div className="space-y-2">
              {channels.map((c) => {
                const meta = channelMeta('bling');
                const res = results[c.id];
                const hasKey = !!c.api_key_last4;
                return (
                  <div
                    key={c.id}
                    className="p-2.5 rounded-lg border border-background-200/70 bg-background-100/40"
                  >
                    <div className="flex items-center gap-3">
                      <span className={`w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0 ${meta.accent}`}>
                        <i className={`${meta.icon} text-sm`}></i>
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium text-foreground-900 truncate">{c.name || meta.name}</p>
                        {!hasKey ? (
                          <p className="text-[10px] text-amber-700">Sem credencial cadastrada</p>
                        ) : res ? (
                          <p className={`text-[10px] ${res.ok ? 'text-green-700' : 'text-red-600'} leading-snug`}>
                            {res.text}
                          </p>
                        ) : (
                          <p className="text-[10px] text-foreground-400">
                            Telefone, endereço e o pedido de venda vão junto
                          </p>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => send(c)}
                        disabled={!hasKey || busy !== null || orderIds.length === 0}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary-500 text-background-50 text-xs font-semibold hover:bg-primary-600 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap"
                      >
                        {busy === c.id ? (
                          <i className="ri-loader-4-line animate-spin text-sm"></i>
                        ) : (
                          <i className="ri-send-plane-line text-sm"></i>
                        )}
                        Enviar
                      </button>
                    </div>
                    {res && res.details.length > 0 && (
                      <ul className="mt-2 ml-11 space-y-1">
                        {res.details.slice(0, 8).map((d) => (
                          <li key={d.order_id} className="flex items-start gap-1.5 text-[10px] leading-snug">
                            <span
                              className={`w-3.5 h-3.5 flex items-center justify-center flex-shrink-0 ${
                                d.ok ? 'text-green-600' : 'text-red-600'
                              }`}
                            >
                              <i className={d.ok ? 'ri-checkbox-circle-line' : 'ri-error-warning-line'}></i>
                            </span>
                            <span className={d.ok ? 'text-foreground-500' : 'text-red-600'}>
                              Pedido #{d.order_id}: {d.message}
                            </span>
                          </li>
                        ))}
                        {res.details.length > 8 && (
                          <li className="text-[10px] text-foreground-400">
                            + {res.details.length - 8} pedido(s) no mesmo resultado
                          </li>
                        )}
                      </ul>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between gap-2 px-5 py-3 border-t border-background-200/70 bg-background-100/40">
          <p className="text-[10px] text-foreground-400 leading-snug">
            Só entram pedidos aprovados cujos produtos já estão no Bling.
          </p>
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 rounded-lg border border-background-200/70 text-xs font-medium text-foreground-600 hover:bg-background-100 transition-colors cursor-pointer whitespace-nowrap"
          >
            Fechar
          </button>
        </div>
      </div>
    </div>
  );
}