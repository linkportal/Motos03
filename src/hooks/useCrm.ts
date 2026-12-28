import { useState, useEffect, useCallback, useMemo } from 'react';
import { CrmRepository } from '@/lib/db/repository/CrmRepository';
import { FallbackTransport } from '@/lib/db/transport/FallbackTransport';
import { extractErrorMessage } from '@/lib/db/utils';
import { apiNeon } from '@/lib/apiNeon';
import { useBrand } from '@/hooks/useBrand';

import type { CrmContact, CrmDeal, CrmTask, CrmInteraction } from '@/types/crm';
import type { ContactInput } from '@/lib/db/repository/CrmRepository';

export type { ContactInput };

export interface SyncResult {
  inserted: number;
  linked: number;
}

/** Hook de contatos do CRM usando repositório OOP. */
export function useCrmContacts() {
  const [contacts, setContacts] = useState<CrmContact[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const { brand } = useBrand();

  // Memoiza repositório para evitar loop infinito
  const repo = useMemo(() => new CrmRepository(new FallbackTransport()), []);

  const fetchContacts = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await repo.getContacts(brand);
      setContacts(
        data.map((c) => {
          const row = c as unknown as { canal?: string | null; currency?: string | null };
          return {
            ...c,
            channel_key: String(row.canal || '').trim() || null,
            currency: row.currency || 'BRL',
          };
        })
      );
    } catch (e) {
      setError(extractErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [repo, brand]);

  useEffect(() => {
    fetchContacts();
  }, [fetchContacts]);

  const addContact = useCallback(async (input: ContactInput) => {
    await repo.addContact(input, brand);
    await fetchContacts();
  }, [repo, fetchContacts, brand]);

  const updateContact = useCallback(async (id: number, input: Partial<ContactInput>) => {
    await repo.updateContact(id, input);
    await fetchContacts();
  }, [repo, fetchContacts]);

  const toggleContactStatus = useCallback(async (id: number, status: string) => {
    const { error: err } = await apiNeon
      .from('contacts')
      .update({ status, updated_at: new Date().toISOString() })
      .eq('id', id);
    if (err) throw err;
    await fetchContacts();
  }, [fetchContacts]);

  const deleteContact = useCallback(async (id: number) => {
    await repo.deleteContact(id);
    await fetchContacts();
  }, [repo, fetchContacts]);

  const syncContacts = useCallback(async (): Promise<SyncResult> => {
    const result = await repo.syncContacts(brand);
    await fetchContacts();
    return result;
  }, [repo, fetchContacts, brand]);

  return {
    contacts,
    loading,
    error,
    refetch: fetchContacts,
    addContact,
    updateContact,
    toggleContactStatus,
    deleteContact,
    syncContacts,
  };
}

/** Relações de um contato: interações, tarefas e negócios. */
export function useContactRelations(contactId: number | null) {
  const [interactions, setInteractions] = useState<CrmInteraction[]>([]);
  const [tasks, setTasks] = useState<CrmTask[]>([]);
  const [deals, setDeals] = useState<CrmDeal[]>([]);
  const [loading, setLoading] = useState(false);
  const { brand } = useBrand();

  const repo = useMemo(() => new CrmRepository(new FallbackTransport()), []);

  const fetchAll = useCallback(async () => {
    if (!contactId) {
      setInteractions([]);
      setTasks([]);
      setDeals([]);
      return;
    }
    setLoading(true);
    try {
      const [i, t, d] = await Promise.all([
        repo.getInteractions(contactId),
        repo.getTasksForContact(contactId),
        repo.getDealsForContact(contactId),
      ]);
      setInteractions(i);
      setTasks(t);
      setDeals(d);
    } catch {
      // falha silenciosa no detalhe
    } finally {
      setLoading(false);
    }
  }, [contactId]);

  useEffect(() => {
    fetchAll();
  }, [fetchAll]);

  const addInteraction = useCallback(async (type: string, content: string) => {
    if (!contactId) return;
    const { error } = await apiNeon.from('crm_interactions').insert({ contact_id: contactId, type, content, store_code: brand });
    if (error) throw error;
    await fetchAll();
  }, [contactId, fetchAll, brand]);

  const deleteInteraction = useCallback(async (id: number) => {
    const { error } = await apiNeon.from('crm_interactions').delete().eq('id', id);
    if (error) throw error;
    await fetchAll();
  }, [fetchAll]);

  const addTask = useCallback(async (input: { title: string; due_date?: string | null; notes?: string | null }) => {
    if (!contactId) return;
    const { error } = await apiNeon.from('crm_tasks').insert({
      contact_id: contactId,
      title: input.title,
      due_date: input.due_date || null,
      notes: input.notes || null,
      status: 'pendente',
      store_code: brand,
    });
    if (error) throw error;
    await fetchAll();
  }, [contactId, fetchAll, brand]);

  const toggleTask = useCallback(async (id: number, status: string) => {
    const { error } = await apiNeon.from('crm_tasks').update({ status }).eq('id', id);
    if (error) throw error;
    await fetchAll();
  }, [fetchAll]);

  const deleteTask = useCallback(async (id: number) => {
    const { error } = await apiNeon.from('crm_tasks').delete().eq('id', id);
    if (error) throw error;
    await fetchAll();
  }, [fetchAll]);

  return {
    interactions,
    tasks,
    deals,
    loading,
    refetch: fetchAll,
    addInteraction,
    deleteInteraction,
    addTask,
    toggleTask,
    deleteTask,
  };
}