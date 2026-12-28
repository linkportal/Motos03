import { useState, useEffect, useCallback } from 'react';
import { apiNeon } from '@/lib/apiNeon';
import { extractErrorMessage } from '@/lib/db/utils';
import { useBrand } from '@/hooks/useBrand';

export interface FinanceAccount {
  id: number;
  name: string;
  bank_name: string | null;
  account_type: string;
  account_number: string | null;
  opening_balance: number;
  currency: string;
  is_default: boolean;
  status: string;
  created_at: string;
  updated_at: string;
}

export interface PaymentCondition {
  id: number;
  name: string;
  installments: number;
  interest_rate: number;
  description: string | null;
  is_default: boolean;
  status: string;
  created_at: string;
  updated_at: string;
}

export interface Receivable {
  id: number;
  description: string;
  customer_name: string | null;
  customer_email: string | null;
  total_amount: number;
  payment_condition_id: number | null;
  account_id: number | null;
  first_due_date: string | null;
  status: string;
  notes: string | null;
  source_type: string | null;
  source_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface Payable {
  id: number;
  description: string;
  supplier_name: string | null;
  total_amount: number;
  payment_condition_id: number | null;
  account_id: number | null;
  first_due_date: string | null;
  status: string;
  notes: string | null;
  source_type: string | null;
  source_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface FinanceInstallment {
  id: number;
  receivable_id?: number | null;
  payable_id?: number | null;
  installment_number: number;
  due_date: string | null;
  amount: number;
  paid_amount: number;
  status: string;
  paid_at: string | null;
  account_id: number | null;
  created_at: string;
}

export interface FinanceTransaction {
  id: number;
  account_id: number | null;
  type: string;
  category: string;
  reference_type: string | null;
  reference_id: string | null;
  description: string;
  amount: number;
  date: string;
  created_at: string;
}

export type FinanceStatus = 'open' | 'partial' | 'paid' | 'cancelled';

export const FINANCE_STATUS_LABELS: Record<string, string> = {
  open: 'Em aberto',
  partial: 'Parcial',
  paid: 'Pago',
  cancelled: 'Cancelado',
  pending: 'Pendente',
  overdue: 'Vencida',
};

export const FINANCE_STATUS_COLORS: Record<string, string> = {
  open: 'bg-secondary-100 text-secondary-800',
  partial: 'bg-yellow-100 text-yellow-800',
  paid: 'bg-green-100 text-green-800',
  cancelled: 'bg-foreground-100 text-foreground-600',
  pending: 'bg-secondary-100 text-secondary-800',
  overdue: 'bg-red-100 text-red-800',
};

export const INSTALLMENT_STATUS_COLORS: Record<string, string> = {
  pending: 'bg-secondary-100 text-secondary-800',
  paid: 'bg-green-100 text-green-800',
  overdue: 'bg-red-100 text-red-800',
};

/** Formata em moeda BRL. */
export function fmtMoney(v: number | null | undefined): string {
  const n = Number(v || 0);
  return n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

/** Data em formato dd/mm/aaaa. */
export function fmtDate(d: string | null | undefined): string {
  if (!d) return '—';
  const date = new Date(d.includes('T') ? d : d + 'T00:00:00');
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString('pt-BR');
}

function isOverdue(inst: { status?: string; due_date?: string | null }): boolean {
  if (inst.status === 'paid') return false;
  if (!inst.due_date) return false;
  const due = new Date(inst.due_date + 'T00:00:00');
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return due.getTime() < today.getTime();
}

/** Status exibido de uma parcela (inclui vencida). */
export function installmentDisplayStatus(inst: { status?: string; due_date?: string | null }): string {
  if (inst.status === 'paid') return 'paid';
  if (isOverdue(inst)) return 'overdue';
  return 'pending';
}

export interface AccountBalance {
  account: FinanceAccount;
  balance: number;
  inflow: number;
  outflow: number;
}

async function invokeFinance(body: Record<string, unknown>): Promise<Record<string, unknown>> {
  const { data, error } = await apiNeon.functions.invoke('admin-finance', { body });
  if (error) {
    const ctx = (error as { context?: { data?: unknown } }).context;
    const serverMsg =
      ctx?.data && typeof ctx.data === 'object'
        ? String((ctx.data as Record<string, unknown>).error || '')
        : '';
    throw new Error(serverMsg || 'Falha ao acessar o módulo financeiro.');
  }
  return (data as Record<string, unknown>) || {};
}

function toNum(v: unknown): number {
  return Number(v || 0);
}

/**
 * Hook do módulo financeiro (Contas a Receber, Contas a Pagar, Bancos, Condições de Pagamento).
 * Todo acesso passa pela Edge Function admin-finance (service role) com checagem de admin,
 * já que as tabelas financeiras estão com RLS bloqueado para clientes.
 */
export function useFinance() {
  const [accounts, setAccounts] = useState<FinanceAccount[]>([]);
  const [conditions, setConditions] = useState<PaymentCondition[]>([]);
  const [receivables, setReceivables] = useState<Receivable[]>([]);
  const [receivableInstallments, setReceivableInstallments] = useState<FinanceInstallment[]>([]);
  const [payables, setPayables] = useState<Payable[]>([]);
  const [payableInstallments, setPayableInstallments] = useState<FinanceInstallment[]>([]);
  const [transactions, setTransactions] = useState<FinanceTransaction[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const { brand } = useBrand();

  const fetchData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [accRes, condRes, recRes, recInstRes, payRes, payInstRes, txRes] = await Promise.all([
        apiNeon.from('finance_accounts').select('*').eq('store_code', brand).order('id'),
        apiNeon.from('payment_conditions').select('*').eq('store_code', brand).order('id'),
        apiNeon.from('receivables').select('*').eq('store_code', brand).order('id', { ascending: false }),
        apiNeon.from('receivable_installments').select('*').eq('store_code', brand).order('installment_number'),
        apiNeon.from('payables').select('*').eq('store_code', brand).order('id', { ascending: false }),
        apiNeon.from('payable_installments').select('*').eq('store_code', brand).order('installment_number'),
        apiNeon.from('finance_transactions').select('*').eq('store_code', brand).order('date', { ascending: false }),
      ]);
      const readErr = [accRes, condRes, recRes, recInstRes, payRes, payInstRes, txRes].find((r) => r.error);
      if (readErr?.error) throw new Error(String(readErr.error.message));
      const mapAccount = (a: Record<string, unknown>): FinanceAccount => ({
        id: Number(a.id),
        name: String(a.name || ''),
        bank_name: a.bank_name ? String(a.bank_name) : null,
        account_type: String(a.account_type || 'corrente'),
        account_number: a.account_number ? String(a.account_number) : null,
        opening_balance: toNum(a.opening_balance),
        currency: String(a.currency || 'BRL'),
        is_default: !!a.is_default,
        status: String(a.status || 'active'),
        created_at: String(a.created_at || ''),
        updated_at: String(a.updated_at || ''),
      });
      const mapCondition = (c: Record<string, unknown>): PaymentCondition => ({
        id: Number(c.id),
        name: String(c.name || ''),
        installments: Number(c.installments || 1),
        interest_rate: toNum(c.interest_rate),
        description: c.description ? String(c.description) : null,
        is_default: !!c.is_default,
        status: String(c.status || 'active'),
        created_at: String(c.created_at || ''),
        updated_at: String(c.updated_at || ''),
      });
      const mapReceivable = (r: Record<string, unknown>): Receivable => ({
        id: Number(r.id),
        description: String(r.description || ''),
        customer_name: r.customer_name ? String(r.customer_name) : null,
        customer_email: r.customer_email ? String(r.customer_email) : null,
        total_amount: toNum(r.total_amount),
        payment_condition_id: r.payment_condition_id != null ? Number(r.payment_condition_id) : null,
        account_id: r.account_id != null ? Number(r.account_id) : null,
        first_due_date: r.first_due_date ? String(r.first_due_date) : null,
        status: String(r.status || 'open'),
        notes: r.notes ? String(r.notes) : null,
        source_type: r.source_type ? String(r.source_type) : null,
        source_id: r.source_id ? String(r.source_id) : null,
        created_at: String(r.created_at || ''),
        updated_at: String(r.updated_at || ''),
      });
      const mapPayable = (p: Record<string, unknown>): Payable => ({
        id: Number(p.id),
        description: String(p.description || ''),
        supplier_name: p.supplier_name ? String(p.supplier_name) : null,
        total_amount: toNum(p.total_amount),
        payment_condition_id: p.payment_condition_id != null ? Number(p.payment_condition_id) : null,
        account_id: p.account_id != null ? Number(p.account_id) : null,
        first_due_date: p.first_due_date ? String(p.first_due_date) : null,
        status: String(p.status || 'open'),
        notes: p.notes ? String(p.notes) : null,
        source_type: p.source_type ? String(p.source_type) : null,
        source_id: p.source_id ? String(p.source_id) : null,
        created_at: String(p.created_at || ''),
        updated_at: String(p.updated_at || ''),
      });
      const mapInst = (i: Record<string, unknown>): FinanceInstallment => ({
        id: Number(i.id),
        receivable_id: i.receivable_id != null ? Number(i.receivable_id) : null,
        payable_id: i.payable_id != null ? Number(i.payable_id) : null,
        installment_number: Number(i.installment_number || 1),
        due_date: i.due_date ? String(i.due_date) : null,
        amount: toNum(i.amount),
        paid_amount: toNum(i.paid_amount),
        status: String(i.status || 'pending'),
        paid_at: i.paid_at ? String(i.paid_at) : null,
        account_id: i.account_id != null ? Number(i.account_id) : null,
        created_at: String(i.created_at || ''),
      });
      const mapTx = (t: Record<string, unknown>): FinanceTransaction => ({
        id: Number(t.id),
        account_id: t.account_id != null ? Number(t.account_id) : null,
        type: String(t.type || 'in'),
        category: String(t.category || ''),
        reference_type: t.reference_type ? String(t.reference_type) : null,
        reference_id: t.reference_id ? String(t.reference_id) : null,
        description: String(t.description || ''),
        amount: toNum(t.amount),
        date: String(t.date || ''),
        created_at: String(t.created_at || ''),
      });

      setAccounts((accRes.data || []).map(mapAccount));
      setConditions((condRes.data || []).map(mapCondition));
      setReceivables((recRes.data || []).map(mapReceivable));
      setReceivableInstallments((recInstRes.data || []).map(mapInst));
      setPayables((payRes.data || []).map(mapPayable));
      setPayableInstallments((payInstRes.data || []).map(mapInst));
      setTransactions((txRes.data || []).map(mapTx));
    } catch (e) {
      setError(extractErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [brand]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const runAction = useCallback(
    async (body: Record<string, unknown>) => {
      setSaving(true);
      try {
        await invokeFinance({ ...body, store_code: brand });
        await fetchData();
      } finally {
        setSaving(false);
      }
    },
    [fetchData, brand]
  );

  // ---------- Ações ----------
  const createAccount = (data: Record<string, unknown>) => runAction({ action: 'createAccount', ...data });
  const updateAccount = (data: Record<string, unknown>) => runAction({ action: 'updateAccount', ...data });
  const deleteAccount = (id: number) => runAction({ action: 'deleteAccount', id });

  const createCondition = (data: Record<string, unknown>) => runAction({ action: 'createCondition', ...data });
  const updateCondition = (data: Record<string, unknown>) => runAction({ action: 'updateCondition', ...data });
  const deleteCondition = (id: number) => runAction({ action: 'deleteCondition', id });

  const createReceivable = (data: Record<string, unknown>) => runAction({ action: 'createReceivable', ...data });
  const updateReceivable = (data: Record<string, unknown>) => runAction({ action: 'updateReceivable', ...data });
  const deleteReceivable = (id: number) => runAction({ action: 'deleteReceivable', id });

  const createPayable = (data: Record<string, unknown>) => runAction({ action: 'createPayable', ...data });
  const updatePayable = (data: Record<string, unknown>) => runAction({ action: 'updatePayable', ...data });
  const deletePayable = (id: number) => runAction({ action: 'deletePayable', id });

  const payInstallment = (kind: 'receivable' | 'payable', instId: number, accountId: number) =>
    runAction({ action: 'payInstallment', kind, instId, account_id: accountId });
  const undoInstallment = (kind: 'receivable' | 'payable', instId: number) =>
    runAction({ action: 'undoInstallment', kind, instId });
  const manualTransaction = (data: Record<string, unknown>) => runAction({ action: 'manualTransaction', ...data });

  // ---------- Cálculos ----------
  const accountBalances = useCallback((): AccountBalance[] => {
    return accounts.map((acc) => {
      const tx = transactions.filter((t) => t.account_id === acc.id);
      const inflow = tx.filter((t) => t.type === 'in').reduce((s, t) => s + t.amount, 0);
      const outflow = tx.filter((t) => t.type === 'out').reduce((s, t) => s + t.amount, 0);
      return { account: acc, balance: acc.opening_balance + inflow - outflow, inflow, outflow };
    });
  }, [accounts, transactions]);

  /** Instalments de um recebível. */
  const getReceivableInst = useCallback(
    (id: number) => receivableInstallments.filter((i) => i.receivable_id === id),
    [receivableInstallments]
  );
  const getPayableInst = useCallback(
    (id: number) => payableInstallments.filter((i) => i.payable_id === id),
    [payableInstallments]
  );

  return {
    accounts,
    conditions,
    receivables,
    receivableInstallments,
    payables,
    payableInstallments,
    transactions,
    loading,
    error,
    saving,
    refetch: fetchData,
    createAccount,
    updateAccount,
    deleteAccount,
    createCondition,
    updateCondition,
    deleteCondition,
    createReceivable,
    updateReceivable,
    deleteReceivable,
    createPayable,
    updatePayable,
    deletePayable,
    payInstallment,
    undoInstallment,
    manualTransaction,
    accountBalances,
    getReceivableInst,
    getPayableInst,
  };
}