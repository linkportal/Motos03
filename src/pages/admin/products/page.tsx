import { useState, useCallback, useEffect, useMemo } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import AdminLayout from '@/components/feature/AdminLayout';
import SectionShell, { type SectionView } from '@/components/feature/SectionShell';
import Grid, { type GridColumn } from '@/components/feature/Grid';
import ImportCsvModal, { type ImportSummary } from '@/components/feature/ImportCsvModal';
import { FallbackTransport } from '@/lib/db/transport/FallbackTransport';
import { exportCsv, getCell, csvNumber } from '@/utils/csv';
import { useBrand } from '@/hooks/useBrand';
import type { ProductCategory } from '@/types/product';
import type { AdminCustomField, AdminProduct, BomItem } from './components/types';
import { callManageProducts } from './components/api';
import ProductForm from './components/ProductForm';
import FieldManager from './components/FieldManager';
import ChannelPushModal from './components/ChannelPushModal';
import BulkChannelPushModal from './components/BulkChannelPushModal';
import PlatformBadge, { platformLabel } from '@/components/feature/PlatformBadge';
import PlatformFilter from '@/components/feature/PlatformFilter';
import SyncFailuresPanel from '@/components/feature/SyncFailuresPanel';
import { useWixProductSync } from '@/hooks/useWixProductSync';
import { useProductChannelLinks } from '@/hooks/useProductChannelLinks';
import { useChannelScope } from '@/hooks/useChannelScope';
import ChannelScopeBar from '@/components/feature/ChannelScopeBar';
import { channelMeta } from '@/config/salesChannels';

const STATUS_LABELS: Record<string, string> = {
  active: 'Ativo',
  inactive: 'Inativo',
  draft: 'Rascunho',
};

const STATUS_COLORS: Record<string, string> = {
  active: 'bg-green-100 text-green-700',
  inactive: 'bg-red-100 text-red-700',
  draft: 'bg-yellow-100 text-yellow-700',
};

const PRODUCT_IMPORT_COLUMNS = [
  { key: 'nome', label: 'nome', required: true, example: 'Volt R1' },
  { key: 'referencia', label: 'referencia', example: 'VOLT-R1-2024' },
  { key: 'categoria', label: 'categoria', example: 'Elétricas' },
  { key: 'status', label: 'status', example: 'ativo' },
  { key: 'operacao', label: 'operacao', example: 'dropshipping | estoque_proprio' },
  { key: 'preco', label: 'preco', example: '14500' },
  { key: 'preco_promocional', label: 'preco_promocional', example: '12999' },
  { key: 'estoque', label: 'estoque', example: '5' },
  { key: 'estoque_minimo', label: 'estoque_minimo', example: '3' },
  { key: 'peso_kg', label: 'peso_kg', example: '85' },
  { key: 'comprimento_cm', label: 'comprimento_cm', example: '195' },
  { key: 'largura_cm', label: 'largura_cm', example: '75' },
  { key: 'altura_cm', label: 'altura_cm', example: '110' },
  { key: 'descricao', label: 'descricao', example: 'Moto elétrica urbana' },
];

function normalizeProductStatus(v: string): string {
  const s = (v || '').trim().toLowerCase();
  if (s === 'ativo' || s === 'active') return 'active';
  if (s === 'inativo' || s === 'inactive') return 'inactive';
  return 'draft';
}

function formatPrice(price: number, currency: string): string {
  return price.toLocaleString('pt-BR', {
    style: 'currency',
    currency: currency || 'BRL',
    maximumFractionDigits: 0,
  });
}

function normalizeBom(bom: unknown): BomItem[] {
  if (!Array.isArray(bom)) return [];
  return bom.map((r) => {
    const row = (r || {}) as Record<string, unknown>;
    return {
      key: `bom-${Math.random().toString(36).slice(2, 8)}`,
      name: String(row.name || ''),
      reference: String(row.reference || ''),
      quantity: Number(row.quantity) || 1,
      unit_cost: row.unit_cost === null || row.unit_cost === undefined ? null : Number(row.unit_cost),
      notes: String(row.notes || ''),
    };
  });
}

function mapProduct(row: Record<string, unknown>, categoryMap: Map<number, string>): AdminProduct {
  const catId = row.category_id != null ? Number(row.category_id) : null;
  return {
    id: Number(row.id),
    name: String(row.name || ''),
    reference: String(row.reference || ''),
    category_id: catId,
    status: String(row.status || 'draft'),
    description: String(row.description || ''),
    currency: String(row.currency || 'BRL'),
    price: Number(row.price) || 0,
    stock: row.stock != null ? Number(row.stock) : null,
    operation_model: String(row.operation_model || 'dropshipping'),
    replenish_min_stock: row.replenish_min_stock != null ? Number(row.replenish_min_stock) : null,
    tax_profile_id: row.tax_profile_id != null ? Number(row.tax_profile_id) : null,
    cost_price: row.cost_price != null ? Number(row.cost_price) : null,
    discount_enabled: !!row.discount_enabled,
    discount_price: row.discount_price != null ? Number(row.discount_price) : null,
    weight_kg: row.weight_kg != null ? Number(row.weight_kg) : null,
    length_cm: row.length_cm != null ? Number(row.length_cm) : null,
    width_cm: row.width_cm != null ? Number(row.width_cm) : null,
    height_cm: row.height_cm != null ? Number(row.height_cm) : null,
    store_code: String(row.store_code || ''),
    auto_sync: !!row.auto_sync,
    external_source: row.external_source ? String(row.external_source) : '',
    external_id: row.external_id ? String(row.external_id) : '',
    bom: normalizeBom(row.bom),
    media: Array.isArray(row.media) ? row.media : [],
    custom_values: {},
    variants: [],
    skus: [],
    product_categories: catId != null ? { id: catId, name: categoryMap.get(catId) || '' } : null,
  };
}

function cubagem(p: AdminProduct): number | null {
  if (p.length_cm && p.width_cm && p.height_cm) {
    return (p.length_cm * p.width_cm * p.height_cm) / 1_000_000;
  }
  return null;
}

function getMissingActiveFields(p: AdminProduct): string[] {
  const missing: string[] = [];
  if (!p.name || !String(p.name).trim()) missing.push('Nome');
  if (!p.price || Number(p.price) <= 0) missing.push('Preço');
  if (!p.media || p.media.length === 0) missing.push('Imagem');
  if (!p.category_id) missing.push('Categoria');
  return missing;
}

export default function AdminProducts() {
  const navigate = useNavigate();
  const { brand } = useBrand();
  const [searchParams, setSearchParams] = useSearchParams();
  const view: SectionView = searchParams.get('view') === 'grid' ? 'grid' : 'dashboard';
  const setView = (v: SectionView) => {
    const next = new URLSearchParams(searchParams);
    if (v === 'grid') next.set('view', 'grid');
    else next.delete('view');
    setSearchParams(next);
  };
  // Quando a página é aberta pelo painel do canal, já vem filtrada por ele.
  const scope = useChannelScope();

  const [products, setProducts] = useState<AdminProduct[]>([]);
  const [categories, setCategories] = useState<ProductCategory[]>([]);
  const [fields, setFields] = useState<AdminCustomField[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [platformFilter, setPlatformFilter] = useState<string>('all');
  const [linkFilter, setLinkFilter] = useState<'all' | 'linked' | 'unlinked'>('all');
  const channelLinks = useProductChannelLinks();

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<AdminProduct | null>(null);
  const [fieldOpen, setFieldOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [deleting, setDeleting] = useState<AdminProduct | null>(null);
  const [pushTarget, setPushTarget] = useState<AdminProduct | null>(null);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const wixSync = useWixProductSync();

  const fetchData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      // Leitura direta via transporte OOP — não depende de Edge Function
      const transport = new FallbackTransport();
      const [rawProducts, rawCategories, rawFields] = await Promise.all([
        transport.selectAll('product_items', { order: 'id', ascending: true }),
        transport.selectAll('product_categories', { order: 'sort_order', ascending: true }),
        transport.selectAll('product_custom_fields', { order: 'sort_order', ascending: true }),
      ]);

      const categoryMap = new Map<number, string>();
      for (const c of (rawCategories || []) as ProductCategory[]) {
        categoryMap.set(c.id, c.name);
      }

      setProducts(((rawProducts || []) as Record<string, unknown>[]).map((row) => mapProduct(row, categoryMap)));
      setCategories((rawCategories || []) as ProductCategory[]);
      setFields(((rawFields || []) as Record<string, unknown>[]).map((f) => ({
        id: Number(f.id),
        name: String(f.name || ''),
        field_type: String(f.field_type || 'text'),
        options: Array.isArray(f.options) ? f.options : [],
        required: !!f.required,
        sort_order: Number(f.sort_order) || 0,
      })) as AdminCustomField[]);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Erro ao carregar produtos');
    } finally {
      setLoading(false);
    }
  }, [brand]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const filtered = useMemo(() => {
    let result = products;
    if (scope.channelId) {
      const allowed = new Set(scope.productIds);
      result = result.filter((p) => allowed.has(p.id));
    }
    if (statusFilter !== 'all') {
      result = result.filter((p) => p.status === statusFilter);
    }
    if (categoryFilter === 'none') {
      result = result.filter((p) => p.category_id == null);
    } else if (categoryFilter !== 'all') {
      result = result.filter((p) => String(p.category_id) === categoryFilter);
    }
    if (platformFilter !== 'all') {
      result = result.filter((p) => p.store_code === platformFilter);
    }
    if (linkFilter !== 'all') {
      result = result.filter((p) => {
        const has = (channelLinks.links[p.id] || []).length > 0;
        return linkFilter === 'linked' ? has : !has;
      });
    }
    return result;
  }, [products, statusFilter, categoryFilter, platformFilter, linkFilter, channelLinks.links, scope.channelId, scope.productIds]);

  const openNew = () => {
    setEditing(null);
    setFormOpen(true);
  };

  const openEdit = async (p: AdminProduct) => {
    setError(null);
    let cv: Record<number, string> = {};
    let variants: AdminProduct['variants'] = [];
    let skus: AdminProduct['skus'] = [];
    try {
      // Leitura direta dos valores customizados, variantes e SKUs do produto
      const transport = new FallbackTransport();
      const [values, vRows, sRows] = await Promise.all([
        transport.selectAll('product_custom_values', {
          columns: 'field_id,value',
          eq: { product_id: p.id },
        }) as Promise<Array<{ field_id: number; value: string }>>,
        transport.selectAll('product_variants', {
          eq: { product_id: p.id },
          order: 'sort_order',
          ascending: true,
        }) as Promise<Array<{ id: number; name: string; options: string[] }>>,
        transport.selectAll('product_skus', {
          eq: { product_id: p.id },
        }) as Promise<Array<{ id: number; label: string; options: string[]; price: number | null; stock: number | null }>>,
      ]);
      values.forEach((v) => { cv[v.field_id] = v.value; });
      variants = (vRows || []).map((v) => ({
        key: `var-${v.id}`,
        name: String(v.name || ''),
        options: Array.isArray(v.options) ? v.options.map(String) : [],
      }));
      skus = (sRows || []).map((s) => ({
        key: `sku-${s.id}`,
        label: String(s.label || ''),
        options: Array.isArray(s.options) ? s.options.map(String) : [],
        price: s.price != null ? String(s.price) : '',
        stock: s.stock != null ? String(s.stock) : '',
      }));
    } catch {
      // keep empty values
    }
    setEditing({ ...p, custom_values: cv, variants, skus });
    setFormOpen(true);
  };

  const handleSyncProduct = async (p: AdminProduct) => {
    const ok = await wixSync.syncProduct(p.id);
    if (ok) fetchData();
  };

  const handleToggleAuto = async (p: AdminProduct) => {
    const next = !p.auto_sync;
    const ok = await wixSync.setAutoSync(p.id, next);
    if (ok) {
      setProducts((prev) => prev.map((x) => (x.id === p.id ? { ...x, auto_sync: next } : x)));
    }
  };

  const handleSyncAutomatic = async () => {
    const ok = await wixSync.syncAutomatic();
    if (ok) fetchData();
  };

  // Ao salvar um produto com o automático ligado, sincroniza ele com o Wix na hora.
  const handleSaved = async (savedId?: number) => {
    await fetchData();
    if (!savedId) return;
    try {
      const transport = new FallbackTransport();
      const row = (await transport.selectSingle('product_items', 'id', savedId, 'auto_sync')) as {
        auto_sync?: boolean;
      } | null;
      if (row?.auto_sync) {
        await wixSync.syncProduct(savedId, 'automatic');
      }
    } catch {
      // sincronização automática é best-effort: não deve atrapalhar o salvamento
    }
  };

  const toggleStatus = async (p: AdminProduct) => {
    const next = p.status === 'active' ? 'inactive' : 'active';

    // Ao ativar, valida se os campos essenciais estão completos (como no Shop)
    if (next === 'active') {
      const missing = getMissingActiveFields(p);
      if (missing.length > 0) {
        setError(
          `Não é possível ativar "${p.name}". Preencha os campos obrigatórios antes de ativar: ${missing.join(', ')}.`
        );
        return;
      }
    }

    const res = await callManageProducts({ action: 'set_product_status', id: p.id, status: next, store_code: p.store_code || brand });
    if (res.ok) {
      fetchData();
    } else {
      setError(res.error || 'Erro ao atualizar status.');
    }
  };

  const handleDelete = async () => {
    if (!deleting) return;
    setBusy(true);
    const res = await callManageProducts({ action: 'delete_product', id: deleting.id, store_code: deleting.store_code || brand });
    setBusy(false);
    if (res.ok) {
      setDeleting(null);
      fetchData();
    } else {
      setError(res.error || 'Erro ao excluir produto.');
      setDeleting(null);
    }
  };

  const handleExport = () => {
    exportCsv('produtos.csv', products.map((p) => ({
      id: p.id,
      nome: p.name,
      referencia: p.reference,
      departamento: platformLabel(p.store_code),
      categoria: p.product_categories?.name || '',
      status: p.status,
      operacao: p.operation_model === 'own_stock' ? 'estoque_proprio' : 'dropshipping',
      estoque: p.stock ?? '',
      estoque_minimo: p.replenish_min_stock ?? '',
      preco: p.price,
      preco_promocional: p.discount_enabled && p.discount_price != null ? p.discount_price : '',
      moeda: p.currency,
      peso_kg: p.weight_kg ?? '',
      comprimento_cm: p.length_cm ?? '',
      largura_cm: p.width_cm ?? '',
      altura_cm: p.height_cm ?? '',
      descricao: p.description,
    })));
  };

  const handleImport = async (rows: Record<string, string>[]): Promise<ImportSummary> => {
    const items = rows.map((r) => {
      const price = csvNumber(getCell(r, ['preco', 'price']));
      const discount = csvNumber(getCell(r, ['preco_promocional', 'discount_price']));
      const rawId = getCell(r, ['id']);
      return {
        id: rawId ? csvNumber(rawId) || undefined : undefined,
        name: getCell(r, ['nome', 'name']),
        reference: getCell(r, ['referencia', 'reference']),
        category_name: getCell(r, ['categoria', 'category']),
        status: normalizeProductStatus(getCell(r, ['status'])),
        operation_model: getCell(r, ['operacao', 'operation_model']).trim().toLowerCase() === 'estoque_proprio' || getCell(r, ['operacao', 'operation_model']).trim().toLowerCase() === 'own_stock' ? 'own_stock' : 'dropshipping',
        replenish_min_stock: csvNumber(getCell(r, ['estoque_minimo', 'replenish_min_stock'])),
        price,
        discount_price: discount,
        discount_enabled: discount != null && discount > 0 && price != null && discount < price,
        stock: csvNumber(getCell(r, ['estoque', 'stock'])),
        weight_kg: csvNumber(getCell(r, ['peso_kg', 'weight_kg'])),
        length_cm: csvNumber(getCell(r, ['comprimento_cm', 'length_cm'])),
        width_cm: csvNumber(getCell(r, ['largura_cm', 'width_cm'])),
        height_cm: csvNumber(getCell(r, ['altura_cm', 'height_cm'])),
        description: getCell(r, ['descricao', 'description']),
      };
    });
    const res = await callManageProducts({ action: 'import_products', items, store_code: brand });
    if (!res.ok) throw new Error(res.error || 'Erro na importação.');
    await fetchData();
    return { created: res.created || 0, updated: res.updated || 0, errors: res.errors || [] };
  };

  const stats = useMemo(
    () => ({
      total: products.length,
      active: products.filter((p) => p.status === 'active').length,
      inactive: products.filter((p) => p.status === 'inactive').length,
      draft: products.filter((p) => p.status === 'draft').length,
      linked: products.filter((p) => (channelLinks.links[p.id] || []).length > 0).length,
      uncategorized: products.filter((p) => p.category_id == null).length,
    }),
    [products, channelLinks.links]
  );

  const lembretes = useMemo(() => {
    const items: { id: string; title: string; hint: string; icon: string; accent: string }[] = [];
    for (const p of products) {
      if (!p.media || p.media.length === 0) {
        items.push({ id: `img-${p.id}`, title: p.name, hint: 'Sem imagem cadastrada', icon: 'ri-image-line', accent: 'bg-accent-100 text-accent-700' });
      }
      if (!p.price || p.price <= 0) {
        items.push({ id: `price-${p.id}`, title: p.name, hint: 'Sem preço definido', icon: 'ri-price-tag-3-line', accent: 'bg-primary-100 text-primary-700' });
      }
      if (p.operation_model === 'own_stock' && (p.stock ?? 0) <= 5) {
        items.push({ id: `stock-${p.id}`, title: p.name, hint: `Estoque baixo (${p.stock ?? 0} un.)`, icon: 'ri-archive-line', accent: 'bg-secondary-100 text-secondary-700' });
      }
      if (p.category_id == null) {
        items.push({ id: `cat-${p.id}`, title: p.name, hint: 'Sem categoria — este produto fica fora do envio por assunto', icon: 'ri-price-tag-3-line', accent: 'bg-amber-100 text-amber-700' });
      }
      if ((channelLinks.links[p.id] || []).length === 0) {
        items.push({ id: `chan-${p.id}`, title: p.name, hint: 'Ainda não existe em nenhum canal de venda', icon: 'ri-plug-line', accent: 'bg-background-200 text-foreground-700' });
      }
    }
    return items;
  }, [products, channelLinks.links]);

  const columns: GridColumn<AdminProduct>[] = [
    {
      key: 'name',
      label: 'Produto',
      width: 260,
      sortable: true,
      sortValue: (p) => p.name,
      render: (p) => {
        const mainImage = p.media?.[0]?.url;
        return (
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-md overflow-hidden flex-shrink-0 bg-background-100">
              {mainImage ? (
                <img src={mainImage} alt={p.name} className="w-full h-full object-cover" />
              ) : (
                <div className="w-full h-full flex items-center justify-center"><i className="ri-image-line text-foreground-300"></i></div>
              )}
            </div>
            <div className="min-w-0">
              <p className="text-foreground-900 font-medium truncate">{p.name}</p>
              {p.reference && (
                <p className="text-[10px] text-primary-600 flex items-center gap-0.5">
                  <i className="ri-barcode-line text-[9px]"></i>{p.reference}
                </p>
              )}
            </div>
          </div>
        );
      },
    },
    {
      key: 'category',
      label: 'Categoria',
      width: 140,
      sortable: true,
      sortValue: (p) => p.product_categories?.name || '',
      render: (p) => <span className="text-foreground-600 whitespace-nowrap">{p.product_categories?.name || '—'}</span>,
    },
    {
      key: 'platform',
      label: 'Departamento',
      width: 130,
      sortable: true,
      sortValue: (p) => platformLabel(p.store_code),
      render: (p) => <PlatformBadge code={p.store_code} />,
    },
    {
      key: 'channels',
      label: 'Canais',
      width: 150,
      sortable: true,
      sortValue: (p) => (channelLinks.links[p.id] || []).join(','),
      render: (p) => {
        const keys = channelLinks.links[p.id] || [];
        if (keys.length === 0) {
          return (
            <span
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-amber-100 text-amber-800 whitespace-nowrap"
              title="Este produto ainda não foi enviado para nenhum canal de venda"
            >
              <span className="w-3 h-3 flex items-center justify-center"><i className="ri-plug-line text-[9px]"></i></span>
              Sem canal
            </span>
          );
        }
        return (
          <span className="inline-flex items-center gap-1 flex-wrap">
            {keys.map((k) => {
              const meta = channelMeta(k);
              return (
                <span
                  key={k}
                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-semibold whitespace-nowrap ${meta.accent}`}
                  title={`Existe no ${meta.name}`}
                >
                  <span className="w-3 h-3 flex items-center justify-center"><i className={`${meta.icon} text-[9px]`}></i></span>
                  {meta.name.split('.')[0]}
                </span>
              );
            })}
          </span>
        );
      },
    },
    {
      key: 'operation_model',
      label: 'Modelo',
      width: 140,
      sortable: true,
      sortValue: (p) => (p.operation_model === 'own_stock' ? 'Estoque Próprio' : 'Dropshipping'),
      render: (p) => (
        <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold whitespace-nowrap ${p.operation_model === 'own_stock' ? 'bg-secondary-100 text-secondary-800' : 'bg-primary-100 text-primary-800'}`}>
          <span className="w-3 h-3 flex items-center justify-center"><i className={p.operation_model === 'own_stock' ? 'ri-store-line text-[9px]' : 'ri-send-plane-line text-[9px]'}></i></span>
          {p.operation_model === 'own_stock' ? 'Estoque Próprio' : 'Dropshipping'}
        </span>
      ),
    },
    {
      key: 'price',
      label: 'Preço',
      width: 120,
      align: 'right',
      sortable: true,
      sortValue: (p) => p.price,
      render: (p) => <span className="tabular-nums text-foreground-800 whitespace-nowrap">{formatPrice(p.price, p.currency)}</span>,
    },
    {
      key: 'discount',
      label: 'Preço promocional',
      width: 150,
      align: 'right',
      sortable: true,
      sortValue: (p) => (p.discount_enabled && p.discount_price != null ? p.discount_price : 0),
      render: (p) => (
        p.discount_enabled && p.discount_price != null
          ? <span className="tabular-nums font-semibold text-accent-600 whitespace-nowrap">{formatPrice(p.discount_price, p.currency)}</span>
          : <span className="text-foreground-400">—</span>
      ),
    },
    {
      key: 'stock',
      label: 'Estoque',
      width: 90,
      align: 'center',
      sortable: true,
      sortValue: (p) => p.stock ?? 0,
      render: (p) => (
        <span className={`tabular-nums whitespace-nowrap ${(p.stock ?? 0) <= 5 ? 'text-red-600 font-medium' : 'text-foreground-600'}`}>
          {p.stock ?? '—'}
        </span>
      ),
    },
    {
      key: 'weight',
      label: 'Peso',
      width: 100,
      align: 'right',
      sortable: true,
      sortValue: (p) => p.weight_kg ?? 0,
      render: (p) => <span className="tabular-nums text-foreground-600 whitespace-nowrap">{p.weight_kg != null ? `${p.weight_kg} kg` : '—'}</span>,
    },
    {
      key: 'volume',
      label: 'Cubagem',
      width: 100,
      align: 'right',
      sortable: true,
      sortValue: (p) => cubagem(p) ?? 0,
      render: (p) => {
        const cub = cubagem(p);
        return <span className="tabular-nums text-foreground-600 whitespace-nowrap">{cub != null ? `${cub.toFixed(2)} m³` : '—'}</span>;
      },
    },
    {
      key: 'status',
      label: 'Status',
      width: 90,
      align: 'center',
      sortable: true,
      sortValue: (p) => STATUS_LABELS[p.status] || p.status,
      render: (p) => (
        <button
          onClick={(e) => { e.stopPropagation(); toggleStatus(p); }}
          title="Clique para alternar ativo/inativo"
          className={`inline-flex px-1.5 py-0.5 rounded-full text-[9px] font-semibold whitespace-nowrap cursor-pointer hover:opacity-80 transition-opacity ${STATUS_COLORS[p.status] || 'bg-gray-100 text-gray-600'}`}
        >
          {STATUS_LABELS[p.status] || p.status}
        </button>
      ),
    },
    {
      key: 'actions',
      label: '',
      width: 210,
      align: 'right',
      sticky: true,
      render: (p) => (
        <div className="flex items-center justify-end gap-1">
          <button
            onClick={(e) => { e.stopPropagation(); setPushTarget(p); }}
            className="w-7 h-7 flex items-center justify-center rounded-md text-foreground-400 hover:text-secondary-700 hover:bg-secondary-50 transition-colors cursor-pointer"
            title="Enviar para um canal de venda"
          >
            <i className="ri-send-plane-line text-sm"></i>
          </button>
          <button
            onClick={(e) => { e.stopPropagation(); handleSyncProduct(p); }}
            disabled={wixSync.busyId === p.id}
            className="w-7 h-7 flex items-center justify-center rounded-md text-foreground-400 hover:text-primary-600 hover:bg-primary-50 disabled:opacity-50 transition-colors cursor-pointer"
            title="Sincronizar este produto com o Wix"
          >
            {wixSync.busyId === p.id ? <i className="ri-loader-4-line text-sm animate-spin"></i> : <i className="ri-loop-right-line text-sm"></i>}
          </button>
          <button
            onClick={(e) => { e.stopPropagation(); handleToggleAuto(p); }}
            disabled={wixSync.savingToggle === p.id}
            className="flex items-center px-1.5 py-1 rounded-md hover:bg-background-100 disabled:opacity-50 transition-colors cursor-pointer"
            title={p.auto_sync ? 'Sincronização automática ligada' : 'Sincronização automática desligada'}
          >
            <span className={`relative w-7 h-4 rounded-full transition-colors ${p.auto_sync ? 'bg-primary-500' : 'bg-background-200'}`}>
              <span className={`absolute top-0.5 w-3 h-3 bg-background-50 rounded-full transition-all ${p.auto_sync ? 'left-3.5' : 'left-0.5'}`}></span>
            </span>
          </button>
          <button onClick={(e) => { e.stopPropagation(); openEdit(p); }} className="w-7 h-7 flex items-center justify-center rounded-md text-foreground-400 hover:text-primary-600 hover:bg-primary-50 transition-colors cursor-pointer" title="Editar">
            <i className="ri-pencil-line text-sm"></i>
          </button>
          <button onClick={(e) => { e.stopPropagation(); setDeleting(p); }} className="w-7 h-7 flex items-center justify-center rounded-md text-foreground-400 hover:text-accent-500 hover:bg-accent-50 transition-colors cursor-pointer" title="Excluir">
            <i className="ri-delete-bin-line text-sm"></i>
          </button>
        </div>
      ),
    },
  ];

  const banners = (
    <>
      <ChannelScopeBar scope={scope} keys={['products']} />
      {error && (
        <div className="mb-4 bg-accent-50 border border-accent-200 rounded-lg p-3 flex items-start gap-3">
          <span className="w-4 h-4 flex items-center justify-center mt-0.5 flex-shrink-0"><i className="ri-error-warning-line text-accent-600"></i></span>
          <p className="flex-1 text-xs text-accent-700">{error}</p>
          <button onClick={() => setError(null)} className="text-accent-500 hover:text-accent-700 cursor-pointer"><i className="ri-close-line"></i></button>
        </div>
      )}
      {wixSync.error && (
        <div className="mb-4 bg-accent-50 border border-accent-200 rounded-lg p-3 flex items-start gap-3">
          <span className="w-4 h-4 flex items-center justify-center mt-0.5 flex-shrink-0"><i className="ri-error-warning-line text-accent-600"></i></span>
          <p className="flex-1 text-xs text-accent-700">{wixSync.error}</p>
          <button onClick={() => wixSync.setError(null)} className="text-accent-500 hover:text-accent-700 cursor-pointer"><i className="ri-close-line"></i></button>
        </div>
      )}
      {wixSync.notice && (
        <div className="mb-4 bg-green-50 border border-green-200 rounded-lg p-3 flex items-center gap-2">
          <span className="w-4 h-4 flex items-center justify-center flex-shrink-0"><i className="ri-checkbox-circle-line text-green-600"></i></span>
          <p className="text-xs text-green-700 flex-1">{wixSync.notice}</p>
          <button onClick={() => wixSync.setNotice(null)} className="text-green-600 hover:text-green-800 cursor-pointer"><i className="ri-close-line"></i></button>
        </div>
      )}
      {wixSync.failures.length > 0 && (
        <div className="mb-4">
          <SyncFailuresPanel
            failures={wixSync.failures}
            title="Produtos que o Wix não aceitou"
            subtitle="Ajuste estes itens para o envio passar sem pendências."
            onDismiss={wixSync.clearFailures}
            onOpenProduct={(id) => {
              const target = products.find((p) => p.id === id);
              if (target) openEdit(target);
            }}
          />
        </div>
      )}
    </>
  );

  const kpiCards = [
    { label: 'Total', value: stats.total, icon: 'ri-shopping-bag-3-line', accent: 'bg-background-200 text-foreground-700' },
    { label: 'Ativos', value: stats.active, icon: 'ri-checkbox-circle-line', accent: 'bg-primary-100 text-primary-700' },
    { label: 'Inativos', value: stats.inactive, icon: 'ri-close-circle-line', accent: 'bg-accent-100 text-accent-700' },
    { label: 'Rascunhos', value: stats.draft, icon: 'ri-draft-line', accent: 'bg-secondary-100 text-secondary-700' },
    { label: 'Com canal', value: stats.linked, icon: 'ri-plug-line', accent: 'bg-secondary-100 text-secondary-800' },
    { label: 'Sem categoria', value: stats.uncategorized, icon: 'ri-price-tag-3-line', accent: 'bg-amber-100 text-amber-700' },
  ];

  const dashboard = (
    <div className="space-y-6">
      {banners}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
        {kpiCards.map((k) => (
          <div key={k.label} className="bg-background-50 border border-background-200/70 rounded-lg p-4 flex items-center gap-3">
            <span className={`w-11 h-11 rounded-lg flex items-center justify-center ${k.accent}`}><i className={k.icon}></i></span>
            <span className="min-w-0">
              <span className="block text-xs text-foreground-500">{k.label}</span>
              <span className="block font-heading font-bold text-lg text-foreground-900">{k.value}</span>
            </span>
          </div>
        ))}
      </div>

      <div className="bg-background-50 border border-background-200/70 rounded-lg p-5">
        <div className="flex items-center gap-2 mb-4">
          <span className="w-7 h-7 rounded-lg bg-accent-100 text-accent-700 flex items-center justify-center"><i className="ri-alarm-line text-sm"></i></span>
          <h2 className="font-heading font-semibold text-foreground-900 text-sm">Lembretes de cadastro</h2>
        </div>
        {lembretes.length === 0 ? (
          <p className="text-sm text-foreground-500 py-6 text-center">Tudo completo — nenhum produto com pendência de cadastro.</p>
        ) : (
          <div className="space-y-2">
            {lembretes.slice(0, 8).map((l) => (
              <div key={l.id} className="w-full flex items-center gap-3 p-2.5 rounded-lg bg-background-100/60">
                <span className={`w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0 ${l.accent}`}><i className={l.icon}></i></span>
                <span className="flex-1 min-w-0">
                  <span className="block text-sm font-medium text-foreground-800 truncate">{l.title}</span>
                  <span className="block text-[11px] text-foreground-400">{l.hint}</span>
                </span>
              </div>
            ))}
            {lembretes.length > 8 && <p className="text-[11px] text-foreground-400 text-center pt-1">+{lembretes.length - 8} outros</p>}
          </div>
        )}
      </div>
    </div>
  );

  return (
    <AdminLayout>
      <SectionShell
        title="Produtos"
        subtitle="Produtos, preços, estoque, logística e montagem (BOM) — resumo nos lembretes, dados na grelha"
        dashboardLabel="Lembretes"
        gridLabel="Tabela"
        view={view}
        onViewChange={setView}
        actions={
          <>
            <button onClick={() => navigate('/admin/categories')} className="inline-flex items-center gap-2 px-3 py-2.5 text-sm font-medium text-foreground-600 border border-background-200/70 rounded-lg hover:bg-background-100 transition-colors cursor-pointer whitespace-nowrap">
              <span className="w-4 h-4 flex items-center justify-center"><i className="ri-price-tag-3-line"></i></span>
              Categorias
            </button>
            <button onClick={() => setFieldOpen(true)} className="inline-flex items-center gap-2 px-3 py-2.5 text-sm font-medium text-foreground-600 border border-background-200/70 rounded-lg hover:bg-background-100 transition-colors cursor-pointer whitespace-nowrap">
              <span className="w-4 h-4 flex items-center justify-center"><i className="ri-file-list-3-line"></i></span>
              Campos
            </button>
            <button onClick={handleExport} disabled={products.length === 0} className="inline-flex items-center gap-2 px-3 py-2.5 text-sm font-medium text-foreground-600 border border-background-200/70 rounded-lg hover:bg-background-100 disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap">
              <span className="w-4 h-4 flex items-center justify-center"><i className="ri-download-2-line"></i></span>
              Exportar
            </button>
            <button onClick={() => setImportOpen(true)} className="inline-flex items-center gap-2 px-3 py-2.5 text-sm font-medium text-foreground-600 border border-background-200/70 rounded-lg hover:bg-background-100 transition-colors cursor-pointer whitespace-nowrap">
              <span className="w-4 h-4 flex items-center justify-center"><i className="ri-upload-2-line"></i></span>
              Importar
            </button>
            <button onClick={() => setBulkOpen(true)} disabled={filtered.length === 0} className="inline-flex items-center gap-2 px-3 py-2.5 text-sm font-semibold text-primary-700 border border-primary-200 bg-primary-50 rounded-lg hover:bg-primary-100 disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap" title="Enviar os produtos desta lista (filtro atual) de uma vez para um canal">
              <span className="w-4 h-4 flex items-center justify-center"><i className="ri-upload-cloud-2-line"></i></span>
              Enviar ao canal
            </button>
            <button onClick={fetchData} className="inline-flex items-center gap-2 px-3 py-2.5 text-sm font-medium text-foreground-600 border border-background-200/70 rounded-lg hover:bg-background-100 transition-colors cursor-pointer whitespace-nowrap">
              <span className="w-4 h-4 flex items-center justify-center"><i className="ri-refresh-line"></i></span>
              Atualizar
            </button>
            <button onClick={handleSyncAutomatic} disabled={wixSync.syncingAuto} className="inline-flex items-center gap-2 px-3 py-2.5 text-sm font-medium text-foreground-600 border border-background-200/70 rounded-lg hover:bg-background-100 disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap" title="Sincroniza com o Wix todos os produtos com automático ligado">
              <span className="w-4 h-4 flex items-center justify-center">
                {wixSync.syncingAuto ? <i className="ri-loader-4-line animate-spin"></i> : <i className="ri-loop-right-line"></i>}
              </span>
              Sincronizar
            </button>
            <button onClick={openNew} className="inline-flex items-center gap-2 px-4 py-2.5 bg-primary-500 text-background-50 text-sm font-semibold rounded-lg hover:bg-primary-600 transition-colors cursor-pointer whitespace-nowrap">
              <span className="w-4 h-4 flex items-center justify-center"><i className="ri-add-line"></i></span>
              Novo Produto
            </button>
          </>
        }
        dashboard={dashboard}
        grid={
          <>
            {banners}
            <Grid
              columns={columns}
              rows={filtered}
              rowKey={(p) => p.id}
              density="ultra"
              loading={loading}
              searchable
              searchPlaceholder="Buscar produto..."
              searchKeys={(p) => [p.name, p.reference, p.product_categories?.name || '']}
              initialSort={{ key: 'name', direction: 'asc' }}
              emptyMessage="Nenhum produto encontrado"
              emptyHint="Cadastre ou importe produtos para começar."
              filters={
                <>
                  <PlatformFilter value={platformFilter} onChange={setPlatformFilter} />
                  <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="px-2 py-1.5 text-xs bg-background-50 border border-background-200/70 rounded-md focus:outline-none focus:border-primary-400 text-foreground-900 cursor-pointer">
                    <option value="all">Todos os status</option>
                    <option value="active">Ativo</option>
                    <option value="inactive">Inativo</option>
                    <option value="draft">Rascunho</option>
                  </select>
                  <select value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)} className="px-2 py-1.5 text-xs bg-background-50 border border-background-200/70 rounded-md focus:outline-none focus:border-primary-400 text-foreground-900 cursor-pointer">
                    <option value="all">Todas as categorias</option>
                    <option value="none">Sem categoria ({stats.uncategorized})</option>
                    {categories.map((c) => (
                      <option key={c.id} value={String(c.id)}>{c.name}</option>
                    ))}
                  </select>
                  <select value={linkFilter} onChange={(e) => setLinkFilter(e.target.value as 'all' | 'linked' | 'unlinked')} className="px-2 py-1.5 text-xs bg-background-50 border border-background-200/70 rounded-md focus:outline-none focus:border-primary-400 text-foreground-900 cursor-pointer">
                    <option value="all">Todos os canais</option>
                    <option value="linked">Já estão em algum canal</option>
                    <option value="unlinked">Ainda sem canal</option>
                  </select>
                </>
              }
            />
          </>
        }
      />

      {pushTarget && (
        <ChannelPushModal
          productId={pushTarget.id}
          productName={pushTarget.name}
          storeCode={pushTarget.store_code}
          onClose={() => setPushTarget(null)}
          onSent={() => channelLinks.reload()}
        />
      )}

      {bulkOpen && (
        <BulkChannelPushModal
          productIds={filtered.map((p) => p.id)}
          onClose={() => setBulkOpen(false)}
          onSent={() => channelLinks.reload()}
        />
      )}

      {formOpen && (
        <ProductForm
          product={editing}
          categories={categories}
          customFields={fields}
          onClose={() => setFormOpen(false)}
          onSaved={handleSaved}
        />
      )}

      {importOpen && (
        <ImportCsvModal
          title="Importar Produtos"
          description="Crie ou atualize produtos em lote a partir de um arquivo CSV"
          templateName="produtos-modelo.csv"
          columns={PRODUCT_IMPORT_COLUMNS}
          onImport={handleImport}
          onClose={() => setImportOpen(false)}
        />
      )}

      {fieldOpen && (
        <FieldManager
          fields={fields}
          onClose={() => setFieldOpen(false)}
          onChanged={fetchData}
        />
      )}

      {deleting && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="bg-background-50 w-full max-w-sm rounded-xl p-5">
            <span className="w-12 h-12 flex items-center justify-center mx-auto mb-4 rounded-full bg-accent-50">
              <i className="ri-delete-bin-6-line text-accent-600 text-xl"></i>
            </span>
            <h3 className="text-center font-heading font-semibold text-foreground-900 mb-1">Excluir produto?</h3>
            <p className="text-center text-xs text-foreground-500 mb-5">
              O produto <strong className="text-foreground-800">&quot;{deleting.name}&quot;</strong> será removido
              permanentemente, incluindo variações e ficha técnica.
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