import { useCallback, useEffect, useState } from 'react';
import { apiNeon } from '@/lib/apiNeon';

/**
 * SINCRONIZAÇÃO POR TABELA — um cartão por assunto.
 *
 * As 5 tabelas do negócio (Categorias, Produtos, Inbox, Cadastro e Pedidos)
 * aparecem separadas, cada uma com os seus próprios botões:
 *   Receber  — traz do canal para cá
 *   Enviar   — manda daqui para o canal
 *   Excluir  — apaga SOMENTE aquela tabela no site do canal
 *
 * Nada é apagado aqui dentro do sistema: a exclusão acontece do outro lado,
 * e a próxima sincronização cuida de manter os dois lados iguais.
 */
interface ChannelTableSyncPanelProps {
  channelId?: number;
  channelName: string;
  siteUrl?: string;
}

type EntityKey = 'categories' | 'products' | 'inbox' | 'contacts' | 'orders';

interface Call {
  fn: string;
  action: string;
  extra?: Record<string, unknown>;
}

interface RowDef {
  key: EntityKey;
  label: string;
  icon: string;
  pull: Call;
  push: Call | null;
  remove: Call;
  pushNote?: string;
}

const ROWS: RowDef[] = [
  {
    key: 'categories',
    label: 'Categorias',
    icon: 'ri-price-tag-3-line',
    pull: { fn: 'wix-sync-table', action: 'pull_categories' },
    push: { fn: 'wix-sync-table', action: 'push_categories' },
    remove: { fn: 'wix-sync-table', action: 'delete_entity', extra: { entity: 'categories' } },
  },
  {
    key: 'products',
    label: 'Produtos',
    icon: 'ri-shopping-bag-3-line',
    pull: { fn: 'wix-products', action: 'pull' },
    push: { fn: 'wix-products', action: 'push' },
    remove: {
      fn: 'wix-products',
      action: 'delete_all',
      extra: { delete_categories: false },
    },
  },
  {
    key: 'inbox',
    label: 'Inbox',
    icon: 'ri-chat-3-line',
    pull: { fn: 'wix-integration', action: 'inbox' },
    push: null,
    pushNote: 'As respostas são enviadas pelo CRM/WhatsApp daqui do sistema.',
    remove: { fn: 'wix-sync-table', action: 'delete_entity', extra: { entity: 'inbox' } },
  },
  {
    key: 'contacts',
    label: 'Cadastro',
    icon: 'ri-user-3-line',
    pull: { fn: 'wix-integration', action: 'contacts' },
    push: { fn: 'wix-sync-table', action: 'push_contacts' },
    remove: { fn: 'wix-sync-table', action: 'delete_entity', extra: { entity: 'contacts' } },
  },
  {
    key: 'orders',
    label: 'Pedidos',
    icon: 'ri-file-list-3-line',
    pull: { fn: 'wix-integration', action: 'orders' },
    push: null,
    pushNote: 'Pedidos nascem no site do canal e chegam aqui para atendimento.',
    remove: { fn: 'wix-sync-table', action: 'delete_entity', extra: { entity: 'orders' } },
  },
];

interface Counts {
  categories?: number;
  products?: number;
  contacts?: number;
  orders?: number;
  inbox?: number;
}

interface ActionResponse {
  ok?: boolean;
  error?: string;
  inserted?: number;
  created?: number;
  updated?: number;
  linked?: number;
  skipped?: number;
  deleted?: number;
  failed?: number;
  total?: number;
  adopted?: number;
  source?: string | null;
  note?: string | null;
  failures?: { name: string; reason: string; product_id?: number; kind?: string }[];
  attempts?: { path: string; status: number | null; ok: boolean; detail?: string | null }[];
}

const num = (v: unknown): number => (Number.isFinite(Number(v)) ? Number(v) : 0);

export default function ChannelTableSyncPanel({
  channelId,
  channelName,
  siteUrl,
}: ChannelTableSyncPanelProps) {
  const [counts, setCounts] = useState<Counts>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [messages, setMessages] = useState<Partial<Record<EntityKey, string>>>({});
  const [errors, setErrors] = useState<Partial<Record<EntityKey, string>>>({});
  const [failures, setFailures] = useState<
    Partial<Record<EntityKey, { name: string; reason: string; product_id?: number; kind?: string }[]>>
  >({});
  const [confirming, setConfirming] = useState<EntityKey | null>(null);
  const [priceDrafts, setPriceDrafts] = useState<Record<number, string>>({});
  const [fixing, setFixing] = useState<number | null>(null);

  const loadCounts = useCallback(async () => {
    if (!channelId) return;
    try {
      const { data } = await apiNeon.functions.invoke('wix-sync-table', {
        body: { action: 'counts', channel_id: channelId },
      });
      const res = (data || {}) as Counts;
      setCounts({
        categories: num(res.categories),
        products: num(res.products),
        contacts: num(res.contacts),
        orders: num(res.orders),
        inbox: num(res.inbox),
      });
    } catch {
      setCounts({});
    }
  }, [channelId]);

  useEffect(() => {
    loadCounts();
  }, [loadCounts]);

  const readError = async (fnError: unknown): Promise<string> => {
    let message = fnError instanceof Error ? fnError.message : 'Não foi possível falar com o canal.';
    try {
      const ctx = (fnError as { context?: Response }).context;
      if (ctx) {
        const text = await ctx.clone().text();
        if (text) {
          try {
            const parsed = JSON.parse(text) as { error?: string; message?: string };
            message = parsed?.error || parsed?.message || text.slice(0, 300);
          } catch {
            message = text.slice(0, 300);
          }
        }
      }
    } catch {
      // mantém a mensagem original
    }
    return message;
  };

  const describe = (row: RowDef, res: ActionResponse, mode: 'pull' | 'push' | 'remove'): string => {
    if (mode === 'remove') {
      const parts = [
        `${res.deleted ?? 0} item(ns) removido(s) no canal`,
        (res.failed ?? 0) > 0 ? `${res.failed} com falha` : '',
        (res.total ?? 0) > 0 ? `de ${res.total}` : '',
      ].filter(Boolean);
      return parts.join(' ');
    }
    if (mode === 'push') {
      const parts = [
        res.created ? `${res.created} criado(s)` : '',
        res.linked ? `${res.linked} já vinculado(s)` : '',
        res.failed ? `${res.failed} com falha` : '',
      ].filter(Boolean);
      return parts.length ? parts.join(', ') : 'Nada novo para enviar.';
    }
    const parts = [
      res.inserted ? `${res.inserted} novo(s)` : '',
      res.adopted ? `${res.adopted} adotado(s)` : '',
      res.updated ? `${res.updated} atualizado(s)` : '',
      res.linked ? `${res.linked} vinculado(s)` : '',
      res.skipped ? `${res.skipped} já existente(s)` : '',
    ].filter(Boolean);
    const head = parts.length ? parts.join(', ') : 'Nada novo por aqui.';
    return `${head}${res.total ? ` (de ${res.total} no canal)` : ''}.`;
  };

  const run = async (row: RowDef, mode: 'pull' | 'push' | 'remove') => {
    if (!channelId) return;
    const call = mode === 'pull' ? row.pull : mode === 'push' ? row.push : row.remove;
    if (!call) return;
    const key = `${row.key}-${mode}`;
    setBusy(key);
    setMessages((prev) => ({ ...prev, [row.key]: '' }));
    setErrors((prev) => ({ ...prev, [row.key]: '' }));
    setFailures((prev) => ({ ...prev, [row.key]: [] }));
    try {
      const { data, error: fnError } = await apiNeon.functions.invoke(call.fn, {
        body: {
          action: call.action,
          channel_id: channelId,
          ...(mode === 'remove' ? { confirm: true } : {}),
          ...(call.extra || {}),
        },
      });
      if (fnError) {
        const message = await readError(fnError);
        setErrors((prev) => ({ ...prev, [row.key]: message }));
        return;
      }
      const res = (data || {}) as ActionResponse;
      if (res.error) {
        setErrors((prev) => ({ ...prev, [row.key]: res.error }));
        return;
      }
      const text = [describe(row, res, mode), res.note || '', res.source ? `Via ${res.source}.` : '']
        .filter(Boolean)
        .join(' ');
      setMessages((prev) => ({ ...prev, [row.key]: text }));
      setFailures((prev) => ({ ...prev, [row.key]: res.failures ?? [] }));
      if (mode === 'remove') setConfirming(null);
      loadCounts();
    } catch (e) {
      setErrors((prev) => ({
        ...prev,
        [row.key]: e instanceof Error ? e.message : 'Falha ao falar com o canal.',
      }));
    } finally {
      setBusy(null);
    }
  };

  /** Corrige o preço de um produto sem preço e reenvia só ele ao canal. */
  const fixPrice = async (productId: number) => {
    if (!channelId) return;
    const typed = String(priceDrafts[productId] ?? '').replace(',', '.').trim();
    const price = Number(typed);
    if (!Number.isFinite(price) || price <= 0) {
      setErrors((prev) => ({
        ...prev,
        products: 'Digite um preço maior que zero (ex.: 129.90).',
      }));
      return;
    }
    setFixing(productId);
    setErrors((prev) => ({ ...prev, products: '' }));
    try {
      const { data, error: fnError } = await apiNeon.functions.invoke('wix-products', {
        body: { action: 'set_price_and_push', channel_id: channelId, product_id: productId, price },
      });
      if (fnError) {
        const message = await readError(fnError);
        setErrors((prev) => ({ ...prev, products: message }));
        return;
      }
      const res = (data || {}) as { ok?: boolean; error?: string };
      if (res.error) {
        setErrors((prev) => ({ ...prev, products: res.error || '' }));
        return;
      }
      setFailures((prev) => ({
        ...prev,
        products: (prev.products ?? []).filter((f) => f.product_id !== productId),
      }));
      setPriceDrafts((prev) => {
        const next = { ...prev };
        delete next[productId];
        return next;
      });
      setMessages((prev) => ({
        ...prev,
        products: 'Preço salvo e produto enviado ao canal.',
      }));
      loadCounts();
    } catch (e) {
      setErrors((prev) => ({
        ...prev,
        products: e instanceof Error ? e.message : 'Não foi possível enviar o produto.',
      }));
    } finally {
      setFixing(null);
    }
  };

  if (!channelId) {
    return (
      <div className="min-w-0 sm:col-span-2 rounded-lg border border-background-200/70 bg-background-100/60 px-3 py-2.5">
        <p className="text-[11px] font-semibold text-foreground-700 flex items-center gap-1.5">
          <span className="w-3.5 h-3.5 flex items-center justify-center text-primary-600">
            <i className="ri-refresh-line"></i>
          </span>
          Sincronização por tabela
        </p>
        <p className="text-[10px] text-foreground-500 leading-relaxed mt-1">
          Salve o canal primeiro para sincronizar Categorias, Produtos, Inbox, Cadastro e Pedidos.
        </p>
      </div>
    );
  }

  return (
    <div className="min-w-0 sm:col-span-2 rounded-lg border border-background-200/70 bg-background-100/50 px-3 py-3">
      <div className="flex items-start justify-between gap-2 flex-wrap">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold text-foreground-800 flex items-center gap-1.5">
            <span className="w-3.5 h-3.5 flex items-center justify-center text-primary-600">
              <i className="ri-refresh-line"></i>
            </span>
            Sincronização por tabela — {channelName}
          </p>
          <p className="text-[10px] text-foreground-500 leading-relaxed mt-0.5">
            Cada tabela tem os seus próprios botões. O sistema é a origem:{' '}
            {siteUrl ? siteUrl.replace(/^https?:\/\//, '') : 'o canal'} recebe o que enviarmos e
            devolve o que criarmos lá.
          </p>
        </div>
        <button
          type="button"
          onClick={loadCounts}
          className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[10px] font-semibold text-foreground-600 border border-background-200/70 bg-background-50 hover:bg-background-100 transition-colors cursor-pointer whitespace-nowrap"
        >
          <span className="w-3 h-3 flex items-center justify-center">
            <i className="ri-refresh-line"></i>
          </span>
          Atualizar números
        </button>
      </div>

      <div className="mt-2 space-y-1.5">
        {ROWS.map((row) => {
          const total = counts[row.key] ?? 0;
          const isConfirming = confirming === row.key;
          return (
            <div
              key={row.key}
              className="rounded-lg border border-background-200/70 bg-background-50 px-2.5 py-2"
            >
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="w-6 h-6 rounded-md bg-primary-50 text-primary-600 flex items-center justify-center flex-shrink-0">
                    <i className={`${row.icon} text-[13px]`}></i>
                  </span>
                  <div className="min-w-0">
                    <p className="text-[11px] font-semibold text-foreground-800 leading-tight">
                      {row.label}
                    </p>
                    <p className="text-[10px] text-foreground-400 leading-tight">
                      {total} registro(s) neste canal
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-1 flex-wrap">
                  <button
                    type="button"
                    onClick={() => run(row, 'pull')}
                    disabled={busy !== null}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[10px] font-semibold text-foreground-700 border border-background-200/70 bg-background-50 hover:bg-background-100 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-40"
                  >
                    <span className={`w-3 h-3 flex items-center justify-center ${busy === `${row.key}-pull` ? 'animate-spin' : ''}`}>
                      <i className={busy === `${row.key}-pull` ? 'ri-loader-4-line' : 'ri-download-2-line'}></i>
                    </span>
                    Receber
                  </button>

                  <button
                    type="button"
                    onClick={() => run(row, 'push')}
                    disabled={busy !== null || !row.push}
                    title={row.push ? undefined : row.pushNote}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[10px] font-semibold text-foreground-700 border border-background-200/70 bg-background-50 hover:bg-background-100 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-40"
                  >
                    <span className={`w-3 h-3 flex items-center justify-center ${busy === `${row.key}-push` ? 'animate-spin' : ''}`}>
                      <i className={busy === `${row.key}-push` ? 'ri-loader-4-line' : 'ri-upload-2-line'}></i>
                    </span>
                    Enviar
                  </button>

                  <button
                    type="button"
                    onClick={() => setConfirming(isConfirming ? null : row.key)}
                    disabled={busy !== null}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[10px] font-semibold text-red-700 border border-red-200 bg-red-50 hover:bg-red-100 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-40"
                  >
                    <span className="w-3 h-3 flex items-center justify-center">
                      <i className="ri-delete-bin-6-line"></i>
                    </span>
                    Excluir
                  </button>
                </div>
              </div>

              {!row.push && row.pushNote && (
                <p className="text-[10px] text-foreground-400 leading-relaxed mt-1">{row.pushNote}</p>
              )}

              {isConfirming && (
                <div className="mt-1.5 rounded-md border border-red-200 bg-red-50 px-2 py-1.5">
                  <p className="text-[10px] text-red-800 leading-relaxed">
                    Apagar <strong>somente {row.label}</strong> no site do canal? Isso não apaga nada
                    aqui no sistema. Não tem volta do outro lado.
                  </p>
                  <div className="flex items-center justify-end gap-1.5 mt-1">
                    <button
                      type="button"
                      onClick={() => setConfirming(null)}
                      disabled={busy !== null}
                      className="px-2 py-1 rounded-md text-[10px] font-medium text-foreground-600 border border-background-200/70 bg-background-50 hover:bg-background-100 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-40"
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      onClick={() => run(row, 'remove')}
                      disabled={busy !== null}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[10px] font-semibold text-white bg-red-600 hover:bg-red-700 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-40"
                    >
                      <span className={`w-3 h-3 flex items-center justify-center ${busy === `${row.key}-remove` ? 'animate-spin' : ''}`}>
                        <i className={busy === `${row.key}-remove` ? 'ri-loader-4-line' : 'ri-delete-bin-6-line'}></i>
                      </span>
                      {busy === `${row.key}-remove` ? 'Apagando...' : `Apagar ${row.label}`}
                    </button>
                  </div>
                </div>
              )}

              {messages[row.key] && (
                <p className="text-[10px] text-emerald-700 leading-relaxed mt-1 break-words">
                  {messages[row.key]}
                </p>
              )}
              {errors[row.key] && (
                <p className="text-[10px] text-red-700 leading-relaxed mt-1 break-words">
                  {errors[row.key]}
                </p>
              )}
              {(failures[row.key] ?? []).length > 0 && (
                <ul className="mt-1 space-y-0.5">
                  {(failures[row.key] ?? []).slice(0, 5).map((f) => (
                    <li
                      key={`${f.name}-${f.reason}`}
                      className="text-[10px] text-red-600 leading-relaxed break-words"
                    >
                      <span className="font-semibold">{f.name}</span>: {f.reason}
                      {row.key === 'products' && f.product_id && /preç/i.test(f.reason) && (
                        <div className="flex items-center gap-1 mt-1">
                          <input
                            type="text"
                            inputMode="decimal"
                            value={priceDrafts[f.product_id] ?? ''}
                            onChange={(e) =>
                              setPriceDrafts((prev) => ({
                                ...prev,
                                [f.product_id as number]: e.target.value,
                              }))
                            }
                            placeholder="Preço ex.: 129.90"
                            aria-label={`Preço de ${f.name}`}
                            className="box-border min-w-0 w-28 px-1.5 py-1 text-[10px] text-foreground-800 rounded border border-background-200 bg-background-50 focus:outline-none focus:border-primary-400"
                          />
                          <button
                            type="button"
                            onClick={() => fixPrice(f.product_id as number)}
                            disabled={fixing !== null}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[10px] font-semibold text-white bg-primary-600 hover:bg-primary-700 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-40"
                          >
                            <span
                              className={`w-3 h-3 flex items-center justify-center ${fixing === f.product_id ? 'animate-spin' : ''}`}
                            >
                              <i
                                className={
                                  fixing === f.product_id ? 'ri-loader-4-line' : 'ri-send-plane-line'
                                }
                              ></i>
                            </span>
                            {fixing === f.product_id ? 'Enviando...' : 'Salvar e enviar'}
                          </button>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}