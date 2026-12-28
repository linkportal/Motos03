import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { apiNeon } from '@/lib/apiNeon';
import type { ChannelSite } from '@/hooks/useChannelSites';
import { AFFECTED_TABLES, channelMeta } from '@/config/salesChannels';
import ChannelTablePreview from '@/pages/admin/channels/components/ChannelTablePreview';
import ChannelTableSync from '@/pages/admin/channels/components/ChannelTableSync';

/**
 * FICHA DO CANAL — o canal é a tabela mestre.
 *
 * Os dados que são da loja (endereço, ID do canal, chave, país, moeda, última
 * sincronização) aparecem UMA vez, no topo. Abaixo vêm só as tabelas
 * relacionadas, cada uma com os seus botões Receber / Enviar e os seus
 * contadores. Nada de repetir endereço e chave linha por linha.
 */
interface ChannelDetailModalProps {
  site: ChannelSite;
  country: string;
  currency: string;
  notes: string;
  /** Quantos canais usam a mesma conexão (para avisar sobre contagens). */
  siblingCount: number;
  onToggleTable: (table: string, included: boolean) => Promise<void> | void;
  onSync: () => Promise<void> | void;
  onEdit: () => void;
  onClose: () => void;
}

const MODULE_PATH: Record<string, string> = {
  products: '/admin/products',
  categories: '/admin/categories',
  inbox: '/admin/crm/inbox',
  contacts: '/admin/customers',
  orders: '/admin/orders',
};

function fmtDate(value?: string | null): string {
  if (!value) return 'Nunca';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function InfoCell({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="min-w-0">
      <p className="text-[10px] uppercase tracking-wide text-foreground-400 mb-0.5">{label}</p>
      <p
        className={`text-[11px] text-foreground-800 truncate ${mono ? 'font-mono' : ''}`}
        title={value}
      >
        {value || '—'}
      </p>
    </div>
  );
}

export default function ChannelDetailModal({
  site,
  country,
  currency,
  notes,
  siblingCount,
  onToggleTable,
  onSync,
  onEdit,
  onClose,
}: ChannelDetailModalProps) {
  const navigate = useNavigate();
  const info = channelMeta(site.channelKey);
  const [counts, setCounts] = useState<Record<string, number | null>>({});
  const [loadingCounts, setLoadingCounts] = useState(false);
  // Tabela aberta DENTRO do canal (já filtrada por ele).
  const [openTable, setOpenTable] = useState<string | null>(null);

  const loadCounts = useCallback(async () => {
    setLoadingCounts(true);
    try {
      // Contagem POR CANAL: cada registro carrega o `channel_id` do canal que o
      // importou, então duas lojas do mesmo tipo de conexão não se misturam mais.
      const [productsRes, categoriesRes, inboxRes, contactsRes, ordersRes] = await Promise.all([
        apiNeon.from('product_channel_links').select('id', { count: 'exact', head: true }).eq('channel_id', site.id),
        apiNeon.from('product_categories').select('id', { count: 'exact', head: true }).eq('channel_id', site.id),
        apiNeon.from('crm_interactions').select('id', { count: 'exact', head: true }).eq('channel_id', site.id),
        apiNeon.from('contacts').select('id', { count: 'exact', head: true }).eq('channel_id', site.id),
        apiNeon.from('order_headers').select('id', { count: 'exact', head: true }).eq('channel_id', site.id),
      ]);
      setCounts({
        products: productsRes.count ?? 0,
        categories: categoriesRes.count ?? 0,
        inbox: inboxRes.count ?? 0,
        contacts: contactsRes.count ?? 0,
        orders: ordersRes.count ?? 0,
      });
    } catch {
      setCounts({ products: null, categories: null, inbox: null, contacts: null, orders: null });
    } finally {
      setLoadingCounts(false);
    }
  }, [site.id]);

  useEffect(() => {
    loadCounts();
  }, [loadCounts]);

  const included = (table: string) => site.affectedTables.includes(table);

  const siteHref = site.siteUrl
    ? site.siteUrl.startsWith('http')
      ? site.siteUrl
      : `https://${site.siteUrl}`
    : '';

  return (
    <div
      className="fixed inset-0 z-[75] flex items-start sm:items-center justify-center bg-black/40 p-4 overflow-y-auto"
      onClick={onClose}
    >
      <div
        className="bg-background-50 rounded-xl w-full max-w-3xl my-6 border border-background-200/70 box-border"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Cabeçalho: identidade do canal */}
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-background-200/70">
          <div className="flex items-center gap-3 min-w-0">
            <span className={`w-11 h-11 rounded-xl flex items-center justify-center flex-shrink-0 ${info.accent}`}>
              <i className={`${info.icon} text-lg`}></i>
            </span>
            <div className="min-w-0">
              <p className="font-heading font-bold text-foreground-900 text-base truncate">{site.name}</p>
              <div className="flex items-center gap-2 flex-wrap text-[11px] text-foreground-500">
                <span className="inline-flex items-center gap-1">
                  <span className={`w-1.5 h-1.5 rounded-full ${site.enabled ? 'bg-green-500' : 'bg-foreground-300'}`}></span>
                  {site.enabled ? 'Ativo' : 'Inativo'}
                </span>
                <span className="text-foreground-300">·</span>
                <span>{info.name}</span>
                <span className="text-foreground-300">·</span>
                <span>{site.channelType === 'purchase' ? 'Compras' : 'Vendas'}</span>
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 flex items-center justify-center rounded-md hover:bg-background-100 text-foreground-500 cursor-pointer flex-shrink-0"
            aria-label="Fechar"
          >
            <i className="ri-close-line text-lg"></i>
          </button>
        </div>

        <div className="px-5 py-5 space-y-5 max-h-[72vh] overflow-y-auto">
          {/* Dados da loja: uma única vez */}
          <div className="rounded-xl border border-background-200/70 bg-background-100/30 px-4 py-3">
            <div className="flex items-center justify-between gap-2 mb-2.5">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-foreground-500">
                Dados do canal
              </span>
              <button
                type="button"
                onClick={onEdit}
                className="inline-flex items-center gap-1 px-2 h-6 rounded-md text-[10px] font-semibold text-primary-600 hover:bg-primary-100 transition-colors cursor-pointer whitespace-nowrap"
              >
                <span className="w-3 h-3 flex items-center justify-center"><i className="ri-pencil-line text-xs"></i></span>
                Editar
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-3">
              <div className="min-w-0">
                <p className="text-[10px] uppercase tracking-wide text-foreground-400 mb-0.5">Endereço do site</p>
                {siteHref ? (
                  <a
                    href={siteHref}
                    target="_blank"
                    rel="nofollow noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] text-primary-600 hover:underline max-w-full"
                    title={site.siteUrl}
                  >
                    <span className="truncate">{site.siteUrl.replace(/^https?:\/\//, '').replace(/\/$/, '')}</span>
                    <span className="w-3 h-3 flex items-center justify-center flex-shrink-0">
                      <i className="ri-external-link-line text-[10px]"></i>
                    </span>
                  </a>
                ) : (
                  <p className="text-[11px] text-foreground-300">—</p>
                )}
              </div>
              <InfoCell label="ID do canal" value={site.siteId} mono />
              <div className="min-w-0">
                <p className="text-[10px] uppercase tracking-wide text-foreground-400 mb-0.5">Chave</p>
                {site.hasKey ? (
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-green-700 whitespace-nowrap">
                    <span className="w-1.5 h-1.5 rounded-full bg-green-500"></span>
                    ••••{site.apiKeyLast4}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-amber-700 whitespace-nowrap">
                    <span className="w-1.5 h-1.5 rounded-full bg-amber-500"></span>
                    Sem chave
                  </span>
                )}
              </div>
              <InfoCell label="País" value={country} />
              <InfoCell label="Moeda" value={currency} />
              <InfoCell label="Última sincronização" value={fmtDate(site.lastSyncedAt)} />
            </div>
          </div>

          {/* Tabelas relacionadas */}
          <div>
            {openTable ? (
              <ChannelTablePreview
                channelId={site.id}
                channelKey={site.channelKey}
                table={openTable}
                onBack={() => setOpenTable(null)}
                onImported={() => loadCounts()}
              />
            ) : (
              <>
                <div className="flex items-center justify-between gap-2 mb-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-foreground-500">
                    Tabelas relacionadas
                  </span>
                  {loadingCounts && (
                    <span className="w-3.5 h-3.5 flex items-center justify-center text-foreground-400 animate-spin">
                      <i className="ri-loader-4-line"></i>
                    </span>
                  )}
                </div>

                <div className="rounded-xl border border-background-200/70 divide-y divide-background-200/60 overflow-hidden">
                  {AFFECTED_TABLES.map((t) => {
                    const on = included(t.key);
                    const count = counts[t.key];
                    return (
                      <div
                        key={t.key}
                        className="flex flex-col sm:flex-row sm:items-center gap-2.5 px-3 py-3"
                      >
                        <div className="flex items-center gap-2.5 min-w-0 sm:w-[240px] sm:flex-shrink-0">
                          <span className="w-8 h-8 rounded-lg bg-background-100 flex items-center justify-center flex-shrink-0 text-foreground-500">
                            <i className={`${t.icon} text-sm`}></i>
                          </span>
                          <button
                            type="button"
                            onClick={() => setOpenTable(t.key)}
                            className="min-w-0 flex-1 text-left cursor-pointer group"
                            title={`Ver os registros de ${t.label} deste canal`}
                          >
                            <p className="text-sm font-medium text-foreground-800 truncate group-hover:text-primary-600 transition-colors inline-flex items-center gap-1">
                              {t.label}
                              <span className="w-3 h-3 flex items-center justify-center text-foreground-300 group-hover:text-primary-500">
                                <i className="ri-arrow-right-s-line text-xs"></i>
                              </span>
                            </p>
                            <p className="text-[10px] text-foreground-400 truncate">
                              {typeof count === 'number'
                                ? `${count} registro${count === 1 ? '' : 's'} neste canal`
                                : on
                                  ? 'Dentro deste canal'
                                  : 'Fora deste canal'}
                              {siblingCount > 1 ? ' (só deste canal)' : ''}
                            </p>
                          </button>
                        </div>

                        <div className="flex-1 min-w-0 sm:flex sm:justify-end">
                          <ChannelTableSync
                            channelId={site.id}
                            channelKey={site.channelKey}
                            table={t.key}
                            onSynced={() => loadCounts()}
                          />
                        </div>

                        <button
                          type="button"
                          onClick={() => onToggleTable(t.key, !on)}
                          className={`hidden sm:block w-8 h-5 rounded-full transition-colors relative cursor-pointer flex-shrink-0 ${
                            on ? 'bg-primary-500' : 'bg-background-300'
                          }`}
                          title={on ? 'Remover do canal' : 'Incluir no canal'}
                          aria-label={on ? `Remover ${t.label} do canal` : `Incluir ${t.label} no canal`}
                        >
                          <span
                            className={`absolute top-0.5 w-4 h-4 rounded-full bg-white transition-all ${
                              on ? 'left-[15px]' : 'left-0.5'
                            }`}
                          ></span>
                        </button>
                      </div>
                    );
                  })}
                </div>
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[10px] text-foreground-400 leading-relaxed">
                    Clique no nome de uma tabela para ver os registros dela dentro deste canal.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      navigate(`${MODULE_PATH.products}?channel_id=${site.id}`);
                    }}
                    className="inline-flex items-center gap-1 px-2 h-7 rounded-md border border-background-200/70 bg-background-50 text-[11px] font-semibold text-foreground-600 hover:text-primary-600 hover:border-primary-300 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    Abrir produtos do canal
                    <span className="w-3 h-3 flex items-center justify-center">
                      <i className="ri-arrow-right-up-line text-xs"></i>
                    </span>
                  </button>
                </div>
              </>
            )}
          </div>

          {notes && (
            <div className="rounded-lg bg-background-100 px-3 py-2 text-[11px] text-foreground-600 leading-relaxed">
              {notes}
            </div>
          )}
        </div>

        <div className="px-5 py-4 border-t border-background-200/70 flex flex-wrap items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={async () => {
              await onSync();
              await loadCounts();
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-[12px] font-semibold text-foreground-600 border border-background-200/70 rounded-lg hover:bg-background-100 transition-colors cursor-pointer whitespace-nowrap"
          >
            <span className="w-3.5 h-3.5 flex items-center justify-center"><i className="ri-refresh-line"></i></span>
            Receber tudo
          </button>
          <button
            type="button"
            onClick={onEdit}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-[12px] font-semibold bg-primary-500 text-background-50 rounded-lg hover:bg-primary-600 transition-colors cursor-pointer whitespace-nowrap"
          >
            <span className="w-3.5 h-3.5 flex items-center justify-center"><i className="ri-edit-line"></i></span>
            Editar canal
          </button>
        </div>
      </div>
    </div>
  );
}