import { useCallback, useEffect, useState } from 'react';
import { apiNeon } from '@/lib/apiNeon';
import { extractErrorMessage } from '@/lib/db/utils';

export interface WhatsAppEvent {
  label: string;
  description: string;
  enabled: boolean;
  template: string;
}

type EventMap = Record<string, WhatsAppEvent>;

async function call(body: Record<string, unknown>): Promise<Record<string, unknown>> {
  const { data, error } = await apiNeon.functions.invoke('whatsapp', { body });
  if (error) {
    const ctx = (error as { context?: { data?: unknown } }).context;
    const serverMsg =
      ctx?.data && typeof ctx.data === 'object'
        ? String((ctx.data as Record<string, unknown>).error || '')
        : '';
    throw new Error(serverMsg || error.message);
  }
  return (data || {}) as Record<string, unknown>;
}

/** Mensagens automáticas por evento (pedido pago, OC, parcela, carrinho). */
export function useWhatsAppEvents() {
  const [events, setEvents] = useState<EventMap>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await call({ action: 'events' });
      setEvents((res.events as EventMap) || {});
    } catch (e) {
      setError(extractErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const update = useCallback((key: string, patch: Partial<WhatsAppEvent>) => {
    setEvents((prev) => ({ ...prev, [key]: { ...prev[key], ...patch } }));
  }, []);

  const save = useCallback(async () => {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await call({ action: 'save_events', events });
      setNotice('Mensagens automáticas salvas.');
      return true;
    } catch (e) {
      setError(extractErrorMessage(e));
      return false;
    } finally {
      setSaving(false);
    }
  }, [events]);

  return { events, loading, saving, error, notice, setNotice, update, save, setError };
}