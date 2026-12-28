import { useCallback, useEffect, useState } from 'react';
import { apiNeon } from '@/lib/apiNeon';
import { extractErrorMessage } from '@/lib/db/utils';
import { useBrand } from '@/hooks/useBrand';

export interface WhatsAppConversation {
  contactId: number;
  name: string;
  phone: string;
  contactType: string;
  lastMessage: string;
  lastAt: string;
  direction: string;
  unread: number;
}

export interface WhatsAppMessage {
  id: number;
  content: string;
  direction: string;
  created_at: string;
  read_at: string | null;
}

interface RawResponse {
  ok?: boolean;
  error?: string;
  skipped?: string;
  conversations?: WhatsAppConversation[];
  totalUnread?: number;
  messages?: WhatsAppMessage[];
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
  const payload = (data || {}) as RawResponse;
  if (payload.error) throw new Error(payload.error);
  return payload;
}

/**
 * Conversas de WhatsApp do CRM (duas vias).
 * As mensagens ficam nas interações do contato, com direção (in/out) e leitura.
 */
export function useWhatsAppConversations() {
  const [conversations, setConversations] = useState<WhatsAppConversation[]>([]);
  const [totalUnread, setTotalUnread] = useState(0);
  const [messages, setMessages] = useState<WhatsAppMessage[]>([]);
  const [activeId, setActiveId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [threadLoading, setThreadLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { brand } = useBrand();

  const loadConversations = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await call({ action: 'threads', storeCode: brand });
      setConversations(res.conversations || []);
      setTotalUnread(res.totalUnread || 0);
    } catch (e) {
      setError(extractErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [brand]);

  const openThread = useCallback(async (contactId: number) => {
    setActiveId(contactId);
    setThreadLoading(true);
    setError(null);
    try {
      const res = await call({ action: 'thread', contactId });
      setMessages(res.messages || []);
      setConversations((prev) =>
        prev.map((c) => (c.contactId === contactId ? { ...c, unread: 0 } : c))
      );
      setTotalUnread((prev) => Math.max(0, prev - 1));
    } catch (e) {
      setError(extractErrorMessage(e));
      setMessages([]);
    } finally {
      setThreadLoading(false);
    }
  }, []);

  const sendMessage = useCallback(
    async (contact: WhatsAppConversation, text: string) => {
      setSending(true);
      setError(null);
      try {
        await call({
          action: 'send',
          to: contact.phone,
          message: text,
          contactId: contact.contactId,
          name: contact.name,
          storeCode: brand,
        });
        const res = await call({ action: 'thread', contactId: contact.contactId, markRead: false });
        setMessages(res.messages || []);
        await loadConversations();
        return true;
      } catch (e) {
        setError(extractErrorMessage(e));
        return false;
      } finally {
        setSending(false);
      }
    },
    [brand, loadConversations]
  );

  useEffect(() => {
    loadConversations();
  }, [loadConversations]);

  const active = conversations.find((c) => c.contactId === activeId) || null;

  return {
    conversations,
    totalUnread,
    active,
    activeId,
    messages,
    loading,
    threadLoading,
    sending,
    error,
    setError,
    reload: loadConversations,
    openThread,
    sendMessage,
  };
}