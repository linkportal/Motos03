import { useEffect, useState } from 'react';
import { apiNeon } from '@/lib/apiNeon';
import { extractErrorMessage } from '@/lib/db/utils';
import { channelMeta } from '@/config/salesChannels';

interface ChannelRow {
  id: number;
  channel_key: string;
  name: string;
  api_key_last4: string | null;
}

interface ChannelPushModalProps {
  productId: number;
  productName: string;
  storeCode: string;
  onClose: () => void;
  onSent: () => void;
}

/** Canais que o envio por produto sabe tratar hoje. */
const PUSHABLE = ['wix', 'nuvemshop', 'mercadolivre', 'bling'];

const STATUS_MSG: Record<string, { ok: boolean; text: string }> = {};

/**
 * Envia UM produto para UM canal de venda escolhido.
 * Usa as funções do Backend (wix-products / channel-sync) — nada de chave no navegador.
 */
export default function ChannelPushModal({
  productId,
  productName,
  storeCode,
  onClose,
  onSent,
}: ChannelPushModalProps) {
  const [channels, setChannels] = useState<ChannelRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [results, setResults] = useState<Record<string, { ok: boolean; text: string }>>(STATUS_MSG);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const { data } = await apiNeon
          .from('channel_sites')
          .select('id, channel_key, name, api_key_last4, is_primary')
          .eq('channel_type', 'sales')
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

  const pushTo = async (channel: ChannelRow) => {
    const key = channel.channel_key;
    setBusy(key);
    setResults((prev) => ({ ...prev, [key]: { ok: true, text: 'Enviando...' } }));
    try {
      if (key === 'wix') {
        const { data, error } = await apiNeon.functions.invoke('wix-products', {
          body: { action: 'sync_product', product_id: productId, source: 'manual', channel_id: channel.id },
        });
        if (error) throw new Error(error.message);
        const pushed = Number((data as { pushed?: number })?.pushed ?? 0);
        setResults((prev) => ({
          ...prev,
          [key]: { ok: true, text: `Enviado ao Wix${pushed > 0 ? ` (${pushed})` : '.'}` },
        }));
      } else {
        const { data, error } = await apiNeon.functions.invoke('channel-sync', {
          body: {
            action: 'push_product',
            channel_key: key,
            channel_id: channel.id,
            product_id: productId,
            store_code: storeCode,
          },
        });
        if (error) throw new Error(error.message);
        const body = (data || {}) as { ok?: boolean; pushed?: number; lastError?: string | null };
        if (body.lastError) {
          setResults((prev) => ({ ...prev, [key]: { ok: false, text: body.lastError || 'Falhou.' } }));
        } else {
          setResults((prev) => ({
            ...prev,
            [key]: { ok: true, text: `Enviado (${body.pushed ?? 0}).` },
          }));
        }
      }
      onSent();
    } catch (e) {
      setResults((prev) => ({ ...prev, [key]: { ok: false, text: extractErrorMessage(e) } }));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="bg-background-50 w-full max-w-lg rounded-xl overflow-hidden">
        <div className="flex items-start gap-3 px-5 py-4 border-b border-background-200/70">
          <span className="w-9 h-9 rounded-lg bg-primary-100 text-primary-700 flex items-center justify-center flex-shrink-0">
            <i className="ri-send-plane-line"></i>
          </span>
          <div className="min-w-0 flex-1">
            <h3 className="font-heading font-semibold text-foreground-900 text-sm">Enviar para um canal</h3>
            <p className="text-[11px] text-foreground-500 truncate">{productName}</p>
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
              Nenhum canal de venda cadastrado. Cadastre em Canais de Vendas.
            </p>
          ) : (
            <div className="space-y-2">
              {channels.map((c) => {
                const meta = channelMeta(c.channel_key);
                const supported = PUSHABLE.includes(c.channel_key);
                const hasKey = !!c.api_key_last4;
                const res = results[c.channel_key];
                return (
                  <div
                    key={c.id}
                    className="flex items-center gap-3 p-2.5 rounded-lg border border-background-200/70 bg-background-100/40"
                  >
                    <span className={`w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0 ${meta.accent}`}>
                      <i className={`${meta.icon} text-sm`}></i>
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-foreground-900 truncate">{c.name || meta.name}</p>
                      {!supported ? (
                        <p className="text-[10px] text-foreground-400">
                          Envio não disponível — use o painel do canal.
                        </p>
                      ) : !hasKey ? (
                        <p className="text-[10px] text-amber-700">Sem chave de API cadastrada</p>
                      ) : res ? (
                        <p className={`text-[10px] ${res.ok ? 'text-green-700' : 'text-red-600'} leading-snug`}>
                          {res.text}
                        </p>
                      ) : (
                        <p className="text-[10px] text-foreground-400">Pronto para enviar</p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => pushTo(c)}
                      disabled={!supported || !hasKey || busy !== null}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary-500 text-background-50 text-xs font-semibold hover:bg-primary-600 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap"
                    >
                      {busy === c.channel_key ? (
                        <i className="ri-loader-4-line animate-spin text-sm"></i>
                      ) : (
                        <i className="ri-upload-cloud-2-line text-sm"></i>
                      )}
                      Enviar
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between gap-2 px-5 py-3 border-t border-background-200/70 bg-background-100/40">
          <p className="text-[10px] text-foreground-400 leading-snug">
            O envio usa as credenciais salvas em Canais de Vendas.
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