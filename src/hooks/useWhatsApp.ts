import { useCallback, useEffect, useState } from 'react';
import { apiNeon } from '@/lib/apiNeon';
import { extractErrorMessage } from '@/lib/db/utils';

export interface WhatsAppField {
  key: string;
  label: string;
  required: boolean;
  secret: boolean;
}

export interface WhatsAppProvider {
  key: string;
  name: string;
  hint: string;
  fields: WhatsAppField[];
}

interface RawResponse {
  ok?: boolean;
  error?: string;
  skipped?: string;
  providers?: WhatsAppProvider[];
  provider?: string;
  phone?: string;
  enabled?: boolean;
  hasToken?: boolean;
  webhookUrl?: string;
  token?: string;
  qr?: string;
  code?: string;
}

async function call(body: Record<string, unknown>): Promise<RawResponse> {
  const { data, error } = await apiNeon.functions.invoke('whatsapp', { body });
  if (error) {
    const ctx = (error as { context?: { data?: unknown } }).context;
    const serverMsg =
      ctx?.data && typeof ctx.data === 'object'
        ? String((ctx.data as Record<string, unknown>).error || '')
        : '';
    throw new Error(serverMsg || error.message);
  }
  return (data || {}) as RawResponse;
}

/**
 * Configuração do WhatsApp integrado ao CRM.
 * É agnóstica de provedor: a lista de provedores e os campos vêm do backend,
 * então dá para trocar de provedor (Z-API, Evolution, 360dialog, Twilio)
 * sem mudar a tela.
 */
export function useWhatsApp() {
  const [providers, setProviders] = useState<WhatsAppProvider[]>([]);
  const [provider, setProvider] = useState<string>('none');
  const [phone, setPhone] = useState('');
  const [enabled, setEnabled] = useState(false);
  const [hasToken, setHasToken] = useState(false);
  const [webhookUrl, setWebhookUrl] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [prov, cfg] = await Promise.all([
        call({ action: 'providers' }),
        call({ action: 'get_config' }),
      ]);
      setProviders(prov.providers || []);
      setProvider(cfg.provider || 'none');
      setPhone(cfg.phone || '');
      setEnabled(!!cfg.enabled);
      setHasToken(!!cfg.hasToken);
      setWebhookUrl(cfg.webhookUrl || '');
    } catch (e) {
      setError(extractErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const save = useCallback(
    async (payload: { provider: string; phone: string; enabled: boolean; fields: Record<string, string> }) => {
      await call({ action: 'save_config', ...payload });
      await load();
    },
    [load]
  );

  const test = useCallback(async (): Promise<{ ok: boolean; message?: string; error?: string }> => {
    try {
      const res = await call({ action: 'test' });
      return { ok: true, message: res.provider ? 'Configuração verificada.' : 'OK' };
    } catch (e) {
      return { ok: false, error: extractErrorMessage(e) };
    }
  }, []);

  const send = useCallback(async (to: string, message: string, contactId?: number) => {
    await call({ action: 'send', to, message, contactId });
  }, []);

  /** Envia uma mensagem de teste de verdade para o número informado. */
  const testSend = useCallback(async (to: string, message?: string) => {
    await call({ action: 'test_send', to, message });
  }, []);

  /** Busca o QR Code de conexão (Z-API / Evolution). */
  const getQr = useCallback(async (): Promise<{ qr: string; code: string }> => {
    const res = await call({ action: 'connect_qr' });
    return { qr: res.qr || '', code: res.code || '' };
  }, []);

  /**
   * Dispara a mensagem automática de um evento, se ele estiver ligado.
   * Nunca lança erro: mensagem automática não pode quebrar o fluxo da tela.
   */
  const notify = useCallback(
    async (payload: {
      event: string;
      to?: string | null;
      name?: string;
      context?: Record<string, string>;
      storeCode?: string;
    }): Promise<{ sent: boolean; skipped?: string }> => {
      if (!payload.to) return { sent: false, skipped: 'Sem telefone.' };
      try {
        const res = await call({ action: 'notify', ...payload });
        return { sent: !res.skipped, skipped: res.skipped };
      } catch {
        return { sent: false, skipped: 'Falha ao enviar.' };
      }
    },
    []
  );

  return {
    providers,
    provider,
    phone,
    enabled,
    hasToken,
    webhookUrl,
    loading,
    error,
    refetch: load,
    save,
    test,
    send,
    testSend,
    getQr,
    notify,
  };
}