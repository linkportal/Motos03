import { useCallback, useEffect, useMemo, useState } from 'react';
import AdminLayout from '@/components/feature/AdminLayout';
import UnifiedCustomersView from '@/pages/admin/database/components/UnifiedCustomersView';
import DataGrid from '@/pages/admin/database/components/DataGrid';
import SqlConsole from '@/pages/admin/database/components/SqlConsole';
import {
  DB_GROUPS,
  DB_TABLES,
  DB_TABLE_NAMES,
  findTable,
} from '@/pages/admin/database/components/tableRegistry';
import { apiNeon } from '@/lib/apiNeon';

const SQL_KEY = 'sql-console';

interface CountsResponse {
  counts?: Record<string, number>;
  error?: string;
}

export default function AdminDatabase() {
  const [activeKey, setActiveKey] = useState<string>('contacts');
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [countsLoading, setCountsLoading] = useState(true);

  const loadCounts = useCallback(async () => {
    setCountsLoading(true);
    try {
      const { data } = await apiNeon.functions.invoke('admin-read', {
        body: { action: 'counts', tables: DB_TABLE_NAMES },
      });
      const payload = data as CountsResponse | null;
      setCounts(payload?.counts || {});
    } catch {
      setCounts({});
    } finally {
      setCountsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadCounts();
  }, [loadCounts]);

  const handleTableTotal = useCallback((table: string) => (total: number) => {
    setCounts((prev) => ({ ...prev, [table]: total }));
  }, []);

  const totalTables = DB_TABLES.length;
  const totalRecords = useMemo(
    () => Object.values(counts).reduce((sum, value) => sum + (Number(value) || 0), 0),
    [counts]
  );

  const activeConfig = activeKey === SQL_KEY ? undefined : findTable(activeKey);

  const header = activeKey === SQL_KEY
    ? {
        icon: 'ri-terminal-box-line',
        label: 'Console SQL',
        description: 'Execute consultas direto no Backend e veja o resultado em grade',
      }
    : activeConfig
      ? { icon: activeConfig.icon, label: activeConfig.label, description: activeConfig.description }
      : { icon: 'ri-database-2-line', label: 'Banco de Dados', description: 'Tabelas do Backend' };

  const SidebarContent = (
    <div className="w-60 flex-shrink-0 h-full bg-background-50 border-r border-background-200/70 overflow-y-auto flex flex-col">
      <div className="px-4 pt-4 pb-3 border-b border-background-100">
        <div className="flex items-center gap-2">
          <span className="w-7 h-7 flex items-center justify-center rounded-lg bg-primary-100">
            <i className="ri-database-2-line text-primary-600 text-xs"></i>
          </span>
          <div className="min-w-0">
            <p className="text-[12px] font-semibold text-foreground-900 leading-tight">Backend</p>
            <p className="text-[10px] text-foreground-400">
              {totalTables} tabelas • {totalRecords.toLocaleString('pt-BR')} registros
            </p>
          </div>
        </div>
      </div>

      <div className="py-1">
        <p className="px-4 pt-3 pb-1 text-[10px] uppercase tracking-wider text-foreground-400 font-semibold">Ferramentas</p>
        <button
          type="button"
          onClick={() => {
            setActiveKey(SQL_KEY);
            setSidebarOpen(false);
          }}
          className={`w-full flex items-center gap-2 px-4 py-2 text-left text-xs transition-colors cursor-pointer ${
            activeKey === SQL_KEY
              ? 'bg-primary-50 text-primary-700 font-medium'
              : 'text-foreground-600 hover:bg-background-100 hover:text-foreground-900'
          }`}
        >
          <span className="w-4 h-4 flex items-center justify-center flex-shrink-0">
            <i className={`ri-terminal-box-line text-[13px] ${activeKey === SQL_KEY ? 'text-primary-500' : 'text-foreground-400'}`}></i>
          </span>
          <span className="truncate">Console SQL</span>
          <span className="ml-auto inline-flex items-center gap-1 text-[9px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded-full bg-foreground-950 text-background-50">
            novo
          </span>
        </button>
      </div>

      {DB_GROUPS.map((group) => {
        const tables = DB_TABLES.filter((t) => t.group === group);
        if (tables.length === 0) return null;
        return (
          <div key={group}>
            <p className="px-4 pt-3 pb-1 text-[10px] uppercase tracking-wider text-foreground-400 font-semibold">
              {group}
            </p>
            {tables.map((table) => (
              <button
                key={table.name}
                type="button"
                onClick={() => {
                  setActiveKey(table.name);
                  setSidebarOpen(false);
                }}
                className={`w-full flex items-center justify-between gap-2 px-4 py-1.5 text-left text-xs transition-colors cursor-pointer ${
                  activeKey === table.name
                    ? 'bg-primary-50 text-primary-700 font-medium'
                    : 'text-foreground-600 hover:bg-background-100 hover:text-foreground-900'
                }`}
              >
                <span className="flex items-center gap-2 min-w-0">
                  <span className="w-4 h-4 flex items-center justify-center flex-shrink-0">
                    <i className={`${table.icon} text-[13px] ${activeKey === table.name ? 'text-primary-500' : 'text-foreground-400'}`}></i>
                  </span>
                  <span className="truncate">{table.label}</span>
                </span>
                {counts[table.name] !== undefined && (
                  <span
                    className={`flex-shrink-0 text-[10px] font-semibold px-1.5 py-0.5 rounded-full ${
                      activeKey === table.name ? 'bg-primary-100 text-primary-700' : 'bg-background-200 text-foreground-500'
                    }`}
                  >
                    {counts[table.name]}
                  </span>
                )}
              </button>
            ))}
          </div>
        );
      })}

      <div className="mt-auto px-4 py-3 border-t border-background-100">
        <button
          type="button"
          onClick={loadCounts}
          disabled={countsLoading}
          className="w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium border border-background-200/70 rounded-lg text-foreground-600 hover:bg-background-100 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
        >
          <span className={`w-3.5 h-3.5 flex items-center justify-center ${countsLoading ? 'animate-spin' : ''}`}>
            <i className={countsLoading ? 'ri-loader-4-line' : 'ri-refresh-line'}></i>
          </span>
          Atualizar contagens
        </button>
      </div>
    </div>
  );

  return (
    <AdminLayout>
      <div className="flex h-[calc(100vh-4rem)] overflow-hidden">
        {sidebarOpen && (
          <div className="fixed inset-0 bg-black/30 z-40 lg:hidden" onClick={() => setSidebarOpen(false)} />
        )}

        <div className="hidden lg:flex">{SidebarContent}</div>

        {sidebarOpen && (
          <div className="fixed inset-y-0 left-0 z-50 lg:hidden flex">
            {SidebarContent}
            <button
              type="button"
              onClick={() => setSidebarOpen(false)}
              className="absolute top-3 right-3 w-7 h-7 flex items-center justify-center rounded-full bg-background-100 text-foreground-500 cursor-pointer"
            >
              <i className="ri-close-line text-sm"></i>
            </button>
          </div>
        )}

        <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
          <div className="flex items-center gap-3 px-4 md:px-6 py-4 border-b border-background-200/70 bg-background-50 flex-shrink-0">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden w-8 h-8 flex items-center justify-center rounded-lg hover:bg-background-100 text-foreground-600 cursor-pointer"
            >
              <i className="ri-menu-2-line text-sm"></i>
            </button>
            <div className="flex items-center gap-2 min-w-0">
              <span className="w-8 h-8 flex items-center justify-center rounded-lg bg-primary-100 flex-shrink-0">
                <i className={`${header.icon} text-primary-600 text-sm`}></i>
              </span>
              <div className="min-w-0">
                <h1 className="font-heading font-bold text-base text-foreground-900 leading-tight truncate">
                  {header.label}
                </h1>
                <p className="text-[11px] text-foreground-400 truncate">{header.description}</p>
              </div>
            </div>

            <div className="ml-auto flex items-center gap-2 flex-shrink-0">
              {activeKey === SQL_KEY ? (
                <span className="hidden sm:inline-flex items-center gap-1 text-xs font-medium text-background-50 bg-foreground-950 rounded-lg px-2.5 py-1.5 whitespace-nowrap">
                  <span className="w-3.5 h-3.5 flex items-center justify-center">
                    <i className="ri-shield-keyhole-line"></i>
                  </span>
                  acesso admin
                </span>
              ) : (
                <span className="hidden sm:inline-flex items-center gap-1 text-xs text-foreground-500 bg-background-100 border border-background-200/70 rounded-lg px-2.5 py-1.5 whitespace-nowrap">
                  <span className="w-3.5 h-3.5 flex items-center justify-center">
                    <i className="ri-database-2-line text-foreground-400"></i>
                  </span>
                  {(counts[activeKey] ?? 0).toLocaleString('pt-BR')} registros
                </span>
              )}
            </div>
          </div>

          <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
            {activeKey === SQL_KEY ? (
              <SqlConsole />
            ) : activeKey === 'contacts' ? (
              <UnifiedCustomersView onTotalChange={handleTableTotal('contacts')} />
            ) : (
              <DataGrid
                key={activeKey}
                table={activeKey}
                label={header.label}
                onTotalChange={handleTableTotal(activeKey)}
              />
            )}
          </div>
        </div>
      </div>
    </AdminLayout>
  );
}