import { useCallback, useMemo, useState } from 'react';
import { apiNeon } from '@/lib/apiNeon';
import { extractErrorMessage } from '@/lib/db/utils';

export type ChannelType = 'sales' | 'purchase';

export interface ChannelSite {
  id: number;
  channelType: ChannelType;
  channelKey: string;
  name: string;
  siteUrl: string;
  siteId: string;
  apiKeyLast4: string;
  hasKey: boolean;
  affectedTables: string[];
  codeSnippet: string;
  enabled: boolean;
  isPrimary: boolean;
  lastSyncedAt: string | null;
  updatedAt: string | null;
}

export interface SiteInput {
  id?: number;
  channelType: ChannelType;
  channelKey: string;
  channelName?: string;
  name: string;
  siteUrl: string;
  siteId: string;
  apiKey?: string;
  affectedTables: string[];
  codeSnippet: string;
  enabled: boolean;
  isPrimary: boolean;
}

interface FnResponse {
  ok?: boolean;
  sites?: ChannelSite[];
  versions?: CodeVersion[];
  id?: number;
  versionId?: number;
  createdAt?: string;
  error?: string;
  catalogVersion?: string;
}

export interface CodeVersion {
  id: number;
  siteId: number;
  note: string;
  createdAt: string;
  code: string;
  length: number;
}

async function invoke(action: string, payload: Record<string, unknown> = {}): Promise<FnResponse> {
  const { data, error } = await apiNeon.functions.invoke('sales-channels', {
    body: { action, ...payload },
  });
  if (error) {
    // A plataforma devolve uma mensagem genérica ("non-2xx status code").
    // Lemos o corpo real da resposta para mostrar o motivo de verdade.
    let message = error.message;
    try {
      const ctx = (error as { context?: Response }).context;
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
    return { ok: false, error: message };
  }
  return (data || {}) as FnResponse;
}

/**
 * Sites de cada canal. Um canal pode ter VÁRIOS sites e cada site tem a sua
 * própria chave de API e a sua lista de tabelas afetadas.
 */
export function useChannelSites() {
  const [sites, setSites] = useState<ChannelSite[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (): Promise<boolean> => {
    setLoading(true);
    setError(null);
    try {
      const res = await invoke('list_sites');
      if (!res.ok) {
        setError(res.error || 'Não foi possível carregar os sites dos canais.');
        return false;
      }
      setSites(res.sites || []);
      return true;
    } catch (e) {
      setError(extractErrorMessage(e));
      return false;
    } finally {
      setLoading(false);
    }
  }, []);

  const saveSite = useCallback(
    async (input: SiteInput): Promise<{ ok: boolean; error?: string; id?: number }> => {
      const res = await invoke('save_site', {
        id: input.id,
        channel_type: input.channelType,
        channel_key: input.channelKey,
        channel_name: input.channelName,
        name: input.name,
        site_url: input.siteUrl,
        site_id: input.siteId,
        affected_tables: input.affectedTables,
        code_snippet: input.codeSnippet,
        enabled: input.enabled,
        is_primary: input.isPrimary,
        ...(input.apiKey ? { api_key: input.apiKey } : {}),
      });
      if (!res.ok) return { ok: false, error: res.error || 'Não foi possível salvar o canal.' };
      await load();
      return { ok: true, id: res.id ? Number(res.id) : input.id };
    },
    [load]
  );

  const deleteSite = useCallback(
    async (id: number): Promise<{ ok: boolean; error?: string }> => {
      const res = await invoke('delete_site', { id });
      if (!res.ok) return { ok: false, error: res.error || 'Não foi possível excluir o site.' };
      await load();
      return { ok: true };
    },
    [load]
  );

  const clearKey = useCallback(
    async (id: number): Promise<{ ok: boolean; error?: string }> => {
      const res = await invoke('clear_site_key', { id });
      if (!res.ok) return { ok: false, error: res.error || 'Não foi possível remover a chave.' };
      await load();
      return { ok: true };
    },
    [load]
  );

  const testSite = useCallback(async (id: number): Promise<{ ok: boolean; error?: string }> => {
    const res = await invoke('test_site', { id });
    if (!res.ok) return { ok: false, error: res.error || 'Falha ao testar o site.' };
    return { ok: true };
  }, []);

  /** Marca a conexão como sincronizada agora. */
  const touch = useCallback(async (id: number): Promise<void> => {
    await invoke('touch_site', { id });
    setSites((prev) => prev.map((s) => (s.id === id ? { ...s, lastSyncedAt: new Date().toISOString() } : s)));
  }, []);

  /** Versões salvas do trecho de código sincronizado com o canal. */
  const listVersions = useCallback(async (id: number): Promise<{ ok: boolean; versions?: CodeVersion[]; error?: string }> => {
    const res = await invoke('list_site_versions', { id });
    if (!res.ok) return { ok: false, error: res.error || 'Não foi possível carregar o histórico.' };
    return { ok: true, versions: res.versions || [] };
  }, []);

  /** Salva o código e cria uma nova versão no histórico. */
  const saveCode = useCallback(
    async (id: number, code: string, note?: string): Promise<{ ok: boolean; error?: string }> => {
      const res = await invoke('save_site_code', { id, code, note: note || '' });
      if (!res.ok) return { ok: false, error: res.error || 'Não foi possível salvar o código.' };
      setSites((prev) => prev.map((s) => (s.id === id ? { ...s, codeSnippet: code } : s)));
      return { ok: true };
    },
    []
  );

  /** Volta o código do site para uma versão anterior do histórico. */
  const restoreVersion = useCallback(
    async (id: number, versionId: number): Promise<{ ok: boolean; error?: string }> => {
      const res = await invoke('restore_site_version', { id, version_id: versionId });
      if (!res.ok) return { ok: false, error: res.error || 'Não foi possível restaurar a versão.' };
      await load();
      return { ok: true };
    },
    [load]
  );

  const forChannel = useCallback(
    (type: ChannelType, key: string) => sites.filter((s) => s.channelType === type && s.channelKey === key),
    [sites]
  );

  const grouped = useMemo(() => {
    const map = new Map<string, ChannelSite[]>();
    for (const s of sites) {
      const k = `${s.channelType}:${s.channelKey}`;
      const list = map.get(k) || [];
      list.push(s);
      map.set(k, list);
    }
    return map;
  }, [sites]);

  return {
    sites,
    grouped,
    loading,
    error,
    load,
    saveSite,
    deleteSite,
    clearKey,
    testSite,
    touch,
    listVersions,
    saveCode,
    restoreVersion,
    forChannel,
  };
}