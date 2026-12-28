import { useState, useEffect, useCallback, useMemo } from 'react';
import { CrmRepository } from '@/lib/db/repository/CrmRepository';
import { FallbackTransport } from '@/lib/db/transport/FallbackTransport';
import { extractErrorMessage } from '@/lib/db/utils';
import { apiNeon } from '@/lib/apiNeon';
import { useBrand } from '@/hooks/useBrand';
import type { CrmContact, CrmInteraction, CrmTask, CrmDeal } from '@/types/crm';

export interface InboxItem {
  key: string;
  kind: 'mensagem' | 'tarefa' | 'negocio' | 'contato';
  contactId: number;
  contactName: string;
  contactType: string;
  title: string;
  preview: string;
  createdAt: string;
  icon: string;
  accent: string;
  unread: boolean;
  data: unknown;
}

/** Agrupa os dados do CRM num feed unificado estilo caixa de entrada. */
export function useCrmInbox() {
  const [interactions, setInteractions] = useState<(CrmInteraction & { contact?: CrmContact | null })[]>([]);
  const [tasks, setTasks] = useState<CrmTask[]>([]);
  const [deals, setDeals] = useState<CrmDeal[]>([]);
  const [contacts, setContacts] = useState<CrmContact[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const { brand } = useBrand();

  const repo = useMemo(() => new CrmRepository(new FallbackTransport()), []);

  const fetchAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [inter, tasksData, dealsData, contactsData] = await Promise.all([
        apiNeon.from('crm_interactions').select('*').eq('store_code', brand).order('created_at', { ascending: false }),
        repo.getTasks(brand),
        repo.getDeals(brand),
        repo.getContacts(brand),
      ]);
      if (inter.error) throw inter.error;
      const contactMap = new Map<number, CrmContact>();
      for (const c of contactsData) contactMap.set(c.id, c);
      setInteractions(
        ((inter.data || []) as CrmInteraction[]).map((i) => ({
          ...i,
          contact: contactMap.get(i.contact_id) || null,
        }))
      );
      setTasks(tasksData);
      setDeals(dealsData);
      setContacts(contactsData);
    } catch (e) {
      setError(extractErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [repo, brand]);

  useEffect(() => {
    fetchAll();
  }, [fetchAll]);

  const inboxItems = useMemo<InboxItem[]>(() => {
    const items: InboxItem[] = [];

    for (const i of interactions) {
      const contact = i.contact || null;
      items.push({
        key: `m-${i.id}`,
        kind: 'mensagem',
        contactId: i.contact_id,
        contactName: contact?.name || `Contato #${i.contact_id}`,
        contactType: contact?.contact_type || 'cliente',
        title: INTERACTION_LABELS[i.type] || i.type,
        preview: i.content,
        createdAt: i.created_at,
        icon: INTERACTION_ICONS[i.type] || 'ri-chat-1-line',
        accent: 'bg-secondary-100 text-secondary-700',
        unread: false,
        data: i,
      });
    }

    const pendingTasks = tasks.filter((t) => t.status === 'pendente');
    for (const t of pendingTasks) {
      items.push({
        key: `t-${t.id}`,
        kind: 'tarefa',
        contactId: t.contact_id || 0,
        contactName: t.contact?.name || 'Sem contato',
        contactType: t.contact?.contact_type || 'cliente',
        title: t.title,
        preview: `Tarefa pendente${t.due_date ? ` · vence ${formatShortDate(t.due_date)}` : ''}`,
        createdAt: t.created_at,
        icon: 'ri-task-line',
        accent: 'bg-accent-100 text-accent-700',
        unread: true,
        data: t,
      });
    }

    for (const d of deals) {
      items.push({
        key: `d-${d.id}`,
        kind: 'negocio',
        contactId: d.contact_id,
        contactName: d.contact?.name || `Contato #${d.contact_id}`,
        contactType: d.contact?.contact_type || 'cliente',
        title: d.title,
        preview: `${d.stage?.name || 'Sem etapa'} · ${formatBRL(d.value)}`,
        createdAt: d.created_at,
        icon: 'ri-stack-line',
        accent: 'bg-primary-100 text-primary-700',
        unread: false,
        data: d,
      });
    }

    for (const c of contacts) {
      items.push({
        key: `c-${c.id}`,
        kind: 'contato',
        contactId: c.id,
        contactName: c.name,
        contactType: c.contact_type,
        title: c.company || c.email || c.phone || c.name,
        preview: `${CONTACT_TYPE_LABELS[c.contact_type] || c.contact_type} · ${c.city || 'Sem local'}${c.status === 'inativo' ? ' · Inativo' : ''}`,
        createdAt: c.created_at,
        icon: CONTACT_TYPE_ICONS[c.contact_type] || 'ri-user-line',
        accent: 'bg-green-100 text-green-700',
        unread: c.status === 'ativo' ? false : false,
        data: c,
      });
    }

    items.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    return items;
  }, [interactions, tasks, deals, contacts]);

  return {
    items: inboxItems,
    interactions,
    tasks,
    deals,
    contacts,
    loading,
    error,
    refetch: fetchAll,
  };
}

const INTERACTION_LABELS: Record<string, string> = {
  nota: 'Nota',
  ligacao: 'Ligação',
  whatsapp: 'WhatsApp',
  email: 'E-mail',
  reuniao: 'Reunião',
  outro: 'Outro',
};

const INTERACTION_ICONS: Record<string, string> = {
  nota: 'ri-sticky-note-line',
  ligacao: 'ri-phone-line',
  whatsapp: 'ri-whatsapp-line',
  email: 'ri-mail-line',
  reuniao: 'ri-group-line',
  outro: 'ri-chat-1-line',
};

const CONTACT_TYPE_LABELS: Record<string, string> = {
  cliente: 'Cliente',
  fornecedor: 'Fornecedor',
  lead: 'Lead',
};

const CONTACT_TYPE_ICONS: Record<string, string> = {
  cliente: 'ri-user-star-line',
  fornecedor: 'ri-building-line',
  lead: 'ri-focus-3-line',
};

export function formatBRL(value: number): string {
  return (value || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function formatShortDate(dateStr: string | null): string {
  if (!dateStr) return '—';
  return new Date(dateStr).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' });
}