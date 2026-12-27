import { useState } from 'react';
import AdminLayout from '@/components/feature/AdminLayout';
import { saveTextFile } from '@/utils/download';
import { formatDateTime } from '@/utils/text';
import CodeBackupCard from './CodeBackupCard';
import {
  useAdminBackup,
  type BackupFile,
  type BackupSummary,
  type RestoreResult,
  type DiagnoseRow,
} from '@/hooks/useAdminBackup';

const TABLE_LABELS: Record<string, string> = {
  product_items: 'Produtos',
  product_categories: 'Categorias',
  product_variants: 'Variantes',
  product_skus: 'SKUs',
  suppliers: 'Fornecedores',
  product_suppliers: 'Produto × Fornecedor',
  purchase_orders: 'Ordens de Compra',
  import_orders: 'Ordens de Importação',
  import_trackings: 'Rastreamentos',
  channel_sites: 'Canais',
  channel_site_code_versions: 'Versões de Código dos Canais',
  blog_posts: 'Posts do Blog',
  videos: 'Vídeos',
  promotions: 'Promoções',
  coupons: 'Cupons',
  contacts: 'Contatos (Loja + CRM + B2B)',
  crm_deals: 'Oportunidades (CRM)',
  crm_tasks: 'Tarefas (CRM)',
  finance_accounts: 'Contas Financeiras',
  receivables: 'Contas a Receber',
  payables: 'Contas a Pagar',
  order_headers: 'Pedidos',
  order_items: 'Itens de Pedido',
  settings: 'Configurações',
};

function labelOf(table: string): string {
  return TABLE_LABELS[table] || table.replace(/_/g, ' ');
}

export default function AdminBackup() {
  const { exporting, importing, diagnosing, error, lastBackup, exportBackup, importBackup, diagnose } =
    useAdminBackup();

  const [summary, setSummary] = useState<BackupSummary | null>(null);
  const [lastExportAt, setLastExportAt] = useState<string | null>(null);
  const [tableErrors, setTableErrors] = useState<Record<string, string>>({});
  const [coverage, setCoverage] = useState<{ ok: number; total: number } | null>(null);
  const [diag, setDiag] = useState<DiagnoseRow[] | null>(null);
  const [pending, setPending] = useState<BackupFile | null>(null);
  const [pendingName, setPendingName] = useState('');
  const [restoreResult, setRestoreResult] = useState<RestoreResult | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [rawJson, setRawJson] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const totalRows = summary ? Object.values(summary).reduce((s, n) => s + n, 0) : 0;

  // Situação do último backup (avisa quando passou de 7 dias ou nunca foi feito)
  const daysSinceLastBackup = lastBackup
    ? Math.floor((Date.now() - new Date(lastBackup.at).getTime()) / 86400000)
    : null;
  const backupStale = daysSinceLastBackup === null || daysSinceLastBackup >= 7;

  const handleExport = async () => {
    setLocalError(null);
    setNotice(null);
    setRestoreResult(null);
    setCopied(false);
    try {
      const { payload, report } = await exportBackup();
      setSummary(report.summary);
      setTableErrors(report.errors);
      setCoverage({ ok: report.readableTables, total: report.totalTables });
      setLastExportAt(new Date().toLocaleString('pt-BR'));

      const json = JSON.stringify(payload, null, 2);
      setRawJson(json);

      const outcome = await saveTextFile({
        filename: `backup-${new Date().toISOString().slice(0, 10)}.json`,
        content: json,
        mime: 'application/json',
        description: 'Backup do banco de dados',
        extension: '.json',
      });

      const failedCount = Object.keys(report.errors).length;
      const failNote =
        failedCount === 0
          ? ''
          : ` ${failedCount} tabela(s) ficaram de fora — veja os avisos abaixo.`;

      if (outcome === 'saved') {
        setNotice(`Backup salvo no seu computador.${failNote}`);
      } else if (outcome === 'cancelled') {
        setNotice(
          `Você cancelou o salvamento. O backup continua disponível abaixo para salvar quando quiser.${failNote}`,
        );
      } else {
        setNotice(`Backup gerado.${failNote}`);
      }
    } catch {
      // erro já está no estado `error` do hook
    }
  };

  const handleCopy = async () => {
    if (!rawJson) return;
    try {
      await navigator.clipboard.writeText(rawJson);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      setLocalError('Não foi possível copiar automaticamente. Selecione o texto e use Ctrl+C.');
    }
  };

  const handleDiagnose = async () => {
    setLocalError(null);
    setNotice(null);
    try {
      const rows = await diagnose();
      setDiag(rows);
    } catch {
      // erro já está no estado `error` do hook
    }
  };

  const handleFileSelected = async (file: File | null) => {
    setLocalError(null);
    setNotice(null);
    setRestoreResult(null);
    setPending(null);
    setPendingName('');
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as BackupFile;
      if (!parsed || typeof parsed !== 'object' || !parsed.tables) {
        throw new Error('Arquivo inválido: não parece um backup gerado por este sistema.');
      }
      setPending(parsed);
      setPendingName(file.name);
    } catch (e) {
      setLocalError(e instanceof Error ? e.message : 'Não foi possível ler o arquivo.');
    }
  };

  const handleRestore = async () => {
    if (!pending) return;
    setLocalError(null);
    setNotice(null);
    try {
      const results = await importBackup(pending);
      setRestoreResult(results);
      setNotice('Restauração concluída. Confira o resumo abaixo.');
      setPending(null);
      setPendingName('');
    } catch {
      // erro já está no estado `error` do hook
    }
  };

  return (
    <AdminLayout>
      <div className="p-4 md:p-6 max-w-4xl">
        <div className="mb-6">
          <h1 className="font-heading font-bold text-2xl md:text-3xl text-foreground-900 mb-1">Backup e Restauração</h1>
          <p className="text-sm text-foreground-500">
            Baixe uma cópia completa do banco de dados (arquivo .json) e restaure quando precisar.
          </p>
        </div>

        {(error || localError) && (
          <div className="mb-6 px-4 py-3 rounded-lg text-sm bg-red-50 text-red-700 border border-red-200 flex items-start gap-2">
            <span className="w-4 h-4 flex items-center justify-center flex-shrink-0 mt-0.5"><i className="ri-error-warning-line"></i></span>
            <span>{localError || error}</span>
          </div>
        )}
        {notice && (
          <div className="mb-6 px-4 py-3 rounded-lg text-sm bg-green-50 text-green-700 border border-green-200 flex items-center gap-2">
            <span className="w-4 h-4 flex items-center justify-center"><i className="ri-checkbox-circle-line"></i></span>
            {notice}
            <button onClick={() => setNotice(null)} className="ml-auto w-5 h-5 flex items-center justify-center cursor-pointer"><i className="ri-close-line"></i></button>
          </div>
        )}

        {/* Situação do último backup */}
        <section
          className={`mb-6 rounded-xl border px-5 py-4 flex flex-col sm:flex-row sm:items-center gap-4 ${
            backupStale
              ? 'bg-accent-100/50 border-accent-200/70'
              : 'bg-green-50 border-green-200'
          }`}
        >
          <span
            className={`w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0 ${
              backupStale ? 'bg-accent-200/70 text-accent-900' : 'bg-green-100 text-green-700'
            }`}
          >
            <i className={backupStale ? 'ri-alarm-warning-line text-lg' : 'ri-shield-check-line text-lg'}></i>
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold uppercase tracking-wide text-foreground-500">Último backup</p>
            <p className="font-heading font-semibold text-foreground-900 text-base mt-0.5">
              {lastBackup ? formatDateTime(lastBackup.at) : 'Nenhum backup salvo ainda'}
            </p>
            <p className="text-xs text-foreground-500 mt-1">
              {lastBackup
                ? `${lastBackup.rows.toLocaleString('pt-BR')} registros · ${lastBackup.tables} tabelas`
                : 'Faça o primeiro backup antes de testar mudanças no banco.'}
              {lastBackup && daysSinceLastBackup !== null && (
                <> · {daysSinceLastBackup === 0 ? 'hoje' : `há ${daysSinceLastBackup} dia(s)`}</>
              )}
            </p>
          </div>
          {backupStale && (
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-accent-500 text-background-50 text-[11px] font-semibold whitespace-nowrap self-start sm:self-auto">
              <span className="w-3.5 h-3.5 flex items-center justify-center"><i className="ri-time-line text-[11px]"></i></span>
              {lastBackup ? 'Vale renovar' : 'Nunca feito'}
            </span>
          )}
        </section>

        {/* Backup */}
        <section className="bg-background-50 border border-background-200/70 rounded-xl p-5 mb-6">
          <div className="flex items-start gap-3 mb-4">
            <span className="w-11 h-11 rounded-full flex items-center justify-center bg-primary-100 text-primary-700 flex-shrink-0">
              <i className="ri-download-cloud-2-line text-lg"></i>
            </span>
            <div>
              <h2 className="font-heading font-semibold text-foreground-900 text-base">Backup do banco de dados</h2>
              <p className="text-xs text-foreground-500 mt-1 leading-relaxed">
                Gera um arquivo com todos os cadastros, pedidos, financeiro, CRM e conteúdo. Guarde-o em um lugar seguro.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button
              onClick={handleExport}
              disabled={exporting || diagnosing}
              className="inline-flex items-center gap-2 px-4 py-2.5 bg-primary-500 text-background-50 text-sm font-semibold rounded-lg hover:bg-primary-600 disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap"
            >
              {exporting ? (
                <>
                  <span className="w-4 h-4 flex items-center justify-center animate-spin"><i className="ri-loader-4-line"></i></span>
                  Gerando backup...
                </>
              ) : (
                <>
                  <span className="w-4 h-4 flex items-center justify-center"><i className="ri-file-download-line"></i></span>
                  Baixar backup (.json)
                </>
              )}
            </button>
            <button
              onClick={handleDiagnose}
              disabled={exporting || diagnosing}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-foreground-600 border border-background-200/70 rounded-lg hover:bg-background-100 disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap"
            >
              {diagnosing ? (
                <>
                  <span className="w-4 h-4 flex items-center justify-center animate-spin"><i className="ri-loader-4-line"></i></span>
                  Verificando...
                </>
              ) : (
                <>
                  <span className="w-4 h-4 flex items-center justify-center"><i className="ri-stethoscope-line"></i></span>
                  Verificar o que dá para salvar
                </>
              )}
            </button>
          </div>

          {rawJson && (
            <details className="mt-4 pt-4 border-t border-background-200/70">
              <summary className="text-xs font-medium text-foreground-600 cursor-pointer select-none">
                O arquivo abriu no navegador em vez de baixar? Clique aqui para salvar manualmente.
              </summary>
              <p className="text-xs text-foreground-500 mt-2 leading-relaxed">
                Clique em <strong className="text-foreground-700">Copiar o conteúdo</strong>, cole em um editor de texto e
                salve o arquivo com o nome{' '}
                <strong className="text-foreground-700">backup-{new Date().toISOString().slice(0, 10)}.json</strong>.
              </p>
              <textarea
                readOnly
                value={rawJson}
                spellCheck={false}
                className="mt-2 w-full h-40 box-border text-[11px] font-mono p-2 rounded-lg border border-background-200/70 bg-background-100 text-foreground-700 resize-y"
              />
              <button
                onClick={handleCopy}
                className="mt-2 inline-flex items-center gap-2 px-3 py-2 text-xs font-medium text-foreground-600 border border-background-200/70 rounded-lg hover:bg-background-100 transition-colors cursor-pointer whitespace-nowrap"
              >
                <span className="w-4 h-4 flex items-center justify-center">
                  <i className={copied ? 'ri-check-line' : 'ri-file-copy-line'}></i>
                </span>
                {copied ? 'Copiado!' : 'Copiar o conteúdo'}
              </button>
            </details>
          )}

          {diag && (
            <div className="mt-4 pt-4 border-t border-background-200/70">
              {(() => {
                const failed = diag.filter((r) => r.error);
                const totalRows = diag.reduce((s, r) => s + (r.error ? 0 : r.count), 0);
                return (
                  <>
                    <div className={`px-3 py-2.5 rounded-lg text-xs border ${failed.length === 0 ? 'bg-green-50 text-green-700 border-green-200' : 'bg-accent-100/60 text-accent-900 border-accent-200/70'}`}>
                      <strong className="font-semibold">
                        {failed.length === 0
                          ? 'Tudo pronto: todas as tabelas podem ser salvas.'
                          : `${failed.length} tabela(s) com problema.`}
                      </strong>{' '}
                      {diag.length - failed.length} de {diag.length} tabelas acessíveis ·{' '}
                      {totalRows.toLocaleString('pt-BR')} registros protegíveis.
                    </div>
                    {failed.length > 0 && (
                      <div className="mt-3 space-y-1.5 max-h-56 overflow-y-auto">
                        {failed.map((r) => (
                          <div key={r.table} className="flex items-start gap-2 text-xs">
                            <span className="w-4 h-4 flex items-center justify-center flex-shrink-0 text-red-500 mt-0.5">
                              <i className="ri-close-circle-line"></i>
                            </span>
                            <span className="text-foreground-700 font-medium">{labelOf(r.table)}</span>
                            <span className="text-foreground-400 min-w-0 break-words">{r.error}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </>
                );
              })()}
            </div>
          )}

          {summary && (
            <div className="mt-4 pt-4 border-t border-background-200/70">
              <p className="text-xs text-foreground-500 mb-3">
                Último backup: <strong className="text-foreground-700">{lastExportAt}</strong> ·{' '}
                {totalRows.toLocaleString('pt-BR')} registros
                {coverage && (
                  <>
                    {' '}
                    · {coverage.ok}/{coverage.total} tabelas
                  </>
                )}
              </p>
              {Object.keys(tableErrors).length > 0 && (
                <div className="mb-3 px-3 py-2.5 rounded-lg bg-accent-100/60 border border-accent-200/70">
                  <p className="text-xs font-semibold text-accent-900 mb-2 flex items-center gap-2">
                    <span className="w-4 h-4 flex items-center justify-center"><i className="ri-alert-line"></i></span>
                    Estas tabelas ficaram fora do arquivo
                  </p>
                  <div className="space-y-1 max-h-40 overflow-y-auto">
                    {Object.entries(tableErrors).map(([table, msg]) => (
                      <p key={table} className="text-[11px] text-accent-900/80 break-words">
                        <strong className="font-semibold">{labelOf(table)}:</strong> {msg}
                      </p>
                    ))}
                  </div>
                </div>
              )}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {Object.entries(summary)
                  .filter(([, n]) => n > 0)
                  .sort((a, b) => b[1] - a[1])
                  .map(([table, n]) => (
                    <div key={table} className="bg-background-100 rounded-lg px-3 py-2">
                      <p className="text-[11px] text-foreground-500 truncate">{labelOf(table)}</p>
                      <p className="text-sm font-semibold text-foreground-900 tabular-nums">{n.toLocaleString('pt-BR')}</p>
                    </div>
                  ))}
              </div>
            </div>
          )}
        </section>

        {/* Restaurar */}
        <section className="bg-background-50 border border-background-200/70 rounded-xl p-5 mb-6">
          <div className="flex items-start gap-3 mb-4">
            <span className="w-11 h-11 rounded-full flex items-center justify-center bg-accent-100 text-accent-700 flex-shrink-0">
              <i className="ri-upload-cloud-2-line text-lg"></i>
            </span>
            <div>
              <h2 className="font-heading font-semibold text-foreground-900 text-base">Restaurar do backup</h2>
              <p className="text-xs text-foreground-500 mt-1 leading-relaxed">
                Use quando o banco estiver corrompido ou zerado. Os registros do arquivo são recriados/atualizados
                (o que já existir e não estiver no arquivo é mantido).
              </p>
            </div>
          </div>

          <div className="mb-4 px-3 py-2.5 rounded-lg bg-accent-100/60 border border-accent-200/70 flex items-start gap-2">
            <span className="w-4 h-4 flex items-center justify-center flex-shrink-0 mt-0.5 text-accent-700"><i className="ri-alert-line"></i></span>
            <p className="text-xs leading-relaxed text-accent-900">
              Atenção: a restauração <strong>sobrescreve</strong> registros que tenham o mesmo identificador. Confira o arquivo
              e faça um backup atual antes de restaurar.
            </p>
          </div>

          <label htmlFor="backup_file" className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-foreground-600 border border-background-200/70 rounded-lg hover:bg-background-100 transition-colors cursor-pointer whitespace-nowrap">
            <span className="w-4 h-4 flex items-center justify-center"><i className="ri-attachment-2"></i></span>
            Escolher arquivo de backup
            <input
              id="backup_file"
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={(e) => handleFileSelected(e.target.files?.[0] || null)}
            />
          </label>

          {pendingName && (
            <p className="text-xs text-foreground-500 mt-3">
              Arquivo selecionado: <strong className="text-foreground-700">{pendingName}</strong>
            </p>
          )}

          {pending && (
            <div className="mt-4 pt-4 border-t border-background-200/70">
              <p className="text-xs text-foreground-500 mb-3">
                Este backup foi gerado em{' '}
                <strong className="text-foreground-700">
                  {pending.created_at ? new Date(pending.created_at).toLocaleString('pt-BR') : '—'}
                </strong>
                .
              </p>
              <button
                onClick={handleRestore}
                disabled={importing}
                className="inline-flex items-center gap-2 px-4 py-2.5 bg-accent-500 text-background-50 text-sm font-semibold rounded-lg hover:bg-accent-600 disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap"
              >
                {importing ? (
                  <>
                    <span className="w-4 h-4 flex items-center justify-center animate-spin"><i className="ri-loader-4-line"></i></span>
                    Restaurando...
                  </>
                ) : (
                  <>
                    <span className="w-4 h-4 flex items-center justify-center"><i className="ri-restart-line"></i></span>
                    Restaurar agora
                  </>
                )}
              </button>
            </div>
          )}

          {restoreResult && (
            <div className="mt-4 pt-4 border-t border-background-200/70">
              <p className="text-xs font-semibold text-foreground-700 mb-2">Resumo da restauração</p>
              <div className="space-y-1.5 max-h-64 overflow-y-auto">
                {Object.entries(restoreResult)
                  .filter(([, r]) => r.inserted > 0 || r.error)
                  .map(([table, r]) => (
                    <div key={table} className="flex items-center gap-2 text-xs">
                      <span className={`w-4 h-4 flex items-center justify-center flex-shrink-0 ${r.error ? 'text-red-500' : 'text-green-600'}`}>
                        <i className={r.error ? 'ri-close-circle-line' : 'ri-check-line'}></i>
                      </span>
                      <span className="text-foreground-600 flex-1 min-w-0 truncate">{labelOf(table)}</span>
                      <span className="text-foreground-400 whitespace-nowrap">
                        {r.error ? r.error : `${r.inserted} registro(s)`}
                      </span>
                    </div>
                  ))}
              </div>
            </div>
          )}
        </section>

        {/* Código do projeto: zip direto do GitHub (versão publicada) */}
        <section className="bg-background-50 border border-background-200/70 rounded-xl p-5 mb-6">
          <h2 className="font-heading font-semibold text-foreground-900 text-base mb-1">
            Backup do código (.zip do GitHub)
          </h2>
          <p className="text-xs text-foreground-500 mb-3 leading-relaxed">
            Baixa o código exatamente como está publicado no GitHub (linkportal/Motos03).
            Guarde junto do backup do banco: código + banco = site de volta.
            Para voltar uma versão, o GitHub também guarda cada publicação (commits).
          </p>
          <a
            href="https://github.com/linkportal/Motos03/archive/refs/heads/main.zip"
            className="inline-flex items-center gap-2 px-4 py-2.5 bg-primary-500 text-background-50 text-sm font-semibold rounded-lg hover:bg-primary-600 transition-colors cursor-pointer whitespace-nowrap"
          >
            <span className="w-4 h-4 flex items-center justify-center"><i className="ri-file-zip-line"></i></span>
            Baixar código (.zip)
          </a>
        </section>

        {/* Código do projeto (agente local, quando estiver rodando) */}
        <CodeBackupCard />
      </div>
    </AdminLayout>
  );
}