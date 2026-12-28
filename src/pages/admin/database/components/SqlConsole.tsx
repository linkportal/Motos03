import { useCallback, useEffect, useState } from 'react';
import { apiNeon } from '@/lib/apiNeon';
import { exportCsv } from '@/utils/csv';
import { formatCellValue, getCellClass, isEmptyValue } from '@/pages/admin/database/components/gridUtils';

interface StatementResult {
  statement: string;
  columns: string[];
  rows: Record<string, unknown>[];
  rowCount: number;
  returned: number;
  truncated: boolean;
  ms: number;
  readOnly: boolean;
}

interface SqlResponse {
  ok?: boolean;
  results?: StatementResult[];
  error?: string;
  code?: string;
  connected?: boolean;
}

const HEAD_CLASS =
  'px-4 py-2.5 text-left text-[10px] uppercase tracking-wider text-foreground-500 font-semibold whitespace-nowrap';

interface FunctionErrorLike {
  message?: string;
  context?: { json?: () => Promise<unknown>; text?: () => Promise<string> } | null;
}

/** Extrai a mensagem real que o Backend mandou no corpo da resposta de erro. */
async function readFunctionError(fnError: FunctionErrorLike): Promise<SqlResponse | null> {
  const context = fnError?.context;
  if (context && typeof context.json === 'function') {
    try {
      const body = (await context.json()) as SqlResponse | null;
      if (body) return body;
    } catch {
      // tenta o texto abaixo
    }
  }
  if (context && typeof context.text === 'function') {
    try {
      const raw = await context.text();
      if (raw) {
        try {
          const parsed = JSON.parse(raw) as SqlResponse;
          if (parsed && typeof parsed === 'object') return parsed;
        } catch {
          return { error: raw };
        }
      }
    } catch {
      // ignora e cai no fallback
    }
  }
  return null;
}

const SAMPLES = [
  { label: 'Contatos por origem', sql: "SELECT plataforma, count(*) AS total\nFROM contacts\nGROUP BY plataforma\nORDER BY total DESC;" },
  { label: 'Tabelas do schema', sql: "SELECT table_name\nFROM information_schema.tables\nWHERE table_schema = 'public'\nORDER BY table_name;" },
  { label: 'Últimos pedidos', sql: 'SELECT id, status, currency, created_at\nFROM order_headers\nORDER BY id DESC\nLIMIT 20;' },
];

export default function SqlConsole() {
  const [sqlText, setSqlText] = useState('');
  const [allowWrite, setAllowWrite] = useState(false);
  const [running, setRunning] = useState(false);
  const [results, setResults] = useState<StatementResult[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [connection, setConnection] = useState<'checking' | 'ready' | 'missing'>('checking');
  const [totalMs, setTotalMs] = useState(0);

  const ping = useCallback(async () => {
    setConnection('checking');
    try {
      const { data } = await apiNeon.functions.invoke('admin-sql', { body: { action: 'ping' } });
      const payload = data as SqlResponse | null;
      setConnection(payload?.connected ? 'ready' : 'missing');
    } catch {
      setConnection('missing');
    }
  }, []);

  useEffect(() => {
    ping();
  }, [ping]);

  const run = async (override?: { allowWrite: boolean }) => {
    const writeMode = override ? override.allowWrite : allowWrite;
    const text = sqlText.trim();
    if (!text) {
      setError('Escreva um comando SQL antes de executar.');
      setErrorCode(null);
      return;
    }
    setRunning(true);
    setError(null);
    setErrorCode(null);
    setNotice(null);
    setResults([]);
    const started = Date.now();
    try {
      const { data, error: fnError } = await apiNeon.functions.invoke('admin-sql', {
        body: { sql: text, allowWrite: writeMode },
      });
      let payload = data as SqlResponse | null;

      /** Quando o Backend responde fora de 2xx, o corpo do erro precisa ser lido manualmente. */
      if (fnError && !payload) {
        payload = await readFunctionError(fnError);
      }

      if (payload?.error) {
        setError(payload.error);
        setErrorCode(payload.code || null);
        if (payload.code === 'NO_DB_URL') setConnection('missing');
        return;
      }
      if (fnError && !payload) {
        setError(fnError.message || 'Falha ao executar no Backend');
        return;
      }

      const list = payload?.results || [];
      setResults(list);
      setActiveIndex(0);
      setTotalMs(Date.now() - started);
      const totalRows = list.reduce((sum, item) => sum + (item.rowCount || 0), 0);
      setNotice(
        `${list.length} comando(s) executado(s) • ${totalRows.toLocaleString('pt-BR')} linha(s) afetada(s)/retornada(s)`
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Erro inesperado ao executar');
    } finally {
      setRunning(false);
    }
  };

  const current = results[activeIndex];

  const handleExport = async () => {
    if (!current || current.rows.length === 0) {
      setNotice('A consulta atual não retornou linhas para exportar.');
      return;
    }
    try {
      const stamp = new Date().toISOString().slice(0, 10);
      const outcome = await exportCsv(`consulta-sql-${stamp}.csv`, current.rows);
      setNotice(outcome === 'cancelled' ? 'Exportação cancelada.' : `${current.rows.length} linhas exportadas.`);
    } catch (e) {
      setNotice(e instanceof Error ? e.message : 'Falha ao exportar o CSV');
    }
  };

  const connectionBadge =
    connection === 'ready'
      ? { cls: 'bg-green-100 text-green-700', icon: 'ri-checkbox-circle-line', text: 'conexão direta ativa' }
      : connection === 'missing'
        ? { cls: 'bg-yellow-100 text-yellow-700', icon: 'ri-alert-line', text: 'conexão direta indisponível' }
        : { cls: 'bg-background-200 text-foreground-600', icon: 'ri-loader-4-line', text: 'verificando conexão' };

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="px-4 md:px-6 py-3 border-b border-background-100 bg-background-50 flex-shrink-0 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold whitespace-nowrap ${connectionBadge.cls}`}>
            <span className={`w-3.5 h-3.5 flex items-center justify-center ${connection === 'checking' ? 'animate-spin' : ''}`}>
              <i className={`${connectionBadge.icon} text-[11px]`}></i>
            </span>
            {connectionBadge.text}
          </span>

          <label className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-background-100 text-foreground-600 cursor-pointer whitespace-nowrap">
            <input
              type="checkbox"
              checked={allowWrite}
              onChange={(e) => setAllowWrite(e.target.checked)}
              className="w-3.5 h-3.5 accent-red-500 cursor-pointer"
            />
            permitir escrita
          </label>

          <div className="ml-auto flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setSqlText('');
                setResults([]);
                setError(null);
                setErrorCode(null);
                setNotice(null);
              }}
              className="px-3 py-1.5 text-[11px] font-medium border border-background-200/70 text-foreground-600 rounded-lg hover:bg-background-100 transition-colors cursor-pointer whitespace-nowrap"
            >
              Limpar
            </button>
            <button
              type="button"
              onClick={() => run()}
              disabled={running}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-[11px] font-semibold bg-primary-500 text-background-50 rounded-lg hover:bg-primary-600 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
            >
              <span className={`w-3.5 h-3.5 flex items-center justify-center ${running ? 'animate-spin' : ''}`}>
                <i className={running ? 'ri-loader-4-line' : 'ri-play-line'}></i>
              </span>
              Executar
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-foreground-500 pr-1">
            <span className="w-4 h-4 flex items-center justify-center"><i className="ri-magic-line"></i></span>
            Exemplos
          </span>
          {SAMPLES.map((sample) => (
            <button
              key={sample.label}
              type="button"
              onClick={() => {
                setSqlText(sample.sql);
                setError(null);
                setErrorCode(null);
              }}
              className="px-2.5 py-1 rounded-full text-[11px] font-medium bg-background-100 text-foreground-600 hover:bg-background-200/70 transition-colors cursor-pointer whitespace-nowrap"
            >
              {sample.label}
            </button>
          ))}
        </div>

        <div className="relative">
          <textarea
            value={sqlText}
            onChange={(e) => setSqlText(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                e.preventDefault();
                run();
              }
            }}
            rows={8}
            spellCheck={false}
            placeholder={'SELECT * FROM contacts LIMIT 10;\n\nCtrl/Cmd + Enter para executar'}
            className="w-full px-3 py-2.5 text-[12px] leading-relaxed font-mono bg-foreground-950 text-background-50 border border-foreground-900 rounded-xl focus:outline-none focus:border-primary-400 resize-y placeholder:text-foreground-500"
          />
        </div>

        {allowWrite && (
          <div className="flex items-start gap-2 px-3 py-2 rounded-lg bg-red-50 border border-red-200">
            <span className="w-4 h-4 flex items-center justify-center flex-shrink-0 mt-0.5">
              <i className="ri-alert-line text-red-500 text-xs"></i>
            </span>
            <p className="text-[11px] text-red-700 leading-relaxed">
              Modo de escrita ativo: INSERT, UPDATE, DELETE e DDL serão executados de verdade no banco. Não existe desfazer.
            </p>
          </div>
        )}

        {error && (
          <div className="flex items-start gap-2 px-3 py-2 rounded-lg bg-red-50 border border-red-200">
            <span className="w-4 h-4 flex items-center justify-center flex-shrink-0 mt-0.5">
              <i className="ri-error-warning-line text-red-500 text-xs"></i>
            </span>
            <div className="min-w-0">
              <p className="text-[11px] font-semibold text-red-800">Não foi possível executar</p>
              <p className="text-[11px] text-red-700 break-words">{error}</p>
              {errorCode === 'WRITE_REQUIRED' && (
                <button
                  type="button"
                  onClick={() => {
                    setAllowWrite(true);
                    run({ allowWrite: true });
                  }}
                  className="mt-2 inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold bg-red-600 text-white rounded-lg hover:bg-red-700 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <span className="w-3.5 h-3.5 flex items-center justify-center">
                    <i className="ri-lock-unlock-line"></i>
                  </span>
                  Ativar escrita e executar
                </button>
              )}
            </div>
          </div>
        )}

        {notice && !error && (
          <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-background-100 border border-background-200/70">
            <span className="w-4 h-4 flex items-center justify-center flex-shrink-0">
              <i className="ri-terminal-box-line text-foreground-500 text-xs"></i>
            </span>
            <p className="text-[11px] text-foreground-700">{notice}</p>
            <p className="ml-auto text-[10px] text-foreground-400 whitespace-nowrap">{totalMs} ms</p>
          </div>
        )}
      </div>

      <div className="flex-1 overflow-auto min-h-0">
        {running ? (
          <div className="flex items-center justify-center py-20">
            <span className="w-8 h-8 flex items-center justify-center animate-spin">
              <i className="ri-loader-4-line text-xl text-foreground-400"></i>
            </span>
          </div>
        ) : results.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 px-6 text-center">
            <span className="w-12 h-12 flex items-center justify-center mb-4">
              <i className="ri-terminal-box-line text-3xl text-foreground-300"></i>
            </span>
            <p className="text-sm text-foreground-500">O resultado aparece aqui</p>
            <p className="text-xs text-foreground-400 mt-1 max-w-sm">
              Consultas rodam como administrador e voltam em grade, com contagem de linhas e tempo de execução.
            </p>
          </div>
        ) : (
          <div className="flex flex-col min-h-0">
            {results.length > 1 && (
              <div className="flex items-center gap-1 px-4 md:px-6 py-2 border-b border-background-100 bg-background-50 flex-wrap">
                {results.map((item, index) => (
                  <button
                    key={index}
                    type="button"
                    onClick={() => setActiveIndex(index)}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      index === activeIndex
                        ? 'bg-primary-500 text-background-50'
                        : 'bg-background-100 text-foreground-600 hover:bg-background-200/70'
                    }`}
                  >
                    comando {index + 1} • {item.rowCount} linha(s)
                  </button>
                ))}
              </div>
            )}

            {current && (
              <>
                <div className="flex flex-wrap items-center gap-2 px-4 md:px-6 py-2.5 border-b border-background-100 bg-background-50">
                  <code className="text-[11px] text-foreground-600 font-mono truncate max-w-full sm:max-w-[60%]">
                    {current.statement}
                  </code>
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-background-100 text-foreground-600 whitespace-nowrap">
                    {current.rowCount.toLocaleString('pt-BR')} linha(s)
                  </span>
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-background-100 text-foreground-600 whitespace-nowrap">
                    {current.ms} ms
                  </span>
                  {current.truncated && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-yellow-100 text-yellow-700 whitespace-nowrap">
                      exibindo as primeiras {current.rows.length}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={handleExport}
                    disabled={current.rows.length === 0}
                    className="ml-auto inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold bg-primary-500 text-background-50 rounded-lg hover:bg-primary-600 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <span className="w-3.5 h-3.5 flex items-center justify-center">
                      <i className="ri-file-download-line"></i>
                    </span>
                    Exportar CSV
                  </button>
                </div>

                {current.rows.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-16">
                    <span className="w-12 h-12 flex items-center justify-center mb-3">
                      <i className="ri-checkbox-circle-line text-3xl text-green-500"></i>
                    </span>
                    <p className="text-sm text-foreground-600">Comando executado com sucesso</p>
                    <p className="text-xs text-foreground-400 mt-1">
                      Nenhuma linha retornada • {current.rowCount} linha(s) afetada(s)
                    </p>
                  </div>
                ) : (
                  <table className="w-full text-xs border-collapse">
                    <thead className="sticky top-0 z-10">
                      <tr className="bg-background-100 border-b border-background-200/70">
                        {current.columns.map((col) => (
                          <th key={col} className={HEAD_CLASS}>
                            {col.replace(/_/g, ' ')}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {current.rows.map((row, idx) => (
                        <tr
                          key={`${activeIndex}-${idx}`}
                          className="border-b border-background-100 hover:bg-background-100/60 transition-colors"
                        >
                          {current.columns.map((col) => (
                            <td
                              key={col}
                              className={`px-4 py-2 max-w-[240px] truncate ${getCellClass(col, row[col])}`}
                              title={isEmptyValue(row[col]) ? '' : String(row[col])}
                            >
                              {formatCellValue(row[col])}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}