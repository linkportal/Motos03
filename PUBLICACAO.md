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
- **Publicação marketplace real (28/12/2026, `api/canais.cjs`)**:
  `POST /api/invoke/channel-sync` com
  `{ acao: 'publicar-produto', canal, channel_site_id, anuncio }`
  (contrato da Dinka02) cria/atualiza o produto na API oficial de
  Mercado Livre (`POST /items` + descrição), Nuvemshop
  (`POST /products` + variante preço/estoque/SKU, categoria por
  nome), Bling (`POST /produtos` + categoria + estoque no depósito
  padrão) e Wix (catálogo V3 `products-with-inventory` ou V1),
  usando a credencial cifrada de `channel_sites`. Shopee é somente
  leitura: bloqueia antes de qualquer chamada. Sem credencial ou
  com anúncio inválido, erro nomeado com `falta` e nenhuma escrita;
  sucesso devolve `anuncio_id`/`id_externo`/`url` reais do canal
  (Bling: só id, sem URL pública). Idempotência na tabela
  `publicacoes_canal` (criada pela API): repetir o envio do mesmo
  anúncio devolve o mesmo id sem duplicar; erro depois de criar
  guarda o id externo e a nova tentativa atualiza o mesmo produto;
  Nuvemshop/Bling também reaproveitam por SKU/código já existente.
  Testes com mock em `test/teste-canais.cjs`. Nenhum canal tem
  credencial cadastrada ainda (0 de 13 sites em 28/12/2026): falta
  o Renato recadastrar por canal no assistente da Dinka02 e testar
  a conexão antes do primeiro envio real aprovado.
- **0.7.0 (28/12/2026) — login no Neon, fim do Supabase**: usuários
  e sessões em `usuarios_login`/`sessoes_login` no Neon `motos`
  (senha só hash PBKDF2-SHA256 com sal, token de sessão só hash
  SHA-256, bloqueio após 8 tentativas; tabelas bloqueadas na API
  genérica e fora do backup). Rotas `/api/auth/cadastro|login|sair|
  trocar-senha|eu|estado|recadastrar-admin`. **Sem senha padrão**:
  o administrador se recadastra na tela de login (`/auth`, bloco
  "Recadastrar o administrador", olhinho na senha) definindo nome,
  e-mail e senha (mínimo 8); em desenvolvimento o acesso direto
  autoriza, em produção exige token Admin (letra A) ou sessão de
  admin — e o recadastro adota o `user_id` do contato admin antigo,
  preservando pedidos/carrinho. Cliente cria conta e já entra
  logado (sem confirmação por e-mail). Produção ligada = acesso
  direto some e o Admin exige login de admin/token. Front sem
  `@supabase/supabase-js` e sem variáveis Supabase no
  `.env.production`; vitrine/catálogo públicos intactos.
