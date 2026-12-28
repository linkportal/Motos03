import { useState, useEffect, useCallback, useMemo } from 'react';
import { CrmRepository } from '@/lib/db/repository/CrmRepository';
import { FallbackTransport } from '@/lib/db/transport/FallbackTransport';
import { extractErrorMessage } from '@/lib/db/utils';
import { apiNeon } from '@/lib/apiNeon';
import { useBrand } from '@/hooks/useBrand';
import type { CrmStage, CrmDeal, CrmTask } from '@/types/crm';

export interface DealInput {
  contact_id: number;
  title: string;
  stage_id: number;
  value?: number;
  expected_close_date?: string | null;
  notes?: string | null;
}

/** Pipeline de vendas usando repositório OOP. */
export function useCrmPipeline() {
  const [stages, setStages] = useState<CrmStage[]>([]);
  const [deals, setDeals] = useState<CrmDeal[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const { brand } = useBrand();

  // Memoiza repositório para evitar loop infinito
  const repo = useMemo(() => new CrmRepository(new FallbackTransport()), []);

  const fetchAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [s, d] = await Promise.all([repo.getStages(brand), repo.getDeals(brand)]);
      setStages(s);
      setDeals(d);
    } catch (e) {
      setError(extractErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [repo, brand]);

  useEffect(() => {
    fetchAll();
  }, [fetchAll]);

  const addStage = useCallback(async (name: string, color: string) => {
    const maxOrder = stages.reduce((m, s) => Math.max(m, s.sort_order || 0), 0);
    const { error: err } = await apiNeon.from('crm_pipeline_stages').insert({ name, color, sort_order: maxOrder + 1, store_code: brand });
    if (err) throw err;
    await fetchAll();
  }, [stages, fetchAll, brand]);

  const updateStage = useCallback(async (id: number, updates: { name?: string; color?: string }) => {
    const { error: err } = await apiNeon.from('crm_pipeline_stages').update(updates).eq('id', id);
    if (err) throw err;
    await fetchAll();
  }, [fetchAll]);

  const moveStage = useCallback(async (id: number, direction: -1 | 1) => {
    const sorted = [...stages].sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));
    const index = sorted.findIndex((s) => s.id === id);
    if (index < 0) return;
    const target = sorted[index + direction];
    if (!target) return;
    const a = sorted[index];
    await apiNeon.from('crm_pipeline_stages').update({ sort_order: target.sort_order }).eq('id', a.id);
    await apiNeon.from('crm_pipeline_stages').update({ sort_order: a.sort_order }).eq('id', target.id);
    await fetchAll();
  }, [stages, fetchAll]);

  const deleteStage = useCallback(async (id: number) => {
    const { error: err } = await apiNeon.from('crm_pipeline_stages').delete().eq('id', id);
    if (err) throw err;
    await fetchAll();
  }, [fetchAll]);

  const addDeal = useCallback(async (input: DealInput) => {
    const { error: err } = await apiNeon.from('crm_deals').insert({
      contact_id: input.contact_id,
      title: input.title,
      stage_id: input.stage_id,
      value: input.value || 0,
      expected_close_date: input.expected_close_date || null,
      notes: input.notes || null,
      store_code: brand,
    });
    if (err) throw err;
    await fetchAll();
  }, [fetchAll, brand]);

  const updateDeal = useCallback(async (id: number, updates: Partial<DealInput>) => {
    const { error: err } = await apiNeon
      .from('crm_deals')
      .update({ ...updates, updated_at: new Date().toISOString() })
      .eq('id', id);
    if (err) throw err;
    await fetchAll();
  }, [fetchAll]);

  const moveDeal = useCallback(async (id: number, stageId: number) => {
    const { error: err } = await apiNeon
      .from('crm_deals')
      .update({ stage_id: stageId, updated_at: new Date().toISOString() })
      .eq('id', id);
    if (err) throw err;
    await fetchAll();
  }, [fetchAll]);

  const deleteDeal = useCallback(async (id: number) => {
    const { error: err } = await apiNeon.from('crm_deals').delete().eq('id', id);
    if (err) throw err;
    await fetchAll();
  }, [fetchAll]);

  return {
    stages,
    deals,
    loading,
    error,
    refetch: fetchAll,
    addStage,
    updateStage,
    moveStage,
    deleteStage,
    addDeal,
    updateDeal,
    moveDeal,
    deleteDeal,
  };
}

/** Tarefas de follow-up do CRM usando repositório OOP. */
export function useCrmTasks() {
  const [tasks, setTasks] = useState<CrmTask[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const { brand } = useBrand();

  const repo = useMemo(() => new CrmRepository(new FallbackTransport()), []);

  const fetchTasks = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await repo.getTasks(brand);
      setTasks(data);
    } catch (e) {
      setError(extractErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [repo, brand]);

  useEffect(() => {
    fetchTasks();
  }, [fetchTasks]);

  const addTask = useCallback(async (input: { contact_id: number | null; title: string; due_date?: string | null; notes?: string | null }) => {
    const { error: err } = await apiNeon.from('crm_tasks').insert({
      contact_id: input.contact_id || null,
      title: input.title,
      due_date: input.due_date || null,
      notes: input.notes || null,
      status: 'pendente',
      store_code: brand,
    });
    if (err) throw err;
    await fetchTasks();
  }, [fetchTasks, brand]);

  const updateTask = useCallback(async (id: number, updates: Record<string, unknown>) => {
    const { error: err } = await apiNeon
      .from('crm_tasks')
      .update({ ...updates, updated_at: new Date().toISOString() })
      .eq('id', id);
    if (err) throw err;
    await fetchTasks();
  }, [fetchTasks]);

  const toggleTask = useCallback(async (id: number, status: string) => {
    const { error: err } = await apiNeon
      .from('crm_tasks')
      .update({ status, updated_at: new Date().toISOString() })
      .eq('id', id);
    if (err) throw err;
    await fetchTasks();
  }, [fetchTasks]);

  const deleteTask = useCallback(async (id: number) => {
    const { error: err } = await apiNeon.from('crm_tasks').delete().eq('id', id);
    if (err) throw err;
    await fetchTasks();
  }, [fetchTasks]);

  return { tasks, loading, error, refetch: fetchTasks, addTask, updateTask, toggleTask, deleteTask };
}