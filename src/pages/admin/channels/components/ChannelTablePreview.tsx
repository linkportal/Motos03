import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiNeon } from '@/lib/apiNeon';
import { extractErrorMessage } from '@/lib/db/utils';
import {
  importChannelTables,
  importSummary,
  type ChannelImportResult,
  type ChannelTableKey,
} from '@/hooks/useChannelImport';

/**
 * Prévia de UMA das cinco tabelas DENTRO do canal.
 *
 * Tudo aqui é filtrado pelo `channel_id` do canal aberto: produtos que vieram
 * (ou foram enviados) por ele, categorias, contatos, pedidos e inbox dele.
 * Nada é contado de outro canal.
 */
interface ChannelTablePreviewProps {
  channelId: number;
  table: string;
  /** Conexão do canal — define de onde os dados são recebidos. */
  channelKey?: string;
  onBack: () => void;
  /** Avisa o painel do canal para recontar as tabelas. */
  onImported?: (result: ChannelImportResult) => void;
}

interface PreviewRow {
  id: number;
  title: string;
  detail: string;
  meta: string;
}

const MODULE_PATH: Record<string, string> = {
  products: '/admin/products',
  categories: '/admin/categories',
  inbox: '/admin/crm/inbox',
  contacts: '/admin/customers',
  orders: '/admin/orders',
};

const MODULE_LABEL: Record<string, string> = {
  products: 'Abrir Produtos',
  categories: 'Abrir Categorias',
  inbox: 'Abrir Inbox',
  contacts: 'Abrir Contatos',
  orders: 'Abrir Pedidos',
};

const TABLE_LABEL: Record<string, string> = {
  products: 'Produtos',
  categories: 'Categorias',
  inbox: 'Inbox',
  contacts: 'Contatos',
  orders: 'Pedidos',
};

function money(value: unknown, currency: string): string {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  try {
    return new Intl.NumberFormat('pt-BR', {
      style: 'currency',
      currency: currency || 'BRL',
    }).format(n);
  } catch {
    return `${currency} ${n.toFixed(2)}`;
  }
}

function shortDate(value: unknown): string {
  if (!value) return '—';
  const d = new Date(String(value));
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit' });
}

const STATUS_LABEL: Record<string, string> = {
  pending_payment: 'Aguardando pagamento',
  paid: 'Pago',
  processing: 'Em preparo',
  shipped: 'Enviado',
  delivered: 'Entregue',
  cancelled: 'Cancelado',
  refunded: 'Reembolsado',
  active: 'Ativo',
  inactive: 'Inativo',
  draft: 'Rascunho',
};

export default function ChannelTablePreview({
  channelId,
  table,
  channelKey = 'wix',
  onBack,
  onImported,
}: ChannelTablePreviewProps) {
  const [rows, setRows] = useState<PreviewRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const receive = useCallback(async () => {
    setImporting(true);
    setNotice(null);
    setError(null);
    try {
      const result = await importChannelTables(channelId, channelKey, [table as ChannelTableKey]);
      if (result.errors.length > 0) {
        setError(result.errors.join(' · '));
      } else {
        setNotice(importSummary(result));
      }
      onImported?.(result);
    } catch (e) {
      setError(extractErrorMessage(e));
    } finally {
      setImporting(false);
    }
  }, [channelId, channelKey, table, onImported]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      let out: PreviewRow[] = [];

      if (table === 'products') {
        const { data: links, error: linkErr } = await apiNeon
          .from('product_channel_links')
          .select('product_id')
          .eq('channel_id', channelId)
          .limit(300);
        if (linkErr) throw linkErr;
        const ids = (links || [])
          .map((l) => Number((l as { product_id: number }).product_id))
          .filter((n) => Number.isFinite(n));
        if (ids.length > 0) {
          const { data, error: prodErr } = await apiNeon
            .from('product_items')
            .select('id, name, price, currency, status, stock')
            .in('id', ids)
            .order('name', { ascending: true })
            .limit(200);
          if (prodErr) throw prodErr;
          out = ((data || []) as Record<string, unknown>[]).map((p) => ({
            id: Number(p.id),
            title: String(p.name || `Produto #${p.id}`),
            detail: money(p.price, String(p.currency || 'BRL')),
            meta: `${STATUS_LABEL[String(p.status)] || String(p.status || '—')} · estoque ${p.stock ?? 0}`,
          }));
        }
      }

      if (table === 'categories') {
        const { data, error: err } = await apiNeon
          .from('product_categories')
          .select('id, name, created_at')
          .eq('channel_id', channelId)
          .order('name', { ascending: true })
          .limit(200);
        if (err) throw err;
        out = ((data || []) as Record<string, unknown>[]).map((c) => ({
          id: Number(c.id),
          title: String(c.name || `Categoria #${c.id}`),
          detail: '',
          meta: `Criada em ${shortDate(c.created_at)}`,
        }));
      }

      if (table === 'contacts') {
        const { data, error: err } = await apiNeon
          .from('contacts')
          .select('id, name, contact_name, email, phone, created_at')
          .eq('channel_id', channelId)
          .order('name', { ascending: true })
          .limit(200);
        if (err) throw err;
        out = ((data || []) as Record<string, unknown>[]).map((c) => ({
          id: Number(c.id),
          title: String(c.name || c.contact_name || `Contato #${c.id}`),
          detail: String(c.email || c.phone || ''),
          meta: `Desde ${shortDate(c.created_at)}`,
        }));
      }

      if (table === 'orders') {
        const { data, error: err } = await apiNeon
          .from('order_headers')
          .select('id, status, currency, created_at')
          .eq('channel_id', channelId)
          .order('created_at', { ascending: false })
          .limit(200);
        if (err) throw err;
        out = ((data || []) as Record<string, unknown>[]).map((o) => ({
          id: Number(o.id),
          title: `Pedido #${o.id}`,
          detail: String(o.currency || ''),
          meta: `${STATUS_LABEL[String(o.status)] || String(o.status || '—')} · ${shortDate(o.created_at)}`,
        }));
      }

      if (table === 'inbox') {
        const { data, error: err } = await apiNeon
          .from('crm_interactions')
          .select('id, type, content, created_at')
          .eq('channel_id', channelId)
          .order('created_at', { ascending: false })
          .limit(200);
        if (err) throw err;
        out = ((data || []) as Record<string, unknown>[]).map((i) => ({
          id: Number(i.id),
          title: String(i.type || 'Interação'),
          detail: String(i.content || '').slice(0, 90),
          meta: shortDate(i.created_at),
        }));
      }

      setRows(out);
    } catch (e) {
      setError(extractErrorMessage(e));
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [channelId, table]);

  useEffect(() => {
    load();
  }, [load]);

  const label = TABLE_LABEL[table] || table;

  return (
    <div>
      <div className="flex items-center justify-between gap-2 mb-2 flex-wrap">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1 px-2 h-7 rounded-md border border-background-200/70 bg-background-50 text-[11px] font-medium text-foreground-600 hover:text-primary-600 hover:border-primary-300 transition-colors cursor-pointer whitespace-nowrap"
          >
            <span className="w-3.5 h-3.5 flex items-center justify-center">
              <i className="ri-arrow-left-s-line text-sm"></i>
            </span>
            Voltar
          </button>
          {table !== 'categories' && (
            <button
              type="button"
              onClick={receive}
              disabled={importing}
              className="inline-flex items-center gap-1 px-2 h-7 rounded-md bg-primary-500 text-background-50 text-[11px] font-semibold hover:bg-primary-600 disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap"
              title="Receber esta tabela do canal (só os dados deste canal)"
            >
              <span className={`w-3.5 h-3.5 flex items-center justify-center ${importing ? 'animate-spin' : ''}`}>
                <i className={importing ? 'ri-loader-4-line' : 'ri-download-cloud-line'}></i>
              </span>
              {importing ? 'Recebendo...' : 'Receber'}
            </button>
          )}
        </div>
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-foreground-500 truncate">
            {label} deste canal
          </span>
          {loading && (
            <span className="w-3.5 h-3.5 flex items-center justify-center text-foreground-400 animate-spin">
              <i className="ri-loader-4-line"></i>
            </span>
          )}
          <span className="inline-flex items-center px-1.5 py-0.5 rounded-full bg-background-100 text-[10px] font-semibold text-foreground-600 whitespace-nowrap">
            {rows.length}
          </span>
        </div>
      </div>

      {notice && (
        <div className="mb-2 flex items-start gap-2 px-2.5 py-2 rounded-lg text-[11px] bg-green-50 text-green-700 border border-green-200">
          <span className="w-3.5 h-3.5 flex items-center justify-center flex-shrink-0 mt-0.5">
            <i className="ri-checkbox-circle-line"></i>
          </span>
          <span className="flex-1 leading-relaxed">{notice}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-green-700 hover:text-green-900 cursor-pointer flex-shrink-0"
            aria-label="Fechar aviso"
          >
            <i className="ri-close-line"></i>
          </button>
        </div>
      )}

      {error && (
        <div className="mb-2 flex items-start gap-2 px-2.5 py-2 rounded-lg text-[11px] bg-red-50 text-red-700 border border-red-200">
          <span className="w-3.5 h-3.5 flex items-center justify-center flex-shrink-0 mt-0.5">
            <i className="ri-error-warning-line"></i>
          </span>
          <span className="flex-1 leading-relaxed">{error}</span>
          <button
            type="button"
            onClick={load}
            className="text-red-600 hover:text-red-800 cursor-pointer flex-shrink-0 whitespace-nowrap"
          >
            Tentar de novo
          </button>
        </div>
      )}

      <div className="rounded-xl border border-background-200/70 overflow-hidden">
        {!loading && rows.length === 0 ? (
          <div className="px-3 py-6 text-center">
            <span className="w-8 h-8 mx-auto mb-2 flex items-center justify-center rounded-lg bg-background-100 text-foreground-400">
              <i className="ri-inbox-2-line"></i>
            </span>
            <p className="text-xs font-medium text-foreground-700">Nenhum registro deste canal em {label.toLowerCase()}</p>
            <p className="text-[10px] text-foreground-400 mt-0.5 leading-relaxed">
              Rode a sincronização deste canal para preencher esta tabela.
            </p>
          </div>
        ) : (
          <div className="max-h-64 overflow-y-auto divide-y divide-background-200/60">
            {rows.map((r) => (
              <div key={`${table}-${r.id}`} className="flex items-center gap-3 px-3 py-2">
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-medium text-foreground-800 truncate">{r.title}</p>
                  <p className="text-[10px] text-foreground-400 truncate">{r.detail || '—'}</p>
                </div>
                <span className="text-[10px] text-foreground-500 whitespace-nowrap flex-shrink-0">{r.meta}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="mt-2 flex items-center justify-between gap-2">
        <p className="text-[10px] text-foreground-400 leading-relaxed">
          Mostrando só o que é deste canal.
        </p>
        <Link
          to={`${MODULE_PATH[table] || '/admin/channels'}?channel_id=${channelId}`}
          className="inline-flex items-center gap-1 px-2.5 h-7 rounded-md border border-background-200/70 bg-background-50 text-[11px] font-semibold text-foreground-600 hover:text-primary-600 hover:border-primary-300 transition-colors cursor-pointer whitespace-nowrap"
        >
          {MODULE_LABEL[table] || 'Abrir módulo'}
          <span className="w-3 h-3 flex items-center justify-center">
            <i className="ri-arrow-right-up-line text-xs"></i>
          </span>
        </Link>
      </div>
    </div>
  );
}