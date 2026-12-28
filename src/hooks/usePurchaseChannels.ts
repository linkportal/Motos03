import { useCallback, useEffect, useMemo, useState } from 'react';
import { apiNeon } from '@/lib/apiNeon';
import { extractErrorMessage } from '@/lib/db/utils';
import { useBrand } from '@/hooks/useBrand';
import { calcLandedCost } from '@/utils/landedCost';
import {
  DEFAULT_PURCHASE_CHANNELS,
  SETTINGS_KEY,
  isDefaultConnection,
  loadChannelCatalog,
  serializeCatalog,
  type PurchaseChannelMeta,
} from '@/lib/purchaseChannels';
import { loadRecordChannelMap, readRecordChannel } from '@/lib/recordChannels';

/**
 * CANAIS — "onde a loja vende e onde a loja compra".
 *
 * O cadastro dos canais (Wix, Nuvemshop, Mercado Livre, Shopee, 1688, Alibaba,
 * AliExpress, CJ, eBay, Direto) fica em `settings` (chave/valor, JSON). O país
 * e a moeda são do canal, e cada canal sabe quantos fornecedores e quantos
 * clientes estão ligados a ele.
 */

export type PurchaseChannel = PurchaseChannelMeta;

export { DEFAULT_PURCHASE_CHANNELS };

interface SupplierRow {
  id: number;
  name: string;
  platform: string;
  country: string;
}

interface NamedRow {
  id: number;
}

function matchKeywords(channel: PurchaseChannel): string[] {
  return (channel.match || channel.name)
    .toLowerCase()
    .split(',')
    .map((k) => k.trim())
    .filter(Boolean);
}

/** Fornecedores ligados ao canal: pelo canal escolhido no cadastro ou pela plataforma. */
function supplierBelongs(
  channel: PurchaseChannel,
  supplier: SupplierRow,
  channelOf: (id: number) => string
): boolean {
  if (channelOf(supplier.id) === channel.id) return true;
  const keys = matchKeywords(channel);
  if (keys.length === 0) return false;
  const hay = `${supplier.platform || ''} ${supplier.name || ''}`.toLowerCase();
  return keys.some((k) => hay.includes(k));
}

export function usePurchaseChannels() {
  const { brand } = useBrand();
  const [channels, setChannels] = useState<PurchaseChannel[]>([]);
  const [hiddenDefaults, setHiddenDefaults] = useState<string[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierRow[]>([]);
  const [clients, setClients] = useState<NamedRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadSuppliers = useCallback(async () => {
    const { data, error: err } = await apiNeon
      .from('suppliers')
      .select('id, name, platform, country')
      .eq('store_code', brand);
    if (err) throw err;
    return (data || []) as SupplierRow[];
  }, [brand]);

  const loadClients = useCallback(async () => {
    const { data, error: err } = await apiNeon
      .from('contacts')
      .select('id, canal, plataforma')
      .eq('store_code', brand);
    if (err) throw err;
    return (data || []) as { id: number; canal: string | null; plataforma: string | null }[];
  }, [brand]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [catalog, sup, clientRows, recordMap] = await Promise.all([
        loadChannelCatalog(),
        loadSuppliers(),
        loadClients(),
        loadRecordChannelMap(),
      ]);
      const metas = catalog.channels;
      setHiddenDefaults(catalog.hiddenDefaults);
      setSuppliers(sup);

      setClients(clientRows as unknown as NamedRow[]);

      const channelOfSupplier = (id: number) => readRecordChannel(recordMap, 'suppliers', id)?.channel_key || '';

      const clientKeys = clientRows.map((c) => String(c.canal || '').trim()).filter(Boolean);

      const withCounts = metas.map((c) => ({
        ...c,
        supplier_count: sup.filter((s) => supplierBelongs(c, s, channelOfSupplier)).length,
        client_count: clientKeys.filter((key) => key === c.id).length,
      }));

      setChannels(withCounts);
    } catch (e) {
      setError(extractErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [loadSuppliers, loadClients]);

  useEffect(() => {
    load();
  }, [load]);

  const persist = useCallback(
    async (next: PurchaseChannel[], hidden: string[] = hiddenDefaults): Promise<{ ok: boolean; error?: string }> => {
      setSaving(true);
      setError(null);
      try {
        const { error: err } = await apiNeon
          .from('settings')
          .upsert(
            { key: SETTINGS_KEY, value: serializeCatalog(next, hidden), updated_at: new Date().toISOString() },
            { onConflict: 'key' }
          );
        if (err) throw err;
        setChannels(next);
        setHiddenDefaults(hidden);
        return { ok: true };
      } catch (e) {
        const msg = extractErrorMessage(e);
        setError(msg);
        return { ok: false, error: msg };
      } finally {
        setSaving(false);
      }
    },
    [hiddenDefaults]
  );

  const saveChannel = useCallback(
    async (channel: PurchaseChannel) => {
      const id = channel.id || channel.name;
      const normalized: PurchaseChannel = {
        ...channel,
        id: id.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, ''),
        country: channel.country || 'Brasil',
        currency: channel.currency || 'BRL',
        supplier_count: channel.supplier_count || 0,
        client_count: channel.client_count || 0,
      };
      const exists = channels.some((c) => c.id === normalized.id);
      const next = exists
        ? channels.map((c) => (c.id === normalized.id ? { ...c, ...normalized } : c))
        : [...channels, normalized];
      return persist(next);
    },
    [channels, persist]
  );

  const deleteChannel = useCallback(
    async (id: string) => {
      // Excluir uma conexão padrão não pode fazer ela voltar no próximo carregamento.
      const hidden = isDefaultConnection(id)
        ? Array.from(new Set([...hiddenDefaults, id]))
        : hiddenDefaults;
      return persist(
        channels.filter((c) => c.id !== id),
        hidden
      );
    },
    [channels, hiddenDefaults, persist]
  );

  const syncChannel = useCallback(
    async (id: string) => {
      const next = channels.map((c) =>
        c.id === id
          ? {
              ...c,
              supplier_count: suppliers.filter((s) => supplierBelongs(c, s, () => '')).length,
              client_count: c.client_count || 0,
              last_synced_at: new Date().toISOString(),
            }
          : c
      );
      return persist(next);
    },
    [channels, suppliers, persist]
  );

  return useMemo(
    () => ({ channels, suppliers, clients, loading, saving, error, load, saveChannel, deleteChannel, syncChannel }),
    [channels, suppliers, clients, loading, saving, error, load, saveChannel, deleteChannel, syncChannel]
  );
}

/* -------------------------------------------------------------------------- */
/*  Comparação canal × produto (reaproveita o Comparador de Fornecedores)      */
/* -------------------------------------------------------------------------- */

export interface ComparisonRow {
  linkId: number;
  productId: number;
  productName: string;
  categoryId: number | null;
  categoryName: string;
  /** Canal = plataforma do fornecedor. */
  channel: string;
  supplierName: string;
  currency: string;
  /** Custo unitário convertido para BRL. */
  costBrl: number;
  /** Frete do embarque em BRL. */
  freightBrl: number;
  /** Tributos e taxas do embarque em BRL. */
  taxesBrl: number;
  /** Custo aterrado unitário em BRL. */
  landedUnit: number;
  leadTimeDays: number;
  minQty: number;
  isPrimary: boolean;
}

interface RawLink {
  id: number;
  product_id: number;
  supplier_id: number;
  cost_price: number;
  currency: string;
  exchange_rate: number;
  freight_cost: number;
  insurance_cost: number;
  other_import_costs: number;
  import_quantity: number;
  ii_percentage: number;
  ipi_percentage: number;
  icms_percentage: number;
  afrmm_percentage: number;
  lead_time_days: number | null;
  min_order_quantity: number | null;
  is_primary: boolean;
}

export function usePurchaseComparison() {
  const { brand } = useBrand();
  const [rows, setRows] = useState<ComparisonRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [linksRes, supRes, prodRes, catRes] = await Promise.all([
        apiNeon.from('product_suppliers').select('*').eq('store_code', brand),
        apiNeon.from('suppliers').select('id, name, platform').eq('store_code', brand),
        apiNeon.from('product_items').select('id, name, category_id').eq('store_code', brand),
        apiNeon.from('product_categories').select('id, name'),
      ]);
      if (linksRes.error) throw linksRes.error;

      const supMap = new Map<number, { name: string; platform: string }>();
      for (const s of supRes.data || []) {
        supMap.set(s.id as number, { name: String(s.name || ''), platform: String(s.platform || '') });
      }
      const prodMap = new Map<number, { name: string; categoryId: number | null }>();
      for (const p of prodRes.data || []) {
        prodMap.set(p.id as number, { name: String(p.name || ''), categoryId: (p.category_id as number | null) ?? null });
      }
      const catMap = new Map<number, string>();
      for (const c of catRes.data || []) catMap.set(c.id as number, String(c.name || ''));

      const built: ComparisonRow[] = ((linksRes.data as unknown as RawLink[]) || []).map((l) => {
        const currency = String(l.currency || 'BRL');
        const exchangeRate = Number(l.exchange_rate ?? 1) || 1;
        const landed = calcLandedCost({
          productValue: Number(l.cost_price || 0),
          currency,
          exchangeRate,
          freight: Number(l.freight_cost || 0),
          insurance: Number(l.insurance_cost || 0),
          quantity: Number(l.import_quantity || 1) || 1,
          iiPercent: Number(l.ii_percentage || 0),
          ipiPercent: Number(l.ipi_percentage || 0),
          icmsPercent: Number(l.icms_percentage || 0),
          afrmmPercent: Number(l.afrmm_percentage || 0),
          otherImportCosts: Number(l.other_import_costs || 0),
        });
        const prod = prodMap.get(l.product_id) || null;
        const sup = supMap.get(l.supplier_id) || null;
        const categoryId = prod ? prod.categoryId : null;
        const rate = currency === 'BRL' ? 1 : exchangeRate;
        return {
          linkId: l.id,
          productId: l.product_id,
          productName: prod?.name || `#${l.product_id}`,
          categoryId,
          categoryName: categoryId ? catMap.get(categoryId) || '—' : '—',
          channel: sup?.platform || '—',
          supplierName: sup?.name || `#${l.supplier_id}`,
          currency,
          costBrl: Number(l.cost_price || 0) * rate,
          freightBrl: landed.freightBrl,
          taxesBrl: landed.taxes,
          landedUnit: landed.unitLandedCost,
          leadTimeDays: Number(l.lead_time_days || 0),
          minQty: Number(l.min_order_quantity || 0),
          isPrimary: Boolean(l.is_primary),
        };
      });
      setRows(built);
    } catch (e) {
      setError(extractErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [brand]);

  useEffect(() => {
    load();
  }, [load]);

  return { rows, loading, error, reload: load };
}