# Motos03 — mapa do código e plano de continuação

Feito em 23/12/2026 a partir do clone local (commit bd7b9fb). Nada foi publicado,
commitado ou alterado em banco/contas. Valores de `.env`/`.env.production` não foram lidos.

## O que é

Portal multiloja (SPA React 19 + TypeScript + Vite 8 + Tailwind 3) publicado no
GitHub Pages em e-motos.net.br, com Admin completo e backend Supabase
(Postgres + 33 Edge Functions em `supabase/functions`, ~16 mil linhas).
Origem: Readdy.ai (Motos01) → OpenCode → agora Muse.

## Departamentos (src/config/brands.ts)

7 marcas/lojas numa página só, troca sem mudar URL: `moto` E-MotoStore,
`bike` E-BikeStore, `calcados` CalçadosStore, `joias` JoiaStore,
`eroticos` DesejoStore, `imoveis` Imóveis, `empilhadeiras` Empilhadeiras
(logística/armazém). Perfis editáveis (nome, slogan, logo, capa, vídeo) ficam
na tabela `settings`, chave `store_profiles` (`src/config/storeProfiles.ts`).
Faltam criar: licitações, leilão, perfumes, máquina de venda automática,
máquina operatriz, autopeças, bebidas, robótica.

## Rotas (src/router/config.tsx)

Públicas: `/`, `/produtos`, `/produto/:id`, `/carrinho`, `/checkout`, `/auth`,
`/meus-pedidos`, `/pedido-confirmado`, `/ofertas` (nova, redireciona p/ `/#ofertas`).
Admin (~45 rotas atrás de AdminGuard): dashboard, orders, products, categories,
tax-profiles, costing, margin, purchase-orders, imports, suppliers (+compare),
prospecting, purchasing, outreach, automations, crm (+pipeline/tasks/inbox/whatsapp),
finance, coupons, promotions, blog, videos, seo, referrals, posts, competitors,
clientes, purchase-channels, b2b, channels (+connections/history/reminders),
wix, database, backup, deploy, settings.

## Camada de dados

- `src/lib/supabase.ts` — cliente Supabase (URL/chave pública via variáveis
  `VITE_PUBLIC_SUPABASE_URL` / `VITE_PUBLIC_SUPABASE_ANON_KEY`).
- `src/lib/db/` — repositórios (Product, Order, Supplier, Crm, Profile) sobre
  transportes Supabase/REST com fallback e retry.
- ~50 hooks em `src/hooks/` (produtos, canais, CRM, financeiro, compras,
  fornecedores, WhatsApp, Wix, backup, automações...).
- Tabelas consultadas pelo código (44): product_items, product_skus,
  product_variants, product_categories, product_suppliers, product_channel_links,
  product_custom_fields/values, product_cost_movements, suppliers,
  supplier_listings, purchase_orders/items, import_orders/items/trackings,
  order_headers/items, carts, cart_recovery, channel_sites,
  channel_site_code_versions, sync_history, contacts, crm_deals/interactions/
  pipeline_stages/tasks, finance_accounts/transactions, payables/receivables
  (+installments), payment_conditions, cost_closings/revaluations,
  stock_valuation_layers, competitors/competitor_products/
  competitor_price_history, marketing_posts, referrals, tax_profiles, settings.

## Edge Functions (supabase/functions) por grupo

- Catálogo/loja: get-catalog, store-catalog, manage-products, get-settings, get-my-role.
- Canais/integração: channel-sync (adaptadores Nuvemshop, Mercado Livre, Shopee,
  Bling), sales-channels, bling-oauth, wix-integration, wix-products, wix-sync-table,
  import-orders, dropshipping-trigger.
- Admin: admin-read, admin-sql, admin-content, admin-finance, admin-b2b,
  admin-competitors, admin-posts, admin-prospecting, admin-recovery,
  admin-referrals, admin-backup.
- Operação: purchasing, order-finance, calculate-shipping, automation, whatsapp,
  create-stripe-checkout.
- Diagnóstico: diagnostic-env, diagnostic-products, diagnostic-stripe.

## Integrações: estado real no código

- **Com adaptador de verdade** (`channel-sync`): Nuvemshop, Mercado Livre, Shopee, Bling.
  `REAL_INTEGRATION_KEYS = ['wix','nuvemshop','mercadolivre','bling']`
  (src/config/connectionGuides.ts) — Shopee tem adaptador mas não está na lista "real".
- **Wix**: integração extensa (3 funções, ~4 mil linhas) + telas próprias.
- **Stripe**: checkout (create-stripe-checkout) — cartão internacional; sem Pix/Asaas.
- **WhatsApp**: função + CRM inbox/conversas/automações.
- **Só guia/cadastro, sem adaptador**: Amazon (comingSoon), AliExpress (guia em
  connectionGuides), eBay, Google/Meta/Pinterest Catálogo, PayPal.
- **Não existem no código**: Logzz, Kaiross01, 3cliques, 1688, Temu, Chinagate, Alibaba.

## O que funciona / placeholder / seed

- Funciona (código completo): vitrines dos 7 departamentos lendo produtos do banco,
  catálogo com filtros, página de produto com variantes/SKU, carrinho, checkout,
  auth, Admin amplo (produtos, pedidos, compras, fornecedores, CRM, financeiro,
  canais, backup do código/banco, deploy).
- Placeholder: links sociais só aparecem se configurados em settings (hoje vazios);
  canais "Em breve" no Admin; produtos de exemplo/seed misturados a cadastros reais
  (preços truncados e riscados invertidos eram exibição, corrigidos; os dados
  continuam para limpar no Admin).
- Dúvida aberta: produtos chamados "BD Neon" sugerem teste com Neon; o código
  aponta para Supabase. Confirmar qual banco alimenta o site.

## Correções feitas nesta sessão (locais, não commitadas)

1. Novo `src/utils/price.ts`: `formatPrice` (2 casas: 259,90), `hasDiscount`
   e `discountPercent` (só quando original > venda).
2. Preço formatado e desconto válido em: FeaturedModels, BikeHome, ShoeHome,
   JoiasHome, EroticosHome, ProductCard, RelatedProducts, página do produto,
   carrinho e checkout.
3. Rota `/ofertas` → redireciona para `/#ofertas` e a home rola até a seção.
4. `NotFound` em português, com botões para a loja e ofertas.
5. Rodapé sem link morto: "Todos os Modelos" → /produtos, "Ofertas Especiais"
   → /ofertas, categorias → /produtos; "Sobre Nós" removido (sem página real;
   volta quando existir). Sociais já só apareciam se configurados.

## Verificação

- `npm install`: ok (381 pacotes).
- `npm run build`: **passou** (aviso antigo de chunk grande).
- `npm run type-check`: 17 erros **antigos**, nenhum nos arquivos alterados:
  App.tsx, DataTable, useWixIntegration, CrmRepository (2), crm/tasks,
  database/DataGrid, UnifiedCustomersView, finance/page, products/api (4),
  products/page, promotions, prospecting, suppliers/compare.

## Lacunas e próximos passos priorizados (integração)

1. **Confirmar o banco que alimenta o site** (Supabase x Neon) e localizar o
   projeto Supabase. Sobre o `.env.production` (conferido em 23/12/2026 só
   pelos nomes das variáveis, sem ler valores): ele contém apenas
   `VITE_PUBLIC_SUPABASE_URL` e `VITE_PUBLIC_SUPABASE_ANON_KEY` — variáveis
   públicas por desenho, que o Vite embute no site publicado de qualquer
   forma. O `.gitignore` libera esse arquivo de propósito (`!.env.production`)
   e o workflow do GitHub Pages não passa nenhuma variável do Supabase, ou
   seja: **o build publicado depende desse arquivo**. Tirar ele do Git sem
   antes cadastrar as duas variáveis no GitHub Actions quebra a conexão do
   site com o banco. Mover para Actions é limpeza, não urgência de segurança;
   a proteção real dos dados são as políticas RLS do Supabase.
2. **Mercado Livre e Shopee**: adaptadores existem — falta cadastrar as contas
   (OAuth) e testar sincronização de produtos/pedidos de ponta a ponta.
   Shopee: incluir em REAL_INTEGRATION_KEYS depois de provar.
3. **Fontes de produto novas como canais**: Logzz (afiliação/COD), 3cliques
   (dropship nacional) e Kaiross01 entram no mesmo modelo de `channel-sync`
   (adaptador + product_channel_links), sem prender a loja a nenhum deles.
4. **AliExpress/Amazon**: hoje só guia; adaptador novo quando houver conta de
   desenvolvedor/vendedor. 1688/Temu/Chinagate/Alibaba: avaliar API x importação
   assistida (muitos não têm API pública simples).
5. **Pix/Asaas** no checkout (hoje Stripe), alinhado ao padrão dos outros projetos.
6. **Limpeza de dados**: remover produtos de teste/seed, corrigir preços
   invertidos na origem, configurar redes sociais em settings.
7. **Dívida antiga**: 17 erros de type-check e chunk único grande (code splitting).
8. **Departamentos novos** (licitações, leilão, perfumes etc.): cada um é uma
   entrada em brands.ts + vitrine; fazer um por vez, com produto real.
