import { useCallback, useEffect, useState } from 'react';
import AdminLayout from '@/components/feature/AdminLayout';
import Grid from '@/components/feature/Grid';
import { type Column } from '@/components/feature/DataTable';
import { refColumn } from '@/components/feature/RefColumn';
import ImportCsvModal, { type ImportSummary } from '@/components/feature/ImportCsvModal';
import { FallbackTransport } from '@/lib/db/transport/FallbackTransport';
import { exportCsv, getCell } from '@/utils/csv';
import { callManageProducts } from '@/pages/admin/products/components/api';
import type { ProductCategory } from '@/types/product';
import { useBrand } from '@/hooks/useBrand';
import PlatformBadge, { platformLabel } from '@/components/feature/PlatformBadge';
import PlatformFilter from '@/components/feature/PlatformFilter';

const IMPORT_COLUMNS = [
  { key: 'nome', label: 'nome', required: true, example: 'Elétricas' },
  { key: 'ordem', label: 'ordem', example: '1' },
  { key: 'id', label: 'id', example: '100001' },
];

export default function AdminCategories() {
  const { brand } = useBrand();
  const [categories, setCategories] = useState<ProductCategory[]>([]);
  const [counts, setCounts] = useState<Record<number, number>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [newName, setNewName] = useState('');
  const [busy, setBusy] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editName, setEditName] = useState('');
  const [deleting, setDeleting] = useState<ProductCategory | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [platformFilter, setPlatformFilter] = useState<string>('all');

  const fetchData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      // Leitura direta via transporte OOP — não depende de Edge Function
      const transport = new FallbackTransport();
      const [rawProducts, rawCategories] = await Promise.all([
        transport.selectAll('product_items', { columns: 'category_id' }),
        transport.selectAll('product_categories', { order: 'sort_order', ascending: true }),
      ]);

      const cats = (rawCategories || []) as ProductCategory[];
      setCategories(cats);

      const map: Record<number, number> = {};
      (rawProducts as Array<{ category_id: number | null }>).forEach((p) => {
        if (p.category_id != null) {
          map[p.category_id] = (map[p.category_id] || 0) + 1;
        }
      });
      setCounts(map);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Erro ao carregar categorias');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const showStatus = (type: 'success' | 'error', text: string) => setStatusMsg({ type, text });

  const addCategory = async () => {
    const name = newName.trim();
    if (!name || busy) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await callManageProducts({ action: 'save_category', name, sort_order: categories.length + 1, store_code: brand });
      if (!res.ok) throw new Error(res.error || 'Erro ao criar categoria.');
      setNewName('');
      setAddOpen(false);
      showStatus('success', 'Categoria criada com sucesso!');
      await fetchData();
    } catch (e) {
      showStatus('error', e instanceof Error ? e.message : 'Erro ao criar categoria.');
    } finally {
      setBusy(false);
    }
  };

  const startEdit = (c: ProductCategory) => {
    setEditingId(c.id);
    setEditName(c.name);
  };

  const saveEdit = async () => {
    const name = editName.trim();
    if (!name || editingId == null) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      const current = categories.find((c) => c.id === editingId);
      const res = await callManageProducts({
        action: 'save_category',
        id: editingId,
        name,
        sort_order: current?.sort_order || 0,
        store_code: current?.store_code || brand,
      });
      if (!res.ok) throw new Error(res.error || 'Erro ao salvar categoria.');
      setEditingId(null);
      showStatus('success', 'Categoria atualizada com sucesso!');
      await fetchData();
    } catch (e) {
      showStatus('error', e instanceof Error ? e.message : 'Erro ao salvar categoria.');
    } finally {
      setBusy(false);
    }
  };

  const move = async (c: ProductCategory, dir: -1 | 1) => {
    if (busy) return;
    const sorted = [...categories].sort((a, b) => a.sort_order - b.sort_order);
    const idx = sorted.findIndex((x) => x.id === c.id);
    const neighbor = sorted[idx + dir];
    if (!neighbor) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      const r1 = await callManageProducts({
        action: 'save_category',
        id: c.id,
        name: c.name,
        sort_order: neighbor.sort_order,
        store_code: c.store_code || brand,
      });
      if (!r1.ok) throw new Error(r1.error || 'Erro ao reordenar.');
      const r2 = await callManageProducts({
        action: 'save_category',
        id: neighbor.id,
        name: neighbor.name,
        sort_order: c.sort_order,
        store_code: neighbor.store_code || brand,
      });
      if (!r2.ok) throw new Error(r2.error || 'Erro ao reordenar.');
      showStatus('success', 'Ordem atualizada!');
      await fetchData();
    } catch (e) {
      showStatus('error', e instanceof Error ? e.message : 'Erro ao reordenar.');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!deleting) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await callManageProducts({ action: 'delete_category', id: deleting.id, store_code: deleting.store_code || brand });
      if (!res.ok) throw new Error(res.error || 'Erro ao excluir categoria.');
      setDeleting(null);
      showStatus('success', 'Categoria excluída com sucesso!');
      await fetchData();
    } catch (e) {
      showStatus('error', e instanceof Error ? e.message : 'Erro ao excluir categoria.');
      setDeleting(null);
    } finally {
      setBusy(false);
    }
  };

  const handleExport = () => {
    exportCsv(
      'categorias.csv',
      categories.map((c) => ({
        id: c.id,
        nome: c.name,
        ordem: c.sort_order,
        produtos: counts[c.id] || 0,
      }))
    );
  };

  const handleImport = async (rows: Record<string, string>[]): Promise<ImportSummary> => {
    const items = rows.map((r) => {
      const rawId = getCell(r, ['id', 'ID']);
      return {
        id: rawId ? Number(rawId) : undefined,
        name: getCell(r, ['nome', 'name']),
        sort_order: Number(getCell(r, ['ordem', 'sort_order']) || 0),
      };
    });
    const res = await callManageProducts({ action: 'import_categories', items, store_code: brand });
    if (!res.ok) throw new Error(res.error || 'Erro na importação.');
    await fetchData();
    return { created: res.created || 0, updated: res.updated || 0, errors: res.errors || [] };
  };

  const sorted = [...categories].sort((a, b) => a.sort_order - b.sort_order);

  const filteredByPlatform =
    platformFilter === 'all' ? sorted : sorted.filter((c) => (c.store_code || '') === platformFilter);

  const columns: Column<ProductCategory>[] = [
    {
      key: 'sort_order',
      label: 'Ordem',
      sortable: true,
      sortValue: (c) => c.sort_order,
      render: (c) => {
        const idx = sorted.findIndex((x) => x.id === c.id);
        return (
          <div className="flex items-center gap-1">
            <span className="w-6 h-6 flex items-center justify-center rounded-md bg-background-100 text-foreground-600 text-xs font-semibold">{idx + 1}</span>
            <div className="flex flex-col">
              <button onClick={() => move(c, -1)} disabled={idx === 0 || busy} className="w-5 h-5 flex items-center justify-center rounded text-foreground-400 hover:text-primary-600 disabled:opacity-30 cursor-pointer" title="Subir">
                <i className="ri-arrow-up-s-line text-xs"></i>
              </button>
              <button onClick={() => move(c, 1)} disabled={idx === sorted.length - 1 || busy} className="w-5 h-5 flex items-center justify-center rounded text-foreground-400 hover:text-primary-600 disabled:opacity-30 cursor-pointer" title="Descer">
                <i className="ri-arrow-down-s-line text-xs"></i>
              </button>
            </div>
          </div>
        );
      },
    },
    {
      key: 'name',
      label: 'Nome',
      sortable: true,
      sortValue: (c) => c.name,
      render: (c) =>
        editingId === c.id ? (
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') { e.preventDefault(); saveEdit(); }
                if (e.key === 'Escape') setEditingId(null);
              }}
              autoFocus
              className="px-3 py-1.5 text-sm bg-background-50 border border-primary-300 rounded-lg focus:outline-none text-foreground-900 max-w-[220px]"
            />
            <button onClick={saveEdit} disabled={busy} className="w-7 h-7 flex items-center justify-center rounded-md bg-primary-500 text-background-50 hover:bg-primary-600 transition-colors cursor-pointer disabled:opacity-50" title="Salvar">
              <i className="ri-check-line text-xs"></i>
            </button>
            <button onClick={() => setEditingId(null)} className="w-7 h-7 flex items-center justify-center rounded-md border border-background-200/70 text-foreground-400 hover:text-foreground-600 transition-colors cursor-pointer" title="Cancelar">
              <i className="ri-close-line text-xs"></i>
            </button>
          </div>
        ) : (
          <span className="text-foreground-900 font-medium">{c.name}</span>
        ),
    },
    {
      key: 'count',
      label: 'Produtos',
      sortable: true,
      sortValue: (c) => counts[c.id] || 0,
      render: (c) => (
        <span className="inline-flex px-2 py-0.5 rounded-full bg-secondary-100 text-secondary-900 text-xs font-semibold whitespace-nowrap">
          {counts[c.id] || 0} {counts[c.id] === 1 ? 'produto' : 'produtos'}
        </span>
      ),
    },
    {
      key: 'platform',
      label: 'Departamento',
      sortable: true,
      sortValue: (c) => platformLabel(c.store_code),
      render: (c) => <PlatformBadge code={c.store_code} />,
    },
    refColumn<ProductCategory>((c) => c.id),
    {
      key: 'actions',
      label: '',
      align: 'right',
      render: (c) => (
        <div className="flex items-center justify-end gap-1">
          <button onClick={() => startEdit(c)} className="w-8 h-8 flex items-center justify-center rounded-md text-foreground-400 hover:text-primary-600 hover:bg-primary-50 transition-colors cursor-pointer" title="Renomear">
            <i className="ri-pencil-line text-sm"></i>
          </button>
          <button onClick={() => setDeleting(c)} className="w-8 h-8 flex items-center justify-center rounded-md text-foreground-400 hover:text-accent-500 hover:bg-accent-50 transition-colors cursor-pointer" title="Excluir">
            <i className="ri-delete-bin-line text-sm"></i>
          </button>
        </div>
      ),
    },
  ];

  return (
    <AdminLayout>
      <div className="px-4 md:px-6 py-6 md:py-8 max-w-7xl">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 mb-6">
          <div>
            <h1 className="font-heading font-bold text-2xl md:text-3xl text-foreground-900 mb-1">Categorias</h1>
            <p className="text-sm text-foreground-500">
              Organize os produtos por categoria, com exportação e importação em CSV
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => setAddOpen(true)}
              className="inline-flex items-center gap-2 px-4 py-2.5 bg-primary-500 text-background-50 text-sm font-semibold rounded-lg hover:bg-primary-600 transition-colors cursor-pointer whitespace-nowrap"
            >
              <span className="w-4 h-4 flex items-center justify-center">
                <i className="ri-add-line"></i>
              </span>
              Nova Categoria
            </button>
            <button
              onClick={handleExport}
              disabled={categories.length === 0}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-foreground-600 border border-background-200/70 rounded-lg hover:bg-background-100 disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap"
            >
              <span className="w-4 h-4 flex items-center justify-center">
                <i className="ri-download-2-line"></i>
              </span>
              Exportar
            </button>
            <button
              onClick={() => setImportOpen(true)}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-foreground-600 border border-background-200/70 rounded-lg hover:bg-background-100 transition-colors cursor-pointer whitespace-nowrap"
            >
              <span className="w-4 h-4 flex items-center justify-center">
                <i className="ri-upload-2-line"></i>
              </span>
              Importar
            </button>
            <button
              onClick={fetchData}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-foreground-600 border border-background-200/70 rounded-lg hover:bg-background-100 transition-colors cursor-pointer whitespace-nowrap"
            >
              <span className="w-4 h-4 flex items-center justify-center">
                <i className="ri-refresh-line"></i>
              </span>
              Atualizar
            </button>
          </div>
        </div>

        {error && (
          <div className="mb-6 bg-accent-50 border border-accent-200 rounded-lg p-3 flex items-start gap-3">
            <span className="w-4 h-4 flex items-center justify-center mt-0.5 flex-shrink-0">
              <i className="ri-error-warning-line text-accent-600"></i>
            </span>
            <div className="flex-1">
              <p className="text-xs text-accent-700">{error}</p>
            </div>
            <button onClick={() => setError(null)} className="text-accent-500 hover:text-accent-700 cursor-pointer">
              <i className="ri-close-line"></i>
            </button>
          </div>
        )}

        {statusMsg && (
          <div
            className={`mb-6 px-4 py-3 rounded-lg text-sm font-medium flex items-center gap-2 ${
              statusMsg.type === 'success'
                ? 'bg-green-50 text-green-700 border border-green-200'
                : 'bg-red-50 text-red-700 border border-red-200'
            }`}
          >
            <span className="w-4 h-4 flex items-center justify-center">
              <i className={statusMsg.type === 'success' ? 'ri-checkbox-circle-line' : 'ri-error-warning-line'}></i>
            </span>
            {statusMsg.text}
            <button
              onClick={() => setStatusMsg(null)}
              className="ml-auto w-5 h-5 flex items-center justify-center cursor-pointer"
            >
              <i className="ri-close-line"></i>
            </button>
          </div>
        )}

        {loading ? (
          <div className="text-center py-20">
            <span className="w-10 h-10 flex items-center justify-center mx-auto mb-3">
              <i className="ri-loader-4-line text-2xl text-foreground-400 animate-spin"></i>
            </span>
            <p className="text-sm text-foreground-500">Carregando categorias...</p>
          </div>
        ) : sorted.length === 0 ? (
          <div className="text-center py-16">
            <span className="w-12 h-12 flex items-center justify-center mx-auto mb-4">
              <i className="ri-price-tag-3-line text-3xl text-foreground-300"></i>
            </span>
            <p className="text-sm text-foreground-500 mb-4">Nenhuma categoria cadastrada</p>
            <button
              onClick={() => setAddOpen(true)}
              className="inline-flex items-center gap-2 px-5 py-2.5 bg-primary-500 text-background-50 text-sm font-semibold rounded-lg hover:bg-primary-600 transition-colors cursor-pointer whitespace-nowrap"
            >
              <span className="w-4 h-4 flex items-center justify-center">
                <i className="ri-add-line"></i>
              </span>
              Cadastrar primeira categoria
            </button>
          </div>
        ) : (
          <Grid
            columns={columns}
            rows={filteredByPlatform}
            rowKey={(c) => c.id}
            density="ultra"
            searchKeys={(c) => [c.name, platformLabel(c.store_code)]}
            searchPlaceholder="Buscar categoria..."
            initialSort={{ key: 'sort_order', direction: 'asc' }}
            filters={
              <div className="flex items-center gap-2 flex-wrap">
                <PlatformFilter value={platformFilter} onChange={setPlatformFilter} />
              </div>
            }
          />
        )}
      </div>

      {addOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setAddOpen(false)}>
          <div className="bg-background-50 w-full max-w-md rounded-xl p-5" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-heading font-semibold text-foreground-900">Nova categoria</h3>
              <button onClick={() => setAddOpen(false)} className="w-8 h-8 flex items-center justify-center rounded-md hover:bg-background-100 text-foreground-500 cursor-pointer" aria-label="Fechar">
                <i className="ri-close-line"></i>
              </button>
            </div>
            <label className="block text-xs font-medium text-foreground-600 mb-1.5" htmlFor="new-category-name">Nome da categoria *</label>
            <input
              id="new-category-name"
              type="text"
              autoFocus
              placeholder="Ex.: Elétricas"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  addCategory();
                }
              }}
              className="w-full box-border px-3 py-2.5 text-sm bg-background-50 border border-background-200/70 rounded-lg focus:outline-none focus:border-primary-400 text-foreground-900 placeholder:text-foreground-400"
            />
            <div className="flex gap-3 mt-5">
              <button
                onClick={() => setAddOpen(false)}
                className="flex-1 px-4 py-2.5 text-sm font-medium text-foreground-600 border border-background-200/70 rounded-lg hover:bg-background-100 transition-colors cursor-pointer whitespace-nowrap"
              >
                Cancelar
              </button>
              <button
                onClick={addCategory}
                disabled={busy || !newName.trim()}
                className="flex-1 px-4 py-2.5 bg-primary-500 text-background-50 text-sm font-semibold rounded-lg hover:bg-primary-600 disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap"
              >
                {busy ? 'Criando...' : 'Criar categoria'}
              </button>
            </div>
          </div>
        </div>
      )}

      {importOpen && (
        <ImportCsvModal
          title="Importar Categorias"
          description="Crie ou atualize categorias em lote a partir de um arquivo CSV"
          templateName="categorias-modelo.csv"
          columns={IMPORT_COLUMNS}
          onImport={handleImport}
          onClose={() => setImportOpen(false)}
        />
      )}

      {deleting && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="bg-background-50 w-full max-w-sm rounded-xl p-5">
            <span className="w-12 h-12 flex items-center justify-center mx-auto mb-4 rounded-full bg-accent-50">
              <i className="ri-delete-bin-6-line text-accent-600 text-xl"></i>
            </span>
            <h3 className="text-center font-heading font-semibold text-foreground-900 mb-1">Excluir categoria?</h3>
            <p className="text-center text-xs text-foreground-500 mb-5">
              A categoria <strong className="text-foreground-800">&quot;{deleting.name}&quot;</strong> será removida
              {counts[deleting.id] > 0 && (
                <>
                  {' '}e os {counts[deleting.id]} produto(s) ficarão sem categoria
                </>
              )}
              .
            </p>
            <div className="flex gap-3">
              <button
                onClick={() => setDeleting(null)}
                className="flex-1 px-4 py-2.5 text-sm font-medium text-foreground-600 border border-background-200/70 rounded-lg hover:bg-background-100 transition-colors cursor-pointer whitespace-nowrap"
              >
                Cancelar
              </button>
              <button
                onClick={handleDelete}
                disabled={busy}
                className="flex-1 px-4 py-2.5 bg-accent-500 text-background-50 text-sm font-semibold rounded-lg hover:bg-accent-600 disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap"
              >
                {busy ? 'Excluindo...' : 'Excluir'}
              </button>
            </div>
          </div>
        </div>
      )}
    </AdminLayout>
  );
}