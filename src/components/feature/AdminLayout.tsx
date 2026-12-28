import { useMemo, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import { useBrand } from '@/hooks/useBrand';
import { BRANDS } from '@/config/brands';

interface AdminLayoutProps {
  children: ReactNode;
}

interface NavItem {
  to?: string;
  label: string;
  icon: string;
  comingSoon?: boolean;
  /** Ignora a query string ao marcar o item como ativo (para telas com abas na URL). */
  ignoreQuery?: boolean;
}

interface NavGroup {
  label: string | null;
  items: NavItem[];
}

const navGroups: NavGroup[] = [
  {
    label: 'Vendas',
    items: [
      { to: '/admin', label: 'Dashboard', icon: 'ri-dashboard-line' },
      { to: '/admin/orders', label: 'Lembretes de Pedidos', icon: 'ri-alarm-line' },
      { to: '/admin/orders?view=grid', label: 'Pedidos', icon: 'ri-shopping-bag-line' },
      { to: '/admin/orders?tab=carts', label: 'Carrinho Abandonado', icon: 'ri-shopping-cart-line' },
      { to: '/admin/clientes/lembretes', label: 'Lembretes de Clientes', icon: 'ri-alarm-line' },
      { to: '/admin/clientes', label: 'Clientes', icon: 'ri-user-star-line' },
    ],
  },
  {
    label: 'Cadastros',
    items: [
      { to: '/admin/products', label: 'Lembretes de Produtos', icon: 'ri-alarm-line' },
      { to: '/admin/products?view=grid', label: 'Produtos', icon: 'ri-store-2-line' },
      { to: '/admin/categories', label: 'Categorias', icon: 'ri-price-tag-3-line' },
      { to: '/admin/tax-profiles', label: 'Perfis Fiscais', icon: 'ri-percent-line' },
      { to: '/admin/blog', label: 'Lembretes do Blog', icon: 'ri-alarm-line' },
      { to: '/admin/blog?view=grid', label: 'Blog', icon: 'ri-article-line' },
      { to: '/admin/videos', label: 'Lembretes de Vídeos', icon: 'ri-alarm-line' },
      { to: '/admin/videos?view=grid', label: 'Acervo de Vídeos', icon: 'ri-vidicon-line' },
      { to: '/admin/promotions', label: 'Lembretes de Promoções', icon: 'ri-alarm-line' },
      { to: '/admin/promotions?view=grid', label: 'Descontos/Promoções', icon: 'ri-percent-line' },
      { to: '/admin/coupons', label: 'Cupons de desconto', icon: 'ri-coupon-line' },
    ],
  },
  {
    label: 'Canais',
    items: [
      { to: '/admin/channels', label: 'Canais', icon: 'ri-store-2-line', ignoreQuery: true },
      { to: '/admin/channels/connections', label: 'Conexões', icon: 'ri-plug-2-line' },
      { to: '/admin/channels/history', label: 'Histórico de Sincronização', icon: 'ri-history-line' },
      { to: '/admin/channels/reminders', label: 'Lembretes de Canais', icon: 'ri-alarm-line' },
    ],
  },
  {
    label: 'Marketing',
    items: [
      { to: '/admin/seo', label: 'SEO e GEO', icon: 'ri-line-chart-line' },
      { label: 'Anúncios do Facebook e Instagram', icon: 'ri-megaphone-line', comingSoon: true },
      { label: 'E-mail marketing', icon: 'ri-mail-send-line', comingSoon: true },
      { label: 'Marketing de redes sociais', icon: 'ri-share-forward-line', comingSoon: true },
      { to: '/admin/referrals', label: 'Lembretes de Indicações', icon: 'ri-alarm-line' },
      { to: '/admin/referrals?view=grid', label: 'Programa de indicação', icon: 'ri-gift-line' },
      { label: 'Perfil da empresa no Google', icon: 'ri-map-pin-2-line', comingSoon: true },
      { to: '/admin/posts', label: 'Lembretes de Postagens', icon: 'ri-alarm-line' },
      { to: '/admin/posts?view=grid', label: 'Criar Postagens', icon: 'ri-add-circle-line' },
      { label: 'Publicar/Agendar Postagens', icon: 'ri-calendar-event-line', comingSoon: true },
      { label: 'Integrações Redes Sociais', icon: 'ri-plug-line', comingSoon: true },
    ],
  },
  {
    label: 'CRM',
    items: [
      { to: '/admin/crm/inbox', label: 'Inbox', icon: 'ri-inbox-line' },
      { to: '/admin/crm/whatsapp', label: 'WhatsApp', icon: 'ri-whatsapp-line' },
      { to: '/admin/crm', label: 'Lembretes de Contatos', icon: 'ri-alarm-line' },
      { to: '/admin/crm?view=grid', label: 'Contatos', icon: 'ri-contacts-book-line' },
      { to: '/admin/crm/pipeline', label: 'Lembretes do Pipeline', icon: 'ri-alarm-line' },
      { to: '/admin/crm/pipeline?view=grid', label: 'Pipeline', icon: 'ri-stack-line' },
      { to: '/admin/crm/tasks', label: 'Lembretes de Tarefas', icon: 'ri-alarm-line' },
      { to: '/admin/crm/tasks?view=grid', label: 'Tarefas', icon: 'ri-task-line' },
    ],
  },
  {
    label: 'Financeiro',
    items: [
      { to: '/admin/finance?tab=dashboard', label: 'Dashboard Financeiro', icon: 'ri-dashboard-line' },
      { to: '/admin/finance?tab=lembretes', label: 'Lembretes', icon: 'ri-alarm-line' },
      { to: '/admin/finance', label: 'Contas a Receber', icon: 'ri-bank-card-line' },
      { to: '/admin/finance?tab=pagar', label: 'Contas a Pagar', icon: 'ri-bill-line' },
      { to: '/admin/finance?tab=bancos', label: 'Bancos', icon: 'ri-bank-line' },
      { to: '/admin/finance?tab=condicoes', label: 'Condições de Pagamento', icon: 'ri-install-line' },
      { to: '/admin/finance?tab=movimentacoes', label: 'Movimentações', icon: 'ri-swap-line' },
    ],
  },
  {
    label: 'Compras',
    items: [
      { to: '/admin/automations', label: 'Central de Automações', icon: 'ri-flashlight-line' },
      { to: '/admin/purchasing', label: 'Lembretes de Compras', icon: 'ri-alarm-line' },
      { to: '/admin/purchasing?view=grid', label: 'Compras', icon: 'ri-shopping-bag-line' },
      { to: '/admin/suppliers', label: 'Lembretes de Fornecedores', icon: 'ri-alarm-line' },
      { to: '/admin/suppliers?view=grid', label: 'Fornecedores', icon: 'ri-team-line' },
      { to: '/admin/prospecting', label: 'Garimpo de Fornecedores', icon: 'ri-search-eye-line' },
      { to: '/admin/outreach', label: 'Fila de Acionamento', icon: 'ri-send-plane-line' },
      { to: '/admin/suppliers/compare', label: 'Comparador de Fornecedores', icon: 'ri-scales-3-line' },
    ],
  },
  {
    label: 'Estoque & Custeio',
    items: [
      { to: '/admin/costing', label: 'Custeio & Valorização', icon: 'ri-wallet-3-line' },
      { to: '/admin/costing?view=grid', label: 'Tabela de Custos', icon: 'ri-table-line' },
      { to: '/admin/margin?view=dashboard', label: 'Lembretes de Margem', icon: 'ri-alarm-line' },
      { to: '/admin/margin', label: 'Margem & Lucratividade', icon: 'ri-line-chart-line' },
    ],
  },
  {
    label: 'Inteligência de Mercado',
    items: [
      { to: '/admin/competitors', label: 'Painel de Mercado', icon: 'ri-radar-line' },
      { to: '/admin/competitors?view=grid', label: 'Tabela de Concorrentes', icon: 'ri-contacts-book-2-line' },
    ],
  },
  {
    label: 'B2B / Atacado',
    items: [
      { to: '/admin/b2b', label: 'Painel B2B', icon: 'ri-building-2-line' },
      { to: '/admin/b2b?view=grid', label: 'Tabela B2B', icon: 'ri-price-tag-3-line' },
    ],
  },
  {
    label: 'Admin',
    items: [
      { to: '/admin/database', label: 'Banco de Dados', icon: 'ri-database-2-line' },
      { to: '/admin/backup', label: 'Backup e Restauração', icon: 'ri-download-cloud-2-line' },
      { to: '/admin/deploy', label: 'Deploy / Publicar', icon: 'ri-rocket-2-line' },
      { to: '/admin/settings', label: 'Configurações', icon: 'ri-settings-3-line' },
      { to: '/admin/configuracoes', label: 'Chaves e Configurações', icon: 'ri-key-2-line' },
    ],
  },
];

export default function AdminLayout({ children }: AdminLayoutProps) {
  const { user, signOut, acessoDesenvolvimento } = useAuth();
  const { brand, config, setBrand } = useBrand();
  const location = useLocation();
  const navigate = useNavigate();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);

  // Descobre qual item do menu está realmente ativo na rota atual.
  // Usa o "match mais específico": quando mais de um item combina com a URL
  // (ex: /admin/suppliers e /admin/suppliers/compare), vence o de caminho mais longo.
  const activeTo = useMemo(() => {
    let best: string | null = null;
    let bestLen = -1;
    for (const group of navGroups) {
      for (const item of group.items) {
        if (item.comingSoon || !item.to) continue;
        const [path, query] = item.to.split('?');
        const search = query ? `?${query}` : '';
        if (!item.ignoreQuery && location.search !== search) continue;

        // Itens-raiz (Dashboard e Contatos) só ficam ativos no caminho exato.
        const isExactOnly =
          path === '/admin' || path === '/admin/crm' || path === '/admin/channels';
        const matches = isExactOnly
          ? location.pathname === path
          : location.pathname === path || location.pathname.startsWith(`${path}/`);

        if (matches && path.length > bestLen) {
          bestLen = path.length;
          best = item.to;
        }
      }
    }
    return best;
  }, [location.pathname, location.search]);

  const isActive = (to: string) => to === activeTo;

  // Grupo cujo item está ativo na rota atual (para o acordeon abrir no grupo certo)
  const activeGroupLabel = (() => {
    for (const group of navGroups) {
      for (const item of group.items) {
        if (!item.comingSoon && item.to && isActive(item.to)) {
          return group.label;
        }
      }
    }
    return navGroups[0]?.label ?? null;
  })();

  const [expandedGroups, setExpandedGroups] = useState<Set<string | null>>(
    () => new Set([activeGroupLabel])
  );

  const toggleGroup = (label: string | null) => {
    setExpandedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(label)) {
        next.delete(label);
      } else {
        next.add(label);
      }
      return next;
    });
  };

  const handleSignOut = async () => {
    await signOut();
    navigate('/');
  };

  return (
    <div className="min-h-screen bg-background-50 flex">
      {/* Mobile overlay */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 bg-black/30 z-40 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside
        className={`fixed lg:sticky top-0 left-0 z-50 h-screen w-64 bg-background-50 border-r border-background-200/70 flex flex-col transition-transform duration-200 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        {/* Logo */}
        <div className="flex items-center justify-between px-5 h-16 border-b border-background-200/70">
          <Link to="/admin" className="flex items-center gap-2.5" onClick={() => setSidebarOpen(false)}>
            <span className="w-8 h-8 rounded-lg bg-primary-500 flex items-center justify-center">
              <i className={`${config.logoIcon} text-background-50 text-sm`}></i>
            </span>
            <span className="font-heading font-bold text-foreground-900 text-sm whitespace-nowrap">{config.name} Admin</span>
          </Link>
          <button
            onClick={() => setSidebarOpen(false)}
            className="lg:hidden w-8 h-8 flex items-center justify-center rounded-md hover:bg-background-100 text-foreground-500 cursor-pointer"
          >
            <i className="ri-close-line text-lg"></i>
          </button>
        </div>

        {/* Nav */}
        <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
          {navGroups.map((group) => {
            const isExpanded = expandedGroups.has(group.label);
            const hasActive = group.items.some((item) => !item.comingSoon && item.to && isActive(item.to));
            return (
              <div key={group.label || 'group'}>
                <button
                  onClick={() => toggleGroup(group.label)}
                  className={`w-full flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-semibold uppercase tracking-wider transition-colors cursor-pointer whitespace-nowrap ${
                    isExpanded || hasActive
                      ? 'text-primary-700 bg-primary-100/50'
                      : 'text-foreground-500 hover:bg-background-100'
                  }`}
                >
                  <span className="flex-1 text-left">{group.label}</span>
                  <span className="w-4 h-4 flex items-center justify-center text-foreground-400">
                    <i className={`ri-arrow-down-s-line text-sm transition-transform ${isExpanded ? 'rotate-180' : ''}`}></i>
                  </span>
                </button>

                {isExpanded && (
                  <div className="mt-1 space-y-1 pb-1">
                    {group.items.map((item) =>
                      item.comingSoon ? (
                        <div
                          key={item.label}
                          className="flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium text-foreground-400 cursor-default"
                        >
                          <span className="w-5 h-5 flex items-center justify-center">
                            <i className={`${item.icon} text-foreground-300`}></i>
                          </span>
                          <span className="flex-1 truncate">{item.label}</span>
                          <span className="px-1.5 py-0.5 rounded-full text-[9px] font-semibold text-foreground-400 bg-background-100 whitespace-nowrap">
                            Em breve
                          </span>
                        </div>
                      ) : (
                        <Link
                          key={item.label}
                          to={item.to || '/'}
                          onClick={() => setSidebarOpen(false)}
                          className={`flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
                            isActive(item.to || '/')
                              ? 'bg-primary-100 text-primary-700'
                              : 'text-foreground-600 hover:bg-background-100 hover:text-foreground-900'
                          }`}
                        >
                          <span className="w-5 h-5 flex items-center justify-center">
                            <i className={`${item.icon} ${isActive(item.to || '/') ? 'text-primary-600' : 'text-foreground-400'}`}></i>
                          </span>
                          <span className="truncate">{item.label}</span>
                        </Link>
                      )
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </nav>

        {/* Bottom */}
        <div className="px-3 py-4 border-t border-background-200/70 space-y-1">
          <Link
            to="/"
            className="flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium text-foreground-500 hover:bg-background-100 hover:text-foreground-700 transition-colors whitespace-nowrap cursor-pointer"
          >
            <span className="w-5 h-5 flex items-center justify-center">
              <i className="ri-arrow-left-line text-foreground-400"></i>
            </span>
            Voltar ao Site
          </Link>
        </div>
      </aside>

      {/* Main */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top bar */}
        <header className="sticky top-0 z-30 h-16 bg-background-50/95 backdrop-blur-sm border-b border-background-200/70 flex items-center justify-between px-4 md:px-6">
          <button
            onClick={() => setSidebarOpen(true)}
            className="lg:hidden w-9 h-9 flex items-center justify-center rounded-lg hover:bg-background-100 text-foreground-600 cursor-pointer"
          >
            <i className="ri-menu-line text-lg"></i>
          </button>

          <div className="flex-1" />

          {/* Seletor de loja */}
          <div className="flex bg-background-100 rounded-full p-1 mr-2 md:mr-3 max-w-[45vw] overflow-x-auto">
            {BRANDS.map((b) => {
              const active = brand === b.key;
              return (
                <button
                  key={b.key}
                  type="button"
                  onClick={() => setBrand(b.key)}
                  title={`Alternar para a loja ${b.name}`}
                  className={`px-2.5 py-1.5 rounded-full text-xs font-semibold transition-all whitespace-nowrap cursor-pointer flex items-center gap-1.5 flex-shrink-0 ${
                    active
                      ? 'bg-primary-500 text-background-50'
                      : 'text-foreground-500 hover:text-foreground-700'
                  }`}
                >
                  <i className={`${b.logoIcon} text-xs`}></i>
                  {active && <span className="hidden xl:inline">{b.shortLabel}</span>}
                </button>
              );
            })}
          </div>

          {/* Acoes rapidas visiveis */}
          <div className="hidden md:flex items-center gap-1 mr-2">
            <Link
              to="/admin"
              className={`px-3 py-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap cursor-pointer flex items-center gap-1.5 ${
                location.pathname === '/admin'
                  ? 'bg-primary-100 text-primary-700'
                  : 'text-foreground-600 hover:bg-background-100 hover:text-foreground-900'
              }`}
            >
              <span className="w-4 h-4 flex items-center justify-center">
                <i className="ri-dashboard-line text-sm"></i>
              </span>
              Painel
            </Link>
            <Link
              to="/"
              className="px-3 py-2 rounded-lg text-sm font-medium text-foreground-600 hover:bg-background-100 hover:text-foreground-900 transition-colors whitespace-nowrap cursor-pointer flex items-center gap-1.5"
            >
              <span className="w-4 h-4 flex items-center justify-center">
                <i className="ri-arrow-left-line text-sm"></i>
              </span>
              Site
            </Link>
            <button
              onClick={handleSignOut}
              className="px-3 py-2 rounded-lg text-sm font-medium text-foreground-600 hover:bg-red-50 hover:text-red-600 transition-colors whitespace-nowrap cursor-pointer flex items-center gap-1.5"
            >
              <span className="w-4 h-4 flex items-center justify-center">
                <i className="ri-logout-box-line text-sm"></i>
              </span>
              Sair
            </button>
          </div>

          <div className="relative">
            <button
              onClick={() => setUserMenuOpen(!userMenuOpen)}
              className="flex items-center gap-2 px-3 py-2 rounded-lg hover:bg-background-100 transition-colors cursor-pointer"
            >
              <span className="w-8 h-8 rounded-full bg-primary-100 flex items-center justify-center">
                <i className="ri-user-line text-primary-600 text-sm"></i>
              </span>
              <span className="hidden sm:block text-sm font-medium text-foreground-700 whitespace-nowrap">
                {user?.email?.split('@')[0] || (acessoDesenvolvimento ? 'Desenvolvimento' : 'Admin')}
              </span>
              <span className="w-4 h-4 flex items-center justify-center">
                <i className={`ri-arrow-down-s-line text-foreground-400 text-xs transition-transform ${userMenuOpen ? 'rotate-180' : ''}`}></i>
              </span>
            </button>

            {userMenuOpen && (
              <>
                <div className="fixed inset-0 z-10" onClick={() => setUserMenuOpen(false)} />
                <div className="absolute right-0 top-full mt-1 w-48 bg-background-50 border border-background-200/70 rounded-lg shadow-sm z-20 py-1">
                  <div className="px-3 py-2 border-b border-background-100">
                    <p className="text-xs text-foreground-500 truncate">
                      {user?.email || (acessoDesenvolvimento ? 'Acesso direto (desenvolvimento)' : '')}
                    </p>
                  </div>
                  {/* Mobile-only links */}
                  <Link
                    to="/admin"
                    onClick={() => setUserMenuOpen(false)}
                    className="md:hidden flex items-center gap-2 px-3 py-2 text-sm text-foreground-600 hover:bg-background-100 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <span className="w-4 h-4 flex items-center justify-center">
                      <i className="ri-dashboard-line text-foreground-400"></i>
                    </span>
                    Painel
                  </Link>
                  <Link
                    to="/"
                    onClick={() => setUserMenuOpen(false)}
                    className="md:hidden flex items-center gap-2 px-3 py-2 text-sm text-foreground-600 hover:bg-background-100 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <span className="w-4 h-4 flex items-center justify-center">
                      <i className="ri-arrow-left-line text-foreground-400"></i>
                    </span>
                    Voltar ao Site
                  </Link>
                  <button
                    onClick={() => { setUserMenuOpen(false); handleSignOut(); }}
                    className="md:hidden w-full flex items-center gap-2 px-3 py-2 text-sm text-foreground-600 hover:bg-background-100 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <span className="w-4 h-4 flex items-center justify-center">
                      <i className="ri-logout-box-line text-foreground-400"></i>
                    </span>
                    Sair
                  </button>
                </div>
              </>
            )}
          </div>
        </header>

        {/* Content */}
        <main className="flex-1">
          {children}
        </main>
      </div>
    </div>
  );
}