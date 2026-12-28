import { useState, useEffect, useMemo, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import AdminLayout from '@/components/feature/AdminLayout';
import SectionShell, { type SectionView } from '@/components/feature/SectionShell';
import Grid, { type GridColumn } from '@/components/feature/Grid';
import ImportCsvModal, { type ImportSummary } from '@/components/feature/ImportCsvModal';
import { exportCsv, getCell } from '@/utils/csv';
import { apiNeon } from '@/lib/apiNeon';
import {
  CONTACT_TYPE_LABELS,
  CONTACT_TYPE_ICONS,
  CONTACT_SOURCE_LABELS,
  formatBRL,
  type CrmContact,
  type ContactType,
  type CrmOrderSummary,
} from '@/types/crm';
import { useCrmContacts, type ContactInput } from '@/hooks/useCrm';
import ContactFormModal from './components/ContactFormModal';
import ContactDetailDrawer from './components/ContactDetailDrawer';
import WhatsAppComposer from './components/WhatsAppComposer';

function orderTotal(order: CrmOrderSummary): number {
  return (order.subtotal_items || 0) + (order.shipping_total || 0) + (order.tax_total || 0) - (order.discount_price || 0);
}

function matchContactOrder(contact: CrmContact, order: CrmOrderSummary): boolean {
  const r = order.recipient || {};
  if (contact.email && r.email && r.email.toLowerCase() === contact.email.toLowerCase()) return true;
  if (contact.phone && r.phone && contact.phone.replace(/\D/g, '') === r.phone.replace(/\D/g, '')) return true;
  if (r.name && r.name.toLowerCase() === contact.name.toLowerCase()) return true;
  return false;
}

const CONTACT_IMPORT_COLUMNS = [
  { key: 'tipo', label: 'tipo', example: 'cliente' },
  { key: 'nome', label: 'nome', required: true, example: 'João da Silva' },
  { key: 'telefone', label: 'telefone', example: '+55 11 99999-9999' },
  { key: 'email', label: 'email', example: 'joao@email.com' },
  { key: 'empresa', label: 'empresa', example: 'Empresa X' },
  { key: 'cidade', label: 'cidade', example: 'São Paulo' },
  { key: 'estado', label: 'estado', example: 'SP' },
  { key: 'pais', label: 'pais', example: 'Brasil' },
  { key: 'endereco', label: 'endereco', example: 'Av. Paulista, 1000' },
  { key: 'status', label: 'status', example: 'ativo' },
  { key: 'observacoes', label: 'observacoes', example: 'Cliente VIP' },
];

const TYPE_BADGE: Record<ContactType, string> = {
  cliente: 'bg-primary-100 text-primary-700',
  fornecedor: 'bg-accent-100 text-accent-800',
  lead: 'bg-secondary-100 text-secondary-800',
};

export default function AdminCrm() {
  const { contacts, loading, error, refetch, addContact, updateContact, toggleContactStatus, deleteContact, syncContacts } = useCrmContacts();
  const [orders, setOrders] = useState<CrmOrderSummary[]>([]);
  const [searchParams, setSearchParams] = useSearchParams();
  const view: SectionView = searchParams.get('view') === 'grid' ? 'grid' : 'dashboard';
  const setView = (v: SectionView) => setSearchParams(v === 'grid' ? { view: 'grid' } : {});

  const [tab, setTab] = useState<ContactType>('cliente');
  const [statusFilter, setStatusFilter] = useState('all');
  const [selected, setSelected] = useState<CrmContact | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<CrmContact | null>(null);
  const [deleteId, setDeleteId] = useState<number | null>(null);
  const [waContact, setWaContact] = useState<CrmContact | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const fetchOrders = useCallback(async () => {
    try {
      const { data, error: err } = await apiNeon
        .from('order_headers')
        .select('id, status, currency, subtotal_items, shipping_total, tax_total, discount_price, recipient, created_at')
        .order('created_at', { ascending: false });
      if (err) throw err;
      setOrders(data || []);
    } catch {
      // histórico de pedidos é complementar
    }
  }, []);

  useEffect(() => {
    fetchOrders();
  }, [fetchOrders]);

  const statsByContact = useMemo(() => {
    const map = new Map<number, { count: number; total: number }>();
    for (const c of contacts) {
      const matches = orders.filter((o) => matchContactOrder(c, o));
      map.set(c.id, { count: matches.length, total: matches.reduce((s, o) => s + orderTotal(o), 0) });
    }
    return map;
  }, [contacts, orders]);

  const filtered = useMemo(() => {
    let result = contacts.filter((c) => c.contact_type === tab);
    if (statusFilter !== 'all') {
      result = result.filter((c) => c.status === statusFilter);
    }
    return result;
  }, [contacts, tab, statusFilter]);

  const counts = useMemo(() => ({
    cliente: contacts.filter((c) => c.contact_type === 'cliente').length,
    fornecedor: contacts.filter((c) => c.contact_type === 'fornecedor').length,
    lead: contacts.filter((c) => c.contact_type === 'lead').length,
  }), [contacts]);

  const semContato = useMemo(
    () => contacts.filter((c) => !c.phone && !c.email),
    [contacts]
  );

  const columns: GridColumn<CrmContact>[] = [
    {
      key: 'name',
      label: 'Nome',
      width: 200,
      sortable: true,
      sortValue: (c) => c.name,
      render: (c) => <span className="font-semibold text-foreground-900 whitespace-nowrap">{c.name}</span>,
    },
    {
      key: 'type',
      label: 'Tipo',
      width: 110,
      sortable: true,
      sortValue: (c) => CONTACT_TYPE_LABELS[c.contact_type],
      render: (c) => (
        <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[9px] font-semibold whitespace-nowrap ${TYPE_BADGE[c.contact_type]}`}>
          <span className="w-3 h-3 flex items-center justify-center"><i className={CONTACT_TYPE_ICONS[c.contact_type]}></i></span>
          {CONTACT_TYPE_LABELS[c.contact_type]}
        </span>
      ),
    },
    {
      key: 'email',
      label: 'E-mail',
      width: 200,
      sortable: true,
      sortValue: (c) => c.email || '',
      render: (c) => <span className="text-foreground-600 whitespace-nowrap">{c.email || '—'}</span>,
    },
    {
      key: 'phone',
      label: 'Telefone',
      width: 140,
      sortable: true,
      sortValue: (c) => c.phone || '',
      render: (c) => <span className="text-foreground-600 whitespace-nowrap">{c.phone || '—'}</span>,
    },
    {
      key: 'company',
      label: 'Empresa',
      width: 160,
      sortable: true,
      sortValue: (c) => c.company || '',
      render: (c) => <span className="text-foreground-600 whitespace-nowrap">{c.company || '—'}</span>,
    },
    {
      key: 'city',
      label: 'Cidade',
      width: 130,
      sortable: true,
      sortValue: (c) => c.city || '',
      render: (c) => <span className="text-foreground-600 whitespace-nowrap">{c.city || '—'}</span>,
    },
    {
      key: 'state',
      label: 'UF',
      width: 70,
      sortable: true,
      sortValue: (c) => c.state || '',
      render: (c) => <span className="text-foreground-600 whitespace-nowrap">{c.state || '—'}</span>,
    },
    {
      key: 'country',
      label: 'País',
      width: 100,
      sortable: true,
      sortValue: (c) => c.country || '',
      render: (c) => <span className="text-foreground-600 whitespace-nowrap">{c.country || '—'}</span>,
    },
    {
      key: 'source',
      label: 'Origem',
      width: 120,
      sortable: true,
      sortValue: (c) => CONTACT_SOURCE_LABELS[c.source || 'manual'] || 'Manual',
      render: (c) => <span className="text-foreground-600 whitespace-nowrap">{CONTACT_SOURCE_LABELS[c.source || 'manual'] || 'Manual'}</span>,
    },
    {
      key: 'status',
      label: 'Status',
      width: 90,
      sortable: true,
      sortValue: (c) => c.status,
      render: (c) => (
        <span className={`inline-flex px-1.5 py-0.5 rounded-full text-[9px] font-semibold whitespace-nowrap ${
          c.status === 'ativo' ? 'bg-green-100 text-green-700' : 'bg-foreground-100 text-foreground-500'
        }`}>
          {c.status === 'ativo' ? 'Ativo' : 'Inativo'}
        </span>
      ),
    },
    {
      key: 'orders',
      label: 'Pedidos',
      width: 80,
      align: 'right',
      sortable: true,
      sortValue: (c) => statsByContact.get(c.id)?.count || 0,
      render: (c) => <span className="tabular-nums text-foreground-700">{statsByContact.get(c.id)?.count || 0}</span>,
    },
    {
      key: 'total',
      label: 'Valor',
      width: 120,
      align: 'right',
      sortable: true,
      sortValue: (c) => statsByContact.get(c.id)?.total || 0,
      render: (c) => <span className="tabular-nums font-semibold text-foreground-900 whitespace-nowrap">{formatBRL(statsByContact.get(c.id)?.total || 0)}</span>,
    },
    {
      key: 'actions',
      label: '',
      width: 130,
      align: 'right',
      render: (c) => (
        <div className="flex items-center justify-end gap-1">
          <button onClick={(e) => { e.stopPropagation(); setWaContact(c); }} disabled={!c.phone} className="w-7 h-7 flex items-center justify-center rounded-md hover:bg-green-50 text-green-600 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer" title="WhatsApp">
            <i className="ri-whatsapp-line text-sm"></i>
          </button>
          <button onClick={(e) => { e.stopPropagation(); setSelected(c); }} className="w-7 h-7 flex items-center justify-center rounded-md hover:bg-background-100 text-foreground-500 cursor-pointer" title="Detalhes">
            <i className="ri-eye-line text-sm"></i>
          </button>
          <button onClick={(e) => { e.stopPropagation(); setEditing(c); setModalOpen(true); }} className="w-7 h-7 flex items-center justify-center rounded-md hover:bg-background-100 text-foreground-500 cursor-pointer" title="Editar">
            <i className="ri-pencil-line text-sm"></i>
          </button>
          <button onClick={(e) => { e.stopPropagation(); setDeleteId(c.id); }} className="w-7 h-7 flex items-center justify-center rounded-md hover:bg-red-50 text-red-500 cursor-pointer" title="Remover">
            <i className="ri-delete-bin-line text-sm"></i>
          </button>
        </div>
      ),
    },
  ];

  const handleSync = async () => {
    setSyncing(true);
    setStatusMsg(null);
    try {
      const result = await syncContacts();
      setStatusMsg({
        type: 'success',
        text: `Sincronização concluída! ${result.inserted} contato(s) importado(s)${result.linked ? ` e ${result.linked} fornecedor(es) vinculado(s).` : '.'}`,
      });
    } catch (e) {
      setStatusMsg({ type: 'error', text: e instanceof Error ? e.message : 'Erro ao sincronizar contatos.' });
    } finally {
      setSyncing(false);
    }
  };

  const handleSave = async (input: ContactInput) => {
    if (editing) {
      await updateContact(editing.id, input);
    } else {
      await addContact(input);
    }
    setStatusMsg({ type: 'success', text: editing ? 'Contato atualizado com sucesso!' : 'Contato criado com sucesso!' });
  };

  const handleDelete = async () => {
    if (deleteId === null) return;
    try {
      await deleteContact(deleteId);
      setStatusMsg({ type: 'success', text: 'Contato removido com sucesso!' });
      setDeleteId(null);
    } catch (e) {
      setStatusMsg({ type: 'error', text: e instanceof Error ? e.message : 'Erro ao remover contato.' });
    }
  };

  const handleExport = () => {
    exportCsv('contatos.csv', contacts.map((c) => ({
      id: c.id,
      tipo: c.contact_type,
      nome: c.name,
      telefone: c.phone || '',
      email: c.email || '',
      empresa: c.company || '',
      cidade: c.city || '',
      estado: c.state || '',
      pais: c.country || '',
      endereco: c.address || '',
      status: c.status,
      observacoes: c.notes || '',
    })));
  };

  const handleImport = async (rows: Record<string, string>[]): Promise<ImportSummary> => {
    let created = 0;
    let updated = 0;
    const errors: string[] = [];
    const idMap = new Map<string, CrmContact>(contacts.map((c) => [String(c.id), c]));
    let index = 0;
    for (const r of rows) {
      index++;
      const name = getCell(r, ['nome', 'name']).trim();
      if (!name) {
        errors.push(`Linha ${index}: nome vazio.`);
        continue;
      }
      const tipoRaw = (getCell(r, ['tipo', 'type']) || 'cliente').toLowerCase();
      const tipo: ContactType = ['cliente', 'fornecedor', 'lead'].includes(tipoRaw) ? tipoRaw as ContactType : 'cliente';
      const input: ContactInput = {
        contact_type: tipo,
        name,
        phone: getCell(r, ['telefone', 'phone']) || undefined,
        email: getCell(r, ['email']) || undefined,
        company: getCell(r, ['empresa', 'company']) || undefined,
        city: getCell(r, ['cidade', 'city']) || undefined,
        state: getCell(r, ['estado', 'state']) || undefined,
        country: getCell(r, ['pais', 'country']) || 'Brasil',
        address: getCell(r, ['endereco', 'address']) || undefined,
        status: (getCell(r, ['status']) || 'ativo').toLowerCase() === 'inativo' ? 'inativo' : 'ativo',
        notes: getCell(r, ['observacoes', 'notes']) || undefined,
      };
      try {
        const rawId = getCell(r, ['id']);
        if (rawId && idMap.has(rawId)) {
          await updateContact(Number(rawId), input);
          updated++;
        } else {
          await addContact(input);
          created++;
        }
      } catch (e) {
        errors.push(`Linha ${index}: ${e instanceof Error ? e.message : 'erro'}`);
      }
    }
    return { created, updated, errors };
  };

  const dashboard = (
    <div className="space-y-6">
      {statusMsg && (
        <div className={`px-4 py-3 rounded-lg text-sm font-medium flex items-center gap-2 ${
          statusMsg.type === 'success' ? 'bg-green-50 text-green-700 border border-green-200' : 'bg-red-50 text-red-700 border border-red-200'
        }`}>
          <span className="w-4 h-4 flex items-center justify-center"><i className={statusMsg.type === 'success' ? 'ri-checkbox-circle-line' : 'ri-error-warning-line'}></i></span>
          {statusMsg.text}
          <button onClick={() => setStatusMsg(null)} className="ml-auto w-5 h-5 flex items-center justify-center cursor-pointer"><i className="ri-close-line"></i></button>
        </div>
      )}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-background-50 border border-background-200/70 rounded-lg p-4">
          <p className="text-[10px] uppercase tracking-wide text-foreground-400 mb-1">Clientes</p>
          <p className="font-heading font-bold text-2xl text-primary-600">{counts.cliente}</p>
        </div>
        <div className="bg-background-50 border border-background-200/70 rounded-lg p-4">
          <p className="text-[10px] uppercase tracking-wide text-foreground-400 mb-1">Fornecedores</p>
          <p className="font-heading font-bold text-2xl text-accent-600">{counts.fornecedor}</p>
        </div>
        <div className="bg-background-50 border border-background-200/70 rounded-lg p-4">
          <p className="text-[10px] uppercase tracking-wide text-foreground-400 mb-1">Leads</p>
          <p className="font-heading font-bold text-2xl text-secondary-700">{counts.lead}</p>
        </div>
        <div className="bg-background-50 border border-background-200/70 rounded-lg p-4">
          <p className="text-[10px] uppercase tracking-wide text-foreground-400 mb-1">Sem contato</p>
          <p className={`font-heading font-bold text-2xl ${semContato.length > 0 ? 'text-accent-600' : 'text-foreground-900'}`}>{semContato.length}</p>
        </div>
      </div>

      <div className="bg-background-50 border border-background-200/70 rounded-lg p-5">
        <div className="flex items-center gap-2 mb-4">
          <span className="w-7 h-7 rounded-lg bg-accent-100 text-accent-700 flex items-center justify-center"><i className="ri-alarm-line text-sm"></i></span>
          <h2 className="font-heading font-semibold text-foreground-900 text-sm">Lembretes de CRM</h2>
        </div>
        {semContato.length === 0 ? (
          <p className="text-sm text-foreground-500 py-6 text-center">Todos os contatos têm telefone ou e-mail cadastrado. 🎉</p>
        ) : (
          <div className="space-y-2">
            {semContato.slice(0, 8).map((c) => (
              <button key={c.id} onClick={() => { setEditing(c); setModalOpen(true); }} className="w-full flex items-center gap-3 p-2.5 rounded-lg hover:bg-background-100 text-left cursor-pointer">
                <span className="w-8 h-8 rounded-lg bg-accent-100 text-accent-700 flex items-center justify-center flex-shrink-0"><i className={CONTACT_TYPE_ICONS[c.contact_type]}></i></span>
                <span className="flex-1 min-w-0">
                  <span className="block text-sm font-medium text-foreground-800 truncate">{c.name}</span>
                  <span className="block text-[11px] text-foreground-400">{CONTACT_TYPE_LABELS[c.contact_type]} · sem telefone/e-mail</span>
                </span>
                <span className="text-[11px] text-accent-700 font-semibold whitespace-nowrap">Completar →</span>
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
        title="CRM · Contatos"
        subtitle="Clientes, fornecedores e leads com WhatsApp integrado"
        dashboardLabel="Lembretes"
        gridLabel="Tabela"
        view={view}
        onViewChange={setView}
        actions={
          <>
            <button onClick={handleExport} disabled={contacts.length === 0} className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-foreground-600 border border-background-200/70 rounded-lg hover:bg-background-100 disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap">
              <span className="w-4 h-4 flex items-center justify-center"><i className="ri-download-2-line"></i></span>
              Exportar
            </button>
            <button onClick={() => setImportOpen(true)} className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-foreground-600 border border-background-200/70 rounded-lg hover:bg-background-100 transition-colors cursor-pointer whitespace-nowrap">
              <span className="w-4 h-4 flex items-center justify-center"><i className="ri-upload-2-line"></i></span>
              Importar
            </button>
            <button onClick={handleSync} disabled={syncing} className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-foreground-600 border border-background-200/70 rounded-lg hover:bg-background-100 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap">
              <span className="w-4 h-4 flex items-center justify-center">
                {syncing ? <i className="ri-loader-4-line animate-spin"></i> : <i className="ri-refresh-line"></i>}
              </span>
              {syncing ? 'Sincronizando...' : 'Sincronizar'}
            </button>
            <button onClick={() => { setEditing(null); setModalOpen(true); }} className="inline-flex items-center gap-2 px-4 py-2.5 bg-primary-500 text-background-50 text-sm font-semibold rounded-lg hover:bg-primary-600 transition-colors cursor-pointer whitespace-nowrap">
              <span className="w-4 h-4 flex items-center justify-center"><i className="ri-add-line"></i></span>
              Novo Contato
            </button>
          </>
        }
        dashboard={dashboard}
        grid={
          <>
            {error ? (
              <div className="text-center py-20">
                <span className="w-12 h-12 flex items-center justify-center mx-auto mb-4"><i className="ri-error-warning-line text-3xl text-foreground-300"></i></span>
                <p className="text-sm text-foreground-500 mb-4">{error}</p>
                <button onClick={refetch} className="px-4 py-2 bg-primary-500 text-background-50 text-sm rounded-lg cursor-pointer whitespace-nowrap">Tentar Novamente</button>
              </div>
            ) : (
              <Grid
                columns={columns}
                rows={filtered}
                rowKey={(c) => c.id}
                density="ultra"
                loading={loading}
                onEditRow={(c) => { setEditing(c); setModalOpen(true); }}
                editTitle={(c) => c.name}
                renderEdit={(c) => (
                  <div className="space-y-4">
                    <div className="grid grid-cols-2 gap-3 text-sm">
                      <div><p className="text-[11px] text-foreground-400">E-mail</p><p className="text-foreground-700 break-all">{c.email || '—'}</p></div>
                      <div><p className="text-[11px] text-foreground-400">Telefone</p><p className="text-foreground-700">{c.phone || '—'}</p></div>
                      <div><p className="text-[11px] text-foreground-400">Empresa</p><p className="text-foreground-700">{c.company || '—'}</p></div>
                      <div><p className="text-[11px] text-foreground-400">Localização</p><p className="text-foreground-700">{c.city || '—'}{c.state ? `, ${c.state}` : ''} · {c.country}</p></div>
                      <div><p className="text-[11px] text-foreground-400">Pedidos</p><p className="text-foreground-700">{statsByContact.get(c.id)?.count || 0} · {formatBRL(statsByContact.get(c.id)?.total || 0)}</p></div>
                      <div><p className="text-[11px] text-foreground-400">Status</p><p className="text-foreground-700">{c.status === 'ativo' ? 'Ativo' : 'Inativo'}</p></div>
                    </div>
                    {c.notes && <div className="bg-accent-100/60 rounded-lg p-3 text-xs text-accent-900">{c.notes}</div>}
                    <div className="flex flex-wrap items-center gap-2 pt-2">
                      <button onClick={() => { setEditing(c); setModalOpen(true); }} className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-foreground-600 border border-background-200/70 rounded-lg hover:bg-background-100 cursor-pointer whitespace-nowrap">
                        <i className="ri-pencil-line"></i> Editar
                      </button>
                      <button onClick={() => { setSelected(c); }} className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-foreground-600 border border-background-200/70 rounded-lg hover:bg-background-100 cursor-pointer whitespace-nowrap">
                        <i className="ri-eye-line"></i> Ver detalhes completos
                      </button>
                      <button onClick={() => setWaContact(c)} disabled={!c.phone} className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-background-50 bg-green-500 hover:bg-green-600 disabled:opacity-40 rounded-lg cursor-pointer whitespace-nowrap">
                        <i className="ri-whatsapp-line"></i> WhatsApp
                      </button>
                    </div>
                  </div>
                )}
                searchPlaceholder="Buscar por nome, e-mail, telefone, empresa..."
                searchKeys={(c) => [c.name, c.email || '', c.phone || '', c.company || '', c.city || '', c.state || '', c.country || '']}
                initialSort={{ key: 'name', direction: 'asc' }}
                emptyMessage={`Nenhum ${CONTACT_TYPE_LABELS[tab].toLowerCase()} encontrado`}
                emptyHint={contacts.length === 0 ? 'Clique em Sincronizar para importar dos pedidos e fornecedores automaticamente.' : undefined}
                filters={
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="inline-flex items-center bg-background-100 rounded-full p-1">
                      {([
                        { value: 'cliente', label: 'Clientes' },
                        { value: 'fornecedor', label: 'Fornecedores' },
                        { value: 'lead', label: 'Leads' },
                      ] as { value: ContactType; label: string }[]).map((t) => (
                        <button
                          key={t.value}
                          onClick={() => setTab(t.value)}
                          className={`px-3 py-1.5 rounded-full text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                            tab === t.value ? 'bg-background-50 text-primary-700' : 'text-foreground-500 hover:text-foreground-700'
                          }`}
                        >
                          {t.label} <span className="ml-1 text-[10px] text-foreground-400">{counts[t.value]}</span>
                        </button>
                      ))}
                    </div>
                    <select
                      value={statusFilter}
                      onChange={(e) => setStatusFilter(e.target.value)}
                      className="px-3 py-1.5 text-xs bg-background-50 border border-background-200/70 rounded-lg focus:outline-none focus:border-primary-400 text-foreground-900 cursor-pointer"
                    >
                      <option value="all">Todos os status</option>
                      <option value="ativo">Ativos</option>
                      <option value="inativo">Inativos</option>
                    </select>
                  </div>
                }
              />
            )}
          </>
        }
      />

      {selected && (
        <ContactDetailDrawer
          contact={selected}
          orders={orders.filter((o) => matchContactOrder(selected, o))}
          onClose={() => setSelected(null)}
          onEdit={() => { setEditing(selected); setModalOpen(true); setSelected(null); }}
          onToggleStatus={async (id, status) => {
            await toggleContactStatus(id, status);
            setSelected((prev) => (prev && prev.id === id ? { ...prev, status: status as 'ativo' | 'inativo' } : prev));
          }}
        />
      )}

      {modalOpen && (
        <ContactFormModal
          contact={editing}
          defaultType={tab}
          onSave={handleSave}
          onClose={() => { setModalOpen(false); setEditing(null); }}
        />
      )}

      {waContact && (
        <WhatsAppComposer
          contact={waContact}
          onClose={() => setWaContact(null)}
          onLogInteraction={async (type, content) => {
            await apiNeon.from('crm_interactions').insert({ contact_id: waContact.id, type, content });
          }}
        />
      )}

      {deleteId !== null && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/40" onClick={() => setDeleteId(null)}></div>
          <div className="relative bg-background-50 rounded-xl w-full max-w-sm shadow-lg p-6">
            <div className="text-center">
              <span className="w-12 h-12 flex items-center justify-center mx-auto mb-4"><i className="ri-error-warning-line text-3xl text-red-500"></i></span>
              <h3 className="font-heading font-semibold text-foreground-900 mb-2">Remover Contato</h3>
              <p className="text-sm text-foreground-500 mb-6">
                Esta ação remove o contato e também seus negócios, tarefas e interações vinculadas. Deseja continuar?
              </p>
              <div className="flex items-center justify-center gap-3">
                <button onClick={() => setDeleteId(null)} className="px-4 py-2.5 text-sm font-medium text-foreground-600 border border-background-200/70 rounded-lg hover:bg-background-100 transition-colors cursor-pointer whitespace-nowrap">Cancelar</button>
                <button onClick={handleDelete} className="px-4 py-2.5 text-sm font-semibold bg-red-600 text-white rounded-lg hover:bg-red-700 transition-colors cursor-pointer whitespace-nowrap">Sim, Remover</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {importOpen && (
        <ImportCsvModal
          title="Importar Contatos"
          description="Crie ou atualize contatos em lote a partir de um arquivo CSV"
          templateName="contatos-modelo.csv"
          columns={CONTACT_IMPORT_COLUMNS}
          onImport={handleImport}
          onClose={() => setImportOpen(false)}
        />
      )}
    </AdminLayout>
  );
}