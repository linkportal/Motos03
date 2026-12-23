# Motos03 — migração do banco para o Neon

Preparado em 23/12/2026, por decisão do Renato: sair do Supabase (provavelmente
dentro do Readdy.ai) para o Neon, onde ele altera tabelas com facilidade.

## Onde está o banco

- Procurado em todos os projetos/branches/bancos visíveis da conta Neon
  (organização Link): **não existia banco "Motos"** nem tabela `configurar`
  fora do `vfp05`. Se o Renato criou em outra conta/organização, é outro lugar.
- Criado então o banco **`motos`** no projeto Neon `kaiross`
  (`small-lake-89211277`), branch `production` (`br-raspy-mode-bn9mxl6j`) —
  o mesmo projeto de Kaiross01 e VFP05, um banco por projeto.
- A tabela `configurar` do Renato **não foi lida, alterada nem apagada**
  (no banco novo ela não existe; a conhecida é a do `vfp05`).
- Depois acertamos os nomes (Motos03 x motos) como o Renato pediu.

## Tabelas criadas

43 tabelas, todas vazias, a partir de `db/schema-neon.sql` (idempotente):
carts, channel_sites, competitor_price_history, competitor_products,
competitors, contacts, cost_closings, cost_revaluations, crm_deals,
crm_interactions, crm_pipeline_stages, crm_tasks, finance_accounts,
finance_transactions, import_trackings, marketing_posts, order_headers,
order_items, payable_installments, payables, payment_conditions,
product_categories, product_channel_links, product_cost_movements,
product_custom_fields, product_custom_values, product_items, product_skus,
product_suppliers, product_variants, purchase_order_items, purchase_orders,
receivable_installments, receivables, referrals, sales_channels, settings,
stock_valuation_layers, supplier_listings, suppliers, sync_history,
tax_profiles, users.

Colunas conhecidas do código (selects/inserts/filtros/types/mapper) tipadas;
cada tabela tem `store_code`, `created_at`, `updated_at` e `dados` JSONB para
campos dinâmicos que o Supabase gravava sem schema fixo — nada se perde na
migração de dados, e o que virar coluna de verdade depois é só promover do
`dados`. Índices nos filtros mais usados (loja/status, pedidos, externos).

## O que falta para o front trocar Supabase por Neon

O navegador **não pode** falar direto com o Neon: a connection string tem
senha e vazaria para qualquer visitante. Desenho, reaproveitando o padrão
Kaiross01/VFP05 (Worker no Cloudflare + Neon):

1. **API no Cloudflare Worker** (`motos03-api.linkportal.workers.dev` ou rota
   do domínio): recebe as chamadas do front, guarda a `DATABASE_URL` do banco
   `motos` como secret do Worker (nunca no código nem no chat) e consulta o
   Neon pelo endpoint SQL HTTP, igual aos outros projetos.
2. **Troca no front**: `src/lib/db/transport/SupabaseTransport.ts` vira um
   transporte HTTP para essa API com a mesma interface `IDataTransport`
   (selectAll/insert/update/delete por tabela com filtros) — repositórios,
   hooks e telas não mudam. É o ponto único de troca que o código já tem.
3. **Auth**: hoje é Supabase Auth (`useAuth`, página `/auth`, roles admin nas
   Edge Functions). No Neon puro não há auth: a API do Worker assume login
   (tabela `users` com `password_hash`, sessão por token assinado) e a trava
   de admin (escrita só autenticado, leitura pública do catálogo). RLS do
   Supabase vira regra na API, não no banco.
4. **Edge Functions** (33, em `supabase/functions`): viram rotas do Worker,
   uma a uma conforme o uso — canais (Mercado Livre/Shopee/Nuvemshop/Bling),
   Wix, compras, WhatsApp, Stripe/Pix. Credenciais de canal ficam em
   `sales_channels.credentials` cifradas ou secret do Worker, nunca no front.
5. **Storage de imagens**: mídia hoje é URL em `product_items.media` (JSONB);
   upload novo precisa de destino (Cloudflare R2 ou manter URLs externas).

## Como migrar os dados depois

1. Exportar do Supabase/Readdy: se houver acesso ao projeto Supabase, dump
   por tabela (CSV/SQL) via painel ou `pg_dump`; sem acesso, exportar pela
   própria API pública do site (catálogo) e pelo Admin (produtos, pedidos,
   contatos) — o que não exportar, recadastra.
2. Importar no banco `motos` preservando `id` (identity `by default` aceita
   id explícito), campos desconhecidos caem em `dados`.
3. Conferir contagens e o produto 29 dos dois lados antes de virar a chave.
4. Virar a chave: publicar front com o novo transporte + Worker; site antigo
   continua no Supabase até a conferência fechar. Sem push nesta etapa.

## API construída (23/12/2026, local, aguardando aprovação para publicar)

- `api/core.cjs` — núcleo sem dependências, mesmo código local e nuvem.
  Rotas: `GET /api/health`, `GET /api/versao`,
  `GET|POST /api/dados/:tabela` (ações select/insert/update/delete com
  eq/ilike/in/order/limit, mesma forma do `IDataTransport`),
  `POST /api/invoke/:funcao` (501 até migrar cada Edge Function).
  Leitura pública só catálogo (product_items, product_categories,
  product_skus, product_variants, product_custom_fields/values, settings
  sem chaves com cara de segredo, marketing_posts). Escrita e leitura do
  resto só com token Admin (`X-Admin-Token` ou `Authorization: Bearer`);
  sem `ADMIN_TOKEN` no servidor, escrita desligada. `configurar`/
  `configuracoes` bloqueadas (403). Campos desconhecidos caem em `dados`.
- `api/server.cjs` — servidor local Node porta 3403 e `montarWorker()`
  que gera o Cloudflare Worker com o mesmo núcleo.
- Front: `src/lib/db/transport/NeonTransport.ts` (mesma interface) atrás de
  `VITE_DATA_BACKEND=neon` + `VITE_MOTOS_API_URL`; sem a flag, Supabase
  continua como está. Token Admin do front fica só no sessionStorage.
- Testado local contra o banco `motos` real: health "neon conectado",
  leitura pública vazia, leitura sensível sem token 401, escrita sem token
  401, insert/update/delete com token (linha de teste apagada), configurar
  403, invoke 501. Build do front passou nos dois modos (supabase e neon);
  Worker gerado com sintaxe válida. Nada publicado, nenhum push.

## API publicada (23/12/2026)

- Worker **`motos03-api`** publicado no Cloudflare:
  https://motos03-api.linkportal.workers.dev (versão 0.1.0, subdomínio
  workers.dev ativado; propagação levou ~1 minuto).
- Verificado ao vivo: `GET /api/versao` → 200 `{"versao":"0.1.0",
  "servico":"motos03-api"}`; `GET /api/health` → 200 com
  `"database":"sem DATABASE_URL"` e escrita desligada;
  `GET /api/dados/product_items` → 503 "DATABASE_URL não configurada
  no servidor" (esperado até o secret entrar).
- Secrets: **nenhum cadastrado ainda**. Gravar o `DATABASE_URL` pelo
  conector exigiria embutir o valor no código do `execute` (argumento de
  ferramenta/cartão de aprovação), o que exporia a senha — por isso não
  foi feito. Passo do Renato na tela do Cloudflare: Workers & Pages →
  `motos03-api` → Settings → Variables and Secrets → Add → tipo Secret →
  nome `DATABASE_URL`, valor = connection string do banco `motos`
  (Neon → projeto kaiross → Connect → database `motos`); repetir com
  `ADMIN_TOKEN` = token que ele escolher. Nunca colar no chat.
- Depois dos secrets: health deve mostrar "neon conectado" e a leitura
  pública responde lista vazia. Publicar o front com
  `VITE_DATA_BACKEND=neon` e
  `VITE_MOTOS_API_URL=https://motos03-api.linkportal.workers.dev`
  somente depois da cópia e conferência dos dados.

## Passo seguinte

Exportar os dados do Supabase/Readdy e importar no banco `motos`
preservando ids, conferir contagens e o produto 29 dos dois lados, migrar
auth/Admin e as Edge Functions uma a uma, e só então virar a chave.

## Atualização 23/12/2026 (tarde) — Worker, configurar e secrets

- Worker `motos03-api` confirmado na conta Cloudflare
  linkportal@outlook.com (Workers & Pages), criado 23/12/2026
  18:40 UTC; `GET /api/versao` responde 0.1.0 e `/api/health`
  responde "sem DATABASE_URL", escrita desligada.
- Tabela `configurar`: existe só no banco `vfp05` (não no `motos`),
  colunas ID/letra/nome/valor/onde, 6 itens pelos nomes:
  ADMIN_TOKEN, Backups, CLOUDFLARE_ACCOUNT_ID,
  CLOUDFLARE_API_TOKEN, DATABASE_URL, NEON_API_KEY.
  Valores não foram retornados nem copiados.
- Secrets do Worker NÃO configurados automaticamente: pelo
  conector, o valor teria de ir embutido no código da chamada e
  apareceria no cartão de aprovação/log. Cadastro continua sendo
  o clique do Renato na tela do Cloudflare (Settings → Variables
  and Secrets): `DATABASE_URL` do banco `motos` e `ADMIN_TOKEN`.
  O DATABASE_URL da `configurar` é do vfp05 e não deve ser usado
  no motos03-api.
- Framework comum criado em `~/workspace/projetos/framework-renato/`
  (api/, web/, docs/, test/); Motos03 migra para ele depois dos
  secrets e da importação dos dados.

## Correção 23/12/2026 — um projeto Neon por projeto

Renato corrigiu: cada projeto tem seu próprio projeto no Neon e sua
própria tabela `Configurar`. Ele estava certo — os projetos já
existiam e a busca anterior só olhou bancos, não projetos:

- Projeto Neon `kaiross` (`small-lake-89211277`): bancos `kaiross`
  (12 tabelas, `configuracoes` vazia), `vfp05` e `motos` colocados
  lá por engano, `neondb` vazio.
- Projeto Neon `motos` (`dark-hall-52346207`): banco `neondb` já
  tinha a tabela `configurar` do Renato, 6 itens. **Esquema do
  Motos03 aplicado aqui**: 44 tabelas no total (43 do sistema +
  `configurar` intacta, 6 itens, valores não lidos). É este o banco
  do Motos03 daqui em diante; o `motos` dentro do projeto kaiross
  fica aposentado (não apagar sem ordem do Renato).
- Existe um segundo projeto `motos` (`hidden-night-06997432`),
  vazio — duplicado, não apagar sem ordem do Renato.
- Projeto Neon `vfp` (`wandering-firefly-35806766`): tinha tabelas
  antigas no `neondb` (activity, config, projects, sessions).
  Criado banco `vfp05` nele e **copiado** o vfp05 do projeto
  kaiross, contagens conferidas tabela a tabela (clientes 5,
  configurar 6, itens 7, objetos 14, pedidos 4, projetos 6,
  projetos_telas 5, tela_objetos 32, configuracoes 0), com FKs e
  índices. O antigo continua intacto e os Workers continuam
  apontando para ele até o Renato aprovar a virada do
  `DATABASE_URL`.
- Projeto `Logzz` (`sparkling-moon-91414118`) já estava separado.
- Conta em plano free, 20 projetos — os projetos necessários já
  existiam, nada precisou ser criado além do banco `vfp05` no
  projeto vfp.

Secrets do `motos03-api`: `DATABASE_URL` agora é o do projeto
`motos` (`dark-hall-52346207`, banco `neondb`), pego no Neon →
projeto motos → Connect; `ADMIN_TOKEN` é o da `configurar` do
próprio projeto Motos. Cadastro continua na tela do Cloudflare,
nunca no chat.

## Virada autorizada 23/12/2026 — posição final e pendência de segredo

Renato autorizou virar todos para a posição correta. Conferido:

- **Motos03**: projeto Neon `motos` (`dark-hall-52346207`), banco
  `neondb`, 44 tabelas, `configurar` própria com 6 itens
  (ADMIN_TOKEN, Backups, CLOUDFLARE_ACCOUNT_ID,
  CLOUDFLARE_API_TOKEN, NEON_API_KEY, URL_DO_BANCO_DE_DADOS).
  Worker `motos03-api` 0.1.0 no ar, health "sem DATABASE_URL",
  escrita desligada — falta cadastrar os secrets.
- **VFP05**: cópia conferida no projeto Neon `vfp`
  (`wandering-firefly-35806766`), banco `vfp05`, 6 projetos,
  `configurar` própria com 6 itens. Worker `vfp05` 1.0.2 no ar,
  health `postgres-neon` — ainda apontando para o banco antigo
  dentro do projeto kaiross, funcionando; falta trocar o secret
  `DATABASE_URL` para o banco do projeto vfp.
- **Kaiross01**: projeto Neon `kaiross` (`small-lake-89211277`),
  banco `kaiross` — posição correta, sem mexer. Cloud 0.7.0,
  health `database: bloqueado`, aguardando a decisão antiga do
  Renato sobre o desbloqueio (memória x segredo mínimo).

Tentativa de gravar os secrets sem expor valores: script local
lendo `configurar`/Neon só em memória e chamando a API do
Cloudflare direto. **Os `CLOUDFLARE_API_TOKEN` das duas tabelas
`configurar` (motos e vfp) estão inválidos** (API respondeu
"Invalid API Token"; houve limitação temporária por falhas de
autenticação). Pelo conector Cloudflare, o valor teria de ir no
código da chamada e apareceria no cartão de aprovação — não feito.

Clique que falta (Renato, tela do Cloudflare, nunca no chat):
Workers & Pages → `motos03-api` → Settings → Variables and
Secrets → Add → Secret: `DATABASE_URL` (Neon → projeto motos →
Connect → banco neondb) e `ADMIN_TOKEN` (o da `configurar` do
motos). Repetir em `vfp05`: `DATABASE_URL` (Neon → projeto vfp →
Connect → banco vfp05). Alternativa: gerar um token novo do
Cloudflare com permissão de Workers e atualizar a `configurar`;
aí a gravação automática volta a ser possível sem exposição.

Aposentados, NÃO apagar sem ordem do Renato: bancos `vfp05` e
`motos` dentro do projeto Neon `kaiross`; projeto `motos`
duplicado vazio (`hidden-night-06997432`).

## Frente 3 concluída 23/12/2026 (noite) — padrão, push, deploy, importador

Desenvolvimento todo de uma vez (Renato cancelou o "aos poucos").

### API motos03-api 0.2.0 (publicada e verificada ao vivo)

- `api/core.cjs` ganhou as rotas do padrão de chaves do
  framework-renato: `GET /api/configurar` (catálogo A–F, só
  configurada/não, valor nunca volta), `POST /api/configurar`
  (salva UMA chave por vez, segredo criptografado AES-256-GCM na
  tabela `configurar` do projeto Neon motos) e
  `POST /api/configurar/aplicar` (grava `DATABASE_URL`/`ADMIN_TOKEN`
  como secrets do Worker usando o token Cloudflare da letra D).
  Trava: token Admin do secret do servidor ou o já salvo na
  configurar; sem nenhum, modo inicial. Criptografia usa
  `CHAVE_INTERNA` do servidor ou o `ADMIN_TOKEN` do servidor; sem
  nenhum dos dois, salvar segredo dá erro claro (nunca grava em
  claro). Se o Aplicar trocar o `ADMIN_TOKEN`, os segredos são
  regravados com a chave nova.
- **Nomes padronizados na configurar real** (só nomes, valores não
  lidos nem mostrados): ` NEON_API_KEY` (espaço no nome) →
  `NEON_API_KEY`, `Backups` → `PASTA_BACKUP`,
  `URL_DO_BANCO_DE_DADOS` → `DATABASE_URL`. A–F todas configuradas.
  Valores antigos continuam como estavam (em claro) até serem
  salvos de novo pela tela, quando passam a ficar criptografados.
- Aplicar testado contra o banco real: o token Cloudflare guardado
  está **inválido** (Cloudflare respondeu "Authentication error") e
  a API devolveu o erro claro pedindo token novo na letra D.
- Deploy pelo conector Cloudflare (montarWorker, keep_bindings
  secret_text/plain_text, compatibility_date 2025-01-01).
  Verificado ao vivo: `/api/versao` → 0.2.0; `/api/health` → "sem
  DATABASE_URL", escrita desligada; `/api/configurar` → 503 com a
  instrução do secret inicial; e-motos.net.br → 200.
- Testes: `test/teste-api.cjs` (unitários + integração contra o
  banco motos real com connection string só em memória via API Neon;
  fluxo completo salvar/aplicar numa tabela temporária apagada no
  fim, Cloudflare mock nos casos válido/inválido). Todos passaram.

### Front: tela de chaves no Admin

- Nova rota `/admin/configuracoes` ("Chaves e Configurações" no menu
  Admin): padrão A–F, uma caixa e um Salvar por chave, "Onde pegar"
  com link, só configurada/não, erro fixo selecionável com botão
  Copiar, sucesso some em 6s, botão "Aplicar nas plataformas".
  Fala com `VITE_MOTOS_API_URL` (padrão: o Worker motos03-api);
  token Admin só no sessionStorage.
- Build passou nos dois modos (supabase, como está publicado, e
  `VITE_DATA_BACKEND=neon`). A flag Neon continua **desligada** no
  site publicado até os dados serem importados. Type-check tem 17
  erros pré-existentes em outras telas, nenhum na tela nova.

### Importador Supabase → Neon pronto e testado

- `scripts/importar-supabase-neon.cjs`: fonte por pasta exportada
  (`<tabela>.json`/`.csv`) ou API REST do Supabase
  (`SUPABASE_URL`/`SUPABASE_SERVICE_KEY` só por ambiente); destino
  `DATABASE_URL` do projeto motos. Preserva ids (upsert por id,
  rodar de novo não duplica), campo desconhecido cai em `dados`,
  ajusta sequências, confere contagens e o **produto 29** dos dois
  lados. Sem `--aplicar` é simulação (não grava nada).
- Testado com dados de exemplo (produto 29 incluído) em schema
  temporário no banco motos, apagado no fim:
  `test/teste-importador.cjs`, todos passaram. Tabelas reais não
  foram tocadas; dados continuam só no Supabase/Readdy.

### Único passo do Renato (destrava o resto)

A conta Supabase/Readdy não foi localizada e o Worker ainda não tem
o secret inicial — é um clique só, na tela, nunca no chat:

1. Cloudflare → Workers & Pages → `motos03-api` → Settings →
   Variables and Secrets → Add → Secret → nome `DATABASE_URL`,
   valor copiado do Neon → projeto **motos** → Connect (banco
   `neondb`). Com isso a tela Admin → Chaves e Configurações abre
   (token = o `ADMIN_TOKEN` da configurar, letra A).
2. Na tela, colar um token Cloudflare **novo** na letra D
   (My Profile → API Tokens → Create Token → Workers Scripts: Edit),
   Salvar D) e clicar **Aplicar nas plataformas** — grava
   `DATABASE_URL` e `ADMIN_TOKEN` como secrets sozinho.
3. Para os dados: localizar a conta Supabase/Readdy (ou exportar as
   tabelas em CSV/JSON pelo painel) e entregar a pasta/acesso; aí o
   importador roda em simulação, confere contagens e produto 29, e
   só depois `--aplicar` e a virada da flag Neon no front.
