import { useEffect, useState } from 'react';
import { apiNeon } from '@/lib/apiNeon';
import { extractErrorMessage } from '@/lib/db/utils';
import { channelMeta } from '@/config/salesChannels';

/**
 * ENVIO EM LOTE — manda os produtos escolhidos (normalmente os que estão
 * filtrados na tela) para um canal de venda de uma vez.
 *
 * Funciona pelos canais que têm rotina de envio publicada no Backend
 * (Bling, Nuvemshop, Mercado Livre). O Wix tem o seu próprio botão de
 * sincronização, porque usa uma rotina diferente por produto.
 */
interface BulkChannelPushModalProps {
  productIds: number[];
  onClose: () => void;
  onSent: () => void;
}

interface ChannelRow {
  id: number;
  channel_key: string;
  name: string;
  api_key_last4: string | null;
}

const BULKABLE = ['bling', 'nuvemshop', 'mercadolivre'];

interface PushResult {
  ok: boolean;
  text: string;
}

export default function BulkChannelPushModal({ productIds, onClose, onSent }: BulkChannelPushModalProps) {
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
    setResults((prev) => ({ ...prev, [channel.id]: { ok: true, text: 'Enviando...' } }));
    try {
      const { data, error } = await apiNeon.functions.invoke('channel-sync', {
        body: {
          action: 'push',
          channel_key: channel.channel_key,
          channel_id: channel.id,
          product_ids: productIds,
        },
      });
      if (error) throw new Error(error.message);
      const body = (data || {}) as {
        pushed?: number;
        failed?: number;
        pending?: number;
        total?: number;
        variantFallbacks?: number;
        lastError?: string | null;
      };
      const pushed = body.pushed ?? 0;
      const failed = body.failed ?? 0;
      const pending = body.pending ?? 0;
      if (failed > 0 && pushed === 0) {
        setResults((prev) => ({
          ...prev,
          [channel.id]: { ok: false, text: body.lastError || 'O canal recusou o envio.' },
        }));
      } else {
        const parts = [`${pushed} enviado(s)`];
        if (failed > 0) parts.push(`${failed} falha(s)`);
        if ((body.variantFallbacks ?? 0) > 0) {
          parts.push(`${body.variantFallbacks} sem variações (o canal recusou o formato com variações)`);
        }
        if (pending > 0) parts.push(`${pending} pendente(s) — clique de novo para continuar`);
        setResults((prev) => ({
          ...prev,
          [channel.id]: {
            ok: failed === 0,
            text: `${parts.join(' · ')}${body.lastError ? ` — ${body.lastError}` : ''}`,
          },
        }));
      }
      onSent();
    } catch (e) {
      setResults((prev) => ({ ...prev, [channel.id]: { ok: false, text: extractErrorMessage(e) } }));
    } finally {
      setBusy(null);
    }
  };

  const available = channels.filter((c) => BULKABLE.includes(c.channel_key));

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="bg-background-50 w-full max-w-lg rounded-xl overflow-hidden">
        <div className="flex items-start gap-3 px-5 py-4 border-b border-background-200/70">
          <span className="w-9 h-9 rounded-lg bg-accent-100 text-accent-700 flex items-center justify-center flex-shrink-0">
            <i className="ri-upload-cloud-2-line"></i>
          </span>
          <div className="min-w-0 flex-1">
            <h3 className="font-heading font-semibold text-foreground-900 text-sm">Enviar produtos para um canal</h3>
            <p className="text-[11px] text-foreground-500">
              {productIds.length} produto(s) selecionado(s) na lista atual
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
          ) : available.length === 0 ? (
            <p className="text-xs text-foreground-500 text-center py-6">
              Nenhum canal de envio disponível. Cadastre um canal em Canais de Vendas.
            </p>
          ) : (
            <div className="space-y-2">
              {available.map((c) => {
                const meta = channelMeta(c.channel_key);
                const res = results[c.id];
                const hasKey = !!c.api_key_last4;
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
                      {!hasKey ? (
                        <p className="text-[10px] text-amber-700">Sem credencial cadastrada</p>
                      ) : res ? (
                        <p className={`text-[10px] ${res.ok ? 'text-green-700' : 'text-red-600'} leading-snug`}>
                          {res.text}
                        </p>
                      ) : (
                        <p className="text-[10px] text-foreground-400">
                          Envia {productIds.length} produto(s) de uma vez
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => send(c)}
                      disabled={!hasKey || busy !== null || productIds.length === 0}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary-500 text-background-50 text-xs font-semibold hover:bg-primary-600 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap"
                    >
                      {busy === c.id ? (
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
            Envio em blocos: se sobrar pendente, clique de novo para continuar.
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