import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import AdminLayout from '@/components/feature/AdminLayout';
import SectionShell, { type SectionView } from '@/components/feature/SectionShell';
import DataTable, { type Column } from '@/components/feature/DataTable';
import { refColumn } from '@/components/feature/RefColumn';
import { apiNeon } from '@/lib/apiNeon';
import { useCrmTasks } from '@/hooks/useCrmPipeline';
import { useCrmContacts } from '@/hooks/useCrm';
import type { CrmTask } from '@/types/crm';
import TaskFormModal, { type TaskFormInput } from '@/pages/admin/crm/components/TaskFormModal';
import WhatsAppComposer from '@/pages/admin/crm/components/WhatsAppComposer';

function formatDate(dateStr: string | null): string {
  if (!dateStr) return '—';
  return new Date(dateStr + 'T00:00:00').toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

function isOverdue(task: CrmTask): boolean {
  if (task.status !== 'pendente' || !task.due_date) return false;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return new Date(task.due_date + 'T00:00:00').getTime() < today.getTime();
}

const STATUS_FILTERS = [
  { value: 'all', label: 'Todas' },
  { value: 'pendente', label: 'Pendentes' },
  { value: 'atrasadas', label: 'Atrasadas' },
  { value: 'concluida', label: 'Concluídas' },
];

export default function AdminCrmTasks() {
  const { tasks, loading, error, refetch, addTask, updateTask, toggleTask, deleteTask } = useCrmTasks();
  const { contacts } = useCrmContacts();
  const [statusFilter, setStatusFilter] = useState('all');
  const [searchParams, setSearchParams] = useSearchParams();
  const view: SectionView = searchParams.get('view') === 'grid' ? 'grid' : 'dashboard';
  const setView = (v: SectionView) => setSearchParams(v === 'grid' ? { view: 'grid' } : {});
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<CrmTask | null>(null);
  const [waTask, setWaTask] = useState<CrmTask | null>(null);
  const [deleteId, setDeleteId] = useState<number | null>(null);
  const [statusMsg, setStatusMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const filtered = useMemo(() => {
    let result = tasks;
    if (statusFilter === 'atrasadas') {
      result = result.filter(isOverdue);
    } else if (statusFilter !== 'all') {
      result = result.filter((t) => t.status === statusFilter);
    }
    return result;
  }, [tasks, statusFilter]);

  const pendingCount = tasks.filter((t) => t.status === 'pendente').length;
  const overdueTasks = useMemo(() => tasks.filter(isOverdue), [tasks]);
  const overdueCount = overdueTasks.length;
  const doneCount = tasks.filter((t) => t.status === 'concluida').length;

  const columns: Column<CrmTask>[] = [
    refColumn<CrmTask>((t) => t.id),
    {
      key: 'done',
      label: '',
      render: (task) => (
        <button
          onClick={() => toggleTask(task.id, task.status === 'concluida' ? 'pendente' : 'concluida')}
          className={`w-5 h-5 rounded flex items-center justify-center cursor-pointer transition-colors ${task.status === 'concluida' ? 'bg-green-500' : 'border border-foreground-300 hover:bg-background-200'}`}
          title={task.status === 'concluida' ? 'Reabrir tarefa' : 'Concluir tarefa'}
        >
          {task.status === 'concluida' && <i className="ri-check-line text-white text-xs"></i>}
        </button>
      ),
    },
    {
      key: 'title',
      label: 'Tarefa',
      sortable: true,
      sortValue: (t) => t.title,
      render: (task) => (
        <div className="min-w-0">
          <p className={`text-sm font-medium ${task.status === 'concluida' ? 'line-through text-foreground-400' : 'text-foreground-800'}`}>{task.title}</p>
          {task.notes && <p className="text-[10px] text-foreground-400 truncate max-w-[260px]">{task.notes}</p>}
        </div>
      ),
    },
    {
      key: 'contact',
      label: 'Contato',
      sortable: true,
      sortValue: (t) => t.contact?.name || '',
      render: (task) => (task.contact ? <p className="text-xs text-foreground-600">{task.contact.name}</p> : <p className="text-xs text-foreground-400">—</p>),
    },
    {
      key: 'due_date',
      label: 'Vencimento',
      sortable: true,
      sortValue: (t) => (t.due_date ? new Date(t.due_date + 'T00:00:00').getTime() : 0),
      render: (task) => {
        const overdue = isOverdue(task);
        return (
          <span className={`inline-flex items-center gap-1 text-xs whitespace-nowrap ${overdue ? 'text-red-600 font-semibold' : 'text-foreground-600'}`}>
            <span className="w-3.5 h-3.5 flex items-center justify-center"><i className={overdue ? 'ri-alarm-warning-line' : 'ri-calendar-line'}></i></span>
            {formatDate(task.due_date)}
            {overdue && <span className="px-1.5 py-0.5 rounded-full bg-red-100 text-red-700 text-[9px] font-semibold">Atrasada</span>}
          </span>
        );
      },
    },
    {
      key: 'actions',
      label: '',
      align: 'right',
      render: (task) => (
        <div className="flex items-center justify-end gap-1.5">
          <button
            onClick={() => setWaTask(task)}
            disabled={!task.contact?.phone}
            className="w-8 h-8 rounded-lg bg-green-500 hover:bg-green-600 disabled:opacity-30 disabled:cursor-not-allowed flex items-center justify-center transition-colors cursor-pointer"
            title="Enviar WhatsApp"
          >
            <i className="ri-whatsapp-line text-white text-sm"></i>
          </button>
          <button onClick={() => { setEditing(task); setModalOpen(true); }} className="w-8 h-8 rounded-lg hover:bg-background-200 flex items-center justify-center transition-colors cursor-pointer" title="Editar">
            <i className="ri-pencil-line text-foreground-500 text-sm"></i>
          </button>
          <button onClick={() => setDeleteId(task.id)} className="w-8 h-8 rounded-lg hover:bg-red-50 flex items-center justify-center transition-colors cursor-pointer" title="Remover">
            <i className="ri-delete-bin-line text-foreground-400 hover:text-red-500 text-sm"></i>
          </button>
        </div>
      ),
    },
  ];

  const handleSave = async (input: TaskFormInput) => {
    if (editing) {
      await updateTask(editing.id, input);
      setStatusMsg({ type: 'success', text: 'Tarefa atualizada!' });
    } else {
      await addTask(input);
      setStatusMsg({ type: 'success', text: 'Tarefa criada!' });
    }
  };

  const handleDelete = async () => {
    if (deleteId === null) return;
    try {
      await deleteTask(deleteId);
      setStatusMsg({ type: 'success', text: 'Tarefa removida.' });
      setDeleteId(null);
    } catch (e) {
      setStatusMsg({ type: 'error', text: e instanceof Error ? e.message : 'Erro ao remover tarefa.' });
    }
  };

  const tasksDashboard = (
    <div className="space-y-6">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-background-50 border border-background-200/70 rounded-lg p-4 flex items-center gap-3">
          <span className="w-10 h-10 rounded-lg bg-primary-100 flex items-center justify-center">
            <i className="ri-time-line text-primary-600 text-lg"></i>
          </span>
          <div>
            <p className="font-heading font-bold text-xl text-foreground-900">{pendingCount}</p>
            <p className="text-xs text-foreground-500">Pendentes</p>
          </div>
        </div>
        <div className="bg-background-50 border border-background-200/70 rounded-lg p-4 flex items-center gap-3">
          <span className="w-10 h-10 rounded-lg bg-red-100 flex items-center justify-center">
            <i className="ri-alarm-warning-line text-red-500 text-lg"></i>
          </span>
          <div>
            <p className="font-heading font-bold text-xl text-foreground-900">{overdueCount}</p>
            <p className="text-xs text-foreground-500">Atrasadas</p>
          </div>
        </div>
        <div className="bg-background-50 border border-background-200/70 rounded-lg p-4 flex items-center gap-3">
          <span className="w-10 h-10 rounded-lg bg-green-100 flex items-center justify-center">
            <i className="ri-check-double-line text-green-600 text-lg"></i>
          </span>
          <div>
            <p className="font-heading font-bold text-xl text-foreground-900">{doneCount}</p>
            <p className="text-xs text-foreground-500">Concluídas</p>
          </div>
        </div>
      </div>

      <div className="bg-background-50 border border-background-200/70 rounded-lg p-5">
        <div className="flex items-center gap-2 mb-4">
          <span className="w-7 h-7 rounded-lg bg-accent-100 text-accent-700 flex items-center justify-center"><i className="ri-alarm-line text-sm"></i></span>
          <h2 className="font-heading font-semibold text-foreground-900 text-sm">Tarefas atrasadas</h2>
        </div>
        {overdueTasks.length === 0 ? (
          <p className="text-sm text-foreground-500 py-6 text-center">Tudo em dia — nenhuma tarefa atrasada.</p>
        ) : (
          <div className="space-y-2">
            {overdueTasks.slice(0, 6).map((t) => (
              <button
                key={t.id}
                onClick={() => { setEditing(t); setModalOpen(true); setView('grid'); }}
                className="w-full flex items-center gap-3 p-2.5 rounded-lg hover:bg-background-100 text-left cursor-pointer"
              >
                <span className="w-8 h-8 rounded-lg bg-red-100 text-red-600 flex items-center justify-center flex-shrink-0"><i className="ri-alarm-warning-line"></i></span>
                <span className="flex-1 min-w-0">
                  <span className="block text-sm font-medium text-foreground-800 truncate">{t.title}</span>
                  <span className="block text-[11px] text-foreground-400">
                    Venceu em {formatDate(t.due_date)}{t.contact?.name ? ` · ${t.contact.name}` : ''}
                  </span>
                </span>
                <span className="text-[11px] text-primary-600 font-semibold whitespace-nowrap">Abrir →</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );

  return (
    <AdminLayout>
      <SectionShell
        title="CRM · Tarefas"
        subtitle="Follow-ups e lembretes de contato para clientes e fornecedores"
        dashboardLabel="Lembretes"
        gridLabel="Tabela"
        view={view}
        onViewChange={setView}
        actions={
          <button
            onClick={() => { setEditing(null); setModalOpen(true); }}
            className="inline-flex items-center gap-2 px-4 py-2.5 bg-primary-500 text-background-50 text-sm font-semibold rounded-lg hover:bg-primary-600 transition-colors cursor-pointer whitespace-nowrap"
          >
            <span className="w-4 h-4 flex items-center justify-center"><i className="ri-add-line"></i></span>
            Nova Tarefa
          </button>
        }
        dashboard={tasksDashboard}
        grid={
          <div className="space-y-4">
            {statusMsg && (
              <div className={`px-4 py-3 rounded-lg text-sm font-medium flex items-center gap-2 ${
                statusMsg.type === 'success' ? 'bg-green-50 text-green-700 border border-green-200' : 'bg-red-50 text-red-700 border border-red-200'
              }`}>
                <span className="w-4 h-4 flex items-center justify-center"><i className={statusMsg.type === 'success' ? 'ri-checkbox-circle-line' : 'ri-error-warning-line'}></i></span>
                {statusMsg.text}
                <button onClick={() => setStatusMsg(null)} className="ml-auto w-5 h-5 flex items-center justify-center cursor-pointer"><i className="ri-close-line"></i></button>
              </div>
            )}

            {error ? (
              <div className="text-center py-20">
                <span className="w-12 h-12 flex items-center justify-center mx-auto mb-4">
                  <i className="ri-error-warning-line text-3xl text-foreground-300"></i>
                </span>
                <p className="text-sm text-foreground-500 mb-4">{error}</p>
                <button onClick={refetch} className="px-4 py-2 bg-primary-500 text-background-50 text-sm rounded-lg cursor-pointer whitespace-nowrap">Tentar Novamente</button>
              </div>
            ) : (
              <DataTable
                columns={columns}
                rows={filtered}
                rowKey={(t) => t.id}
                searchKeys={(t) => [t.title, t.contact?.name || '']}
                searchPlaceholder="Buscar tarefa ou contato..."
                loading={loading}
                initialSort={{ key: 'due_date', direction: 'asc' }}
                emptyMessage="Nenhuma tarefa encontrada"
                toolbar={
                  <div className="inline-flex items-center bg-background-100 rounded-full p-1">
                    {STATUS_FILTERS.map((f) => (
                      <button
                        key={f.value}
                        onClick={() => setStatusFilter(f.value)}
                        className={`px-4 py-1.5 rounded-full text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                          statusFilter === f.value ? 'bg-background-50 text-primary-700 shadow-sm' : 'text-foreground-500 hover:text-foreground-700'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                }
              />
            )}
          </div>
        }
      />

      {modalOpen && (
        <TaskFormModal
          task={editing}
          contacts={contacts}
          onSave={handleSave}
          onClose={() => { setModalOpen(false); setEditing(null); }}
        />
      )}

      {waTask && waTask.contact && (
        <WhatsAppComposer
          contact={waTask.contact}
          onClose={() => setWaTask(null)}
          onLogInteraction={async (type, content) => {
            if (!waTask.contact_id) return;
            await apiNeon.from('crm_interactions').insert({ contact_id: waTask.contact_id, type, content });
          }}
        />
      )}

      {deleteId !== null && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/40" onClick={() => setDeleteId(null)}></div>
          <div className="relative bg-background-50 rounded-xl w-full max-w-sm shadow-lg p-6">
            <div className="text-center">
              <span className="w-12 h-12 flex items-center justify-center mx-auto mb-4">
                <i className="ri-error-warning-line text-3xl text-red-500"></i>
              </span>
              <h3 className="font-heading font-semibold text-foreground-900 mb-2">Remover Tarefa</h3>
              <p className="text-sm text-foreground-500 mb-6">Tem certeza que deseja excluir esta tarefa?</p>
              <div className="flex items-center justify-center gap-3">
                <button
                  onClick={() => setDeleteId(null)}
                  className="px-4 py-2.5 text-sm font-medium text-foreground-600 border border-background-200/70 rounded-lg hover:bg-background-100 transition-colors cursor-pointer whitespace-nowrap"
                >
                  Cancelar
                </button>
                <button
                  onClick={handleDelete}
                  className="px-4 py-2.5 text-sm font-semibold bg-red-600 text-white rounded-lg hover:bg-red-700 transition-colors cursor-pointer whitespace-nowrap"
                >
                  Sim, Remover
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </AdminLayout>
  );
}