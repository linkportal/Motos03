import { useCallback, useEffect, useMemo, useState } from 'react';
import { apiNeon } from '@/lib/apiNeon';
import { exportCsv } from '@/utils/csv';

const PAGE_SIZE = 20;

const FALLBACK_PLATAFORMAS = ['Loja', 'CRM', 'B2B', 'WhatsApp', 'Marketplace'];

const PLATAFORMA_BADGE: Record<string, string> = {
  loja: 'bg-primary-100 text-primary-700',
  crm: 'bg-secondary-100 text-secondary-800',
  b2b: 'bg-accent-100 text-accent-800',
  whatsapp: 'bg-green-100 text-green-700',
  marketplace: 'bg-background-200 text-foreground-700',
};

const PLATAFORMA_ICON: Record<string, string> = {
  loja: 'ri-store-2-line',
  crm: 'ri-contacts-book-line',
  b2b: 'ri-building-2-line',
  whatsapp: 'ri-whatsapp-line',
  marketplace: 'ri-shopping-bag-3-line',
};

interface ContactRow {
  id: number;
  name: string | null;
  company: string | null;
  email: string | null;
  phone: string | null;
  document: string | null;
  city: string | null;
  state: string | null;
  country: string | null;
  currency: string | null;
  plataforma: string | null;
  canal: string | null;
  status: string | null;
  created_at: string | null;
}

interface Props {
  onTotalChange?: (total: number) => void;
}

const HEAD_CLASS =
  'px-4 py-2.5 text-left text-[10px] uppercase tracking-wider text-foreground-500 font-semibold whitespace-nowrap';

interface SortHeadProps {
  label: string;
  column: string;
  activeKey: string | null;
  dir: 'asc' | 'desc';
  onSort: (column: string) => void;
}

function SortHead({ label, column, activeKey, dir, onSort }: SortHeadProps) {
  const active = activeKey === column;
  return (
    <th className={HEAD_CLASS}>
      <button
        type="button"
        onClick={() => onSort(column)}
        title={`Ordenar por ${label}`}
        className="inline-flex items-center gap-1 whitespace-nowrap cursor-pointer select-none hover:text-foreground-900 uppercase tracking-wider"
      >
        {label}
        {active ? (
          <span className="w-3.5 h-3.5 flex items-center justify-center text-primary-600">
            <i className={`${dir === 'asc' ? 'ri-arrow-up-s-line' : 'ri-arrow-down-s-line'} text-sm`}></i>
          </span>
        ) : (
          <span className="w-3.5 h-3.5 flex items-center justify-center text-foreground-300">
            <i className="ri-arrow-up-down-line text-[10px]"></i>
          </span>
        )}
      </button>
    </th>
  );
}

function sortValueOf(row: ContactRow, column: string): string | number | null {
  switch (column) {
    case 'plataforma':
      return plataformaKey(row.plataforma);
    case 'id':
      return row.id;
    case 'name':
      return row.name || row.company || '';
    case 'email':
      return row.email || '';
    case 'phone':
      return row.phone || '';
    case 'document':
      return row.document || '';
    case 'city':
      return row.city || '';
    case 'state':
      return row.state || '';
    case 'country':
      return row.country || '';
    case 'canal':
      return row.canal || '';
    case 'status':
      return statusLabel(row.status);
    case 'created_at':
      return row.created_at ? new Date(row.created_at).getTime() : null;
    default:
      return null;
  }
}

function fmtDate(value: string | null): string {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
}

function statusLabel(value: string | null): string {
  const v = (value || '').toLowerCase();
  if (!v || v === 'active' || v === 'ativo') return 'ativo';
  if (v === 'inactive' || v === 'inativo') return 'inativo';
  return v;
}

function plataformaKey(value: string | null): string {
  return (value || '').trim().toLowerCase();
}

export default function UnifiedCustomersView({ onTotalChange }: Props) {
  const [rows, setRows] = useState<ContactRow[]>([]);
  const [serverTotal, setServerTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [platformFilter, setPlatformFilter] = useState('all');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [sortKey, setSortKey] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [editingId, setEditingId] = useState<number | null>(null);
  const [draftPlataforma, setDraftPlataforma] = useState('');
  const [draftCanal, setDraftCanal] = useState('');
  const [savingId, setSavingId] = useState<number | null>(null);
  const [rowError, setRowError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportMsg, setExportMsg] = useState<string | null>(null);

  const fetchRows = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      // O servidor devolve a tabela inteira numa única resposta, paginando por dentro.
      const res = await apiNeon.functions.invoke('admin-read', {
        body: { action: 'listAll', table: 'contacts', orderColumn: 'id', orderAscending: false },
      });
      if (res.error) throw new Error(res.error.message || 'Falha ao consultar contatos');
      const payload = res.data as { rows?: ContactRow[]; count?: number; error?: string } | null;
      if (payload?.error) throw new Error(payload.error);
      const list = payload?.rows || [];
      setRows(list);
      setServerTotal(typeof payload?.count === 'number' ? payload.count : list.length);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Erro ao carregar contatos');
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchRows();
  }, [fetchRows]);

  const plataformas = useMemo(() => {
    const found = new Set<string>();
    rows.forEach((r) => {
      const name = (r.plataforma || '').trim();
      if (name) found.add(name);
    });
    FALLBACK_PLATAFORMAS.forEach((p) => {
      if (!Array.from(found).some((f) => f.toLowerCase() === p.toLowerCase())) found.add(p);
    });
    return Array.from(found).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [rows]);

  const countsByPlatform = useMemo(() => {
    const map = new Map<string, number>();
    rows.forEach((r) => {
      const key = plataformaKey(r.plataforma) || 'sem-plataforma';
      map.set(key, (map.get(key) || 0) + 1);
    });
    return map;
  }, [rows]);

  const filtered = useMemo<ContactRow[]>(() => {
    const term = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (platformFilter !== 'all' && plataformaKey(r.plataforma) !== platformFilter) return false;
      if (!term) return true;
      return [r.name, r.company, r.email, r.phone, r.document, r.city, r.state, r.canal, r.plataforma]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(term);
    });
  }, [rows, platformFilter, search]);

  const sorted = useMemo<ContactRow[]>(() => {
    if (!sortKey) return filtered;
    const list = [...filtered];
    list.sort((a, b) => {
      const av = sortValueOf(a, sortKey);
      const bv = sortValueOf(b, sortKey);
      if (av === null || av === '') return 1;
      if (bv === null || bv === '') return -1;
      const cmp =
        typeof av === 'number' && typeof bv === 'number'
          ? av - bv
          : String(av).localeCompare(String(bv), 'pt-BR', { numeric: true });
      return sortDir === 'asc' ? cmp : -cmp;
    });
    return list;
  }, [filtered, sortKey, sortDir]);

  const handleSort = (column: string) => {
    if (sortKey === column) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(column);
      setSortDir('asc');
    }
  };

  useEffect(() => {
    setPage(0);
  }, [platformFilter, search, sortKey, sortDir]);

  useEffect(() => {
    onTotalChange?.(rows.length);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows.length]);

  const totalPages = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);
  const pageRows = sorted.slice(safePage * PAGE_SIZE, safePage * PAGE_SIZE + PAGE_SIZE);

  const startEdit = (row: ContactRow) => {
    setRowError(null);
    setEditingId(row.id);
    setDraftPlataforma(row.plataforma || '');
    setDraftCanal(row.canal || '');
  };

  const cancelEdit = () => {
    setEditingId(null);
    setRowError(null);
  };

  const saveEdit = async (row: ContactRow) => {
    if (!draftPlataforma.trim()) {
      setRowError('Escolha a origem antes de salvar.');
      return;
    }
    setSavingId(row.id);
    setRowError(null);
    try {
      const { data, error: fnErr } = await apiNeon.functions.invoke('admin-read', {
        body: {
          action: 'updateContactMeta',
          id: row.id,
          plataforma: draftPlataforma.trim(),
          canal: draftCanal.trim(),
        },
      });
      if (fnErr) throw new Error(fnErr.message || 'Falha ao salvar');
      const payload = data as { ok?: boolean; error?: string; contact?: ContactRow } | null;
      if (payload?.error) throw new Error(payload.error);
      setRows((prev) =>
        prev.map((r) =>
          r.id === row.id
            ? { ...r, plataforma: payload?.contact?.plataforma ?? draftPlataforma.trim(), canal: payload?.contact?.canal ?? (draftCanal.trim() || null) }
            : r
        )
      );
      setEditingId(null);
    } catch (e) {
      setRowError(e instanceof Error ? e.message : 'Erro ao salvar alterações');
    } finally {
      setSavingId(null);
    }
  };

  const handleExport = async () => {
    if (filtered.length === 0) {
      setExportMsg('Nada para exportar com o filtro atual.');
      return;
    }
    setExporting(true);
    setExportMsg(null);
    try {
      const rowsToExport = filtered.map((r) => ({
        plataforma: r.plataforma || '',
        canal: r.canal || '',
        id: r.id,
        nome: r.name || '',
        empresa: r.company || '',
        email: r.email || '',
        telefone: r.phone || '',
        documento: r.document || '',
        cidade: r.city || '',
        estado: r.state || '',
        pais: r.country || '',
        moeda: r.currency || '',
        status: statusLabel(r.status),
        cadastro: fmtDate(r.created_at),
      }));
      const stamp = new Date().toISOString().slice(0, 10);
      const outcome = await exportCsv(`contatos-${stamp}.csv`, rowsToExport);
      if (outcome === 'cancelled') {
        setExportMsg('Exportação cancelada.');
      } else {
        setExportMsg(`${rowsToExport.length} contatos exportados com origem e canal.`);
      }
    } catch (e) {
      setExportMsg(e instanceof Error ? e.message : 'Falha ao exportar o CSV');
    } finally {
      setExporting(false);
    }
  };

  const chipCls = (active: boolean) =>
    `inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
      active ? 'bg-primary-500 text-background-50' : 'bg-background-100 text-foreground-600 hover:bg-background-200/70'
    }`;

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="px-4 md:px-6 py-3 border-b border-background-100 bg-background-50 flex-shrink-0 space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-foreground-950 text-background-50 whitespace-nowrap">
            <span className="w-3.5 h-3.5 flex items-center justify-center">
              <i className="ri-edit-line text-[11px]"></i>
            </span>
            origem e canal editáveis
          </span>
          <p className="text-[11px] text-foreground-500 leading-relaxed">
            Clique no lápis para trocar a <strong className="font-semibold text-foreground-700">origem</strong> (Loja, CRM, B2B...) ou o{' '}
            <strong className="font-semibold text-foreground-700">canal</strong> do contato. Os demais campos seguem somente leitura.
          </p>
          <button
            type="button"
            onClick={handleExport}
            disabled={exporting || loading}
            className="ml-auto inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold bg-primary-500 text-background-50 rounded-lg hover:bg-primary-600 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
          >
            <span className={`w-3.5 h-3.5 flex items-center justify-center ${exporting ? 'animate-spin' : ''}`}>
              <i className={exporting ? 'ri-loader-4-line' : 'ri-file-download-line'}></i>
            </span>
            Exportar CSV
          </button>
          <button
            type="button"
            onClick={fetchRows}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium border border-background-200/70 rounded-lg text-foreground-600 hover:bg-background-100 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
          >
            <span className={`w-3.5 h-3.5 flex items-center justify-center ${loading ? 'animate-spin' : ''}`}>
              <i className={loading ? 'ri-loader-4-line' : 'ri-refresh-line'}></i>
            </span>
            Atualizar
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-foreground-500 pr-1">
            <span className="w-4 h-4 flex items-center justify-center"><i className="ri-filter-3-line"></i></span>
            Origem
          </span>
          <button type="button" className={chipCls(platformFilter === 'all')} onClick={() => setPlatformFilter('all')}>
            Todas
            <span className="text-[10px] opacity-70">{rows.length}</span>
          </button>
          {plataformas.map((p) => (
            <button key={p} type="button" className={chipCls(platformFilter === plataformaKey(p))} onClick={() => setPlatformFilter(plataformaKey(p))}>
              <span className="w-3 h-3 flex items-center justify-center">
                <i className={`${PLATAFORMA_ICON[plataformaKey(p)] || 'ri-price-tag-3-line'} text-[11px]`}></i>
              </span>
              {p}
              <span className="text-[10px] opacity-70">{countsByPlatform.get(plataformaKey(p)) || 0}</span>
            </button>
          ))}

          <div className="relative ml-auto w-full sm:w-64">
            <span className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 flex items-center justify-center">
              <i className="ri-search-line text-foreground-400 text-xs"></i>
            </span>
            <input
              type="text"
              value={searchInput}
              placeholder="Filtrar contatos..."
              onChange={(e) => setSearchInput(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && setSearch(e.target.value)}
              className="w-full pl-8 pr-3 py-1.5 text-sm bg-background-50 border border-background-200/70 rounded-lg focus:outline-none focus:border-primary-400 text-foreground-900 placeholder:text-foreground-400"
            />
          </div>
          <button
            type="button"
            onClick={() => setSearch(searchInput)}
            className="px-3 py-1.5 text-xs font-medium bg-primary-500 text-background-50 rounded-lg hover:bg-primary-600 transition-colors cursor-pointer whitespace-nowrap"
          >
            Buscar
          </button>
          {(search || searchInput) && (
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setSearchInput('');
              }}
              className="px-3 py-1.5 text-xs font-medium border border-background-200/70 text-foreground-600 rounded-lg hover:bg-background-100 transition-colors cursor-pointer whitespace-nowrap"
            >
              Limpar
            </button>
          )}
        </div>

        {exportMsg && (
          <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-background-100 border border-background-200/70">
            <span className="w-4 h-4 flex items-center justify-center flex-shrink-0">
              <i className="ri-file-list-3-line text-foreground-500 text-xs"></i>
            </span>
            <p className="text-[11px] text-foreground-700">{exportMsg}</p>
          </div>
        )}

        {rowError && (
          <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-red-50 border border-red-200">
            <span className="w-4 h-4 flex items-center justify-center flex-shrink-0">
              <i className="ri-error-warning-line text-red-500 text-xs"></i>
            </span>
            <p className="text-[11px] text-red-700">{rowError}</p>
          </div>
        )}
      </div>

      <div className="flex-1 overflow-auto min-h-0">
        {loading ? (
          <div className="flex items-center justify-center py-24">
            <span className="w-8 h-8 flex items-center justify-center animate-spin">
              <i className="ri-loader-4-line text-xl text-foreground-400"></i>
            </span>
          </div>
        ) : error ? (
          <div className="flex flex-col items-center justify-center py-24 px-4">
            <span className="w-12 h-12 flex items-center justify-center mb-4">
              <i className="ri-error-warning-line text-3xl text-foreground-300"></i>
            </span>
            <p className="text-sm text-foreground-500 mb-1">Não foi possível carregar os contatos</p>
            <p className="text-xs text-foreground-400 text-center max-w-xs mb-4">{error}</p>
            <button
              type="button"
              onClick={fetchRows}
              className="px-4 py-2 bg-primary-500 text-background-50 text-sm rounded-lg cursor-pointer whitespace-nowrap"
            >
              Tentar novamente
            </button>
          </div>
        ) : pageRows.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-24">
            <span className="w-12 h-12 flex items-center justify-center mb-4">
              <i className="ri-inbox-line text-3xl text-foreground-300"></i>
            </span>
            <p className="text-sm text-foreground-500">Nenhum contato encontrado</p>
            <p className="text-xs text-foreground-400 mt-1">Ajuste o filtro de origem ou a busca</p>
          </div>
        ) : (
          <table className="w-full text-xs border-collapse">
            <thead className="sticky top-0 z-10">
              <tr className="bg-background-100 border-b border-background-200/70">
                <SortHead label="origem" column="plataforma" activeKey={sortKey} dir={sortDir} onSort={handleSort} />
                <SortHead label="id" column="id" activeKey={sortKey} dir={sortDir} onSort={handleSort} />
                <SortHead label="nome" column="name" activeKey={sortKey} dir={sortDir} onSort={handleSort} />
                <SortHead label="email" column="email" activeKey={sortKey} dir={sortDir} onSort={handleSort} />
                <SortHead label="telefone" column="phone" activeKey={sortKey} dir={sortDir} onSort={handleSort} />
                <SortHead label="documento" column="document" activeKey={sortKey} dir={sortDir} onSort={handleSort} />
                <SortHead label="cidade" column="city" activeKey={sortKey} dir={sortDir} onSort={handleSort} />
                <SortHead label="estado" column="state" activeKey={sortKey} dir={sortDir} onSort={handleSort} />
                <SortHead label="país" column="country" activeKey={sortKey} dir={sortDir} onSort={handleSort} />
                <SortHead label="canal" column="canal" activeKey={sortKey} dir={sortDir} onSort={handleSort} />
                <SortHead label="status" column="status" activeKey={sortKey} dir={sortDir} onSort={handleSort} />
                <SortHead label="cadastro" column="created_at" activeKey={sortKey} dir={sortDir} onSort={handleSort} />
                <th className={HEAD_CLASS}></th>
              </tr>
            </thead>
            <tbody>
              {pageRows.map((c) => {
                const key = plataformaKey(c.plataforma);
                const isEditing = editingId === c.id;
                return (
                  <tr key={c.id} className="border-b border-background-100 hover:bg-background-100/60 transition-colors">
                    <td className="px-4 py-2 whitespace-nowrap">
                      {isEditing ? (
                        <select
                          value={draftPlataforma}
                          onChange={(e) => setDraftPlataforma(e.target.value)}
                          className="px-2 py-1 text-[11px] bg-background-50 border border-background-200 rounded-md focus:outline-none focus:border-primary-400 text-foreground-900 cursor-pointer"
                        >
                          <option value="">Selecione...</option>
                          {plataformas.map((p) => (
                            <option key={p} value={p}>{p}</option>
                          ))}
                        </select>
                      ) : (
                        <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold ${PLATAFORMA_BADGE[key] || 'bg-background-200 text-foreground-700'}`}>
                          <span className="w-3 h-3 flex items-center justify-center">
                            <i className={`${PLATAFORMA_ICON[key] || 'ri-price-tag-3-line'} text-[11px]`}></i>
                          </span>
                          {c.plataforma || 'Sem origem'}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2 text-foreground-400 font-mono text-[11px] whitespace-nowrap">{c.id}</td>
                    <td className="px-4 py-2 text-foreground-800 font-medium max-w-[220px] truncate" title={c.name || c.company || ''}>
                      {c.name || c.company || 'Sem nome'}
                    </td>
                    <td className="px-4 py-2 text-foreground-600 max-w-[200px] truncate" title={c.email || ''}>{c.email || '—'}</td>
                    <td className="px-4 py-2 text-foreground-600 whitespace-nowrap">{c.phone || '—'}</td>
                    <td className="px-4 py-2 text-foreground-600 whitespace-nowrap">{c.document || '—'}</td>
                    <td className="px-4 py-2 text-foreground-600 whitespace-nowrap">{c.city || '—'}</td>
                    <td className="px-4 py-2 text-foreground-600 whitespace-nowrap">{c.state || '—'}</td>
                    <td className="px-4 py-2 text-foreground-600 whitespace-nowrap">{c.country || '—'}</td>
                    <td className="px-4 py-2 whitespace-nowrap">
                      {isEditing ? (
                        <input
                          type="text"
                          value={draftCanal}
                          onChange={(e) => setDraftCanal(e.target.value)}
                          onKeyDown={(e) => e.key === 'Enter' && saveEdit(c)}
                          placeholder="Ex: Site, Mercado Livre..."
                          className="w-36 px-2 py-1 text-[11px] bg-background-50 border border-background-200 rounded-md focus:outline-none focus:border-primary-400 text-foreground-900 placeholder:text-foreground-400"
                        />
                      ) : c.canal ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-secondary-100 text-secondary-800">
                          {c.canal}
                        </span>
                      ) : (
                        <span className="text-[11px] text-foreground-400">Sem canal</span>
                      )}
                    </td>
                    <td className="px-4 py-2 whitespace-nowrap">
                      <span className={`inline-flex px-2 py-0.5 rounded-full text-[10px] font-semibold ${statusLabel(c.status) === 'ativo' ? 'text-green-600 font-medium' : 'text-foreground-500'}`}>
                        {statusLabel(c.status)}
                      </span>
                    </td>
                    <td className="px-4 py-2 text-foreground-400 text-[11px] whitespace-nowrap">{fmtDate(c.created_at)}</td>
                    <td className="px-4 py-2 whitespace-nowrap text-right">
                      {isEditing ? (
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => saveEdit(c)}
                            disabled={savingId === c.id}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[10px] font-semibold bg-primary-500 text-background-50 hover:bg-primary-600 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                          >
                            <span className={`w-3 h-3 flex items-center justify-center ${savingId === c.id ? 'animate-spin' : ''}`}>
                              <i className={savingId === c.id ? 'ri-loader-4-line' : 'ri-check-line'}></i>
                            </span>
                            Salvar
                          </button>
                          <button
                            type="button"
                            onClick={cancelEdit}
                            disabled={savingId === c.id}
                            className="inline-flex items-center px-2 py-1 rounded-md text-[10px] font-medium border border-background-200 text-foreground-600 hover:bg-background-100 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                          >
                            Cancelar
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => startEdit(c)}
                          title="Editar origem e canal"
                          className="w-6 h-6 inline-flex items-center justify-center rounded-md border border-background-200/70 text-foreground-500 hover:bg-background-100 hover:text-primary-600 transition-colors cursor-pointer"
                        >
                          <i className="ri-pencil-line text-[11px]"></i>
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 px-4 md:px-6 py-3 border-t border-background-200/70 bg-background-50 flex-shrink-0">
        <div className="min-w-0">
          <p className="text-xs text-foreground-500">
            {filtered.length === 0
              ? '0 contatos'
              : `${safePage * PAGE_SIZE + 1}–${Math.min((safePage + 1) * PAGE_SIZE, filtered.length)} de ${filtered.length.toLocaleString('pt-BR')} contatos`}
          </p>
          <p className="text-[10px] text-foreground-400">
            {loading
              ? 'Carregando do Backend...'
              : `carregados ${rows.length.toLocaleString('pt-BR')} de ${(serverTotal || rows.length).toLocaleString('pt-BR')} registros no Backend`}
          </p>
        </div>
        {totalPages > 1 && (
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setPage(Math.max(0, safePage - 1))}
              disabled={safePage === 0}
              className="w-7 h-7 flex items-center justify-center rounded border border-background-200/70 text-foreground-500 hover:bg-background-100 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer transition-colors"
            >
              <i className="ri-arrow-left-s-line text-sm"></i>
            </button>
            <span className="px-3 py-1 text-xs text-foreground-600 bg-background-100 rounded border border-background-200/70">
              {safePage + 1} / {totalPages}
            </span>
            <button
              type="button"
              onClick={() => setPage(Math.min(totalPages - 1, safePage + 1))}
              disabled={safePage >= totalPages - 1}
              className="w-7 h-7 flex items-center justify-center rounded border border-background-200/70 text-foreground-500 hover:bg-background-100 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer transition-colors"
            >
              <i className="ri-arrow-right-s-line text-sm"></i>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}