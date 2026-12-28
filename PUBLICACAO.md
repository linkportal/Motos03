# Motos03 — publicação (padrão nomeNN)

- **Site oficial**: https://e-motos.net.br (GitHub Pages, repo
  `linkportal/Motos03`). O front lê o Neon `motos` pela API do Worker
  `motos03` (`VITE_DATA_BACKEND=neon` +
  `VITE_MOTOS_API_URL=https://motos03.linkportal.workers.dev` em
  `.env.production`).
- **Worker `motos03`** (site+API, sem `-api`): raiz serve a página da
  loja apontando para e-motos.net.br; `/api/*` é a API completa
  (dados, configurar A–F, canais/marketplaces, manage-products).
  Publicar: `node ferramentas/publicar.cjs` (secrets
  `DATABASE_URL`/`ADMIN_TOKEN` lidos por dentro da configurar do Neon
  motos; nenhum valor impresso).
- **Worker antigo `motos03-api`**: absorvido em 27/12/2026 (0.5.0).
  Só redireciona 308 para `motos03`, sem secrets
  (`worker-api-absorvido.js`). Dependências migradas antes: front
  e-motos, Dinka02 (binding `API_MOTOS03` -> `motos03`) e VFP05
  (binding `API_EXTERNA_MOTOS03` -> `motos03`).
  `node ferramentas/publicar.cjs --migrar-bindings` reaponta bindings;
  `--desligar-api` só desliga se nenhum Worker ativo depender.
- Letra D (`CLOUDFLARE_API_TOKEN`) da configurar do motos: regravada
  em 27/12/2026 a partir da fonte válida da mesma conta (dinka02) e
  autenticando (HTTP 200). `ferramentas/publicar.cjs` refaz isso
  sozinho se a D voltar a falhar.
- Admin → Configurações (0.5.1): em desenvolvimento a tela abre
  sozinha com acesso direto (`/api/modo`, `/api/acesso-direto`), sem
  pedir token; salvar/aplicar exige token Admin de verdade e aceita
  o secret do Worker OU a letra A da configurar. Interruptor
  "desenvolvimento acabou / produção" na própria tela.
- Admin → Backup (0.5.2, 27/12/2026): o backup do BD foi migrado do
  Supabase antigo para o Neon — `POST /api/invoke/admin-backup`
  (export/import/diagnose) exporta as 52 tabelas do Neon motos
  (995 registros em 27/12), menos a `configurar` (chaves A–F nunca
  vão no arquivo). Antes a tela exportava o banco velho (46 tabelas).
  A mesma tela baixa o zip do código do GitHub. Backup completo
  guardado na máquina do Renato em `Motos03\_Bak\backup-completo-2026-12-27\`
  (BD + código + COMO-RESTAURAR.md).
- **0.6.0 (28/12/2026) — telas antigas fora do Supabase**: todas as
  telas/hooks que falavam direto com o Supabase (`supabase.from`,
  `functions.invoke`, Storage) migraram para a API Neon via
  `src/lib/apiNeon.ts` (`/api/dados/:tabela`, `/api/invoke/:funcao`,
  `POST /api/midia` para upload de imagem, servida em
  `GET /api/midia/:id`). As Edge Functions antigas foram
  reimplementadas no Worker (admin-finance, admin-read, admin-sql,
  admin-posts/referrals/b2b/competitors/content/prospecting/recovery,
  purchasing, automation, dropshipping-trigger, sales-channels,
  bling-oauth, whatsapp, order-finance, get-my-role,
  calculate-shipping, create-stripe-checkout; channel-sync
  history/filters além de testar-conexao/listar-produtos).
  Cliente logado lê/grava só os próprios dados (carrinho, contato,
  pedidos); a API confere o token da sessão no provedor de login e o
  papel em `contacts`. **O que resta do Supabase: só o login (auth)**
  — o Neon não tem auth próprio e migrar contas/senhas/recuperação
  não foi feito. Sincronização real Wix/marketplaces (pull/push)
  responde 501 claro até haver credencial de canal cadastrada
  (0 de 13 sites em 28/12/2026). Frete Melhor Envio e Stripe só
  funcionam com os secrets `MELHOR_ENVIO_TOKEN`/`STRIPE_SECRET_KEY`
  no Worker; sem eles, frete cai na opção reserva e o checkout
  Stripe avisa e mantém o pedido pendente. Mídia nova fica em
  `midia_arquivos` no Neon, fora do backup de dados (binário).
