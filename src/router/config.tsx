import type { RouteObject } from "react-router-dom";
import { useEffect } from "react";
import { Navigate } from "react-router-dom";
import NotFound from "../pages/NotFound";
import Home from "../pages/home/page";
import Products from "../pages/products/page";
import ProductDetail from "../pages/product/page";
import Cart from "../pages/cart/page";
import Checkout from "../pages/checkout/page";
import AuthPage from "../pages/auth/page";
import OrdersPage from "../pages/orders/page";
import OrderConfirmed from "../pages/orders/confirmed/page";
import AdminGuard from "../components/feature/AdminGuard";
import AdminDashboard from "../pages/admin/dashboard/page";
import AdminOrders from "../pages/admin/orders/page";
import AdminProducts from "../pages/admin/products/page";
import AdminCategories from "../pages/admin/categories/page";
import AdminTaxProfiles from "../pages/admin/tax-profiles/page";
import AdminCosting from "../pages/admin/costing/page";
import AdminMargin from "../pages/admin/margin/page";
import AdminNewPurchaseOrder from "../pages/admin/purchase-orders/new/page";
import AdminPurchaseOrderDetail from "../pages/admin/purchase-orders/detail/page";
import AdminSuppliers from "../pages/admin/suppliers/page";
import AdminSupplierCompare from "../pages/admin/suppliers/compare/page";
import AdminProspecting from "../pages/admin/prospecting/page";
import AdminPurchasing from "../pages/admin/purchasing/page";
import AdminOutreach from "../pages/admin/outreach/page";
import AdminAutomations from "../pages/admin/automations/page";
import AdminCrm from "../pages/admin/crm/page";
import AdminCrmPipeline from "../pages/admin/crm/pipeline/page";
import AdminCrmTasks from "../pages/admin/crm/tasks/page";
import AdminCrmInbox from "../pages/admin/crm/inbox/page";
import AdminCrmWhatsApp from "../pages/admin/crm/whatsapp/page";
import AdminDatabase from "../pages/admin/database/page";
import AdminBackup from "../pages/admin/backup/page";
import AdminDeploy from "../pages/admin/deploy/page";
import AdminSettings from "../pages/admin/settings/page";
import AdminConfiguracoes from "../pages/admin/configuracoes/page";
import AdminFinance from "../pages/admin/finance/page";
import AdminCoupons from "../pages/admin/coupons/page";
import AdminPromotions from "../pages/admin/promotions/page";
import AdminBlog from "../pages/admin/blog/page";
import AdminVideos from "../pages/admin/videos/page";
import AdminSeoGeo from "../pages/admin/marketing/seo/page";
import AdminReferrals from "../pages/admin/marketing/referrals/page";
import AdminPosts from "../pages/admin/marketing/posts/page";
import AdminChannelsHub from "../pages/admin/channels/page";
import AdminChannelReminders from "../pages/admin/channels/reminders/page";
import AdminChannelHistory from "../pages/admin/channels/history/page";
import AdminConnections from "../pages/admin/channels/connections/page";
import AdminCompetitors from "../pages/admin/competitors/page";

import AdminCustomers from "../pages/admin/customers/page";
import AdminCustomerReminders from "../pages/admin/customers/reminders/page";
import AdminPurchaseChannelSync from "../pages/admin/purchase-channels/sync/page";
import AdminB2B from "../pages/admin/b2b/page";

const todasRotas: RouteObject[] = [
  {
    path: "/",
    element: <Home />,
  },
  {
    path: "/ofertas",
    element: <Navigate to="/#ofertas" replace />,
  },
  {
    path: "/produtos",
    element: <Products />,
  },
  {
    path: "/produto/:id",
    element: <ProductDetail />,
  },
  {
    path: "/carrinho",
    element: <Cart />,
  },
  {
    path: "/checkout",
    element: <Checkout />,
  },
  {
    path: "/auth",
    element: <AuthPage />,
  },
  {
    path: "/meus-pedidos",
    element: <OrdersPage />,
  },
  {
    path: "/pedido-confirmado",
    element: <OrderConfirmed />,
  },
  {
    path: "/admin",
    element: <AdminGuard><AdminDashboard /></AdminGuard>,
  },
  {
    path: "/admin/orders",
    element: <AdminGuard><AdminOrders /></AdminGuard>,
  },
  {
    path: "/admin/products",
    element: <AdminGuard><AdminProducts /></AdminGuard>,
  },
  {
    path: "/admin/categories",
    element: <AdminGuard><AdminCategories /></AdminGuard>,
  },
  {
    path: "/admin/tax-profiles",
    element: <AdminGuard><AdminTaxProfiles /></AdminGuard>,
  },
  {
    path: "/admin/costing",
    element: <AdminGuard><AdminCosting /></AdminGuard>,
  },
  {
    path: "/admin/margin",
    element: <AdminGuard><AdminMargin /></AdminGuard>,
  },
  {
    path: "/admin/purchase-orders",
    element: <Navigate to="/admin/purchasing?view=grid" replace />,
  },
  {
    path: "/admin/purchase-orders/new",
    element: <AdminGuard><AdminNewPurchaseOrder /></AdminGuard>,
  },
  {
    path: "/admin/purchase-orders/:id",
    element: <AdminGuard><AdminPurchaseOrderDetail /></AdminGuard>,
  },
  {
    path: "/admin/imports",
    element: <Navigate to="/admin/purchasing?view=grid" replace />,
  },
  {
    path: "/admin/import-orders",
    element: <Navigate to="/admin/purchasing?view=grid" replace />,
  },
  {
    path: "/admin/suppliers",
    element: <AdminGuard><AdminSuppliers /></AdminGuard>,
  },
  {
    path: "/admin/suppliers/compare",
    element: <AdminGuard><AdminSupplierCompare /></AdminGuard>,
  },
  {
    path: "/admin/prospecting",
    element: <AdminGuard><AdminProspecting /></AdminGuard>,
  },
  {
    path: "/admin/purchasing",
    element: <AdminGuard><AdminPurchasing /></AdminGuard>,
  },
  {
    path: "/admin/outreach",
    element: <AdminGuard><AdminOutreach /></AdminGuard>,
  },
  {
    path: "/admin/automations",
    element: <AdminGuard><AdminAutomations /></AdminGuard>,
  },
  {
    path: "/admin/crm",
    element: <AdminGuard><AdminCrm /></AdminGuard>,
  },
  {
    path: "/admin/crm/pipeline",
    element: <AdminGuard><AdminCrmPipeline /></AdminGuard>,
  },
  {
    path: "/admin/crm/tasks",
    element: <AdminGuard><AdminCrmTasks /></AdminGuard>,
  },
  {
    path: "/admin/crm/inbox",
    element: <AdminGuard><AdminCrmInbox /></AdminGuard>,
  },
  {
    path: "/admin/crm/whatsapp",
    element: <AdminGuard><AdminCrmWhatsApp /></AdminGuard>,
  },
  {
    path: "/admin/finance",
    element: <AdminGuard><AdminFinance /></AdminGuard>,
  },
  {
    path: "/admin/coupons",
    element: <AdminGuard><AdminCoupons /></AdminGuard>,
  },
  {
    path: "/admin/promotions",
    element: <AdminGuard><AdminPromotions /></AdminGuard>,
  },
  {
    path: "/admin/blog",
    element: <AdminGuard><AdminBlog /></AdminGuard>,
  },
  {
    path: "/admin/videos",
    element: <AdminGuard><AdminVideos /></AdminGuard>,
  },
  {
    path: "/admin/seo",
    element: <AdminGuard><AdminSeoGeo /></AdminGuard>,
  },
  {
    path: "/admin/referrals",
    element: <AdminGuard><AdminReferrals /></AdminGuard>,
  },
  {
    path: "/admin/posts",
    element: <AdminGuard><AdminPosts /></AdminGuard>,
  },
  {
    path: "/admin/competitors",
    element: <AdminGuard><AdminCompetitors /></AdminGuard>,
  },
  {
    path: "/admin/clientes",
    element: <AdminGuard><AdminCustomers /></AdminGuard>,
  },
  {
    path: "/admin/clientes/lembretes",
    element: <AdminGuard><AdminCustomerReminders /></AdminGuard>,
  },
  {
    path: "/admin/purchase-channels",
    element: <Navigate to="/admin/channels" replace />,
  },
  {
    path: "/admin/purchase-channels/sync",
    element: <AdminGuard><AdminPurchaseChannelSync /></AdminGuard>,
  },
  {
    path: "/admin/purchase-channels/subjects",
    element: <Navigate to="/admin/channels" replace />,
  },
  {
    path: "/admin/purchase-channels/reminders",
    element: <Navigate to="/admin/purchasing" replace />,
  },
  {
    path: "/admin/b2b",
    element: <AdminGuard><AdminB2B /></AdminGuard>,
  },
  {
    path: "/admin/channels/connections",
    element: <AdminGuard><AdminConnections /></AdminGuard>,
  },
  {
    path: "/admin/channels",
    element: <AdminGuard><AdminChannelsHub /></AdminGuard>,
  },
  {
    path: "/admin/channels/sync",
    element: <Navigate to="/admin/channels" replace />,
  },
  {
    path: "/admin/channels/subjects",
    element: <Navigate to="/admin/channels" replace />,
  },
  {
    path: "/admin/channels/reminders",
    element: <AdminGuard><AdminChannelReminders /></AdminGuard>,
  },
  {
    path: "/admin/channels/history",
    element: <AdminGuard><AdminChannelHistory /></AdminGuard>,
  },
  {
    path: "/admin/wix",
    element: <Navigate to="/admin/channels" replace />,
  },
  {
    path: "/admin/database",
    element: <AdminGuard><AdminDatabase /></AdminGuard>,
  },
  {
    path: "/admin/backup",
    element: <AdminGuard><AdminBackup /></AdminGuard>,
  },
  {
    path: "/admin/deploy",
    element: <AdminGuard><AdminDeploy /></AdminGuard>,
  },
  {
    path: "/admin/settings",
    element: <AdminGuard><AdminSettings /></AdminGuard>,
  },
  {
    path: "/admin/configuracoes",
    element: <AdminGuard><AdminConfiguracoes /></AdminGuard>,
  },
  {
    path: "*",
    element: <NotFound />,
  },
];

// Admin reativado em 27/12/2026 a pedido do Renato (antes, /admin*
// redirecionava para o Dinka02). Reversível: ADMIN_ATIVO = false
// volta a redirecionar /admin* para o Dinka02 (nenhuma página apagada).
// A vitrine (/, /produtos, /produto/:id, carrinho, checkout) não muda.
const ADMIN_ATIVO = true;
function RedirecionarGestao() {
  useEffect(() => {
    window.location.replace("https://dinka02.linkportal.workers.dev/");
  }, []);
  return (
    <main style={{ padding: 32, fontFamily: "system-ui" }}>
      <h1>Gestão mudou para o Dinka02</h1>
      <p>Produtos, categorias, pedidos, clientes, compras, financeiro
        e canais agora são gerenciados no Dinka02.</p>
      <a href="https://dinka02.linkportal.workers.dev/">Abrir o Dinka02</a>
    </main>
  );
}
const routes: RouteObject[] = ADMIN_ATIVO
  ? todasRotas
  : [
      ...todasRotas.filter(
        (r) => !(r.path || "").startsWith("/admin") && r.path !== "*"),
      { path: "/admin/*", element: <RedirecionarGestao /> },
      { path: "*", element: <NotFound /> },
    ];

export default routes;