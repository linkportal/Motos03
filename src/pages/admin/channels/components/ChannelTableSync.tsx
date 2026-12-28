import { useCallback, useState } from 'react';
import { apiNeon } from '@/lib/apiNeon';
import { useBrand } from '@/hooks/useBrand';
import { useWixIntegration, type WixSyncMode } from '@/hooks/useWixIntegration';
import { useChannelSync } from '@/hooks/useChannelSync';
import { extractErrorMessage } from '@/lib/db/utils';

/**
 * AÇÕES DE UMA TABELA RELACIONADA.
 *
 * Cada tabela do canal (Produtos, Categorias, Inbox, Cadastro, Pedidos) tem os
 * seus próprios botões Receber / Enviar e os seus próprios contadores. O
 * endereço, o ID, a chave, o país e a moeda são do canal e aparecem uma única
 * vez na ficha — nada disso se repete aqui.
 */
interface ChannelTableSyncProps {
  channelId: number;
  channelKey: string;
  table: string;
  /** Avisa a ficha do canal para recontar os registros depois de sincronizar. */
  onSynced?: () => void;
}

interface Counters {
  received: number;
  sent: number;
  failed: number;
  message: string | null;
  error: string | null;
}

const EMPTY: Counters = { received: 0, sent: 0, failed: 0, message: null, error: null };

/** Ações de recebimento do Wix por tabela. */
const WIX_RECEIVE: Record<string, WixSyncMode> = {
  products: 'pull',
  contacts: 'contacts',
  orders: 'orders',
  inbox: 'inbox',
};

const GENERIC_CHANNELS = ['nuvemshop', 'shopee', 'mercadolivre', 'bling'];

/** De onde esta tabela consegue ser recebida (null = não dá). */
export function receiveMode(channelKey: string, table: string): 'wix' | 'generic' | null {
  if (table === 'categories') return null;
  if (channelKey === 'wix') return WIX_RECEIVE[table] ? 'wix' : null;
  if (GENERIC_CHANNELS.includes(channelKey)) return table === 'products' ? 'generic' : null;
  return null;
}

/** Para onde esta tabela consegue ser enviada (null = não dá). */
function sendMode(channelKey: string, table: string): 'wix' | 'generic' | null {
  // Pedidos de venda: hoje só o Bling cria o pedido a partir dos pedidos aprovados.
  if (table === 'orders') return channelKey === 'bling' ? 'generic' : null;
  if (table !== 'products') return null;
  if (channelKey === 'wix') return 'wix';
  if (channelKey === 'shopee') return null;
  if (GENERIC_CHANNELS.includes(channelKey)) return 'generic';
  return null;
}

const btn =
  'inline-flex items-center gap-1 px-2 h-7 rounded-md border border-background-200/70 bg-background-50 text-[11px] font-medium text-foreground-600 hover:text-primary-600 hover:border-primary-300 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap';

const btnPrimary =
  'inline-flex items-center gap-1 px-2 h-7 rounded-md bg-primary-500 text-background-50 text-[11px] font-semibold hover:bg-primary-600 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap';

function CounterBar({ counters }: { counters: Counters }) {
  const hasNumbers = counters.received > 0 || counters.sent > 0 || counters.failed > 0;
  return (
    <div className="flex flex-col gap-0.5 items-start">
      <div className="flex items-center gap-1.5 flex-wrap">
        {counters.received > 0 && (
          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-green-100 text-green-700 text-[10px] font-semibold whitespace-nowrap">
            <i className="ri-download-cloud-line text-[10px]"></i>
            {counters.received}
          </span>
        )}
        {counters.sent > 0 && (
          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-primary-100 text-primary-700 text-[10px] font-semibold whitespace-nowrap">
            <i className="ri-upload-cloud-line text-[10px]"></i>
            {counters.sent}
          </span>
        )}
        {counters.failed > 0 && (
          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-red-100 text-red-700 text-[10px] font-semibold whitespace-nowrap">
            <i className="ri-error-warning-line text-[10px]"></i>
            {counters.failed}
          </span>
        )}
        {hasNumbers && (
          <span className="text-[10px] text-foreground-400 whitespace-nowrap">recebido(s) · enviado(s) · falha(s)</span>
        )}
      </div>
      {counters.message && <p className="text-[10px] leading-tight text-foreground-500">{counters.message}</p>}
      {counters.error && <p className="text-[10px] leading-tight text-red-600 max-w-[260px]">{counters.error}</p>}
    </div>
  );
}

/** Categorias: módulo próprio (a rotina de produtos não cuida delas). */
function CategoriesSync({ channelId, onSynced }: { channelId: number; onSynced?: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [counters, setCounters] = useState<Counters>(EMPTY);

  const run = useCallback(
    async (action: 'pull_categories' | 'push_categories') => {
      setBusy(action);
      setCounters((c) => ({ ...c, error: null, message: null }));
      try {
        const { data, error } = await apiNeon.functions.invoke('wix-sync-table', {
          body: { action, channel_id: channelId },
        });
        const res = (data || {}) as {
          ok?: boolean;
          error?: string;
          inserted?: number;
          created?: number;
          linked?: number;
          failed?: number;
          total?: number;
          note?: string | null;
        };
        if (error || res.error) {
          setCounters({
            received: 0,
            sent: 0,
            failed: 0,
            message: null,
            error: res.error || 'Falha ao sincronizar categorias.',
          });
          return;
        }
        const moved = action === 'pull_categories' ? res.inserted ?? 0 : res.created ?? 0;
        setCounters({
          received: action === 'pull_categories' ? moved : 0,
          sent: action === 'push_categories' ? moved : 0,
          failed: res.failed ?? 0,
          message: res.note || (res.total ? `${res.total} categoria(s) no canal.` : null),
          error: null,
        });
        onSynced?.();
      } catch (e) {
        setCounters({
          received: 0,
          sent: 0,
          failed: 0,
          message: null,
          error: extractErrorMessage(e),
        });
      } finally {
        setBusy(null);
      }
    },
    [channelId, onSynced]
  );

  return (
    <div className="flex flex-col gap-1 items-start sm:items-end">
      <div className="flex items-center gap-1.5 flex-wrap">
        <button
          type="button"
          onClick={() => run('pull_categories')}
          disabled={busy !== null}
          className={btn}
          title="Receber as categorias do Wix"
        >
          <span className={`w-3.5 h-3.5 flex items-center justify-center ${busy === 'pull_categories' ? 'animate-spin' : ''}`}>
            <i className={busy === 'pull_categories' ? 'ri-loader-4-line text-sm' : 'ri-download-cloud-2-line text-sm'}></i>
          </span>
          Receber
        </button>
        <button
          type="button"
          onClick={() => run('push_categories')}
          disabled={busy !== null}
          className={btnPrimary}
          title="Enviar as categorias para o Wix"
        >
          <span className={`w-3.5 h-3.5 flex items-center justify-center ${busy === 'push_categories' ? 'animate-spin' : ''}`}>
            <i className={busy === 'push_categories' ? 'ri-loader-4-line text-sm' : 'ri-upload-cloud-2-line text-sm'}></i>
          </span>
          Enviar
        </button>
      </div>
      <CounterBar counters={counters} />
    </div>
  );
}

/** Wix: cada tabela usa o módulo próprio do Wix. */
function WixTableSync({ channelId, table, onSynced }: Omit<ChannelTableSyncProps, 'channelKey'>) {
  const wix = useWixIntegration(channelId);
  const [counters, setCounters] = useState<Counters>(EMPTY);
  const canSend = sendMode('wix', table) === 'wix';
  const receiveAction = WIX_RECEIVE[table];

  const receive = useCallback(async () => {
    if (!receiveAction) return;
    setCounters((c) => ({ ...c, error: null, message: null }));
    const res = await wix.sync(receiveAction);
    if (!res.ok) {
      setCounters({ received: 0, sent: 0, failed: 0, message: null, error: res.error || 'Falha ao receber do Wix.' });
      return;
    }
    setCounters({
      received: (res.inserted ?? 0) + (res.updated ?? 0),
      sent: 0,
      failed: res.failed ?? 0,
      message: null,
      error: null,
    });
    onSynced?.();
  }, [receiveAction, wix, onSynced]);

  const send = useCallback(async () => {
    setCounters((c) => ({ ...c, error: null, message: null }));
    const res = await wix.sync('push');
    if (!res.ok) {
      setCounters({ received: 0, sent: 0, failed: 0, message: null, error: res.error || 'Falha ao enviar para o Wix.' });
      return;
    }
    setCounters({
      received: 0,
      sent: res.pushed ?? 0,
      failed: res.failed ?? 0,
      message: null,
      error: null,
    });
    onSynced?.();
  }, [wix, onSynced]);

  const busy = wix.syncing !== null;

  return (
    <div className="flex flex-col gap-1 items-start sm:items-end">
      <div className="flex items-center gap-1.5 flex-wrap">
        {receiveAction && (
          <button type="button" onClick={receive} disabled={busy} className={btn} title="Receber esta tabela do Wix">
            <span className={`w-3.5 h-3.5 flex items-center justify-center ${wix.syncing === receiveAction ? 'animate-spin' : ''}`}>
              <i className={wix.syncing === receiveAction ? 'ri-loader-4-line text-sm' : 'ri-download-cloud-2-line text-sm'}></i>
            </span>
            Receber
          </button>
        )}
        {canSend ? (
          <button type="button" onClick={send} disabled={busy} className={btnPrimary} title="Enviar esta tabela para o Wix">
            <span className={`w-3.5 h-3.5 flex items-center justify-center ${wix.syncing === 'push' ? 'animate-spin' : ''}`}>
              <i className={wix.syncing === 'push' ? 'ri-loader-4-line text-sm' : 'ri-upload-cloud-2-line text-sm'}></i>
            </span>
            Enviar
          </button>
        ) : (
          <span className="text-[10px] text-foreground-300 whitespace-nowrap">só recebe</span>
        )}
      </div>
      <CounterBar counters={counters} />
    </div>
  );
}

/** Nuvemshop / Shopee / Mercado Livre: rotina própria do canal. */
function GenericTableSync({
  channelId,
  channelKey,
  table,
  onSynced,
}: ChannelTableSyncProps) {
  const { brand } = useBrand();
  const sync = useChannelSync(channelKey, brand, channelId);
  const [counters, setCounters] = useState<Counters>(EMPTY);
  const canSend = sendMode(channelKey, table) === 'generic';
  const canReceive = receiveMode(channelKey, table) === 'generic';

  const receive = useCallback(async () => {
    setCounters((c) => ({ ...c, error: null, message: null }));
    try {
      const ok = await sync.pull();
      setCounters({
        received: ok ? 1 : 0,
        sent: 0,
        failed: 0,
        message: ok ? 'Recebimento concluído.' : null,
        error: ok ? null : sync.error || 'Falha ao receber do canal.',
      });
      if (ok) onSynced?.();
    } catch (e) {
      setCounters({ received: 0, sent: 0, failed: 0, message: null, error: extractErrorMessage(e) });
    }
  }, [sync, onSynced]);

  const send = useCallback(async () => {
    setCounters((c) => ({ ...c, error: null, message: null }));
    if (table === 'orders') {
      // Pedidos aprovados viram pedido de venda no canal.
      const res = await sync.pushOrders();
      setCounters({
        received: 0,
        sent: res.sent,
        failed: res.failed,
        message: res.skipped > 0 ? `${res.skipped} pedido(s) já enviado(s).` : null,
        error: res.lastError,
      });
      if (res.failed === 0) onSynced?.();
      return;
    }
    try {
      const ok = await sync.push();
      setCounters({
        received: 0,
        sent: ok ? 1 : 0,
        failed: 0,
        message: ok ? 'Envio concluído.' : null,
        error: ok ? null : sync.error || 'Falha ao enviar para o canal.',
      });
      if (ok) onSynced?.();
    } catch (e) {
      setCounters({ received: 0, sent: 0, failed: 0, message: null, error: extractErrorMessage(e) });
    }
  }, [sync, onSynced]);

  const busy = sync.busy !== null;

  return (
    <div className="flex flex-col gap-1 items-start sm:items-end">
      <div className="flex items-center gap-1.5 flex-wrap">
        <button type="button" onClick={receive} disabled={busy || !canReceive} className={`${btn} ${canReceive ? '' : 'hidden'}`} title="Receber esta tabela do canal">
          <span className={`w-3.5 h-3.5 flex items-center justify-center ${sync.busy === 'pull' ? 'animate-spin' : ''}`}>
            <i className={sync.busy === 'pull' ? 'ri-loader-4-line text-sm' : 'ri-download-cloud-2-line text-sm'}></i>
          </span>
          Receber
        </button>
        {canSend && (
          <button type="button" onClick={send} disabled={busy} className={btnPrimary} title="Enviar esta tabela para o canal">
            <span className={`w-3.5 h-3.5 flex items-center justify-center ${sync.busy === 'push' ? 'animate-spin' : ''}`}>
              <i className={sync.busy === 'push' ? 'ri-loader-4-line text-sm' : 'ri-upload-cloud-2-line text-sm'}></i>
            </span>
            Enviar
          </button>
        )}
      </div>
      <CounterBar counters={counters} />
    </div>
  );
}

export default function ChannelTableSync({ channelId, channelKey, table, onSynced }: ChannelTableSyncProps) {
  if (table === 'categories') {
    if (channelKey === 'wix') {
      return <CategoriesSync channelId={channelId} onSynced={onSynced} />;
    }
    return (
      <span className="text-[10px] text-foreground-400 leading-tight max-w-[220px] text-left sm:text-right">
        As categorias entram junto com os produtos na hora de receber.
      </span>
    );
  }

  if (channelKey === 'wix') {
    return <WixTableSync channelId={channelId} table={table} onSynced={onSynced} />;
  }

  if (GENERIC_CHANNELS.includes(channelKey)) {
    return <GenericTableSync channelId={channelId} channelKey={channelKey} table={table} onSynced={onSynced} />;
  }

  return (
    <span className="text-[10px] text-foreground-400 leading-tight max-w-[220px] text-left sm:text-right">
      Canal sem rotina automática — use o painel do canal.
    </span>
  );
}