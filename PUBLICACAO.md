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
- Atenção: a letra D (`CLOUDFLARE_API_TOKEN`) da configurar do motos
  não autenticava em 27/12/2026 (401); a publicação usou a da
  configurar do dinka02 (mesma conta). Regravar a D do motos na tela
  Admin → Configurações.
