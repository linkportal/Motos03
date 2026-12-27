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
