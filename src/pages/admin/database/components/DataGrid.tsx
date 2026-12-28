import { useCallback, useEffect, useMemo, useState } from 'react';
import { apiNeon } from '@/lib/apiNeon';
import { exportCsv } from '@/utils/csv';
import {
  formatCellValue,
  formatFullValue,
  getCellClass,
  isEmptyValue,
} from '@/pages/admin/database/components/gridUtils';
import InlineCell from '@/pages/admin/database/components/InlineCell';
import {
  buildInlineMap,
  deriveInlineFields,
} from '@/pages/admin/database/components/editableFields';

const PAGE_SIZE = 25;
const MAX_ROWS = 5000;

interface Props {
  table: string;
  label: string;
  onTotalChange?: (total: number) => void;
}

const HEAD_CLASS =
  'px-3 py-[3px] text-left text-[10px] leading-[14px] uppercase tracking-wider text-foreground-500 font-semibold whitespace-nowrap';

interface ListResponse {
  rows?: Record<string, unknown>[];
  count?: number;
  truncated?: boolean;
  error?: string;
}

interface UpdateCellResponse {
  ok?: boolean;
  row?: Record<string, unknown>;
  error?: string;
}

export default function DataGrid({ table, label, onTotalChange }: Props) {
  const [rows, setRows] = useState<Record<string, unknown>[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [truncated, setTruncated] = useState(false);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [sortKey, setSortKey] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [exporting, setExporting] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [msgType, setMsgType] = useState<'info' | 'error'>('info');
  const [detailRow, setDetailRow] = useState<Record<string, unknown> | null>(null);

  const editableFields = useMemo(() => deriveInlineFields(rows), [rows]);
  const editableMap = useMemo(() => buildInlineMap(editableFields), [editableFields]);

  const request = useCallback(
    (orderColumn: string | null) =>
      apiNeon.functions.invoke('admin-read', {
        body: { action: 'listAll', table, orderColumn, orderAscending: false, maxRows: MAX_ROWS },
      }),
    [table]
  );

  const fetchRows = useCallback(async () => {
    setLoading(true);
    setError(null);
    setMsg(null);
    try {
      let res = await request('id');
      let payload = res.data as ListResponse | null;

      const firstError = String(payload?.error || res.error?.message || '');
      if (res.error || payload?.error) {
        if (/column|order/i.test(firstError)) {
          res = await request(null);
          payload = res.data as ListResponse | null;
        }
      }

      if (payload?.error) throw new Error(payload.error);
      if (res.error) throw new Error(res.error.message || 'Falha ao consultar o Backend');

      const list = payload?.rows || [];
      setRows(list);
      setTruncated(Boolean(payload?.truncated));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Erro ao carregar os dados');
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [request]);

  useEffect(() => {
    fetchRows();
  }, [fetchRows]);

  useEffect(() => {
    onTotalChange?.(rows.length);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows.length]);

  const columns = useMemo(() => {
    const found = new Set<string>();
    rows.slice(0, 60).forEach((row) => Object.keys(row).forEach((key) => found.add(key)));
    return Array.from(found);
  }, [rows]);

  const handleSort = (column: string) => {
    if (sortKey === column) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(column);
      setSortDir('asc');
    }
  };

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return rows;
    return rows.filter((row) =>
      columns.some((col) => {
        const value = row[col];
        if (isEmptyValue(value)) return false;
        return String(typeof value === 'object' ? JSON.stringify(value) : value)
          .toLowerCase()
          .includes(term);
      })
    );
  }, [rows, columns, search]);

  const sorted = useMemo(() => {
    if (!sortKey) return filtered;
    const list = [...filtered];
    list.sort((a, b) => {
      const av = a[sortKey];
      const bv = b[sortKey];
      if (isEmptyValue(av) && isEmptyValue(bv)) return 0;
      if (isEmptyValue(av)) return 1;
      if (isEmptyValue(bv)) return -1;

      const aNum = typeof av === 'number' ? av : Number(av);
      const bNum = typeof bv === 'number' ? bv : Number(bv);
      const bothNumeric =
        Number.isFinite(aNum) && Number.isFinite(bNum) && String(av).trim() !== '' && String(bv).trim() !== '';

      const cmp = bothNumeric
        ? aNum - bNum
        : String(typeof av === 'object' ? JSON.stringify(av) : av).localeCompare(
            String(typeof bv === 'object' ? JSON.stringify(bv) : bv),
            'pt-BR',
            { numeric: true }
          );
      return sortDir === 'asc' ? cmp : -cmp;
    });
    return list;
  }, [filtered, sortKey, sortDir]);

  useEffect(() => {
    setPage(0);
  }, [search, sortKey, sortDir]);

  const totalPages = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);
  const pageRows = sorted.slice(safePage * PAGE_SIZE, safePage * PAGE_SIZE + PAGE_SIZE);

  const saveCell = useCallback(
    async (rowId: unknown, column: string, value: string): Promise<boolean> => {
      try {
        const res = await apiNeon.functions.invoke('admin-read', {
          body: { action: 'updateCell', table, column, id: rowId, value },
        });
        if (res.error) throw new Error(res.error.message || 'Falha ao salvar');
        const payload = res.data as UpdateCellResponse | null;
        if (payload?.error) throw new Error(payload.error);

        setRows((prev) =>
          prev.map((row) =>
            String(row.id) === String(rowId)
              ? { ...row, ...(payload?.row || { [column]: value === '' ? null : value }) }
              : row
          )
        );
        setMsgType('info');
        setMsg(`Alteração salva em ${label}.`);
        return true;
      } catch (e) {
        setMsgType('error');
        setMsg(e instanceof Error ? e.message : 'Erro ao salvar a alteração');
        return false;
      }
    },
    [table, label]
  );

  const handleExport = async () => {
    if (sorted.length === 0) {
      setMsgType('info');
      setMsg('Nada para exportar com o filtro atual.');
      return;
    }
    setExporting(true);
    setMsg(null);
    try {
      const rowsToExport = sorted.map((row) => {
        const flat: Record<string, unknown> = {};
        columns.forEach((col) => {
          const value = row[col];
          flat[col] = typeof value === 'object' && value !== null ? JSON.stringify(value) : value;
        });
        return flat;
      });
      const stamp = new Date().toISOString().slice(0, 10);
      const outcome = await exportCsv(`${table}-${stamp}.csv`, rowsToExport);
      setMsgType('info');
      setMsg(
        outcome === 'cancelled'
          ? 'Exportação cancelada.'
          : `${rowsToExport.length} registros de ${label} exportados.`
      );
    } catch (e) {
      setMsgType('error');
      setMsg(e instanceof Error ? e.message : 'Falha ao exportar o CSV');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="px-4 md:px-6 py-3 border-b border-background-100 bg-background-50 flex-shrink-0 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-background-100 text-foreground-600 whitespace-nowrap">
            <span className="w-3.5 h-3.5 flex items-center justify-center">
              <i className="ri-table-line text-[11px]"></i>
            </span>
            {table}
          </span>
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-foreground-950 text-background-50 whitespace-nowrap">
            <span className="w-3.5 h-3.5 flex items-center justify-center">
              <i className="ri-database-2-line text-[11px]"></i>
            </span>
            {rows.length.toLocaleString('pt-BR')} registros
          </span>
          {editableFields.length > 0 && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-primary-50 text-primary-700 border border-primary-200 whitespace-nowrap">
              <span className="w-3.5 h-3.5 flex items-center justify-center">
                <i className="ri-edit-line text-[11px]"></i>
              </span>
              edição inline: {editableFields.length} colunas
            </span>
          )}
          <p className="hidden xl:block text-[10px] text-foreground-400">
            Clique no cabeçalho para ordenar.
          </p>

          <div className="relative ml-auto w-full sm:w-64">
            <span className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 flex items-center justify-center">
              <i className="ri-search-line text-foreground-400 text-xs"></i>
            </span>
            <input
              type="text"
              value={searchInput}
              placeholder={`Filtrar ${label.toLowerCase()}...`}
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
          <button
            type="button"
            onClick={handleExport}
            disabled={exporting || loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold bg-primary-500 text-background-50 rounded-lg hover:bg-primary-600 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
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

        {msg && (
          <div
            className={`flex items-center gap-2 px-3 py-2 rounded-lg border ${
              msgType === 'error'
                ? 'bg-red-50 border-red-200'
                : 'bg-background-100 border-background-200/70'
            }`}
          >
            <span className="w-4 h-4 flex items-center justify-center flex-shrink-0">
              <i
                className={`text-xs ${
                  msgType === 'error' ? 'ri-error-warning-line text-red-500' : 'ri-information-line text-foreground-500'
                }`}
              ></i>
            </span>
            <p className={`text-[11px] ${msgType === 'error' ? 'text-red-700' : 'text-foreground-700'}`}>{msg}</p>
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
            <p className="text-sm text-foreground-500 mb-1">Não foi possível carregar {label}</p>
            <p className="text-xs text-foreground-400 text-center max-w-sm mb-4">{error}</p>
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
            <p className="text-sm text-foreground-500">Nenhum registro nesta tabela</p>
            <p className="text-xs text-foreground-400 mt-1">
              {search ? 'Tente ajustar o filtro de busca' : 'A tabela está vazia no Backend'}
            </p>
          </div>
        ) : (
          <table className="w-full text-xs border-collapse">
            <thead className="sticky top-0 z-10">
              <tr className="bg-background-100 border-b border-background-200/70">
                {columns.map((col) => (
                  <th key={col} className={`${HEAD_CLASS} cursor-pointer select-none hover:text-foreground-900`}>
                    <button
                      type="button"
                      onClick={() => handleSort(col)}
                      className="inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
                      title={`Ordenar por ${col.replace(/_/g, ' ')}`}
                    >
                      {col.replace(/_/g, ' ')}
                      {sortKey === col ? (
                        <span className="w-3.5 h-3.5 flex items-center justify-center text-primary-600">
                          <i className={`${sortDir === 'asc' ? 'ri-arrow-up-s-line' : 'ri-arrow-down-s-line'} text-sm`}></i>
                        </span>
                      ) : (
                        <span className="w-3.5 h-3.5 flex items-center justify-center text-foreground-300">
                          <i className="ri-arrow-up-down-line text-[10px]"></i>
                        </span>
                      )}
                    </button>
                  </th>
                ))}
                <th className={`${HEAD_CLASS} sticky right-0 z-20 bg-background-100 border-l border-background-200/70`}></th>
              </tr>
            </thead>
            <tbody>
              {pageRows.map((row, idx) => (
                <tr
                  key={`${table}-${safePage}-${idx}`}
                  className="border-b border-background-100 bg-background-50 hover:bg-background-100/60 transition-colors"
                >
                  {columns.map((col) => {
                    const field = editableMap.get(col);
                    const canEditField = Boolean(field) && !isEmptyValue(row.id);
                    return (
                      <td
                        key={col}
                        className={`px-3 py-[3px] text-[11px] leading-[14px] max-w-[240px] ${canEditField ? 'text-foreground-800' : `truncate ${getCellClass(col, row[col])}`}`}
                        title={canEditField || isEmptyValue(row[col]) ? '' : String(typeof row[col] === 'object' ? JSON.stringify(row[col]) : row[col])}
                      >
                        {canEditField && field ? (
                          <InlineCell
                            value={row[col]}
                            type={field.type}
                            options={field.options}
                            placeholder={field.label}
                            display={formatCellValue(row[col]) === '—' ? '' : formatCellValue(row[col])}
                            onSave={(value) => saveCell(row.id, col, value)}
                          />
                        ) : (
                          formatCellValue(row[col])
                        )}
                      </td>
                    );
                  })}
                  <td className="px-3 py-[3px] text-right whitespace-nowrap sticky right-0 z-[1] bg-inherit border-l border-background-200/70">
                    <button
                      type="button"
                      onClick={() => setDetailRow(row)}
                      title="Ver registro completo"
                      className="w-6 h-6 inline-flex items-center justify-center rounded-md border border-background-200/70 text-foreground-500 hover:bg-background-100 hover:text-primary-600 transition-colors cursor-pointer"
                    >
                      <i className="ri-expand-diagonal-line text-[11px]"></i>
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1.5 px-4 md:px-6 py-2 border-t border-background-200/70 bg-background-50 flex-shrink-0">
        <div className="min-w-0">
          <p className="text-xs text-foreground-500">
            {sorted.length === 0
              ? '0 registros'
              : `${safePage * PAGE_SIZE + 1}–${Math.min((safePage + 1) * PAGE_SIZE, sorted.length)} de ${sorted.length.toLocaleString('pt-BR')} registros`}
          </p>
          <p className="text-[10px] text-foreground-400">
            {loading
              ? 'Carregando do Backend...'
              : `carregados ${rows.length.toLocaleString('pt-BR')} registros de ${label}${truncated ? ` (limite de ${MAX_ROWS.toLocaleString('pt-BR')} linhas por tabela)` : ''}`}
          </p>
        </div>
        {totalPages > 1 && (
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setPage(0)}
              disabled={safePage === 0}
              className="w-6 h-6 flex items-center justify-center rounded border border-background-200/70 text-foreground-500 hover:bg-background-100 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer transition-colors"
            >
              <i className="ri-skip-back-line text-[11px]"></i>
            </button>
            <button
              type="button"
              onClick={() => setPage(Math.max(0, safePage - 1))}
              disabled={safePage === 0}
              className="w-6 h-6 flex items-center justify-center rounded border border-background-200/70 text-foreground-500 hover:bg-background-100 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer transition-colors"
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
              className="w-6 h-6 flex items-center justify-center rounded border border-background-200/70 text-foreground-500 hover:bg-background-100 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer transition-colors"
            >
              <i className="ri-arrow-right-s-line text-sm"></i>
            </button>
            <button
              type="button"
              onClick={() => setPage(totalPages - 1)}
              disabled={safePage >= totalPages - 1}
              className="w-6 h-6 flex items-center justify-center rounded border border-background-200/70 text-foreground-500 hover:bg-background-100 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer transition-colors"
            >
              <i className="ri-skip-forward-line text-[11px]"></i>
            </button>
          </div>
        )}
      </div>

      {detailRow && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4"
          onClick={() => setDetailRow(null)}
        >
          <div
            className="w-full max-w-2xl max-h-[80vh] flex flex-col bg-background-50 rounded-2xl border border-background-200/70 overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2 px-5 py-4 border-b border-background-100">
              <span className="w-7 h-7 flex items-center justify-center rounded-lg bg-primary-100">
                <i className="ri-file-list-3-line text-primary-600 text-xs"></i>
              </span>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-foreground-900 truncate">Registro de {label}</p>
                <p className="text-[11px] text-foreground-400">{columns.length} campos</p>
              </div>
              <button
                type="button"
                onClick={() => setDetailRow(null)}
                className="ml-auto w-7 h-7 flex items-center justify-center rounded-full bg-background-100 text-foreground-500 hover:bg-background-200 cursor-pointer"
              >
                <i className="ri-close-line text-sm"></i>
              </button>
            </div>
            <div className="flex-1 overflow-auto px-5 py-4">
              <dl className="divide-y divide-background-100">
                {columns.map((col) => (
                  <div key={col} className="grid grid-cols-1 sm:grid-cols-3 gap-1 py-2">
                    <dt className="text-[11px] uppercase tracking-wide text-foreground-400 font-semibold">{col.replace(/_/g, ' ')}</dt>
                    <dd className="sm:col-span-2 text-xs text-foreground-800 break-words whitespace-pre-wrap">
                      {isEmptyValue(detailRow[col]) ? '—' : formatFullValue(detailRow[col])}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}