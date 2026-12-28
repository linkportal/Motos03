import { apiNeon } from '@/lib/apiNeon';
import {
  connectionGuide,
  hasRealIntegration,
  isGenericExplain,
  isGenericIdLabel,
  isGenericKeyLabel,
  stepsAreGeneric,
  type AuthFlow,
} from '@/config/connectionGuides';

/**
 * CANAIS — o catálogo único de onde a loja VENDE e de onde COMPRA.
 *
 * Um canal é o "lugar" (Wix, Nuvemshop, Mercado Livre, Shopee, 1688...).
 * Cada canal guarda o seu tipo (venda, compra ou os dois), o país e a moeda.
 * O país e a moeda são do CANAL: todos os fornecedores e clientes dele herdam
 * os mesmos valores, mas cada cadastro pode ajustar se precisar.
 *
 * Ficam guardados em `settings` (chave `purchase_channels`, valor JSON).
 */

export type ChannelKind = 'sales' | 'purchase' | 'both';

export interface PurchaseChannelMeta {
  /** Slug único do canal (ex.: mercadolivre). */
  id: string;
  name: string;
  /** Onde este canal é usado: vendas, compras ou os dois. */
  kind: ChannelKind;
  country: string;
  currency: string;
  url: string;
  /** Palavras-chave (separadas por vírgula) que casam com suppliers.platform/name. */
  match: string;
  icon: string;
  accent: string;
  active: boolean;
  notes: string;
  /** Explicação longa desta conexão (editável na página Conexões). */
  explain?: string;
  /** Como conectar, um passo por linha. */
  steps?: string[];
  /** Link da documentação onde os dados de acesso são gerados. */
  docs_url?: string;
  /** Forma de autenticação: chave de API, OAuth 2.0 ou sem integração. */
  auth_flow?: AuthFlow;
  /** Nome que o campo "ID do canal" recebe nesta conexão. */
  id_label?: string;
  /** Nome que o campo "Chave" recebe nesta conexão. */
  key_label?: string;
  /** Texto de apoio do campo Endereço. */
  url_hint?: string;
  /** `true` quando existe integração automática publicada para esta conexão. */
  integrated?: boolean;
  last_synced_at: string | null;
  supplier_count: number;
  /** Clientes (CRM + clientes B2B) vinculados a este canal. */
  client_count?: number;
}

export const SETTINGS_KEY = 'purchase_channels';

/** Versão do formato salvo em settings. */
export const CATALOG_VERSION = 2;

export const CHANNEL_KIND_OPTIONS: { value: ChannelKind; label: string }[] = [
  { value: 'sales', label: 'Vendas' },
  { value: 'purchase', label: 'Compras' },
  { value: 'both', label: 'Vendas e compras' },
];

export function channelKindLabel(kind?: ChannelKind | null): string {
  return CHANNEL_KIND_OPTIONS.find((o) => o.value === kind)?.label || 'Vendas';
}

/** Rótulo do cadastro sem canal (cliente/fornecedor que veio do site ou do CRM). */
export const NO_CHANNEL_LABEL = 'Sem canal (site / CRM)';

export const DEFAULT_CHANNEL_ICON = 'ri-store-2-line';
export const DEFAULT_CHANNEL_ACCENT = 'bg-secondary-100 text-secondary-700';

export const DEFAULT_PURCHASE_CHANNELS: PurchaseChannelMeta[] = [
  /* ------------------------------- VENDAS -------------------------------- */
  {
    id: 'wix',
    name: 'Wix.com',
    kind: 'sales',
    country: 'Brasil',
    currency: 'BRL',
    url: 'https://www.wix.com',
    match: 'wix',
    icon: 'ri-windows-line',
    accent: 'bg-secondary-100 text-secondary-700',
    active: true,
    notes: '',
    last_synced_at: null,
    supplier_count: 0,
  },
  {
    id: 'nuvemshop',
    name: 'Nuvemshop',
    kind: 'sales',
    country: 'Brasil',
    currency: 'BRL',
    url: 'https://www.nuvemshop.com.br',
    match: 'nuvemshop',
    icon: 'ri-shopping-bag-3-line',
    accent: 'bg-primary-100 text-primary-700',
    active: true,
    notes: '',
    last_synced_at: null,
    supplier_count: 0,
  },
  {
    id: 'bling',
    name: 'Bling (ERP)',
    kind: 'both',
    country: 'Brasil',
    currency: 'BRL',
    url: 'http://bling.com.br',
    match: 'bling',
    icon: 'ri-database-2-line',
    accent: 'bg-accent-100 text-accent-700',
    active: true,
    notes: 'ERP brasileiro: centraliza compras (fornecedores) e vendas (pedidos, NF-e).',
    last_synced_at: null,
    supplier_count: 0,
  },
  {
    id: 'mercadolivre',
    name: 'Mercado Livre',
    kind: 'both',
    country: 'Brasil',
    currency: 'BRL',
    url: 'https://www.mercadolivre.com.br',
    match: 'mercado livre,mercadolivre',
    icon: 'ri-store-2-line',
    accent: 'bg-secondary-100 text-secondary-700',
    active: true,
    notes: '',
    last_synced_at: null,
    supplier_count: 0,
  },
  {
    id: 'shopee',
    name: 'Shopee',
    kind: 'both',
    country: 'Brasil',
    currency: 'BRL',
    url: 'https://shopee.com.br',
    match: 'shopee',
    icon: 'ri-shopping-bag-line',
    accent: 'bg-accent-100 text-accent-700',
    active: true,
    notes: '',
    last_synced_at: null,
    supplier_count: 0,
  },
  {
    id: 'amazon',
    name: 'Amazon',
    kind: 'sales',
    country: 'Brasil',
    currency: 'BRL',
    url: 'https://www.amazon.com.br',
    match: 'amazon',
    icon: 'ri-amazon-line',
    accent: 'bg-background-100 text-foreground-600',
    active: true,
    notes: '',
    last_synced_at: null,
    supplier_count: 0,
  },
  {
    id: 'whatsapp',
    name: 'WhatsApp',
    kind: 'sales',
    country: 'Brasil',
    currency: 'BRL',
    url: 'https://business.whatsapp.com',
    match: 'whatsapp',
    icon: 'ri-whatsapp-line',
    accent: 'bg-accent-100 text-accent-700',
    active: true,
    notes: '',
    last_synced_at: null,
    supplier_count: 0,
  },
  {
    id: 'ebay',
    name: 'eBay',
    kind: 'both',
    country: 'EUA',
    currency: 'USD',
    url: 'https://www.ebay.com',
    match: 'ebay',
    icon: 'ri-auction-line',
    accent: 'bg-secondary-100 text-secondary-700',
    active: true,
    notes: '',
    last_synced_at: null,
    supplier_count: 0,
  },
  /* ------------------------------- COMPRAS ------------------------------- */
  {
    id: '1688',
    name: '1688',
    kind: 'purchase',
    country: 'China',
    currency: 'CNY',
    url: 'https://www.1688.com',
    match: '1688',
    icon: 'ri-shopping-basket-2-line',
    accent: 'bg-secondary-100 text-secondary-700',
    active: true,
    notes: '',
    last_synced_at: null,
    supplier_count: 0,
  },
  {
    id: 'alibaba',
    name: 'Alibaba',
    kind: 'purchase',
    country: 'China',
    currency: 'USD',
    url: 'https://www.alibaba.com',
    match: 'alibaba',
    icon: 'ri-shopping-basket-2-line',
    accent: 'bg-secondary-100 text-secondary-700',
    active: true,
    notes: '',
    last_synced_at: null,
    supplier_count: 0,
  },
  {
    id: 'aliexpress',
    name: 'AliExpress',
    kind: 'purchase',
    country: 'China',
    currency: 'USD',
    url: 'https://www.aliexpress.com',
    match: 'aliexpress,ali express',
    icon: 'ri-shopping-basket-2-line',
    accent: 'bg-secondary-100 text-secondary-700',
    active: true,
    notes: '',
    last_synced_at: null,
    supplier_count: 0,
  },
  {
    id: 'cj',
    name: 'CJ Dropshipping',
    kind: 'purchase',
    country: 'China',
    currency: 'USD',
    url: 'https://cjdropshipping.com',
    match: 'cj,cjdropshipping',
    icon: 'ri-shopping-basket-2-line',
    accent: 'bg-secondary-100 text-secondary-700',
    active: true,
    notes: '',
    last_synced_at: null,
    supplier_count: 0,
  },
  {
    id: 'direto',
    name: 'Direto (sem integração)',
    kind: 'purchase',
    country: 'Brasil',
    currency: 'BRL',
    url: '',
    match: 'direto',
    icon: 'ri-building-2-line',
    accent: 'bg-background-100 text-foreground-600',
    active: true,
    notes: 'Fornecedor direto, sem integração (ex.: fábrica na China que não usa 1688).',
    last_synced_at: null,
    supplier_count: 0,
  },
];

export const CURRENCY_OPTIONS = [
  { value: 'BRL', label: 'BRL — Real (R$)' },
  { value: 'USD', label: 'USD — Dólar (US$)' },
  { value: 'CNY', label: 'CNY — Yuan (¥)' },
  { value: 'EUR', label: 'EUR — Euro (€)' },
  { value: 'GBP', label: 'GBP — Libra (£)' },
];

export const COUNTRY_SUGGESTIONS = [
  'Brasil',
  'China',
  'EUA',
  'Hong Kong',
  'Índia',
  'Japão',
  'Coreia do Sul',
  'Alemanha',
  'Turquia',
];

export function channelIcon(channel: { icon?: string } | null | undefined): string {
  return channel?.icon || DEFAULT_CHANNEL_ICON;
}

export function channelAccent(channel: { accent?: string } | null | undefined): string {
  return channel?.accent || DEFAULT_CHANNEL_ACCENT;
}

/** Gera o slug único do canal a partir do nome. */
export function channelKeyFromName(name: string): string {
  return (name || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
}

/** Completa os campos visuais que podem faltar em canais salvos antigos. */
function normalizeChannel(channel: PurchaseChannelMeta, fallback?: PurchaseChannelMeta): PurchaseChannelMeta {
  const guide = connectionGuide(channel.id || fallback?.id);
  const savedSteps = Array.isArray(channel.steps) ? channel.steps : [];
  return {
    ...channel,
    // Texto herdado do padrão genérico é substituído pelo texto real da conexão.
    explain: isGenericExplain(channel.explain) ? guide.explain : channel.explain,
    steps: stepsAreGeneric(savedSteps) ? guide.steps : savedSteps,
    docs_url: channel.docs_url || guide.docsUrl,
    auth_flow: (channel.auth_flow || guide.authFlow) as AuthFlow,
    id_label: isGenericIdLabel(channel.id_label) ? guide.idLabel : channel.id_label,
    key_label: isGenericKeyLabel(channel.key_label) ? guide.keyLabel : channel.key_label,
    url_hint: channel.url_hint || guide.urlHint,
    integrated: channel.integrated ?? hasRealIntegration(channel.id),
    kind: channel.kind || fallback?.kind || 'sales',
    country: channel.country ?? fallback?.country ?? 'Brasil',
    currency: channel.currency || fallback?.currency || 'BRL',
    url: channel.url ?? fallback?.url ?? '',
    match: channel.match ?? fallback?.match ?? '',
    icon: channel.icon || fallback?.icon || DEFAULT_CHANNEL_ICON,
    accent: channel.accent || fallback?.accent || DEFAULT_CHANNEL_ACCENT,
    active: channel.active !== false,
    notes: channel.notes || '',
    last_synced_at: channel.last_synced_at ?? null,
    supplier_count: Number(channel.supplier_count || 0),
  };
}

/**
 * Junta o catálogo salvo ao catálogo padrão. Serve para o formato antigo
 * (lista simples, só de canais de compra), que precisa ganhar os canais de
 * venda e o tipo de cada canal.
 */
function mergeWithDefaults(saved: PurchaseChannelMeta[], hidden: string[] = []): PurchaseChannelMeta[] {
  const used = new Set<string>();
  const merged: PurchaseChannelMeta[] = [];
  for (const def of DEFAULT_PURCHASE_CHANNELS) {
    // Excluída de propósito: não volta depois de recarregar a página.
    if (hidden.includes(def.id)) continue;
    const found = saved.find((c) => c.id === def.id);
    if (!found) {
      merged.push(normalizeChannel({ ...def }, def));
      continue;
    }
    used.add(def.id);
    merged.push(normalizeChannel(found, def));
  }
  const extras = saved
    .filter((c) => c && c.id && !used.has(c.id))
    .map((c) => normalizeChannel(c, { ...DEFAULT_PURCHASE_CHANNELS[0], kind: 'purchase' }));
  return [...merged, ...extras];
}

/** Catálogo lido do Backend + as conexões padrão que foram excluídas de propósito. */
export interface ChannelCatalog {
  channels: PurchaseChannelMeta[];
  hiddenDefaults: string[];
}

function defaultCatalog(): ChannelCatalog {
  return {
    channels: DEFAULT_PURCHASE_CHANNELS.map((c) => normalizeChannel({ ...c }, c)),
    hiddenDefaults: [],
  };
}

/**
 * Lê o catálogo salvo. As conexões padrão (Wix, Nuvemshop, Bling, Shopee...)
 * SEMPRE são completadas, mesmo no formato novo — é isso que garante que uma
 * conexão padrão criada depois apareça sozinha, sem sumir da lista.
 * As que o usuário excluiu ficam em `hidden_defaults` e não voltam.
 */
export async function loadChannelCatalog(): Promise<ChannelCatalog> {
  const { data, error } = await apiNeon
    .from('settings')
    .select('value')
    .eq('key', SETTINGS_KEY)
    .maybeSingle();
  if (error) throw error;

  const raw = data?.value as string | undefined;
  if (!raw) return defaultCatalog();

  try {
    const parsed = JSON.parse(raw);
    // Formato antigo: um array simples com os canais de compra.
    if (Array.isArray(parsed)) {
      return { channels: mergeWithDefaults(parsed as PurchaseChannelMeta[]), hiddenDefaults: [] };
    }
    // Formato novo: { version, channels, hidden_defaults }
    if (parsed && Array.isArray(parsed.channels)) {
      const hidden = Array.isArray(parsed.hidden_defaults)
        ? (parsed.hidden_defaults as unknown[]).map((v) => String(v)).filter(Boolean)
        : [];
      return {
        channels: mergeWithDefaults(parsed.channels as PurchaseChannelMeta[], hidden),
        hiddenDefaults: hidden,
      };
    }
  } catch {
    /* valor inválido — cai no padrão */
  }
  return defaultCatalog();
}

/** Lê os canais salvos (ou devolve o catálogo padrão quando ainda não há nada salvo). */
export async function loadPurchaseChannelMetas(): Promise<PurchaseChannelMeta[]> {
  const catalog = await loadChannelCatalog();
  return catalog.channels;
}

/** Estrutura salva em settings. */
export function serializeCatalog(channels: PurchaseChannelMeta[], hiddenDefaults: string[] = []): string {
  return JSON.stringify({ version: CATALOG_VERSION, channels, hidden_defaults: hiddenDefaults });
}

/** `true` quando o id pertence ao catálogo padrão do sistema. */
export function isDefaultConnection(id: string): boolean {
  return DEFAULT_PURCHASE_CHANNELS.some((c) => c.id === id);
}

function keywords(channel: PurchaseChannelMeta): string[] {
  return (channel.match || channel.name)
    .toLowerCase()
    .split(',')
    .map((k) => k.trim())
    .filter(Boolean);
}

export function findChannelById(
  id: string | null | undefined,
  channels: PurchaseChannelMeta[]
): PurchaseChannelMeta | null {
  if (!id) return null;
  return channels.find((c) => c.id === id) || null;
}

/** Encontra o canal que corresponde a uma plataforma (ou nome) do fornecedor. */
export function findChannelForPlatform(
  platform: string | null | undefined,
  channels: PurchaseChannelMeta[]
): PurchaseChannelMeta | null {
  const hay = String(platform || '').toLowerCase().trim();
  if (!hay) return null;
  return (
    channels.find((c) => c.active !== false && keywords(c).some((k) => hay.includes(k) || k.includes(hay))) || null
  );
}