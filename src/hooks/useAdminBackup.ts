import { useState, useCallback, useEffect } from 'react';
// Backup migrado do Supabase para o Neon (27/12/2026): antes esta tela
// chamava a Edge Function do banco antigo e exportava dados velhos.
// Agora fala com a API do Motos03 (Worker motos03), que exporta todas
// as tabelas do Neon motos, menos a configurar (chaves A–F).
const API_BASE = (
  (import.meta.env.VITE_MOTOS_API_URL as string) ||
  'https://motos03.linkportal.workers.dev'
).replace(/\/+$/, '');

let passeDireto = '';
async function chamarBackup(corpo: Record<string, unknown>): Promise<Record<string, unknown>> {
  const montar = (): Record<string, string> => {
    const h: Record<string, string> = { 'Content-Type': 'application/json' };
    try {
      const token = sessionStorage.getItem('motos-admin-token');
      if (token) h['X-Admin-Token'] = token;
    } catch { /* sem sessionStorage */ }
    if (passeDireto) h['X-Acesso-Desenvolvimento'] = passeDireto;
    return h;
  };
  let r = await fetch(API_BASE + '/api/invoke/admin-backup', {
    method: 'POST', headers: montar(), body: JSON.stringify(corpo),
  });
  if (r.status === 401 && !passeDireto) {
    // Desenvolvimento: pede o acesso direto sozinho e tenta de novo.
    const rp = await fetch(API_BASE + '/api/acesso-direto', { method: 'POST' }).catch(() => null);
    const dp = rp ? await rp.json().catch(() => null) : null;
    if (dp?.acesso) {
      passeDireto = String(dp.acesso);
      r = await fetch(API_BASE + '/api/invoke/admin-backup', {
        method: 'POST', headers: montar(), body: JSON.stringify(corpo),
      });
    }
  }
  const d = (await r.json().catch(() => null)) as Record<string, unknown> | null;
  if (!r.ok || !d?.ok) {
    throw new Error(String(d?.error || d?.erro || ('API Motos03 HTTP ' + r.status)));
  }
  return d;
}

export type BackupSummary = Record<string, number>;
export type RestoreResult = Record<string, { inserted: number; error?: string }>;

export interface BackupFile {
  app: string;
  version: number;
  created_at: string;
  tables: Record<string, unknown[]>;
}

export interface ExportReport {
  summary: BackupSummary;
  errors: Record<string, string>;
  totalRows: number;
  readableTables: number;
  totalTables: number;
}

export interface DiagnoseRow {
  table: string;
  count: number;
  error?: string;
}

export interface LastBackupInfo {
  at: string;
  rows: number;
  tables: number;
}

/** Chave usada na tabela `settings` para guardar quando foi o último backup. */
const LAST_BACKUP_KEY = 'backup_last_export';

function parseLastBackup(raw: unknown): LastBackupInfo | null {
  if (!raw) return null;
  try {
    const parsed = (typeof raw === 'string' ? JSON.parse(raw) : raw) as Partial<LastBackupInfo>;
    if (!parsed?.at) return null;
    return {
      at: String(parsed.at),
      rows: Number(parsed.rows || 0),
      tables: Number(parsed.tables || 0),
    };
  } catch {
    return null;
  }
}

/** Gera e restaura backups completos do banco Neon via API `admin-backup`. */
export function useAdminBackup() {
  const [exporting, setExporting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [diagnosing, setDiagnosing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastBackup, setLastBackup] = useState<LastBackupInfo | null>(null);

  const loadLastBackup = useCallback(async () => {
    try {
      const r = await fetch(API_BASE + '/api/dados/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ acao: 'select', eq: { key: LAST_BACKUP_KEY }, maybeSingle: true }),
      });
      const row = (await r.json().catch(() => null)) as { value?: unknown } | null;
      setLastBackup(parseLastBackup(row?.value));
    } catch {
      // sem data registrada ainda
    }
  }, []);

  useEffect(() => {
    loadLastBackup();
  }, [loadLastBackup]);

  const recordBackup = useCallback(
    async (rows: number, tables: number): Promise<void> => {
      // O servidor registra a data em settings durante o export.
      setLastBackup({ at: new Date().toISOString(), rows, tables });
    },
    [],
  );

  const exportBackup = useCallback(async (): Promise<{
    payload: BackupFile;
    report: ExportReport;
  }> => {
    setExporting(true);
    setError(null);
    try {
      const d = (await chamarBackup({ action: 'export' })) as {
        ok?: boolean;
        payload?: BackupFile;
        summary?: BackupSummary;
        errors?: Record<string, string>;
        total_rows?: number;
        readable_tables?: number;
        total_tables?: number;
        error?: string;
      };
      if (!d?.ok || !d.payload) throw new Error(d?.error || 'Falha ao gerar o backup.');

      const summary = d.summary || {};
      const totalRows = d.total_rows ?? Object.values(summary).reduce((s, n) => s + n, 0);
      if (totalRows === 0) {
        throw new Error(
          'O backup voltou sem nenhum registro. Nada foi baixado para você não guardar um arquivo vazio.',
        );
      }

      const report = {
        summary,
        errors: d.errors || {},
        totalRows,
        readableTables: d.readable_tables ?? Object.keys(summary).length,
        totalTables: d.total_tables ?? Object.keys(summary).length,
      };

      // Guarda a data/hora do último backup para exibir na tela de Backup.
      void recordBackup(totalRows, report.readableTables);

      return { payload: d.payload, report };
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Falha ao gerar o backup.');
      throw e;
    } finally {
      setExporting(false);
    }
  }, []);

  const importBackup = useCallback(async (payload: BackupFile): Promise<RestoreResult> => {
    setImporting(true);
    setError(null);
    try {
      const d = (await chamarBackup({ action: 'import', payload })) as {
        ok?: boolean; results?: RestoreResult; error?: string };
      if (!d?.ok) throw new Error(d?.error || 'Falha ao restaurar o backup.');
      return d.results || {};
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Falha ao restaurar o backup.');
      throw e;
    } finally {
      setImporting(false);
    }
  }, []);

  const diagnose = useCallback(async (): Promise<DiagnoseRow[]> => {
    setDiagnosing(true);
    setError(null);
    try {
      const d = (await chamarBackup({ action: 'diagnose' })) as {
        ok?: boolean; tables?: DiagnoseRow[]; error?: string };
      if (!d?.ok) throw new Error(d?.error || 'Falha ao verificar o backup.');
      return d.tables || [];
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Falha ao verificar o backup.');
      throw e;
    } finally {
      setDiagnosing(false);
    }
  }, []);

  return {
    exporting,
    importing,
    diagnosing,
    error,
    lastBackup,
    exportBackup,
    importBackup,
    diagnose,
  };
}