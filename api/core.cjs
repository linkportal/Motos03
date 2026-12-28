// Motos03 — núcleo compartilhado local (Node) e nuvem (Cloudflare Worker
// `motos03`, site+API no mesmo endereço, padrão nomeNN sem "-api";
// o site oficial continua https://e-motos.net.br no GitHub Pages).
// Sem dependências. Banco: Neon Postgres via endpoint SQL HTTP.
// Segredos só do ambiente: DATABASE_URL e ADMIN_TOKEN (secret do Worker /
// variável local). Nunca no código, nunca no chat, nunca na tela.
//
// Rotas:
//   GET  /api/versao | GET /api/health
//   GET|POST /api/dados/:tabela   (select/insert/update/delete)
//   POST /api/invoke/:funcao      (Edge Functions migradas; ver funcoesInvoke)
//   POST /api/midia               (upload Admin -> Neon; GET /api/midia/:id serve)
//   GET  /api/configurar          (catálogo A–F + só configurada/não)
//   POST /api/configurar          ({ nome, valor } salva UMA chave,
//                                  criptografada na tabela configurar)
//   POST /api/configurar/aplicar  (grava DATABASE_URL/ADMIN_TOKEN como
//                                  secrets do Worker via API Cloudflare)
//   GET  /api/modo                (desenvolvimento ou produção)
//   POST /api/acesso-direto       (passe sem senha, só desenvolvimento)
//   POST /api/modo                (interruptor, só token Admin real)
//   POST /api/auth/cadastro|login|sair|trocar-senha
//   GET  /api/auth/eu | GET /api/auth/estado
//   POST /api/auth/recadastrar-admin (acesso direto em desenvolvimento
//        ou token Admin letra A em produção; sem senha padrão)
//
// Login (0.7.0, 28/12/2026): usuários e sessões no Neon `motos`
// (usuarios_login/sessoes_login), senha só como hash PBKDF2-SHA256
// com sal, token de sessão só como hash SHA-256 no banco. O Supabase
// saiu de vez: nenhum login, dado ou arquivo fala com ele.
//
// Acesso direto de desenvolvimento: o passe (header
// X-Acesso-Desenvolvimento, emitido por /api/acesso-direto) vale como
// Admin nas chamadas do Admin — leitura/escrita em /api/dados, canais,
// manage-products e backup — enquanto a produção estiver desligada.
// Salvar chave, aplicar nas plataformas e o interruptor de produção
// continuam exigindo o token Admin de verdade (letra A).
'use strict';

const VERSAO = '0.7.0';
const criarCanaisModulo = typeof criarCanais !== 'undefined' ? criarCanais : require('./canais.cjs').criarCanais;
const WORKER_NOME = 'motos03';

// Tabelas do banco `motos` (db/schema-neon.sql). Fora da lista = 404.
const TABELAS = new Set(('carts channel_sites competitor_price_history competitor_products competitors contacts cost_closings cost_revaluations crm_deals crm_interactions crm_pipeline_stages crm_tasks finance_accounts finance_transactions import_trackings marketing_posts order_headers order_items payable_installments payables payment_conditions product_categories product_channel_links product_cost_movements product_items product_skus product_suppliers product_variants product_custom_fields product_custom_values purchase_order_items purchase_orders receivable_installments receivables referrals settings stock_valuation_layers supplier_listings suppliers tax_profiles sync_history sales_channels users b2b_price_items promotions blog_posts videos coupons cart_recovery fulfillment_processed import_orders import_order_items channel_site_code_versions admin_users').split(' '));

// Leitura pública: só catálogo/vitrine. Todo o resto (users, financeiro,
// pedidos, CRM, canais com credenciais, contatos...) exige token Admin.
const PUBLICAS = new Set(['product_items', 'product_categories', 'product_skus',
  'product_variants', 'product_custom_fields', 'product_custom_values',
  'settings', 'marketing_posts', 'payment_conditions', 'blog_posts',
  'videos', 'promotions', 'coupons']);

// Nunca expostas, nem com token, pela API genérica de dados.
// (A tabela configurar só é acessada pelas rotas /api/configurar, que
// nunca devolvem valores — só "configurada / não configurada".)
const BLOQUEADAS = new Set(['configurar', 'configuracoes',
  'usuarios_login', 'sessoes_login']);

const IDENT = /^[a-z_][a-z0-9_]*$/;
const cacheColunas = new Map();

function json(status, corpo) {
  // 204/304 não podem ter corpo: o preflight CORS (OPTIONS) quebrava com 500
  // no navegador, embora curl funcionasse.
  return new Response(status === 204 || status === 304 ? null : JSON.stringify(corpo), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Admin-Token, X-Acesso-Desenvolvimento, X-User-Token',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    },
  });
}
const erro = (status, msg) => Object.assign(new Error(msg), { status });

async function sql(env, query, params) {
  if (!env.DATABASE_URL) throw erro(503, 'DATABASE_URL não configurada no servidor');
  const u = new URL(env.DATABASE_URL);
  const r = await fetch('https://' + u.host + '/sql', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Neon-Connection-String': env.DATABASE_URL },
    body: JSON.stringify({ query, params: params || [] }),
  });
  const texto = await r.text();
  let dados;
  try { dados = JSON.parse(texto); } catch { dados = null; }
  if (!r.ok) {
    const msg = (dados && (dados.message || dados.error)) || ('Neon HTTP ' + r.status);
    throw erro(502, msg);
  }
  return (dados && dados.rows) || [];
}

// Colunas + tipos (cache por isolate). O tipo importa: o front antigo
// (Supabase) gravava customer_id como UUID de texto e product_id como ''
// em colunas que no Neon são bigint — valor incompatível com o tipo da
// coluna vai para `dados` JSONB em vez de quebrar o insert, e volta
// achatado na leitura (achatarDados), igual ao formato do Supabase.
const cacheTipos = new Map();
async function colunas(env, tabela) {
  if (cacheColunas.has(tabela)) return cacheColunas.get(tabela);
  const rows = await sql(env,
    'select column_name, data_type from information_schema.columns ' +
    'where table_schema = $1 and table_name = $2',
    ['public', tabela]);
  const cols = new Set(rows.map((r) => r.column_name));
  const tipos = {};
  for (const r of rows) tipos[r.column_name] = r.data_type;
  if (cols.size) { cacheColunas.set(tabela, cols); cacheTipos.set(tabela, tipos); }
  return cols;
}
async function tiposColunas(env, tabela) {
  await colunas(env, tabela);
  return cacheTipos.get(tabela) || {};
}

// Tabelas que as telas antigas usam e o schema importado não tinha
// (b2b_price_items, admin_users) ou tinha sem estar na lista da API.
// Criação idempotente, uma vez por isolate, antes de dados/invoke.
let tabelasMigracaoProntas = false;
async function garantirTabelasMigracao(env) {
  if (tabelasMigracaoProntas || !env || !env.DATABASE_URL) return;
  const ddl = [
    "create table if not exists b2b_price_items (id bigint generated by default as identity primary key, customer_id bigint, product_id bigint, product_name text, sku text, discount_percentage numeric, unit_price numeric, min_quantity numeric, min_value numeric, active boolean default true, notes text, store_code text, dados jsonb not null default '{}', created_at timestamptz not null default now(), updated_at timestamptz not null default now())",
    "create table if not exists promotions (id bigint generated by default as identity primary key, name text, description text, discount_type text, discount_value numeric, applies_to text, category_id bigint, product_ids jsonb, min_subtotal numeric, valid_from timestamptz, valid_until timestamptz, active boolean default true, store_code text, dados jsonb not null default '{}', created_at timestamptz not null default now(), updated_at timestamptz not null default now())",
    "create table if not exists blog_posts (id bigint generated by default as identity primary key, title text, slug text, content text, excerpt text, cover_image text, author text, category text, tags jsonb, status text, published_at timestamptz, store_code text, dados jsonb not null default '{}', created_at timestamptz not null default now(), updated_at timestamptz not null default now())",
    "create table if not exists videos (id bigint generated by default as identity primary key, title text, description text, video_url text, thumbnail text, duration text, sort_order int default 0, status text, store_code text, dados jsonb not null default '{}', created_at timestamptz not null default now(), updated_at timestamptz not null default now())",
    "create table if not exists coupons (id bigint generated by default as identity primary key, code text, store_code text, dados jsonb not null default '{}', created_at timestamptz not null default now(), updated_at timestamptz not null default now())",
    "create table if not exists cart_recovery (id bigint generated by default as identity primary key, cart_id bigint, store_code text, dados jsonb not null default '{}', created_at timestamptz not null default now(), updated_at timestamptz not null default now())",
    "create table if not exists fulfillment_processed (id bigint generated by default as identity primary key, store_code text, dados jsonb not null default '{}', created_at timestamptz not null default now(), updated_at timestamptz not null default now())",
    "create table if not exists import_orders (id bigint generated by default as identity primary key, store_code text, dados jsonb not null default '{}', created_at timestamptz not null default now(), updated_at timestamptz not null default now())",
    "create table if not exists import_order_items (id bigint generated by default as identity primary key, import_order_id bigint, store_code text, dados jsonb not null default '{}', created_at timestamptz not null default now(), updated_at timestamptz not null default now())",
    "create table if not exists channel_site_code_versions (id bigint generated by default as identity primary key, channel_site_id bigint, site_id bigint, code text, note text, created_by text, store_code text, dados jsonb not null default '{}', created_at timestamptz not null default now(), updated_at timestamptz not null default now())",
    "create table if not exists admin_users (id bigint generated by default as identity primary key, email text, name text, role text, user_id text, store_code text, dados jsonb not null default '{}', created_at timestamptz not null default now(), updated_at timestamptz not null default now())",
    // Mídia enviada pelo Admin (antes Supabase Storage): arquivo em base64
    // no Neon, servido por GET /api/midia/:id. Fora do backup de dados.
    "create table if not exists midia_arquivos (id bigint generated by default as identity primary key, nome text, tipo text, conteudo text, created_at timestamptz not null default now())",
    // Colunas que as telas de canais usam em channel_sites.
    'alter table channel_sites add column if not exists site_url text',
    'alter table channel_sites add column if not exists site_id text',
    'alter table channel_sites add column if not exists api_key_encrypted text',
    'alter table channel_sites add column if not exists api_key_last4 text',
    'alter table channel_sites add column if not exists affected_tables jsonb',
    'alter table channel_sites add column if not exists code_snippet text',
    'alter table channel_sites add column if not exists enabled boolean default true',
    'alter table channel_sites add column if not exists last_synced_at timestamptz',
  ];
  for (const q of ddl) await sql(env, q, []);
  cacheColunas.delete('channel_sites'); cacheTipos.delete('channel_sites');
  tabelasMigracaoProntas = true;
}

function ehAdmin(req, env) {
  if (!env.ADMIN_TOKEN) return false;
  const cab = req.headers.get('x-admin-token') ||
    (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  return cab !== '' && cab === env.ADMIN_TOKEN;
}

function exigirAdmin(req, env) {
  if (!env.ADMIN_TOKEN) throw erro(503, 'ADMIN_TOKEN não configurado no servidor; escrita desligada');
  if (!ehAdmin(req, env)) throw erro(401, 'Token Admin ausente ou inválido');
}

// ---- login no Neon (0.7.0): usuários/sessões próprios, sem Supabase ----
// usuarios_login: id texto (UUID; no recadastro do admin adota o
// user_id que o contato admin já tinha, preservando pedidos/carrinho),
// e-mail único, senha só como hash PBKDF2-SHA256 com sal aleatório
// (100 mil iterações, igual Dinka01/Dinka02), perfil admin|cliente.
// sessoes_login: token aleatório de 32 bytes entregue uma vez ao
// navegador; no banco fica só o hash SHA-256 dele, com validade.
// Nenhuma resposta devolve senha, hash ou token de outra sessão.
const SESSAO_LOGIN_MS = 30 * 24 * 60 * 60 * 1000;
let tabelasLoginProntas = false;
async function garantirTabelasLogin(env) {
  if (tabelasLoginProntas || !env || !env.DATABASE_URL) return;
  const ddl = [
    "create table if not exists usuarios_login (id text primary key, nome text not null default '', email text not null unique, senha_hash text not null, perfil text not null default 'cliente' check (perfil in ('admin','cliente')), ativo boolean not null default true, tentativas int not null default 0, bloqueado_ate bigint not null default 0, criado_em timestamptz not null default now(), atualizado_em timestamptz not null default now())",
    "create table if not exists sessoes_login (token_hash text primary key, usuario_id text not null references usuarios_login(id) on delete cascade, expira_em bigint not null, criado_em timestamptz not null default now())",
    'create index if not exists idx_sessoes_login_usuario on sessoes_login (usuario_id)',
  ];
  for (const q of ddl) await sql(env, q, []);
  tabelasLoginProntas = true;
}
const b64Padrao = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const deB64Padrao = (s) => Uint8Array.from(atob(String(s)), (c) => c.charCodeAt(0));
async function derivarSenha(senha, sal, iteracoes) {
  const chave = await crypto.subtle.importKey('raw',
    new TextEncoder().encode(String(senha)), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: sal, iterations: iteracoes, hash: 'SHA-256' }, chave, 256);
  return new Uint8Array(bits);
}
async function novaSenhaHash(senha) {
  const sal = crypto.getRandomValues(new Uint8Array(16));
  const hash = await derivarSenha(senha, sal, 100000);
  return 'pbkdf2$100000$' + b64Padrao(sal) + '$' + b64Padrao(hash);
}
async function conferirSenhaHash(guardado, senha) {
  if (!guardado || !String(guardado).startsWith('pbkdf2$')) return false;
  const partes = String(guardado).split('$');
  if (partes.length !== 4) return false;
  try {
    const calc = await derivarSenha(senha, deB64Padrao(partes[2]),
      parseInt(partes[1], 10) || 100000);
    const esperado = deB64Padrao(partes[3]);
    if (calc.length !== esperado.length) return false;
    let dif = 0;
    for (let i = 0; i < calc.length; i++) dif |= calc[i] ^ esperado[i];
    return dif === 0;
  } catch { return false; }
}
async function sha256HexLogin(texto) {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(texto));
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
function tokenSessaoDaRequisicao(req) {
  const cab = (req.headers.get('x-user-token') || '').trim();
  if (cab) return cab;
  const auth = (req.headers.get('authorization') || '').trim();
  // Authorization Bearer também é usado pelo token Admin; aqui só vale
  // se o valor tiver cara de token de sessão (64 hex), para não
  // confundir os dois.
  const m = auth.match(/^Bearer\s+([0-9a-f]{64})$/i);
  return m ? m[1] : '';
}
function usuarioPublico(u) {
  return { id: String(u.id), email: u.email, nome: u.nome || '',
    perfil: u.perfil === 'admin' ? 'admin' : 'cliente',
    role: u.perfil === 'admin' ? 'admin' : 'user',
    user_metadata: { name: u.nome || '' } };
}
async function criarSessaoLogin(env, usuario) {
  const token = [...crypto.getRandomValues(new Uint8Array(32))]
    .map((b) => b.toString(16).padStart(2, '0')).join('');
  const expiraEm = Date.now() + SESSAO_LOGIN_MS;
  await sql(env,
    'insert into sessoes_login (token_hash, usuario_id, expira_em) values ($1,$2,$3)',
    [await sha256HexLogin(token), String(usuario.id), expiraEm]);
  // Limpeza oportunista das sessões vencidas deste usuário.
  await sql(env, 'delete from sessoes_login where usuario_id = $1 and expira_em <= $2',
    [String(usuario.id), Date.now()]).catch(() => []);
  return { token, expiraEm };
}
async function usuarioDaSessao(req, env) {
  const token = tokenSessaoDaRequisicao(req);
  if (!token || !env || !env.DATABASE_URL) return null;
  try {
    await garantirTabelasLogin(env);
    const rows = await sql(env,
      'select u.id, u.nome, u.email, u.perfil, u.ativo ' +
      'from sessoes_login s join usuarios_login u on u.id = s.usuario_id ' +
      'where s.token_hash = $1 and s.expira_em > $2',
      [await sha256HexLogin(token), Date.now()]);
    const u = rows[0];
    return u && u.ativo !== false ? usuarioPublico(u) : null;
  } catch { return null; }
}
async function ehAdminSessao(req, env) {
  const user = await usuarioDaSessao(req, env);
  if (!user) return false;
  if (user.perfil === 'admin') return true;
  const rows = await sql(env, 'select role from contacts where user_id = $1 limit 1',
    [String(user.id)]).catch(() => []);
  return Boolean(rows.length && rows[0].role === 'admin');
}
function validarCadastroLogin(corpo, exigirNome) {
  const nome = String((corpo && (corpo.nome || corpo.name)) || '').trim().slice(0, 120);
  const email = String((corpo && corpo.email) || '').trim().toLowerCase().slice(0, 160);
  const senha = String((corpo && (corpo.senha || corpo.password)) || '');
  if (exigirNome && !nome) throw erro(400, 'Informe o nome.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    throw erro(400, 'Informe um e-mail válido.');
  if (senha.length < 8)
    throw erro(400, 'A senha precisa ter pelo menos 8 caracteres.');
  if (senha.length > 200) throw erro(400, 'Senha longa demais.');
  return { nome, email, senha };
}
// Garante o contato/perfil ligado ao login (contacts.user_id), sem
// apagar nem duplicar o contato admin que já existia.
async function ligarContatoLogin(env, usuario, nome) {
  try {
    const existentes = await sql(env,
      'select id from contacts where user_id = $1 limit 1', [String(usuario.id)]);
    if (existentes.length) {
      await sql(env,
        'update contacts set email = $2, name = case when coalesce(name,\'\') = \'\' then $3 else name end, ' +
        'role = $4, updated_at = now() where id = $1',
        [existentes[0].id, usuario.email, nome || usuario.nome || '',
         usuario.perfil === 'admin' ? 'admin' : 'user']);
      return;
    }
    await sql(env,
      'insert into contacts (name, email, role, user_id, plataforma, canal, store_code) ' +
      "values ($1,$2,$3,$4,'Loja','Site','moto')",
      [nome || usuario.nome || '', usuario.email,
       usuario.perfil === 'admin' ? 'admin' : 'user', String(usuario.id)]);
  } catch { /* perfil é apoio; o login em si já está gravado */ }
}
async function tratarAuth(req, env, caminho) {
  if (!caminho.startsWith('/api/auth/')) return null;
  try {
    if (!env.DATABASE_URL)
      throw erro(503, 'DATABASE_URL não configurada no servidor; login desligado.');
    await garantirTabelasLogin(env);
    const acao = caminho.slice('/api/auth/'.length);

    if (acao === 'estado' && req.method === 'GET') {
      const rows = await sql(env,
        "select count(*)::int as n from usuarios_login where perfil = 'admin' and ativo", []);
      const modo = await estadoModo(env);
      return json(200, { ok: true, temAdmin: Number(rows[0].n) > 0,
        producao: modo.producao, acessoDireto: modo.acessoDireto });
    }
    if (acao === 'eu' && req.method === 'GET') {
      const user = await usuarioDaSessao(req, env);
      if (!user) throw erro(401, 'Sessão expirada. Faça login novamente.');
      return json(200, { ok: true, user, isAdmin: user.perfil === 'admin' });
    }
    if (req.method !== 'POST') return json(405, { erro: 'Método não permitido em ' + caminho });
    const corpo = await req.json().catch(() => ({}));

    if (acao === 'cadastro') {
      const { nome, email, senha } = validarCadastroLogin(corpo, true);
      const ja = await sql(env, 'select id from usuarios_login where email = $1', [email]);
      if (ja.length) throw erro(409, 'Este e-mail já está cadastrado. Faça login.');
      // E-mail do contato admin antigo não pode ser tomado por cadastro
      // comum: o admin se recadastra pelo caminho autorizado abaixo.
      const contatoAdmin = await sql(env,
        "select id from contacts where lower(coalesce(email,'')) = $1 and role = 'admin' limit 1",
        [email]).catch(() => []);
      if (contatoAdmin.length)
        throw erro(409, 'Este e-mail é do administrador. Use "Recadastrar o administrador" ' +
          'na tela de login (acesso direto em desenvolvimento, token Admin em produção).');
      const id = crypto.randomUUID();
      const rows = await sql(env,
        'insert into usuarios_login (id, nome, email, senha_hash, perfil) ' +
        "values ($1,$2,$3,$4,'cliente') returning id, nome, email, perfil",
        [id, nome, email, await novaSenhaHash(senha)]);
      const usuario = usuarioPublico(rows[0]);
      await ligarContatoLogin(env, usuario, nome);
      const sessao = await criarSessaoLogin(env, usuario);
      return json(200, { ok: true, user: usuario, isAdmin: false,
        token: sessao.token, expiraEm: sessao.expiraEm });
    }

    if (acao === 'login') {
      const email = String(corpo.email || '').trim().toLowerCase().slice(0, 160);
      const senha = String(corpo.senha || corpo.password || '');
      if (!email || !senha) throw erro(400, 'Informe e-mail e senha.');
      const rows = await sql(env,
        'select id, nome, email, senha_hash, perfil, ativo, tentativas, bloqueado_ate ' +
        'from usuarios_login where email = $1', [email]);
      const u = rows[0];
      const generico = 'E-mail ou senha incorretos.';
      if (!u || u.ativo === false) {
        // Gasta o mesmo tempo de um hash para não revelar se o e-mail existe.
        await derivarSenha(senha, new Uint8Array(16), 100000).catch(() => null);
        throw erro(401, generico);
      }
      if (Number(u.bloqueado_ate || 0) > Date.now())
        throw erro(429, 'Muitas tentativas. Aguarde alguns minutos e tente de novo.');
      if (!await conferirSenhaHash(u.senha_hash, senha)) {
        const tentativas = Number(u.tentativas || 0) + 1;
        await sql(env,
          'update usuarios_login set tentativas = $2, bloqueado_ate = $3, atualizado_em = now() where id = $1',
          [u.id, tentativas >= 8 ? 0 : tentativas,
           tentativas >= 8 ? Date.now() + 15 * 60 * 1000 : 0]).catch(() => []);
        throw erro(401, generico);
      }
      await sql(env,
        'update usuarios_login set tentativas = 0, bloqueado_ate = 0, atualizado_em = now() where id = $1',
        [u.id]).catch(() => []);
      const usuario = usuarioPublico(u);
      const sessao = await criarSessaoLogin(env, usuario);
      return json(200, { ok: true, user: usuario,
        isAdmin: usuario.perfil === 'admin',
        token: sessao.token, expiraEm: sessao.expiraEm });
    }

    if (acao === 'sair') {
      const token = tokenSessaoDaRequisicao(req);
      if (token)
        await sql(env, 'delete from sessoes_login where token_hash = $1',
          [await sha256HexLogin(token)]).catch(() => []);
      return json(200, { ok: true });
    }

    if (acao === 'trocar-senha') {
      const user = await usuarioDaSessao(req, env);
      if (!user) throw erro(401, 'Sessão expirada. Faça login novamente.');
      const atual = String(corpo.senhaAtual || corpo.senha_atual || '');
      const nova = String(corpo.novaSenha || corpo.nova_senha || '');
      if (nova.length < 8) throw erro(400, 'A nova senha precisa ter pelo menos 8 caracteres.');
      const rows = await sql(env, 'select senha_hash from usuarios_login where id = $1', [user.id]);
      if (!rows.length || !await conferirSenhaHash(rows[0].senha_hash, atual))
        throw erro(401, 'Senha atual incorreta.');
      await sql(env,
        'update usuarios_login set senha_hash = $2, atualizado_em = now() where id = $1',
        [user.id, await novaSenhaHash(nova)]);
      // Trocar a senha encerra as outras sessões; a atual continua.
      const token = tokenSessaoDaRequisicao(req);
      await sql(env,
        'delete from sessoes_login where usuario_id = $1 and token_hash <> $2',
        [user.id, await sha256HexLogin(token)]).catch(() => []);
      return json(200, { ok: true, mensagem: 'Senha trocada. Outras sessões foram encerradas.' });
    }

    if (acao === 'recadastrar-admin') {
      // Sem senha padrão e sem cadastro aberto de admin: só quem já
      // tem autoridade recadastra — passe de desenvolvimento (só
      // enquanto produção desligada), token Admin de verdade (letra A)
      // ou sessão de um admin já existente. Em produção, portanto,
      // exige login de admin ou token A.
      const autorizado = (await ehAdminRealConfigurar(req, env)) ||
        (await ehAcessoDireto(req, env)) || (await ehAdminSessao(req, env));
      if (!autorizado)
        throw erro(401, 'Recadastrar o administrador exige autoridade: em desenvolvimento, ' +
          'entre primeiro pelo botão "Acesso direto (desenvolvimento)"; em produção, ' +
          'faça login como administrador ou cole o token Admin (letra A).');
      const { nome, email, senha } = validarCadastroLogin(corpo, true);
      const hash = await novaSenhaHash(senha);
      const existente = await sql(env,
        'select id, perfil from usuarios_login where email = $1', [email]);
      let usuario;
      if (existente.length) {
        // Redefine a senha e promove a admin (recuperação do admin).
        const rows = await sql(env,
          "update usuarios_login set nome = $2, senha_hash = $3, perfil = 'admin', " +
          'ativo = true, tentativas = 0, bloqueado_ate = 0, atualizado_em = now() ' +
          'where id = $1 returning id, nome, email, perfil',
          [existente[0].id, nome, hash]);
        usuario = usuarioPublico(rows[0]);
      } else {
        // Migração: adota o user_id do contato admin antigo (pedidos,
        // carrinho e perfil continuam ligados), se ele existir e
        // ainda não tiver login.
        let id = crypto.randomUUID();
        const contatoAdmin = await sql(env,
          "select user_id from contacts where role = 'admin' and coalesce(user_id,'') <> '' " +
          'order by id limit 1', []).catch(() => []);
        if (contatoAdmin.length) {
          const ocupado = await sql(env, 'select id from usuarios_login where id = $1',
            [String(contatoAdmin[0].user_id)]);
          if (!ocupado.length) id = String(contatoAdmin[0].user_id);
        }
        const rows = await sql(env,
          'insert into usuarios_login (id, nome, email, senha_hash, perfil) ' +
          "values ($1,$2,$3,$4,'admin') returning id, nome, email, perfil",
          [id, nome, email, hash]);
        usuario = usuarioPublico(rows[0]);
      }
      // Sessões antigas desse admin morrem; nasce uma nova já logada.
      await sql(env, 'delete from sessoes_login where usuario_id = $1', [usuario.id])
        .catch(() => []);
      await ligarContatoLogin(env, usuario, nome);
      const sessao = await criarSessaoLogin(env, usuario);
      return json(200, { ok: true, user: usuario, isAdmin: true,
        token: sessao.token, expiraEm: sessao.expiraEm,
        mensagem: 'Administrador recadastrado no Neon. Entre com este e-mail e a senha ' +
          'que você acabou de definir — não existe senha padrão.' });
    }

    return json(404, { erro: 'Rota de login não encontrada: ' + caminho });
  } catch (e) {
    return json(e.status || 500, { erro: e.message || 'Erro interno' });
  }
}

// Admin de verdade OU passe de desenvolvimento válido (produção
// desligada) OU login com papel admin em contacts. ehAcessoDireto é
// declarado mais abaixo neste arquivo (function declaration).
async function ehAdminOuDesenvolvimento(req, env) {
  if (ehAdmin(req, env)) return true;
  if (await ehAcessoDireto(req, env)) return true;
  return ehAdminSessao(req, env);
}

async function exigirAdminOuDesenvolvimento(req, env) {
  if (await ehAdminOuDesenvolvimento(req, env)) return;
  if (!env.ADMIN_TOKEN) throw erro(503, 'ADMIN_TOKEN não configurado no servidor; escrita desligada');
  throw erro(401, 'Token Admin ausente ou inválido. Em desenvolvimento, entre pelo botão ' +
    '"Acesso direto (desenvolvimento)" na tela de login; em produção, faça login como administrador.');
}

function validarTabela(tabela) {
  if (BLOQUEADAS.has(tabela)) throw erro(403, 'Tabela bloqueada');
  if (!TABELAS.has(tabela)) throw erro(404, 'Tabela não encontrada: ' + tabela);
}

// Expressão SQL de um campo: coluna real ou campo dinâmico em `dados`.
// Nome sempre validado por IDENT (nunca texto livre do cliente).
function exprCampo(cols, col) {
  if (!IDENT.test(col)) throw erro(400, 'Coluna inválida: ' + col);
  return cols.has(col) ? col : "dados->>'" + col + "'";
}

// Achata `dados` na linha (formato que as telas do Supabase esperam),
// sem apagar nulos e sem sobrescrever coluna real com valor.
function achatarDados(linha) {
  if (!linha || typeof linha !== 'object') return linha;
  const extras = linha.dados && typeof linha.dados === 'object' ? linha.dados : {};
  const saida = { ...extras, ...linha };
  return saida;
}

const OPS_FILTRO = { eq: '=', neq: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=', ilike: 'ilike', like: 'like' };

async function consultar(env, tabela, op) {
  await garantirTabelasMigracao(env);
  const cols = await colunas(env, tabela);
  if (!cols.size) throw erro(502, 'Tabela sem colunas no banco: ' + tabela);
  // Seleção: '*' ou lista; campo dinâmico vira dados->'campo' as campo;
  // embutido do PostgREST "supplier:suppliers(id, name)" vira join com
  // json_build_object (FK supplier_id), como a tela de prospecção usa.
  let selecao = '*';
  let join = '';
  if (op.columns && op.columns !== '*') {
    const partes = [];
    const bruto = String(op.columns);
    const embutido = bruto.match(/([a-z_][a-z0-9_]*):([a-z_][a-z0-9_]*)\(([^)]*)\)/);
    let resto = bruto;
    if (embutido) {
      const [, alias, tabJoin, colsJoin] = embutido;
      validarTabela(tabJoin);
      const colsAlvo = await colunas(env, tabJoin);
      const fk = alias + '_id';
      if (!cols.has(fk)) throw erro(400, 'Coluna inválida: ' + fk);
      const listaJoin = colsJoin.split(',').map((c) => c.trim()).filter(Boolean);
      listaJoin.forEach((c) => { if (!IDENT.test(c)) throw erro(400, 'Coluna inválida: ' + c); });
      const pares = listaJoin.map((c) => "'" + c + "', " +
        (colsAlvo.has(c) ? 'j.' + c : "j.dados->'" + c + "'")).join(', ');
      partes.push('case when j.id is null then null else json_build_object(' + pares + ') end as ' + alias);
      join = ' left join ' + tabJoin + ' j on j.id = ' + tabela + '.' + fk;
      resto = bruto.replace(embutido[0], '');
    }
    for (const c of resto.split(',').map((x) => x.trim()).filter(Boolean)) {
      if (c === '*') { partes.push(tabela + '.*'); continue; }
      const aliasMatch = c.match(/^([a-z_][a-z0-9_]*):([a-z_][a-z0-9_]*)$/);
      const nome = aliasMatch ? aliasMatch[2] : c;
      if (!IDENT.test(nome)) throw erro(400, 'Coluna inválida: ' + c);
      const expr = cols.has(nome) ? tabela + '.' + nome : tabela + ".dados->'" + nome + "'";
      partes.push(expr + ' as ' + (aliasMatch ? aliasMatch[1] : nome));
    }
    if (partes.length) selecao = partes.join(', ');
  }
  const onde = [];
  const params = [];
  const add = (trecho, valor) => { params.push(valor); onde.push(trecho.replace('?', '$' + params.length)); };
  const filtros = [];
  for (const [col, val] of Object.entries(op.eq || {})) filtros.push({ col, op: 'eq', val });
  if (op.ilike) filtros.push({ col: op.ilike.column, op: 'ilike', val: op.ilike.value });
  if (op.in && Array.isArray(op.in.values)) filtros.push({ col: op.in.column, op: 'in', val: op.in.values });
  for (const f of Array.isArray(op.filtros) ? op.filtros : []) filtros.push(f);
  for (const f of filtros) {
    const expr = exprCampo(cols, String(f.col || ''));
    const qualificada = cols.has(f.col) ? tabela + '.' + f.col : expr;
    if (f.op === 'in') {
      const valores = Array.isArray(f.val) ? f.val : [];
      if (!valores.length) { onde.push('false'); continue; }
      const marcas = valores.map((v) => { params.push(String(v)); return '$' + params.length; });
      // Comparação em texto: id bigint e campo em dados casam igual.
      onde.push(qualificada + '::text in (' + marcas.join(', ') + ')');
    } else if (f.op === 'is') {
      onde.push(qualificada + (f.val === null ? ' is null' : ' is not null'));
    } else if (OPS_FILTRO[f.op]) {
      if (f.val === null && f.op === 'eq') onde.push(qualificada + ' is null');
      else if (f.val === null && f.op === 'neq') onde.push(qualificada + ' is not null');
      else add(qualificada + '::text ' + OPS_FILTRO[f.op] + ' ?', String(f.val));
    } else {
      throw erro(400, 'Filtro inválido: ' + f.op);
    }
  }
  // settings público nunca vaza chave com cara de segredo.
  if (tabela === 'settings' && !op.admin) {
    onde.push("key !~* '(secret|token|senha|password|api[_-]?key|chave|whatsapp_|credentials|_fields$)'");
  }
  // channel_sites: credencial nunca sai pela API genérica de dados.
  let selecaoFinal = selecao;
  if (tabela === 'channel_sites' && selecao === '*') {
    selecaoFinal = [...cols].filter((c) => c !== 'api_key_encrypted').join(', ');
  }
  let query = 'select ' + selecaoFinal + ' from ' + tabela + join;
  if (onde.length) query += ' where ' + onde.join(' and ');
  const ordens = [];
  if (op.order) ordens.push({ col: op.order, ascending: op.ascending !== false });
  for (const o of Array.isArray(op.ordens) ? op.ordens : []) ordens.push(o);
  if (ordens.length) {
    query += ' order by ' + ordens.map((o) => {
      const expr = exprCampo(cols, String(o.col || ''));
      const q = cols.has(o.col) ? tabela + '.' + o.col : expr;
      return q + (o.ascending === false ? ' desc' : ' asc');
    }).join(', ');
  }
  const limite = Math.min(Math.max(parseInt(op.limit, 10) || 1000, 1), 5000);
  const offset = Math.max(parseInt(op.offset, 10) || 0, 0);
  if (op.count) {
    const total = await sql(env,
      'select count(*)::int as n from ' + tabela + join +
      (onde.length ? ' where ' + onde.join(' and ') : ''), params);
    if (op.head) return { rows: [], count: total[0] ? total[0].n : 0 };
    const rows = await sql(env, query + ' limit ' + limite + ' offset ' + offset, params);
    return { rows: rows.map(achatarDados), count: total[0] ? total[0].n : 0 };
  }
  const rows = await sql(env, query + ' limit ' + limite + ' offset ' + offset, params);
  return rows.map(achatarDados);
}

// Separa campos conhecidos (colunas, com tipo compatível) dos dinâmicos
// (vão para `dados` JSONB). Objeto/array em coluna jsonb vai como texto
// JSON; texto em coluna jsonb é guardado como string JSON (volta igual).
function separar(cols, dados, tipos) {
  const conhecidos = {};
  const extras = {};
  const numerico = /^(bigint|integer|smallint|numeric|double precision|real)$/;
  for (const [k, v] of Object.entries(dados || {})) {
    if (k === 'dados' && v && typeof v === 'object') { Object.assign(extras, v); continue; }
    if (!cols.has(k)) { extras[k] = v; continue; }
    const tipo = (tipos || {})[k] || '';
    if (v !== null && v !== undefined && numerico.test(tipo) &&
        (typeof v === 'string' && v.trim() !== '' && Number.isNaN(Number(v)) ||
         typeof v === 'object' || typeof v === 'boolean')) {
      extras[k] = v; continue;
    }
    if (tipo === 'boolean' && typeof v === 'string' && !/^(true|false)$/i.test(v)) {
      extras[k] = v; continue;
    }
    if ((tipo === 'jsonb' || tipo === 'json') && v !== null && v !== undefined) {
      conhecidos[k] = JSON.stringify(v);
    } else if (v !== null && typeof v === 'object') {
      extras[k] = v;
    } else {
      conhecidos[k] = v === '' && numerico.test(tipo) ? null : v;
    }
  }
  if (Object.keys(extras).length && cols.has('dados')) conhecidos.dados = JSON.stringify(extras);
  return conhecidos;
}

async function inserir(env, tabela, dados) {
  await garantirTabelasMigracao(env);
  const cols = await colunas(env, tabela);
  const tipos = await tiposColunas(env, tabela);
  const linhas = Array.isArray(dados) ? dados : [dados];
  const saida = [];
  for (const linha of linhas) {
    const campos = separar(cols, linha, tipos);
    const nomes = Object.keys(campos);
    if (!nomes.length) throw erro(400, 'Nada para inserir');
    const marcas = nomes.map((_, i) => '$' + (i + 1));
    const rows = await sql(env,
      'insert into ' + tabela + ' (' + nomes.join(', ') + ') values (' + marcas.join(', ') + ') returning *',
      nomes.map((n) => campos[n]));
    saida.push(achatarDados(rows[0]));
  }
  // Importação preservando id: a sequência precisa passar do maior id,
  // senão o próximo cadastro sem id colide com o importado.
  if (cols.has('id') && linhas.some((l) => l && Number.isFinite(Number(l.id)))) {
    await sql(env,
      "select setval(pg_get_serial_sequence($1, 'id'), " +
      'coalesce((select max(id) from ' + tabela + '), 1))', [tabela]).catch(() => []);
  }
  return saida;
}

async function atualizar(env, tabela, dados, match) {
  await garantirTabelasMigracao(env);
  const cols = await colunas(env, tabela);
  const tipos = await tiposColunas(env, tabela);
  const campos = separar(cols, dados, tipos);
  const nomes = Object.keys(campos);
  const chaves = Object.keys(match || {});
  if (!nomes.length) throw erro(400, 'Nada para atualizar');
  if (!chaves.length) throw erro(400, 'Atualização sem filtro é proibida');
  const params = [];
  const sets = nomes.map((n) => {
    params.push(campos[n]);
    // dados mescla com o que já existe (não apaga os outros campos).
    return n === 'dados'
      ? "dados = coalesce(dados, '{}'::jsonb) || $" + params.length + '::jsonb'
      : n + ' = $' + params.length;
  });
  if (cols.has('updated_at') && !nomes.includes('updated_at')) sets.push('updated_at = now()');
  const onde = chaves.map((c) => {
    const expr = exprCampo(cols, c);
    if (match[c] === null) return expr + ' is null';
    params.push(String(match[c]));
    return expr + '::text = $' + params.length;
  });
  const rows = await sql(env,
    'update ' + tabela + ' set ' + sets.join(', ') + ' where ' + onde.join(' and ') + ' returning *',
    params);
  return rows.map(achatarDados);
}

async function excluir(env, tabela, match) {
  await garantirTabelasMigracao(env);
  const cols = await colunas(env, tabela);
  const chaves = Object.keys(match || {});
  if (!chaves.length) throw erro(400, 'Exclusão sem filtro é proibida');
  const params = [];
  const onde = chaves.map((c) => {
    const expr = exprCampo(cols, c);
    if (match[c] === null) return expr + ' is null';
    params.push(String(match[c]));
    return expr + '::text = $' + params.length;
  });
  const rows = await sql(env,
    'delete from ' + tabela + ' where ' + onde.join(' and ') + ' returning *', params);
  return rows.map(achatarDados);
}

// Upsert das telas antigas (settings por key, carts por user_id):
// procura pela chave de conflito e atualiza, senão insere.
async function upsert(env, tabela, dados, conflito) {
  const chaves = String(conflito || 'id').split(',').map((c) => c.trim()).filter(Boolean);
  const linhas = Array.isArray(dados) ? dados : [dados];
  const saida = [];
  for (const linha of linhas) {
    const match = {};
    let temChave = true;
    for (const c of chaves) {
      if (linha[c] === undefined || linha[c] === null) { temChave = false; break; }
      match[c] = linha[c];
    }
    let existente = null;
    if (temChave) {
      const achados = await consultar(env, tabela, { eq: match, limit: 1, admin: true });
      existente = achados[0] || null;
    }
    if (existente) {
      const resto = { ...linha };
      for (const c of chaves) delete resto[c];
      delete resto.id;
      saida.push(...await atualizar(env, tabela, resto, match));
    } else {
      saida.push(...await inserir(env, tabela, linha));
    }
  }
  return saida;
}
// =====================================================================
// Cadastro de produtos/categorias (manage-products migrado do Supabase).
// A revisão nova do cadastro grava colunas que a tabela importada do
// backup não tinha: reference, pricing_mode, replenish_min_stock e
// auto_sync em product_items; field_type, options e required em
// product_custom_fields. Elas são criadas aqui (sem apagar dados) e
// preenchidas a partir do que já estava guardado em `dados`.
// =====================================================================
let colunasCadastroProntas = false;
async function garantirColunasCadastro(env) {
  if (colunasCadastroProntas) return;
  const ddl = [
    'alter table product_items add column if not exists reference text',
    'alter table product_items add column if not exists pricing_mode int default 0',
    'alter table product_items add column if not exists replenish_min_stock int',
    'alter table product_items add column if not exists auto_sync boolean default false',
    'alter table product_custom_fields add column if not exists field_type text',
    "alter table product_custom_fields add column if not exists options jsonb not null default '[]'",
    'alter table product_custom_fields add column if not exists required boolean default false',
    "update product_items set reference = dados->>'reference' where reference is null and dados ? 'reference'",
    "update product_items set pricing_mode = (dados->>'pricing_mode')::int where pricing_mode is null and dados ? 'pricing_mode' and dados->>'pricing_mode' ~ '^-?[0-9]+$'",
    "update product_items set replenish_min_stock = (dados->>'replenish_min_stock')::int where replenish_min_stock is null and dados ? 'replenish_min_stock' and dados->>'replenish_min_stock' ~ '^-?[0-9]+$'",
    "update product_items set auto_sync = (dados->>'auto_sync')::boolean where auto_sync is null and dados ? 'auto_sync'",
  ];
  for (const q of ddl) await sql(env, q, []);
  cacheColunas.delete('product_items');
  cacheColunas.delete('product_custom_fields');
  colunasCadastroProntas = true;
}

// Escrita do cadastro: token Admin OU passe de desenvolvimento OU sessão
// do login Neon com perfil admin (usuarios_login).
async function exigirCadastro(req, env) {
  if (await ehAdminOuDesenvolvimento(req, env)) return;
  const user = await usuarioDaSessao(req, env);
  if (!user) throw erro(401, 'Sessão expirada. Faça login novamente e tente de novo.');
  throw erro(403, 'Este login não tem permissão de administrador para cadastrar produtos.');
}

const numeroOuNulo = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isNaN(n) ? null : n;
};

async function manageProducts(req, env, body) {
  // Autentica ANTES de qualquer DDL no banco.
  await exigirCadastro(req, env);
  await garantirColunasCadastro(env);
  const action = String(body.action || '');
  const store_code = String(body.store_code || 'moto');
  const buildProduct = (p) => ({
    name: String((p && p.name) || '').trim(),
    reference: p && p.reference != null && String(p.reference).trim() !== '' ? String(p.reference).trim() : null,
    category_id: numeroOuNulo(p && p.category_id),
    status: String((p && p.status) || 'draft'),
    description: String((p && p.description) || ''),
    pricing_mode: numeroOuNulo(p && p.pricing_mode) ?? 0,
    currency: String((p && p.currency) || 'BRL'),
    price: numeroOuNulo(p && p.price) ?? 0,
    stock: numeroOuNulo(p && p.stock),
    operation_model: String((p && p.operation_model) || 'dropshipping'),
    replenish_min_stock: numeroOuNulo(p && p.replenish_min_stock),
    auto_sync: !!(p && p.auto_sync),
    tax_profile_id: numeroOuNulo(p && p.tax_profile_id),
    discount_enabled: !!(p && p.discount_enabled),
    discount_price: numeroOuNulo(p && p.discount_price),
    weight_kg: numeroOuNulo(p && p.weight_kg),
    length_cm: numeroOuNulo(p && p.length_cm),
    width_cm: numeroOuNulo(p && p.width_cm),
    height_cm: numeroOuNulo(p && p.height_cm),
    bom: JSON.stringify(Array.isArray(p && p.bom) ? p.bom : []),
    media: JSON.stringify(Array.isArray(p && p.media) ? p.media : []),
    store_code,
  });
  const salvarValores = async (productId, values) => {
    if (!Array.isArray(values) || !values.length) return;
    const rows = values.filter((v) => v && v.field_id)
      .map((v) => ({ product_id: productId, field_id: Number(v.field_id), value: String(v.value ?? ''), store_code }));
    if (!rows.length) return;
    await excluir(env, 'product_custom_values', { product_id: productId }).catch(() => []);
    await inserir(env, 'product_custom_values', rows);
  };
  const salvarVariantes = async (productId) => {
    await excluir(env, 'product_skus', { product_id: productId }).catch(() => []);
    await excluir(env, 'product_variants', { product_id: productId }).catch(() => []);
    const variants = (Array.isArray(body.variants) ? body.variants : [])
      .filter((v) => v && v.name)
      .map((v, idx) => ({ product_id: productId, name: String(v.name),
        options: JSON.stringify(Array.isArray(v.options) ? v.options : []), sort_order: idx, store_code }));
    if (variants.length) await inserir(env, 'product_variants', variants);
    const skus = (Array.isArray(body.skus) ? body.skus : [])
      .filter((s) => s && s.label)
      .map((s) => ({ product_id: productId, label: String(s.label),
        options: JSON.stringify(s.options ?? []), price: numeroOuNulo(s.price),
        stock: numeroOuNulo(s.stock), store_code }));
    if (skus.length) await inserir(env, 'product_skus', skus);
  };

  switch (action) {
    case 'create_product': {
      const produto = buildProduct(body.product);
      if (!produto.name) throw erro(400, 'Informe o nome do produto.');
      const rows = await inserir(env, 'product_items', produto);
      const id = Number(rows[0].id);
      await salvarValores(id, body.custom_values);
      await salvarVariantes(id);
      return { ok: true, id };
    }
    case 'update_product': {
      const id = numeroOuNulo(body.id);
      if (!id) throw erro(400, 'ID do produto inválido.');
      const existe = await consultar(env, 'product_items', { columns: 'id', eq: { id } });
      if (!existe.length) throw erro(404, 'Produto #' + id + ' não encontrado. Recarregue a página e tente salvar de novo.');
      await atualizar(env, 'product_items', buildProduct(body.product), { id });
      await salvarValores(id, body.custom_values);
      await salvarVariantes(id);
      return { ok: true, id };
    }
    case 'set_product_status': {
      const id = numeroOuNulo(body.id);
      if (!id) throw erro(400, 'ID do produto inválido.');
      const rows = await atualizar(env, 'product_items', { status: String(body.status || 'draft') }, { id, store_code });
      if (!rows.length) throw erro(404, 'Produto não encontrado neste departamento.');
      return { ok: true, id };
    }
    case 'delete_product': {
      const id = numeroOuNulo(body.id);
      if (!id) throw erro(400, 'ID do produto inválido.');
      await excluir(env, 'product_items', { id, store_code });
      return { ok: true };
    }
    case 'save_category': {
      const id = numeroOuNulo(body.id);
      const name = String(body.name || '').trim();
      if (!name) throw erro(400, 'Informe o nome da categoria.');
      const payload = { name, sort_order: Number(body.sort_order) || 0, store_code };
      if (id) {
        const rows = await atualizar(env, 'product_categories', payload, { id, store_code });
        if (!rows.length) throw erro(404, 'Categoria não encontrada neste departamento.');
        return { ok: true, id };
      }
      const rows = await inserir(env, 'product_categories', payload);
      return { ok: true, id: Number(rows[0].id) };
    }
    case 'corrigir_categorias_orfas': {
      // Itens sem category_id (ou apontando p/ categoria inexistente)
      // ganham categoria real do departamento certo. Só toca
      // category_id; nenhum outro campo, nada apagado. Idempotente.
      const cats = await consultar(env, 'product_categories', {});
      const idsValidos = new Set(cats.map((c) => String(c.id)));
      const itens = await consultar(env, 'product_items',
        { columns: 'id, name, category_id, store_code, brand' });
      const orfaos = itens.filter((i) =>
        i.category_id == null || !idsValidos.has(String(i.category_id)));
      const acharCat = (nome, loja) => cats.find((c) =>
        String(c.name).toLowerCase() === nome.toLowerCase() &&
        String(c.store_code || '') === loja);
      let catEletronicos = acharCat('Eletrônicos e Acessórios', 'moto');
      const resultado = { ok: true, orfaos: orfaos.length, corrigidos: 0,
        por_categoria: {}, categoria_criada: null };
      for (const item of orfaos) {
        let alvo = null;
        if (String(item.store_code || '') === 'imoveis') {
          alvo = acharCat('Casas', 'imoveis');
        }
        if (!alvo) {
          if (!catEletronicos) {
            const rows = await inserir(env, 'product_categories',
              { name: 'Eletrônicos e Acessórios', sort_order: 90, store_code: 'moto' });
            catEletronicos = rows[0];
            cats.push(catEletronicos);
            resultado.categoria_criada = { id: Number(catEletronicos.id),
              nome: catEletronicos.name, store_code: 'moto' };
          }
          alvo = catEletronicos;
        }
        await atualizar(env, 'product_items',
          { category_id: Number(alvo.id) }, { id: item.id });
        resultado.corrigidos++;
        const chave = alvo.name + ' (' + (alvo.store_code || '') + ')';
        resultado.por_categoria[chave] = (resultado.por_categoria[chave] || 0) + 1;
      }
      return resultado;
    }
    case 'delete_category': {
      const id = numeroOuNulo(body.id);
      if (!id) throw erro(400, 'ID da categoria inválido.');
      await atualizar(env, 'product_items', { category_id: null }, { category_id: id, store_code }).catch(() => []);
      await excluir(env, 'product_categories', { id, store_code });
      return { ok: true };
    }
    case 'import_categories': {
      const items = Array.isArray(body.items) ? body.items : [];
      let created = 0; let updated = 0; const errors = [];
      for (let i = 0; i < items.length; i++) {
        const raw = items[i] || {};
        const name = String(raw.name || '').trim();
        if (!name) { errors.push('Linha ' + (i + 1) + ': nome vazio.'); continue; }
        try {
          const payload = { name, sort_order: Number(raw.sort_order) || 0, store_code };
          const id = numeroOuNulo(raw.id);
          if (id) {
            const existe = await consultar(env, 'product_categories', { columns: 'id', eq: { id, store_code } });
            if (existe.length) { await atualizar(env, 'product_categories', payload, { id, store_code }); updated++; continue; }
          }
          await inserir(env, 'product_categories', payload); created++;
        } catch (e) { errors.push('Linha ' + (i + 1) + ': ' + e.message); }
      }
      return { ok: true, created, updated, errors };
    }
    case 'import_products': {
      const items = Array.isArray(body.items) ? body.items : [];
      let created = 0; let updated = 0; const errors = [];
      for (let i = 0; i < items.length; i++) {
        const raw = items[i] || {};
        const name = String(raw.name || '').trim();
        if (!name) { errors.push('Linha ' + (i + 1) + ': nome vazio.'); continue; }
        try {
          let category_id = numeroOuNulo(raw.category_id);
          const catName = String(raw.category_name || '').trim();
          if (!category_id && catName) {
            const cat = await consultar(env, 'product_categories', { columns: 'id', eq: { name: catName, store_code } });
            if (cat.length) category_id = Number(cat[0].id);
          }
          const discountPrice = numeroOuNulo(raw.discount_price);
          const price = numeroOuNulo(raw.price) ?? 0;
          const produto = buildProduct({ ...raw, name, category_id,
            discount_enabled: !!raw.discount_enabled || (discountPrice != null && discountPrice > 0 && discountPrice < price),
            discount_price: discountPrice });
          const id = numeroOuNulo(raw.id);
          if (id) {
            const existe = await consultar(env, 'product_items', { columns: 'id', eq: { id, store_code } });
            if (existe.length) { await atualizar(env, 'product_items', produto, { id, store_code }); updated++; continue; }
          }
          await inserir(env, 'product_items', produto); created++;
        } catch (e) { errors.push('Linha ' + (i + 1) + ': ' + e.message); }
      }
      return { ok: true, created, updated, errors };
    }
    case 'save_field': {
      const id = numeroOuNulo(body.id);
      const name = String(body.name || '').trim();
      if (!name) throw erro(400, 'Informe o nome do campo.');
      const payload = { name, field_type: String(body.field_type || 'text'),
        options: JSON.stringify(Array.isArray(body.options) ? body.options : []),
        required: !!body.required, sort_order: Number(body.sort_order) || 0 };
      if (id) { await atualizar(env, 'product_custom_fields', payload, { id }); return { ok: true, id }; }
      const rows = await inserir(env, 'product_custom_fields', payload);
      return { ok: true, id: Number(rows[0].id) };
    }
    case 'delete_field': {
      const id = numeroOuNulo(body.id);
      if (!id) throw erro(400, 'ID do campo inválido.');
      await excluir(env, 'product_custom_fields', { id });
      return { ok: true };
    }
    default:
      throw erro(400, 'Ação desconhecida: ' + action);
  }
}

// =====================================================================
// Configurar — padrão Renato (framework-renato/api/configurar.cjs).
// Ele coloca cada chave na tela, uma por vez; o sistema guarda na tabela
// `configurar` do projeto Neon DESTE projeto (motos), criptografada
// AES-256-GCM, e usa internamente. Valor nunca volta para a tela,
// nunca vai para o chat, nunca aparece em cartão de aprovação.
//
// Acesso (padrão Renato 27/12/2026, igual Dinka02 0.7.1):
// - Em desenvolvimento (interruptor de produção desligado) a tela
//   abre sozinha com acesso direto, sem pedir token: o GET devolve
//   só o estado A–F (configurada/não), valor nunca sai.
// - Salvar chave e Aplicar continuam exigindo token Admin de
//   verdade — e aceitam TANTO o secret ADMIN_TOKEN do Worker QUANTO
//   a letra A) ADMIN_TOKEN salva na configurar (se os dois
//   divergirem, o token que ele cadastrou na letra A continua
//   valendo; o Aplicar/publicação ressincroniza o secret).
// - Produção ligada: acesso direto some e até abrir a tela pede o
//   token. Sem nenhum token ainda, modo inicial libera salvar as
//   primeiras chaves e depois trava.
// =====================================================================

const CATALOGO = [
  { letra: 'A', nome: 'ADMIN_TOKEN', segredo: true,
    rotulo: 'Token do Admin — a senha que libera gravar dados neste projeto; fica guardado criptografado na tabela Configurar do banco Motos',
    ondePegar: 'Você inventa um token forte (só você sabe) e cola aqui',
    link: null },
  { letra: 'B', nome: 'DATABASE_URL', segredo: true,
    rotulo: 'Endereço do banco de dados Neon deste projeto (Motos); fica guardado criptografado na tabela Configurar',
    ondePegar: 'Neon → projeto motos → Connect → copiar a connection string do banco neondb',
    link: 'https://console.neon.tech' },
  { letra: 'C', nome: 'NEON_API_KEY', segredo: true,
    rotulo: 'Chave da conta Neon — serve para criar/alterar bancos e tabelas; fica guardada criptografada na tabela Configurar',
    ondePegar: 'Neon → Account settings → API keys → Create new API key',
    link: 'https://console.neon.tech' },
  { letra: 'D', nome: 'CLOUDFLARE_API_TOKEN', segredo: true,
    rotulo: 'Chave da conta Cloudflare — serve para publicar e gravar os segredos automaticamente; fica guardada criptografada na tabela Configurar',
    ondePegar: 'Cloudflare → My Profile → API Tokens → Create Token → permissão Account → Workers Scripts: Edit',
    link: 'https://dash.cloudflare.com/profile/api-tokens' },
  { letra: 'E', nome: 'CLOUDFLARE_ACCOUNT_ID', segredo: false,
    rotulo: 'Número da conta Cloudflare — não é senha, só identifica a conta; fica guardado na tabela Configurar',
    ondePegar: 'Cloudflare → Workers & Pages → coluna da direita mostra o Account ID',
    link: 'https://dash.cloudflare.com' },
  { letra: 'F', nome: 'PASTA_BACKUP', segredo: false,
    rotulo: 'Pasta de backup na sua máquina; fica guardada na tabela Configurar',
    ondePegar: 'Caminho da pasta, ex.: C:\\Dados\\OneDrive\\Codigo\\MeuCodigo\\Motos\\Motos03\\_Bak',
    link: null },
];

// Nomes antigos/alternativos -> nome padrão. A padronização mexe só no
// NOME da linha na tabela configurar; o valor não é lido nem mostrado.
const ALIASES = {
  URL_DO_BANCO_DE_DADOS: 'DATABASE_URL',
  URL_BANCO_DE_DADOS: 'DATABASE_URL',
  BANCO_DE_DADOS_URL: 'DATABASE_URL',
  BACKUPS: 'PASTA_BACKUP',
  BACKUP: 'PASTA_BACKUP',
  PASTA_DE_BACKUP: 'PASTA_BACKUP',
  PASTA_BACKUPS: 'PASTA_BACKUP',
  TOKEN_ADMIN: 'ADMIN_TOKEN',
  CHAVE_NEON: 'NEON_API_KEY',
  TOKEN_CLOUDFLARE: 'CLOUDFLARE_API_TOKEN',
  CONTA_CLOUDFLARE: 'CLOUDFLARE_ACCOUNT_ID',
};

function padronizarNome(nome) {
  const limpo = String(nome || '').trim().toUpperCase()
    .replace(/[\s-]+/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '');
  return ALIASES[limpo] || limpo;
}

// ---- criptografia AES-256-GCM (WebCrypto: Node 20+ e Worker) ----
// Material para GRAVAR: CHAVE_INTERNA, senão a própria DATABASE_URL
// (padrão do framework — estável mesmo se o token Admin mudar),
// senão o ADMIN_TOKEN. Para ABRIR, tenta todos os materiais
// conhecidos: valores antigos do Motos foram cifrados com o
// ADMIN_TOKEN, os do framework com a DATABASE_URL; os dois abrem.
function materialChave(env) {
  return env.CHAVE_INTERNA || env.CONFIG_SECRET || env.DATABASE_URL ||
    env.ADMIN_TOKEN || null;
}
function materiaisChave(env) {
  return [...new Set([env.CHAVE_INTERNA, env.CONFIG_SECRET,
    env.DATABASE_URL, env.ADMIN_TOKEN].filter(Boolean))];
}
async function chaveCrypto(material) {
  if (!material) return null;
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(material));
  return crypto.subtle.importKey('raw', hash, 'AES-GCM', false, ['encrypt', 'decrypt']);
}
const paraB64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const deB64 = (texto) => Uint8Array.from(atob(texto), (c) => c.charCodeAt(0));

async function criptografarCom(material, texto) {
  const k = await chaveCrypto(material);
  if (!k) throw erro(503, 'Servidor sem CHAVE_INTERNA, DATABASE_URL nem ADMIN_TOKEN para criptografar; cadastre um desses segredos no Cloudflare (Workers & Pages → motos03 → Settings → Variables and Secrets) e tente de novo');
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cifrado = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k, new TextEncoder().encode(texto));
  return 'enc:v1:' + paraB64(iv) + ':' + paraB64(cifrado);
}
async function descriptografarCom(material, guardado) {
  if (!guardado || !String(guardado).startsWith('enc:v1:')) return guardado; // valor antigo em claro
  const materiais = (Array.isArray(material) ? material : [material]).filter(Boolean);
  if (!materiais.length) throw erro(503, 'Chave guardada criptografada, mas o servidor está sem CHAVE_INTERNA/DATABASE_URL/ADMIN_TOKEN para abrir');
  const partes = String(guardado).split(':');
  for (const m of materiais) {
    try {
      const k = await chaveCrypto(m);
      const claro = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: deB64(partes[2]) }, k, deB64(partes[3]));
      return new TextDecoder().decode(claro);
    } catch { /* tenta o próximo material conhecido */ }
  }
  throw erro(503, 'Não consegui abrir uma chave criptografada da Configurar (o material de criptografia do servidor mudou?). Salve a chave de novo nesta tela.');
}

// ---- tabela configurar (adapta às colunas existentes) ----
let cacheConfigurar = null;
async function detectarConfigurar(env) {
  const tabela = IDENT.test(env.CONFIGURAR_TABELA || '') ? env.CONFIGURAR_TABELA : 'configurar';
  if (cacheConfigurar && cacheConfigurar.tabela === tabela) return cacheConfigurar;
  await sql(env, 'create table if not exists ' + tabela +
    ' (nome text primary key, valor text, letra text, onde text)', []);
  const rows = await sql(env,
    "select column_name from information_schema.columns where table_schema='public' and table_name=$1",
    [tabela]);
  const nomes = rows.map((r) => r.column_name);
  const chave = ['nome', 'chave', 'key', 'item'].find((c) => nomes.includes(c));
  const valor = ['valor', 'value', 'conteudo'].find((c) => nomes.includes(c));
  if (!chave || !valor) throw erro(502, 'Tabela configurar sem colunas de nome/valor reconhecidas: ' + nomes.join(', '));
  cacheConfigurar = {
    tabela, chave, valor,
    letra: nomes.includes('letra') ? 'letra' : null,
    onde: ['onde', 'onde_pegar'].find((c) => nomes.includes(c)) || null,
  };
  return cacheConfigurar;
}

// Renomeia linhas antigas para o nome padrão (só nomes; valor intocado).
// Se o nome padrão já existe, não mexe e reporta o conflito pelo nome.
async function padronizarNomes(env) {
  const c = await detectarConfigurar(env);
  const rows = await sql(env, 'select ' + c.chave + ' as k from ' + c.tabela, []);
  const existentes = new Set(rows.map((r) => r.k));
  const renomeadas = [];
  const conflitos = [];
  for (const { k } of rows) {
    const padrao = padronizarNome(k);
    if (!padrao || padrao === k) continue;
    if (existentes.has(padrao)) { conflitos.push({ de: k, para: padrao }); continue; }
    const def = CATALOGO.find((d) => d.nome === padrao);
    let query = 'update ' + c.tabela + ' set ' + c.chave + ' = $2';
    const params = [k, padrao];
    if (c.letra && def) { params.push(def.letra); query += ', ' + c.letra + ' = $' + params.length; }
    query += ' where ' + c.chave + ' = $1';
    await sql(env, query, params);
    existentes.delete(k); existentes.add(padrao);
    renomeadas.push({ de: k, para: padrao });
  }
  return { renomeadas, conflitos };
}

// Estado para a tela: nome + tem valor ou não. Valor nunca sai daqui.
async function estadoConfigurar(env) {
  const c = await detectarConfigurar(env);
  const rows = await sql(env,
    'select ' + c.chave + ' as k, (' + c.valor + " is not null and " + c.valor + " <> '') as tem from " + c.tabela, []);
  const mapa = new Map();
  for (const r of rows) mapa.set(padronizarNome(r.k), Boolean(r.tem));
  return mapa;
}

// Valores para uso INTERNO apenas (aplicar nas plataformas, trava de
// acesso). Nunca devolver isto numa resposta.
async function valoresConfigurar(env) {
  const c = await detectarConfigurar(env);
  const rows = await sql(env, 'select ' + c.chave + ' as k, ' + c.valor + ' as v from ' + c.tabela, []);
  const materiais = materiaisChave(env);
  const saida = {};
  for (const r of rows) {
    if (!r.v) continue;
    try {
      saida[padronizarNome(r.k)] = await descriptografarCom(materiais, r.v);
    } catch { /* uma chave ilegível não trava as outras; ela conta como ausente */ }
  }
  return saida;
}

async function salvarConfigurar(env, def, valorGuardado) {
  const c = await detectarConfigurar(env);
  const existe = await sql(env, 'select 1 as ok from ' + c.tabela + ' where ' + c.chave + ' = $1', [def.nome]);
  if (existe.length) {
    let query = 'update ' + c.tabela + ' set ' + c.valor + ' = $2';
    const params = [def.nome, valorGuardado];
    if (c.letra) { params.push(def.letra); query += ', ' + c.letra + ' = $' + params.length; }
    if (c.onde) { params.push(def.ondePegar); query += ', ' + c.onde + ' = $' + params.length; }
    await sql(env, query + ' where ' + c.chave + ' = $1', params);
  } else {
    const cols = [c.chave, c.valor];
    const params = [def.nome, valorGuardado];
    if (c.letra) { cols.push(c.letra); params.push(def.letra); }
    if (c.onde) { cols.push(c.onde); params.push(def.ondePegar); }
    const marcas = cols.map((_, i) => '$' + (i + 1));
    await sql(env, 'insert into ' + c.tabela + ' (' + cols.join(', ') + ') values (' + marcas.join(', ') + ')', params);
  }
}

// Grava um valor qualquer na configurar (ex.: MODO_PRODUCAO, que não
// é segredo nem entra no catálogo A–F).
async function salvarValorConfigurar(env, nome, valor) {
  const c = await detectarConfigurar(env);
  const existe = await sql(env, 'select 1 as ok from ' + c.tabela + ' where ' + c.chave + ' = $1', [nome]);
  if (existe.length)
    await sql(env, 'update ' + c.tabela + ' set ' + c.valor + ' = $2 where ' + c.chave + ' = $1', [nome, valor]);
  else
    await sql(env, 'insert into ' + c.tabela + ' (' + c.chave + ', ' + c.valor + ') values ($1, $2)', [nome, valor]);
}

// ---- modo desenvolvimento/produção + acesso direto (padrão Renato) ----
const CHAVE_MODO = 'MODO_PRODUCAO';
async function estadoModo(env) {
  let producao = false;
  try {
    const v = await valoresConfigurar(env);
    const bruto = String(v[CHAVE_MODO] || '').trim().toLowerCase();
    producao = bruto === '1' || bruto === 'true' || bruto === 'producao';
  } catch { producao = false; } // sem banco ainda = desenvolvimento
  return { producao, desenvolvimento: !producao, acessoDireto: !producao };
}
const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)))
  .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const deB64url = (s) => Uint8Array.from(
  atob(String(s).replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
async function chaveAssinaturaAcesso(env) {
  const material = env.ADMIN_TOKEN || env.DATABASE_URL || '';
  if (!material) return null;
  const hash = await crypto.subtle.digest('SHA-256',
    new TextEncoder().encode('acesso-desenvolvimento:' + material));
  return crypto.subtle.importKey('raw', hash,
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}
async function emitirAcessoDireto(env) {
  const modo = await estadoModo(env);
  if (modo.producao) throw erro(403,
    'Projeto em produção: o acesso direto de desenvolvimento foi desligado. ' +
    'Cole o token do Admin (letra A) no campo do topo desta tela.');
  const chave = await chaveAssinaturaAcesso(env);
  if (!chave) throw erro(503, 'Servidor sem ADMIN_TOKEN/DATABASE_URL: acesso direto desligado');
  const expiraEm = Date.now() + 12 * 60 * 60 * 1000;
  const corpo = b64url(new TextEncoder().encode(JSON.stringify({
    tipo: 'desenvolvimento', exp: expiraEm,
    nonce: [...crypto.getRandomValues(new Uint8Array(8))]
      .map((b) => b.toString(16).padStart(2, '0')).join(''),
  })));
  const assinatura = await crypto.subtle.sign('HMAC', chave, new TextEncoder().encode(corpo));
  return { passe: corpo + '.' + b64url(assinatura), expiraEm };
}
async function ehAcessoDireto(req, env) {
  let passe = (req.headers.get('x-acesso-desenvolvimento') || '').trim();
  if (!passe) {
    for (const parte of (req.headers.get('cookie') || '').split(';')) {
      const i = parte.indexOf('=');
      if (i > 0 && parte.slice(0, i).trim() === 'acesso_desenvolvimento')
        passe = decodeURIComponent(parte.slice(i + 1).trim());
    }
  }
  if (!passe) return false;
  const [corpo, assinatura] = passe.split('.');
  if (!corpo || !assinatura) return false;
  const chave = await chaveAssinaturaAcesso(env);
  if (!chave) return false;
  try {
    if (!await crypto.subtle.verify('HMAC', chave, deB64url(assinatura),
      new TextEncoder().encode(corpo))) return false;
    const dados = JSON.parse(new TextDecoder().decode(deB64url(corpo)));
    if (!dados || dados.tipo !== 'desenvolvimento' || !(dados.exp > Date.now())) return false;
  } catch { return false; }
  return !(await estadoModo(env)).producao;
}
function tokenDaRequisicao(req) {
  return (req.headers.get('x-admin-token') ||
    (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '')).trim();
}
// Token Admin de verdade: secret do Worker OU letra A da configurar.
// Os dois valem — divergência entre eles nunca mais tranca o Renato.
async function ehAdminRealConfigurar(req, env) {
  const cab = tokenDaRequisicao(req);
  if (!cab) return false;
  if (env.ADMIN_TOKEN && cab === env.ADMIN_TOKEN) return true;
  const guardados = await valoresConfigurar(env).catch(() => ({}));
  return Boolean(guardados.ADMIN_TOKEN) && cab === guardados.ADMIN_TOKEN;
}

async function exigirAcessoConfigurar(req, env, acao) {
  if (!env.DATABASE_URL) {
    throw erro(503, 'A API ainda está sem DATABASE_URL no servidor (secret do Worker motos03). ' +
      'Cadastre esse secret uma vez no Cloudflare (Workers & Pages → motos03 → Settings → ' +
      'Variables and Secrets → Add → Secret → DATABASE_URL, valor copiado do Neon → projeto motos → Connect). ' +
      'Depois esta tela abre e o botão Aplicar grava o resto sozinho.');
  }
  if (await ehAdminRealConfigurar(req, env)) return 'admin';
  const guardados = await valoresConfigurar(env).catch(() => ({}));
  const existeToken = Boolean(env.ADMIN_TOKEN || guardados.ADMIN_TOKEN);
  if (!existeToken) return 'inicial'; // primeira vez: ainda sem token, libera e depois trava
  const modo = await estadoModo(env);
  if (acao === 'ler' && !modo.producao) return 'desenvolvimento'; // acesso direto abre a tela
  if (acao === 'ler')
    throw erro(401, 'Projeto em produção: para abrir esta tela, cole o token do Admin (letra A) ' +
      'no campo do topo e clique em Abrir. É o mesmo token salvo na letra A) ADMIN_TOKEN da Configurar.');
  throw erro(401, 'Para salvar ou aplicar, precisa do token Admin de verdade: cole no campo do topo ' +
    'desta tela o token da letra A) ADMIN_TOKEN (o mesmo que está salvo na Configurar deste projeto) ' +
    'e clique em Salvar de novo. O acesso direto de desenvolvimento só abre a tela — ele não salva chave. ' +
    'Se o token colado não for o da letra A, ele é recusado e nada é gravado.');
}

async function tratarModoAcesso(req, env, caminho) {
  if (caminho !== '/api/modo' && caminho !== '/api/acesso-direto') return null;
  if (req.method === 'OPTIONS') return json(204, {});
  try {
    if (caminho === '/api/modo' && req.method === 'GET')
      return json(200, Object.assign({ ok: true }, await estadoModo(env)));
    if (caminho === '/api/acesso-direto' && req.method === 'POST') {
      const { passe, expiraEm } = await emitirAcessoDireto(env);
      const seguro = new URL(req.url).protocol === 'https:' ? '; Secure' : '';
      const r = json(200, { ok: true, desenvolvimento: true, acesso: passe, expiraEm,
        mensagem: 'Acesso direto de desenvolvimento liberado. Salvar chaves, aplicar e o ' +
          'interruptor de produção continuam pedindo o token Admin (letra A).' });
      r.headers.set('Set-Cookie', 'acesso_desenvolvimento=' + passe +
        '; Path=/; HttpOnly; SameSite=Lax; Max-Age=43200' + seguro);
      return r;
    }
    if (caminho === '/api/modo' && req.method === 'POST') {
      if (!await ehAdminRealConfigurar(req, env))
        throw erro(401, 'O interruptor "desenvolvimento acabou / produção" só muda com Admin de ' +
          'verdade: cole o token do Admin (letra A) no campo do topo e tente de novo. ' +
          'Acesso direto não muda o modo.');
      const corpo = await req.json().catch(() => ({}));
      if (typeof corpo.producao !== 'boolean')
        throw erro(400, 'Informe { producao: true } para produção ou { producao: false } para desenvolvimento');
      await salvarValorConfigurar(env, CHAVE_MODO, corpo.producao ? '1' : '0');
      const modo = await estadoModo(env);
      return json(200, Object.assign({ ok: true,
        mensagem: modo.producao
          ? 'Produção ligada: acesso direto desligado, token Admin exigido.'
          : 'Desenvolvimento ligado de novo: o acesso direto voltou.' }, modo));
    }
    return json(405, { erro: 'Método não permitido em ' + caminho });
  } catch (e) {
    return json(e.status || 500, { erro: e.message || 'Erro interno' });
  }
}

// Grava DATABASE_URL/ADMIN_TOKEN (e CHAVE_INTERNA, se o servidor tiver)
// como secrets do Worker, usando o token Cloudflare guardado na
// configurar. Token inválido/expirado -> erro claro, nada é gravado.
async function aplicarConfigurar(env) {
  const v = await valoresConfigurar(env);
  const faltando = ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID', 'DATABASE_URL', 'ADMIN_TOKEN']
    .filter((n) => !v[n]);
  if (faltando.length) {
    throw erro(400, 'Faltam chaves na Configurar para aplicar: ' + faltando.join(', ') +
      '. Salve cada uma na sua caixa, uma por vez, e clique em Aplicar de novo.');
  }
  const segredos = { DATABASE_URL: v.DATABASE_URL, ADMIN_TOKEN: v.ADMIN_TOKEN };
  if (env.CHAVE_INTERNA) segredos.CHAVE_INTERNA = env.CHAVE_INTERNA;
  const feitos = [];
  for (const [nome, valor] of Object.entries(segredos)) {
    let r;
    try {
      r = await fetch(
        'https://api.cloudflare.com/client/v4/accounts/' + v.CLOUDFLARE_ACCOUNT_ID +
        '/workers/scripts/' + WORKER_NOME + '/secrets',
        { method: 'PUT',
          headers: { Authorization: 'Bearer ' + v.CLOUDFLARE_API_TOKEN, 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: nome, text: valor, type: 'secret_text' }) });
    } catch (e) {
      throw erro(502, 'Não consegui falar com o Cloudflare para gravar ' + nome + ': ' + e.message);
    }
    const dados = await r.json().catch(() => ({}));
    if (!r.ok || dados.success === false) {
      const msg = (dados.errors && dados.errors[0] && dados.errors[0].message) || ('Cloudflare HTTP ' + r.status);
      throw erro(502, 'Cloudflare recusou gravar ' + nome + ': ' + msg +
        '. Provavelmente o token da letra D) CLOUDFLARE_API_TOKEN está inválido ou expirado: ' +
        'gere um novo (Cloudflare → My Profile → API Tokens → Create Token → Workers Scripts: Edit), ' +
        'cole na caixa D), salve e clique em Aplicar de novo. Confira também a letra E) CLOUDFLARE_ACCOUNT_ID.');
    }
    feitos.push(nome);
  }
  // Regrava os segredos cifrados com o material estável (CHAVE_INTERNA
  // ou a DATABASE_URL aplicada): a tela continua abrindo mesmo se o
  // token Admin mudar depois, e o secret ADMIN_TOKEN do Worker fica
  // igual à letra A da configurar (divergência corrigida no Aplicar).
  const materialNovo = materialChave({ CHAVE_INTERNA: env.CHAVE_INTERNA,
    CONFIG_SECRET: env.CONFIG_SECRET, DATABASE_URL: v.DATABASE_URL,
    ADMIN_TOKEN: v.ADMIN_TOKEN });
  for (const def of CATALOGO.filter((d) => d.segredo && v[d.nome])) {
    await salvarConfigurar(env, def, await criptografarCom(materialNovo, v[def.nome]));
  }
  return feitos;
}

async function tratarConfigurar(req, env, caminho) {
  if (req.method === 'OPTIONS') return json(204, {});
  const acao = req.method === 'GET' ? 'ler' : 'salvar';
  const modo = await exigirAcessoConfigurar(req, env, acao);
  const padronizacao = await padronizarNomes(env);
  if (req.method === 'GET' && caminho === '/api/configurar') {
    const estado = await estadoConfigurar(env);
    const modoAtual = await estadoModo(env);
    return json(200, {
      modo, worker: WORKER_NOME, padronizacao,
      producao: modoAtual.producao, desenvolvimento: modoAtual.desenvolvimento,
      acessoDireto: modoAtual.acessoDireto,
      tokenValido: modo === 'admin',
      exigeTokenParaSalvar: modo !== 'admin' && modo !== 'inicial',
      chaves: CATALOGO.map((d) => ({
        letra: d.letra, nome: d.nome, rotulo: d.rotulo, ondePegar: d.ondePegar,
        link: d.link, segredo: d.segredo, configurada: Boolean(estado.get(d.nome)),
      })),
    });
  }
  if (req.method === 'POST' && caminho === '/api/configurar') {
    const corpo = await req.json().catch(() => ({}));
    const def = CATALOGO.find((d) => d.nome === padronizarNome(corpo.nome));
    if (!def) return json(400, { erro: 'Chave desconhecida: ' + corpo.nome });
    const valor = String(corpo.valor || '').trim();
    if (!valor) return json(400, { erro: 'Cole o valor da chave ' + def.letra + ') ' + def.nome + ' antes de salvar' });
    const guardado = def.segredo ? await criptografarCom(materialChave(env), valor) : valor;
    await salvarConfigurar(env, def, guardado);
    return json(200, { ok: true, nome: def.nome, configurada: true,
      mensagem: def.letra + ') ' + def.nome + ' salva na tabela Configurar do banco Motos' +
        (def.segredo ? ' (criptografada).' : '.') });
  }
  if (req.method === 'POST' && caminho === '/api/configurar/aplicar') {
    const feitos = await aplicarConfigurar(env);
    return json(200, { ok: true, aplicados: feitos,
      mensagem: 'Segredos gravados no Cloudflare (' + feitos.join(', ') + '). A API já usa os valores novos.' });
  }
  return json(404, { erro: 'Rota não encontrada: ' + caminho });
}


// Raiz do Worker `motos03` (site+API, padrão nomeNN): página da loja
// apontando para o site oficial e-motos.net.br (GitHub Pages, intacto)
// e para a API deste mesmo endereço. Não é JSON: quem abre o endereço
// vê a loja, não um erro.
function paginaInicial() {
  const html = '<!DOCTYPE html>\n<html lang="pt-BR">\n<head>\n<meta charset="utf-8">\n' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">\n' +
    '<title>Motos03 — E-MotoStore</title>\n' +
    '<meta name="description" content="Motos03: loja de motos elétricas, bikes, calçados, joias, imóveis e empilhadeiras. Site oficial em e-motos.net.br.">\n' +
    '<style>body{font-family:system-ui,Arial,sans-serif;margin:0;background:#0f172a;color:#e2e8f0}' +
    'main{max-width:720px;margin:0 auto;padding:48px 20px}h1{font-size:2rem;margin:0 0 8px}' +
    'p{line-height:1.6;color:#cbd5e1}a{color:#38bdf8}.botao{display:inline-block;background:#0284c7;' +
    'color:#fff;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:600;margin:12px 8px 0 0}' +
    '.secundario{background:transparent;border:1px solid #38bdf8;color:#38bdf8}small{color:#94a3b8}</style>\n' +
    '</head>\n<body>\n<main>\n<h1>Motos03 — E-MotoStore</h1>\n' +
    '<p>Loja multi-departamentos: moto elétrica, bike elétrica e convencional, calçados, ' +
    'joias, íntimos, imóveis e empilhadeiras.</p>\n' +
    '<p><a class="botao" href="https://e-motos.net.br/">Abrir a loja (e-motos.net.br)</a>' +
    '<a class="botao secundario" href="https://e-motos.net.br/admin">Admin da loja</a></p>\n' +
    '<p><small>Este endereço (motos03) serve o site e a API juntos, padrão nomeNN sem "-api". ' +
    'Versão ' + VERSAO + ' · <a href="/api/health">estado da API</a> · ' +
    '<a href="/api/versao">versão</a></small></p>\n</main>\n</body>\n</html>\n';
  return new Response(html, { status: 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8' } });
}

// =====================================================================
// Backup do banco (admin-backup migrado do Supabase para o Neon).
// Antes esta tela chamava a Edge Function do Supabase antigo e
// exportava dados velhos (46 tabelas). Agora exporta TODAS as tabelas
// do Neon motos, menos configurar/configuracoes (chaves nunca vão no
// arquivo; elas se recadastram na tela Configurações A–F).
// Acesso: token Admin de verdade OU acesso direto de desenvolvimento
// (produção ligada = só token). Uma consulta só por ação, para não
// estourar o limite de subrequests do Worker.
async function tabelasBackup(env) {
  const rows = await sql(env,
    "select table_name from information_schema.tables where table_schema='public' " +
    "and table_name not in ('configurar','configuracoes','midia_arquivos','usuarios_login','sessoes_login') order by table_name", []);
  return rows.map((r) => r.table_name).filter((t) => IDENT.test(t));
}
function achatarLinha(linha) {
  const { dados, password_hash, senha_hash, token_hash, ...resto } = linha || {};
  const extras = dados && typeof dados === 'object' ? dados : {};
  const saida = { ...extras };
  for (const [k, v] of Object.entries(resto)) if (v !== null && v !== undefined) saida[k] = v;
  return saida;
}
async function adminBackup(req, env, corpo) {
  const autorizado = (await ehAdminRealConfigurar(req, env)) || (await ehAcessoDireto(req, env));
  if (!autorizado)
    throw erro(401, 'Backup exige Admin: em desenvolvimento a tela abre sozinha com acesso ' +
      'direto; em produção, cole o token do Admin (letra A) e tente de novo.');
  const acao = corpo && corpo.action;
  const tabelas = await tabelasBackup(env);
  if (acao === 'diagnose') {
    const partes = tabelas.map((t) =>
      "select '" + t + "' as tabela, count(*)::int as n from " + t);
    const rows = await sql(env, partes.join(' union all '), []);
    return { ok: true, tables: rows.map((r) => ({ table: r.tabela, count: r.n })) };
  }
  if (acao === 'export') {
    const partes = tabelas.map((t) =>
      "select '" + t + "' as tabela, coalesce(json_agg(row_to_json(x)),'[]'::json) as linhas from " + t + ' x');
    const rows = await sql(env, partes.join(' union all '), []);
    const tables = {};
    const summary = {};
    for (const r of rows) {
      const linhas = (r.linhas || []).map(achatarLinha);
      tables[r.tabela] = linhas;
      summary[r.tabela] = linhas.length;
    }
    const total = Object.values(summary).reduce((s, n) => s + n, 0);
    const payload = {
      app: 'motos03-backup', version: 2, created_at: new Date().toISOString(),
      origem: 'Neon projeto motos (banco atual do site)',
      fora_do_arquivo: ['configurar (chaves A–F: recadastrar em Admin → Configurações)',
        'usuarios_login/sessoes_login (senhas e sessões nunca vão no arquivo; recadastrar o admin na tela de login)'],
      tables,
    };
    // Registra a data do último backup para a tela mostrar (settings).
    try {
      await sql(env,
        'insert into settings (id, key, value, updated_at) values ' +
        "((select coalesce(max(id),0)+1 from settings), 'backup_last_export', $1::jsonb, now()) " +
        'on conflict (key) do update set value = excluded.value, updated_at = now()',
        [JSON.stringify({ at: payload.created_at, rows: total, tables: tabelas.length })]);
    } catch { /* informativo: não impede o backup */ }
    return { ok: true, payload, summary, errors: {}, total_rows: total,
      readable_tables: tabelas.length, total_tables: tabelas.length };
  }
  if (acao === 'import') {
    const payload = corpo.payload || {};
    const entrada = payload.tables || {};
    const results = {};
    for (const tabela of tabelas) {
      const linhas = entrada[tabela];
      if (!Array.isArray(linhas) || !linhas.length) continue;
      try {
        const cols = await colunas(env, tabela);
        const preparadas = linhas.map((linha) => {
          const campos = separar(cols, linha);
          if (campos.dados) campos.dados = JSON.parse(campos.dados);
          else if (cols.has('dados')) campos.dados = {}; // coluna NOT NULL
          return campos;
        });
        const nomes = [...new Set(preparadas.flatMap((l) => Object.keys(l)))];
        const sets = nomes.filter((n) => n !== 'id')
          .map((n) => n + ' = excluded.' + n).join(', ');
        const conflito = cols.has('id') && sets
          ? ' on conflict (id) do update set ' + sets : '';
        await sql(env,
          'insert into ' + tabela + ' select * from jsonb_populate_recordset(null::' +
          tabela + ', $1::jsonb)' + conflito,
          [JSON.stringify(preparadas)]);
        results[tabela] = { inserted: linhas.length };
      } catch (e) {
        results[tabela] = { inserted: 0, error: e.message };
      }
    }
    return { ok: true, results };
  }
  throw erro(400, 'Ação de backup inválida: use export, import ou diagnose.');
}

// =====================================================================
// Edge Functions do Supabase migradas para a API Neon (0.6.0).
// As telas chamam POST /api/invoke/:funcao com { action, ... } igual
// chamavam supabase.functions.invoke. Funções puras de banco rodam
// aqui sobre o Neon; as que dependem de credencial externa ainda não
// cadastrada (Wix/ML push, Stripe, Melhor Envio) respondem erro claro
// dizendo o que falta — nunca fingem sucesso. Acesso Admin = token,
// passe de desenvolvimento ou login com papel admin (contacts.role).
// =====================================================================
const numF = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const strF = (v, fb) => (v === null || v === undefined ? (fb || '') : String(v).trim());
const round2F = (n) => Math.round(n * 100) / 100;
function addMonthsF(dateStr, months) {
  const d = new Date(String(dateStr).slice(0, 10) + 'T00:00:00Z');
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.toISOString().slice(0, 10);
}
function splitInstallmentsF(total, n) {
  const count = Math.max(1, Math.floor(n) || 1);
  const base = round2F(total / count);
  const out = [];
  let acc = 0;
  for (let i = 0; i < count; i++) {
    const v = i === count - 1 ? round2F(total - acc) : base;
    out.push(v); acc = round2F(acc + v);
  }
  return out;
}
const isPaidF = (o) => o && o.status === 'paid';
function parentStatusF(rows) {
  if (!rows.length) return 'open';
  if (rows.every(isPaidF)) return 'paid';
  if (rows.some(isPaidF)) return 'partial';
  return 'open';
}
async function umF(env, tabela, eq, columns) {
  const rows = await consultar(env, tabela, { eq, columns: columns || '*', limit: 1, admin: true });
  return rows[0] || null;
}
async function listaF(env, tabela, op) {
  return consultar(env, tabela, Object.assign({ admin: true, limit: 5000 }, op || {}));
}
// Salva objeto da tela (insert ou update por id), tirando só o envelope.
async function salvarF(env, tabela, body, store) {
  const payload = { ...body };
  delete payload.action;
  const id = numF(payload.id);
  delete payload.id;
  if (store && payload.store_code === undefined) payload.store_code = store;
  payload.updated_at = new Date().toISOString();
  if (id) {
    await atualizar(env, tabela, payload, { id });
    return { ok: true, id };
  }
  const rows = await inserir(env, tabela, payload);
  return { ok: true, id: rows[0] ? Number(rows[0].id) : null };
}
async function settingsMapF(env, keys) {
  const rows = await listaF(env, 'settings', { columns: 'key,value', filtros: [{ col: 'key', op: 'in', val: keys }] });
  return rows;
}
async function salvarSettingsF(env, body, keys) {
  const entries = keys.filter((k) => body[k] !== undefined)
    .map((k) => ({ key: k, value: String(body[k] ?? ''), updated_at: new Date().toISOString() }));
  if (!entries.length) throw erro(400, 'Nenhuma configuração enviada.');
  await upsert(env, 'settings', entries, 'key');
  return { ok: true };
}
async function getSettingF(env, key) {
  const row = await umF(env, 'settings', { key }, 'value');
  if (!row || row.value === null || row.value === undefined) return null;
  return typeof row.value === 'string' ? row.value : JSON.stringify(row.value);
}
async function setSettingF(env, key, value) {
  await upsert(env, 'settings', { key, value: String(value), updated_at: new Date().toISOString() }, 'key');
}
// Credencial de canal: mesmo material do canais.cjs (channel-sync abre).
function materialCanalF(env) {
  return env.ADMIN_TOKEN && env.DATABASE_URL
    ? env.ADMIN_TOKEN + '::' + env.DATABASE_URL + '::motos03-canais-v1' : null;
}
async function cifrarCredencialCanal(env, texto) {
  const material = materialCanalF(env);
  if (!material) throw erro(503, 'Servidor sem ADMIN_TOKEN/DATABASE_URL para guardar a credencial do canal');
  return criptografarCom(material, texto);
}
async function abrirCredencialCanal(env, guardado) {
  if (!guardado) return '';
  try { return await descriptografarCom([materialCanalF(env)], guardado); }
  catch { return ''; }
}

async function funcoesInvoke(req, env, nome, body) {
  const action = String(body.action || '');
  const store = String(body.store_code || 'moto');
  await garantirTabelasMigracao(env);

  // ---- públicas / do cliente logado ----
  if (nome === 'get-my-role') {
    if (await ehAdminOuDesenvolvimento(req, env)) return { role: 'admin' };
    const user = await usuarioDaSessao(req, env);
    if (!user) throw erro(401, 'Sessão expirada. Faça login novamente.');
    if (user.perfil === 'admin')
      return { role: 'admin', id: String(user.id), email: user.email || null };
    const row = await umF(env, 'contacts', { user_id: String(user.id) }, 'role');
    return { role: (row && row.role) || 'user', id: String(user.id), email: user.email || null };
  }
  if (nome === 'calculate-shipping') return calcularFrete(env, body);
  if (nome === 'create-stripe-checkout') return stripeCheckout(req, env, body);
  if (nome === 'order-finance') return orderFinance(req, env, body, action);
  if (nome === 'whatsapp' && action === 'webhook') return whatsappWebhook(env, body);

  // ---- daqui para baixo, só Admin ----
  await exigirAdminOuDesenvolvimento(req, env);

  if (nome === 'admin-read') return adminRead(env, body, action);
  if (nome === 'admin-sql') return adminSql(req, env, body);
  if (nome === 'admin-posts' || nome === 'admin-referrals') {
    const tabela = nome === 'admin-posts' ? 'marketing_posts' : 'referrals';
    const keys = nome === 'admin-posts'
      ? ['posts_default_channel', 'posts_fb_page', 'posts_ig_account', 'posts_tt_account', 'posts_linkedin_page', 'posts_default_hashtags']
      : ['referral_enabled', 'referral_reward_type', 'referral_reward_value', 'referral_min_order', 'referral_instructions'];
    if (action === 'list') {
      const rows = await listaF(env, tabela, { ordens: [{ col: 'id', ascending: false }] });
      const settings = await settingsMapF(env, keys);
      return nome === 'admin-posts'
        ? { ok: true, posts: rows.map((p) => ({ ...p, hashtags: parseHashtagsF(p.hashtags) })), settings }
        : { ok: true, referrals: rows, settings };
    }
    if (action === 'saveSettings') return salvarSettingsF(env, body, keys);
    if (action === 'save') {
      const payload = nome === 'admin-posts' ? payloadPostF(body) : payloadReferralF(body);
      return salvarF(env, tabela, { ...payload, id: body.id }, null);
    }
    if (action === 'setStatus') {
      const id = numF(body.id);
      if (!id) throw erro(400, 'ID inválido.');
      const patch = { status: String(body.status || (nome === 'admin-posts' ? 'draft' : 'pending')) };
      if (nome === 'admin-posts' && patch.status === 'published') {
        patch.published_at = new Date().toISOString(); patch.scheduled_at = null;
      }
      if (nome === 'admin-referrals') patch.converted_at = patch.status !== 'pending' ? new Date().toISOString() : null;
      await atualizar(env, tabela, patch, { id });
      return { ok: true, id };
    }
    if (action === 'delete') {
      const id = numF(body.id);
      if (!id) throw erro(400, 'ID inválido.');
      await excluir(env, tabela, { id });
      return { ok: true, id };
    }
    throw erro(400, 'Ação desconhecida: ' + action);
  }
  if (nome === 'admin-b2b') {
    if (action === 'list') {
      const [customers, priceItems] = await Promise.all([
        listaF(env, 'contacts', { eq: { store_code: store }, filtros: [{ col: 'plataforma', op: 'ilike', val: '%B2B%' }], order: 'name' }),
        listaF(env, 'b2b_price_items', { eq: { store_code: store }, order: 'product_name' }),
      ]);
      return { ok: true, customers, priceItems };
    }
    if (action === 'save_customer') return salvarF(env, 'contacts', body, store);
    if (action === 'delete_customer') { await excluir(env, 'contacts', { id: numF(body.id) }); return { ok: true }; }
    if (action === 'save_price_item') return salvarF(env, 'b2b_price_items', body, store);
    if (action === 'delete_price_item') { await excluir(env, 'b2b_price_items', { id: numF(body.id) }); return { ok: true }; }
    throw erro(400, 'Ação desconhecida: ' + action);
  }
  if (nome === 'admin-competitors') {
    if (action === 'list') {
      const [competitors, links, history] = await Promise.all([
        listaF(env, 'competitors', { eq: { store_code: store }, order: 'name' }),
        listaF(env, 'competitor_products', { eq: { store_code: store }, order: 'product_name' }),
        listaF(env, 'competitor_price_history', { eq: { store_code: store }, order: 'recorded_at' }),
      ]);
      return { ok: true, competitors, links, history };
    }
    if (action === 'save_competitor') {
      if (!strF(body.name)) throw erro(400, 'Informe o nome do concorrente.');
      return salvarF(env, 'competitors', body, store);
    }
    if (action === 'delete_competitor') { await excluir(env, 'competitors', { id: numF(body.id) }); return { ok: true }; }
    if (action === 'save_link') {
      if (!numF(body.competitor_id)) throw erro(400, 'Selecione o concorrente.');
      const res = await salvarF(env, 'competitor_products', body, store);
      if (numF(body.competitor_price) > 0) {
        await inserir(env, 'competitor_price_history', {
          competitor_id: numF(body.competitor_id), product_name: body.product_name || null,
          price: numF(body.competitor_price), recorded_at: new Date().toISOString(), store_code: store,
        }).catch(() => null);
      }
      return res;
    }
    if (action === 'delete_link') { await excluir(env, 'competitor_products', { id: numF(body.id) }); return { ok: true }; }
    if (action === 'record_price') {
      const id = numF(body.id);
      const price = numF(body.competitor_price ?? body.price);
      if (!id) throw erro(400, 'ID inválido.');
      if (price <= 0) throw erro(400, 'Informe um preço válido.');
      const link = await umF(env, 'competitor_products', { id });
      if (!link) throw erro(404, 'Vínculo não encontrado.');
      await atualizar(env, 'competitor_products', { competitor_price: price }, { id });
      await inserir(env, 'competitor_price_history', {
        competitor_id: link.competitor_id, product_name: link.product_name || null,
        price, recorded_at: new Date().toISOString(), store_code: store,
      });
      return { ok: true };
    }
    throw erro(400, 'Ação desconhecida: ' + action);
  }
  if (nome === 'admin-content') {
    const tabela = String(body.table || '');
    if (!['blog_posts', 'videos', 'coupons', 'promotions'].includes(tabela))
      throw erro(400, 'Tabela não permitida: ' + tabela);
    if (action === 'list') {
      const eq = {};
      for (const [k, v] of Object.entries(body.filters || {})) if (v !== '' && v != null) eq[k] = v;
      const rows = await listaF(env, tabela, {
        eq, order: body.orderColumn || 'id', ascending: body.ascending !== false,
      });
      return { ok: true, rows };
    }
    if (action === 'save') {
      const item = body.item && typeof body.item === 'object' ? body.item : body;
      if (tabela === 'coupons' && !item.code) throw erro(400, 'Informe o código do cupom.');
      if (tabela === 'blog_posts' && !item.title) throw erro(400, 'Informe o título do post.');
      if (tabela === 'videos' && !item.title) throw erro(400, 'Informe o título do vídeo.');
      return salvarF(env, tabela, item, store);
    }
    if (action === 'toggle') {
      const id = numF(body.id);
      if (!id) throw erro(400, 'ID inválido.');
      const atual = await umF(env, tabela, { id });
      const campo = atual && 'active' in atual ? 'active' : 'status';
      const valor = body.value !== undefined ? body.value
        : campo === 'active' ? !(atual && atual.active)
        : (atual && atual.status === 'published' ? 'draft' : 'published');
      await atualizar(env, tabela, { [campo]: valor }, { id });
      return { ok: true, id };
    }
    if (action === 'delete') {
      const id = numF(body.id);
      if (!id) throw erro(400, 'ID inválido.');
      await excluir(env, tabela, { id });
      return { ok: true, id };
    }
    throw erro(400, 'Ação desconhecida: ' + action);
  }
  if (nome === 'admin-prospecting') return adminProspecting(env, body, action, store);
  if (nome === 'admin-recovery') {
    if (action === 'list') {
      const [carts, contacts, orders, recoveries] = await Promise.all([
        listaF(env, 'carts', { eq: { store_code: store }, ordens: [{ col: 'updated_at', ascending: false }] }),
        listaF(env, 'contacts', { filtros: [{ col: 'user_id', op: 'is', val: 'notnull' }] }),
        listaF(env, 'order_headers', {
          columns: 'id, customer_id, status, subtotal_items, shipping_total, tax_total, discount_price, created_at',
          eq: { store_code: store }, ordens: [{ col: 'created_at', ascending: false }],
        }),
        listaF(env, 'cart_recovery', {}),
      ]);
      const profiles = contacts.map((c) => ({
        id: c.user_id, role: c.role, name: c.name, email: c.email, phone: c.phone,
        cpf: c.document || c.cpf || null, city: c.city, state: c.state, created_at: c.created_at,
      }));
      return { ok: true, carts, profiles, orders, recoveries };
    }
    if (action === 'updateRecovery') {
      const cartId = numF(body.cart_id ?? body.cartId);
      if (!cartId) throw erro(400, 'Parâmetros inválidos.');
      const patch = { ...body };
      delete patch.action; delete patch.cart_id; delete patch.cartId;
      const existente = await umF(env, 'cart_recovery', { cart_id: cartId });
      if (existente) await atualizar(env, 'cart_recovery', patch, { cart_id: cartId });
      else await inserir(env, 'cart_recovery', { cart_id: cartId, store_code: store, ...patch });
      return { ok: true };
    }
    if (action === 'deleteCart') {
      const cartId = numF(body.cartId ?? body.cart_id);
      if (!cartId) throw erro(400, 'cartId inválido.');
      await excluir(env, 'cart_recovery', { cart_id: cartId }).catch(() => null);
      await excluir(env, 'carts', { id: cartId });
      return { ok: true };
    }
    throw erro(400, 'Ação inválida: ' + action);
  }
  if (nome === 'admin-finance') return adminFinance(env, body, action, store);
  if (nome === 'purchasing') return purchasingF(env, body, action, store);
  if (nome === 'automation') return automationF(env, body, action, store);
  if (nome === 'dropshipping-trigger') return dropshippingF(env, body, action);
  if (nome === 'sales-channels') return salesChannelsF(env, body, action);
  if (nome === 'bling-oauth') return blingOauthF(env, body, action);
  if (nome === 'whatsapp') return whatsappF(req, env, body, action);
  if (nome === 'channel-sync') return channelSyncExtraF(env, body, action);
  if (nome === 'wix-products' || nome === 'wix-integration' || nome === 'wix-sync-table')
    return wixF(env, nome, body, action);
  return null;
}

function parseHashtagsF(raw) {
  if (Array.isArray(raw)) return raw;
  if (!raw) return [];
  try { const p = JSON.parse(String(raw)); return Array.isArray(p) ? p : []; }
  catch { return String(raw).split(',').map((t) => t.trim()).filter(Boolean); }
}
function payloadPostF(body) {
  const tags = Array.isArray(body.hashtags) ? body.hashtags
    : strF(body.hashtags).split(',').map((t) => t.trim()).filter(Boolean);
  return {
    title: strF(body.title), content: strF(body.content),
    image_url: body.image_url ? strF(body.image_url) : null,
    channel: strF(body.channel, 'facebook'),
    platform: body.platform ? strF(body.platform) : null,
    status: strF(body.status, 'draft'),
    scheduled_at: body.scheduled_at ? strF(body.scheduled_at) : null,
    published_at: body.published_at ? strF(body.published_at) : null,
    hashtags: JSON.stringify(tags),
    link: body.link ? strF(body.link) : null,
    author: body.author ? strF(body.author) : null,
  };
}
function payloadReferralF(body) {
  const status = String(body.status || 'pending');
  const rewardType = String(body.reward_type || 'percent');
  const orderTotal = numF(body.order_total);
  const rewardValue = numF(body.reward_value);
  let rewardAmount = 0;
  if (status === 'converted' || status === 'rewarded')
    rewardAmount = rewardType === 'fixed' ? rewardValue : round2F(orderTotal * (rewardValue / 100));
  return {
    referrer_name: body.referrer_name ? strF(body.referrer_name) : null,
    referrer_email: body.referrer_email ? strF(body.referrer_email).toLowerCase() : null,
    referral_code: body.referral_code ? strF(body.referral_code).toUpperCase() : null,
    referred_name: body.referred_name ? strF(body.referred_name) : null,
    referred_email: body.referred_email ? strF(body.referred_email).toLowerCase() : null,
    status, reward_type: rewardType, reward_value: rewardValue,
    reward_amount: rewardAmount,
    order_id: body.order_id ? numF(body.order_id) : null,
    order_total: orderTotal,
    notes: body.notes ? strF(body.notes) : null,
    converted_at: status !== 'pending' ? new Date().toISOString() : null,
  };
}

async function adminRead(env, body, action) {
  if (action === 'updateContactMeta') {
    const id = numF(body.id);
    if (!id) throw erro(400, 'ID inválido.');
    const patch = {};
    if (body.plataforma !== undefined) {
      if (!strF(body.plataforma)) throw erro(400, 'Informe a plataforma.');
      patch.plataforma = strF(body.plataforma);
    }
    if (body.canal !== undefined) patch.canal = strF(body.canal) || null;
    if (!Object.keys(patch).length) throw erro(400, 'Nada para atualizar.');
    const rows = await atualizar(env, 'contacts', patch, { id });
    if (!rows.length) throw erro(404, 'Contato não encontrado.');
    return { ok: true, contact: { id: rows[0].id, plataforma: rows[0].plataforma, canal: rows[0].canal } };
  }
  if (action === 'counts') {
    const pedidos = (Array.isArray(body.tables) ? body.tables : [])
      .map(String).filter((t) => TABELAS.has(t));
    const counts = {};
    if (pedidos.length) {
      const partes = pedidos.map((t) => "select '" + t + "' as tabela, count(*)::int as n from " + t);
      const rows = await sql(env, partes.join(' union all '), []).catch(() => []);
      for (const t of pedidos) counts[t] = 0;
      for (const r of rows) counts[r.tabela] = r.n;
    }
    return { counts };
  }
  const tabela = String(body.table || '');
  validarTabela(tabela);
  if (action === 'updateCell') {
    const column = String(body.column || '');
    if (!IDENT.test(column)) throw erro(400, 'Coluna inválida.');
    if (['id', 'created_at', 'dados', 'api_key_encrypted'].includes(column))
      throw erro(400, 'Este campo é de controle do registro e não pode ser editado.');
    const id = numF(body.id);
    if (!id) throw erro(400, 'ID inválido.');
    const atual = await umF(env, tabela, { id });
    if (!atual) throw erro(404, 'Registro não encontrado.');
    if (!(column in atual)) throw erro(400, 'Esta coluna não existe nesta tabela.');
    const existente = atual[column];
    const texto = body.value === null || body.value === undefined ? '' : String(body.value).trim();
    let valor;
    if (texto === '') valor = null;
    else if (typeof existente === 'boolean')
      valor = ['true', '1', 'sim', 'yes', 'ativo'].includes(texto.toLowerCase());
    else if (existente !== null && typeof existente === 'object') {
      try { valor = JSON.parse(texto); } catch { throw erro(400, 'Valor inválido para este campo.'); }
    } else if (typeof existente === 'number') {
      valor = Number(texto.replace(',', '.'));
      if (!Number.isFinite(valor)) throw erro(400, 'Valor numérico inválido.');
    } else valor = texto;
    const rows = await atualizar(env, tabela, { [column]: valor }, { id });
    if (!rows.length) throw erro(404, 'Registro não encontrado.');
    return { ok: true, row: rows[0] };
  }
  if (action === 'listAll') {
    const maxRows = Math.min(Math.max(numF(body.maxRows) || 5000, 1), 5000);
    const eq = {};
    for (const [k, v] of Object.entries(body.filters || {}))
      if (v !== '' && v !== null && v !== undefined) eq[k] = v;
    const rows = await listaF(env, tabela, {
      eq, limit: maxRows,
      order: body.orderColumn ? String(body.orderColumn) : 'id',
      ascending: body.orderAscending !== false,
    });
    return { rows, count: rows.length, truncated: rows.length >= maxRows };
  }
  // list genérico (filters/search/order/range/limit/count)
  const eq = {};
  for (const [k, v] of Object.entries(body.filters || {}))
    if (v !== '' && v !== null && v !== undefined) eq[k] = v;
  const filtros = [];
  if (body.search && body.search.column && body.search.value)
    filtros.push({ col: String(body.search.column), op: 'ilike', val: '%' + body.search.value + '%' });
  const range = body.range && typeof body.range === 'object' ? body.range : null;
  const op = {
    eq, filtros, admin: true,
    order: body.orderColumn ? String(body.orderColumn) : undefined,
    ascending: body.orderAscending !== false,
    limit: range ? Math.max(1, numF(range.to) - numF(range.from) + 1) : (numF(body.limit) || 1000),
    offset: range ? numF(range.from) : 0,
    count: body.count === true || body.headOnly === true,
    head: body.headOnly === true,
  };
  const res = await consultar(env, tabela, op);
  if (op.count) return { rows: res.rows, count: res.count };
  return { rows: res, count: res.length };
}

// Console SQL do Admin: leitura livre (Admin); escrita só com o token
// Admin de verdade (letra A), nunca com passe de desenvolvimento, e
// nunca nas tabelas de chaves. Um comando por vez.
async function adminSql(req, env, body) {
  if (body.action === 'ping') return { ok: true, connected: Boolean(env.DATABASE_URL) };
  const texto = String(body.sql || '').trim().replace(/;+\s*$/, '');
  if (!texto) throw erro(400, 'Escreva um comando SQL.');
  if (texto.includes(';')) throw erro(400, 'Um comando por vez (sem ponto e vírgula no meio).');
  if (/\b(configurar|configuracoes)\b/i.test(texto))
    throw erro(403, 'A tabela de chaves (configurar) não é acessível pelo console SQL.');
  const leitura = /^(select|with|explain)\b/i.test(texto);
  if (!leitura) {
    if (!body.allowWrite) throw erro(400, 'Comando de escrita: ligue o modo de escrita na tela para executar.');
    if (!ehAdmin(req, env))
      throw erro(401, 'Escrita pelo console SQL exige o token Admin de verdade (letra A), não o acesso direto.');
    if (/^(drop|truncate|alter|grant|revoke|create)\b/i.test(texto))
      throw erro(403, 'Comando estrutural não é executado pelo console. Use insert/update/delete.');
  }
  const rows = await sql(env, leitura ? 'select * from (' + texto + ') as _console limit 1000' : texto, []);
  return { ok: true, connected: true, rows, count: rows.length };
}

async function adminProspecting(env, body, action, store) {
  if (action === 'list') {
    const listings = await listaF(env, 'supplier_listings', {
      columns: '*, supplier:suppliers(id, name, country, platform, source_type, rating)',
      eq: { store_code: store }, ordens: [{ col: 'created_at', ascending: false }],
    });
    return { listings };
  }
  if (action === 'list_products') {
    const products = await listaF(env, 'product_items', {
      columns: 'id, name, price, status', eq: { store_code: store }, order: 'name',
    });
    return { products };
  }
  if (action === 'list_suppliers') {
    const suppliers = await listaF(env, 'suppliers', { eq: { store_code: store }, order: 'name' });
    return { suppliers };
  }
  if (action === 'save') {
    if (!strF(body.product_name)) throw erro(400, 'Informe o nome do item.');
    return salvarF(env, 'supplier_listings', body, store);
  }
  if (action === 'delete') {
    await excluir(env, 'supplier_listings', { id: numF(body.id) });
    return { ok: true };
  }
  if (action === 'link') {
    const id = numF(body.id);
    if (!id) throw erro(400, 'ID inválido.');
    await atualizar(env, 'supplier_listings',
      { product_id: body.product_id ? numF(body.product_id) : null, status: 'vinculado' }, { id });
    return { ok: true };
  }
  if (action === 'link_to_comparador') {
    const id = numF(body.id);
    const productId = numF(body.product_id);
    if (!id || !productId) throw erro(400, 'ID inválido ou produto não selecionado.');
    const listing = await umF(env, 'supplier_listings', { id });
    if (!listing || !listing.supplier_id) throw erro(400, 'Item garimpado sem fornecedor vinculado.');
    await inserir(env, 'product_suppliers', {
      product_id: productId, supplier_id: numF(listing.supplier_id),
      cost_price: numF(listing.price), currency: listing.currency || 'BRL',
      markup_percentage: body.markup_percentage ? numF(body.markup_percentage) : null,
      supplier_url: listing.url || null, is_primary: false, store_code: store,
    });
    await atualizar(env, 'supplier_listings', { product_id: productId, status: 'vinculado' }, { id });
    return { ok: true };
  }
  if (action === 'create_purchase_order') {
    const id = numF(body.id);
    const quantity = numF(body.quantity) || 1;
    if (!id) throw erro(400, 'ID inválido.');
    const listing = await umF(env, 'supplier_listings', { id });
    if (!listing || !listing.supplier_id) throw erro(400, 'Item garimpado sem fornecedor vinculado.');
    const total = round2F(numF(listing.price) * quantity);
    const ordem = await inserir(env, 'purchase_orders', {
      supplier_id: numF(listing.supplier_id), status: 'rascunho',
      order_date: new Date().toISOString().slice(0, 10),
      currency: listing.currency || 'BRL', total_amount: total,
      notes: 'Gerada a partir de item garimpado: ' + strF(listing.product_name),
      store_code: store,
    });
    await inserir(env, 'purchase_order_items', {
      purchase_order_id: Number(ordem[0].id),
      product_id: listing.product_id ? numF(listing.product_id) : null,
      product_name: strF(listing.product_name), quantity,
      unit_price: numF(listing.price), total_price: total,
      received_quantity: 0, store_code: store,
    });
    await atualizar(env, 'supplier_listings', { status: 'pedido_criado' }, { id });
    return { ok: true, purchase_order_id: Number(ordem[0].id) };
  }
  if (action === 'save_supplier_source') {
    const id = numF(body.id);
    if (!id) throw erro(400, 'ID inválido.');
    await atualizar(env, 'suppliers',
      { source_type: body.source_type || null, tags: body.tags ?? null }, { id });
    return { ok: true };
  }
  throw erro(400, 'Ação desconhecida: ' + action);
}

async function criarTituloF(env, kind, body, store) {
  const tabela = kind === 'receivable' ? 'receivables' : 'payables';
  const instTabela = kind === 'receivable' ? 'receivable_installments' : 'payable_installments';
  const fk = kind === 'receivable' ? 'receivable_id' : 'payable_id';
  const total = numF(body.total_amount);
  const conditionId = numF(body.payment_condition_id);
  const firstDate = String(body.first_due_date || new Date().toISOString().slice(0, 10));
  const cond = await umF(env, 'payment_conditions', { id: conditionId, store_code: store });
  if (!cond) throw erro(400, 'Condição de pagamento inválida.');
  const count = Math.max(1, Math.floor(numF(cond.installments) || 1));
  const header = await inserir(env, tabela, {
    description: strF(body.description),
    customer_name: body.customer_name ? strF(body.customer_name) : null,
    customer_email: body.customer_email ? strF(body.customer_email) : null,
    supplier_name: body.supplier_name ? strF(body.supplier_name) : null,
    customer_id: body.customer_id ?? null, order_id: body.order_id ?? null,
    supplier_id: body.supplier_id ?? null,
    total_amount: total, amount: total,
    payment_condition_id: conditionId,
    account_id: body.account_id ? numF(body.account_id) : null,
    first_due_date: firstDate, due_date: firstDate,
    status: 'open',
    notes: body.notes ? strF(body.notes) : null,
    source_type: body.source_type ? String(body.source_type) : null,
    source_id: body.source_id ? String(body.source_id) : null,
    store_code: store,
  });
  const id = Number(header[0].id);
  const rows = splitInstallmentsF(total, count).map((amount, i) => ({
    [fk]: id, installment_number: i + 1,
    due_date: addMonthsF(firstDate, i), amount, status: 'pending', store_code: store,
  }));
  await inserir(env, instTabela, rows);
  return { ok: true, id };
}

async function adminFinance(env, body, action, store) {
  if (action === 'list') {
    const [accounts, conditions, receivables, receivableInstallments, payables, payableInstallments, transactions] =
      await Promise.all([
        listaF(env, 'finance_accounts', { eq: { store_code: store }, order: 'id' }),
        listaF(env, 'payment_conditions', { eq: { store_code: store }, order: 'id' }),
        listaF(env, 'receivables', { eq: { store_code: store }, ordens: [{ col: 'id', ascending: false }] }),
        listaF(env, 'receivable_installments', { eq: { store_code: store }, order: 'installment_number' }),
        listaF(env, 'payables', { eq: { store_code: store }, ordens: [{ col: 'id', ascending: false }] }),
        listaF(env, 'payable_installments', { eq: { store_code: store }, order: 'installment_number' }),
        listaF(env, 'finance_transactions', { eq: { store_code: store }, ordens: [{ col: 'date', ascending: false }] }),
      ]);
    return { accounts, conditions, receivables, receivableInstallments, payables, payableInstallments, transactions };
  }
  if (action === 'createAccount' || action === 'updateAccount') {
    const payload = {
      name: strF(body.name),
      bank_name: body.bank_name ? strF(body.bank_name) : null,
      account_type: String(body.account_type || 'corrente'),
      account_number: body.account_number ? strF(body.account_number) : null,
      currency: String(body.currency || 'BRL'),
      is_default: Boolean(body.is_default),
    };
    if (body.opening_balance !== undefined) payload.opening_balance = numF(body.opening_balance);
    if (action === 'createAccount') {
      await inserir(env, 'finance_accounts', { ...payload, status: 'active', active: true, store_code: store });
    } else {
      if (body.status !== undefined) payload.status = String(body.status);
      await atualizar(env, 'finance_accounts', payload, { id: numF(body.id) });
    }
    return { ok: true };
  }
  if (action === 'deleteAccount') { await excluir(env, 'finance_accounts', { id: numF(body.id) }); return { ok: true }; }
  if (action === 'createCondition' || action === 'updateCondition') {
    const payload = {
      name: strF(body.name),
      installments: Math.max(1, Math.floor(numF(body.installments) || 1)),
      interest_rate: numF(body.interest_rate),
      description: body.description ? strF(body.description) : null,
      is_default: Boolean(body.is_default),
    };
    if (action === 'createCondition') {
      await inserir(env, 'payment_conditions', { ...payload, status: 'active', active: true, store_code: store });
    } else {
      if (body.status !== undefined) payload.status = String(body.status);
      await atualizar(env, 'payment_conditions', payload, { id: numF(body.id) });
    }
    return { ok: true };
  }
  if (action === 'deleteCondition') { await excluir(env, 'payment_conditions', { id: numF(body.id) }); return { ok: true }; }
  if (action === 'createReceivable') return criarTituloF(env, 'receivable', body, store);
  if (action === 'createPayable') return criarTituloF(env, 'payable', body, store);
  if (action === 'updateReceivable' || action === 'updatePayable') {
    const kind = action === 'updateReceivable' ? 'receivable' : 'payable';
    const tabela = kind === 'receivable' ? 'receivables' : 'payables';
    const instTabela = kind === 'receivable' ? 'receivable_installments' : 'payable_installments';
    const fk = kind === 'receivable' ? 'receivable_id' : 'payable_id';
    const id = numF(body.id);
    if (!id) throw erro(400, 'id inválido.');
    const existing = await umF(env, tabela, { id, store_code: store });
    if (!existing) throw erro(404, 'Registro não encontrado.');
    const conditionId = body.payment_condition_id !== undefined
      ? numF(body.payment_condition_id) : numF(existing.payment_condition_id);
    const total = body.total_amount !== undefined ? numF(body.total_amount) : numF(existing.total_amount);
    const firstDate = body.first_due_date ? String(body.first_due_date)
      : String(existing.first_due_date || new Date().toISOString().slice(0, 10));
    const cond = await umF(env, 'payment_conditions', { id: conditionId, store_code: store });
    if (!cond) throw erro(400, 'Condição de pagamento inválida.');
    const existingInst = await listaF(env, instTabela, { eq: { [fk]: id, store_code: store } });
    if (existingInst.some(isPaidF) &&
        (numF(existing.total_amount) !== total || numF(existing.payment_condition_id) !== conditionId))
      throw erro(400, 'Não é possível alterar valor ou condição após pagamentos realizados.');
    const patch = {
      total_amount: total, amount: total, payment_condition_id: conditionId,
      account_id: body.account_id !== undefined
        ? (body.account_id ? numF(body.account_id) : null) : (existing.account_id ?? null),
      first_due_date: firstDate, due_date: firstDate,
      status: parentStatusF(existingInst),
      description: strF(body.description ?? existing.description),
      customer_name: body.customer_name !== undefined ? (body.customer_name ? strF(body.customer_name) : null) : (existing.customer_name ?? null),
      customer_email: body.customer_email !== undefined ? (body.customer_email ? strF(body.customer_email) : null) : (existing.customer_email ?? null),
      supplier_name: body.supplier_name !== undefined ? (body.supplier_name ? strF(body.supplier_name) : null) : (existing.supplier_name ?? null),
      notes: body.notes !== undefined ? (body.notes ? strF(body.notes) : null) : (existing.notes ?? null),
    };
    await atualizar(env, tabela, patch, { id });
    if (!existingInst.some(isPaidF)) {
      await excluir(env, instTabela, { [fk]: id }).catch(() => null);
      const count = Math.max(1, Math.floor(numF(cond.installments) || 1));
      await inserir(env, instTabela, splitInstallmentsF(total, count).map((amount, i) => ({
        [fk]: id, installment_number: i + 1, due_date: addMonthsF(firstDate, i),
        amount, status: 'pending', store_code: store,
      })));
    }
    return { ok: true };
  }
  if (action === 'deleteReceivable' || action === 'deletePayable') {
    const kind = action === 'deleteReceivable' ? 'receivable' : 'payable';
    const tabela = kind === 'receivable' ? 'receivables' : 'payables';
    const instTabela = kind === 'receivable' ? 'receivable_installments' : 'payable_installments';
    const fk = kind === 'receivable' ? 'receivable_id' : 'payable_id';
    const id = numF(body.id);
    if (!id) throw erro(400, 'id inválido.');
    await excluir(env, 'finance_transactions', { reference_type: kind, reference_id: String(id) }).catch(() => null);
    await excluir(env, instTabela, { [fk]: id }).catch(() => null);
    await excluir(env, tabela, { id });
    return { ok: true };
  }
  if (action === 'payInstallment' || action === 'undoInstallment') {
    const kind = String(body.kind || 'receivable');
    const instId = numF(body.instId);
    const accountId = numF(body.account_id);
    if (!instId) throw erro(400, 'parcela inválida.');
    const instTabela = kind === 'receivable' ? 'receivable_installments' : 'payable_installments';
    const tabela = kind === 'receivable' ? 'receivables' : 'payables';
    const fk = kind === 'receivable' ? 'receivable_id' : 'payable_id';
    const inst = await umF(env, instTabela, { id: instId, store_code: store });
    if (!inst) throw erro(404, 'Parcela não encontrada.');
    const parentId = numF(inst[fk]);
    const parent = await umF(env, tabela, { id: parentId, store_code: store });
    if (!parent) throw erro(404, 'Título não encontrado.');
    const allInst = await listaF(env, instTabela, { eq: { [fk]: parentId, store_code: store } });
    if (action === 'payInstallment') {
      if (!accountId) throw erro(400, 'Selecione a conta para receber/pagar.');
      await atualizar(env, instTabela, {
        paid_amount: numF(inst.amount), status: 'paid',
        paid_at: new Date().toISOString(), account_id: accountId,
      }, { id: instId });
      await inserir(env, 'finance_transactions', {
        account_id: accountId, type: kind === 'receivable' ? 'in' : 'out',
        category: kind === 'receivable' ? 'receber' : 'pagar',
        reference_type: kind, reference_id: String(instId),
        description: strF(parent.description, 'Título') + ' - Parcela ' +
          inst.installment_number + '/' + allInst.length,
        amount: numF(inst.amount), date: new Date().toISOString().slice(0, 10),
        store_code: store,
      });
    } else {
      await atualizar(env, instTabela, {
        paid_amount: 0, status: 'pending', paid_at: null, account_id: null,
      }, { id: instId });
      await excluir(env, 'finance_transactions',
        { reference_type: kind, reference_id: String(instId) }).catch(() => null);
    }
    const depois = await listaF(env, instTabela, { eq: { [fk]: parentId, store_code: store } });
    await atualizar(env, tabela, { status: parentStatusF(depois) }, { id: parentId });
    return { ok: true };
  }
  if (action === 'manualTransaction') {
    const accountId = numF(body.account_id);
    const amount = numF(body.amount);
    if (!accountId || amount <= 0) throw erro(400, 'Dados inválidos.');
    await inserir(env, 'finance_transactions', {
      account_id: accountId, type: String(body.type || 'in'),
      category: String(body.category || 'manual'),
      reference_type: null, reference_id: null,
      description: String(body.description || (body.type === 'out' ? 'Saída manual' : 'Entrada manual')),
      amount, date: new Date().toISOString().slice(0, 10), store_code: store,
    });
    return { ok: true };
  }
  throw erro(400, 'Ação inválida: ' + action);
}

// Checkout: condições públicas; receivable só do dono do pedido (ou Admin).
async function orderFinance(req, env, body, action) {
  if (action === 'listConditions') {
    const conditions = await listaF(env, 'payment_conditions', { order: 'id' });
    return { conditions: conditions.filter((c) => c.status === undefined || c.status === 'active' || c.active !== false) };
  }
  if (action === 'createReceivable') {
    const orderId = numF(body.order_id);
    if (!orderId) throw erro(400, 'Pedido inválido.');
    const order = await umF(env, 'order_headers', { id: orderId });
    if (!order) throw erro(404, 'Pedido não encontrado.');
    if (!(await ehAdminOuDesenvolvimento(req, env))) {
      const user = await usuarioDaSessao(req, env);
      if (!user) throw erro(401, 'Sessão expirada. Faça login novamente.');
      if (String(order.customer_id || '') !== String(user.id))
        throw erro(403, 'Este pedido não pertence a você.');
    }
    const existentes = await listaF(env, 'receivables', { eq: { order_id: orderId } });
    if (existentes.length) throw erro(409, 'Este pedido já possui parcelas a receber.');
    const conditionId = numF(body.payment_condition_id);
    if (!conditionId) throw erro(400, 'Selecione a condição de parcelamento.');
    const total = numF(order.total) || numF(order.subtotal_items) + numF(order.shipping_total) +
      numF(order.tax_total) - numF(order.discount_price);
    if (total <= 0) throw erro(400, 'Valor do pedido inválido.');
    return criarTituloF(env, 'receivable', {
      description: 'Pedido #' + orderId,
      total_amount: round2F(total),
      payment_condition_id: conditionId,
      first_due_date: new Date().toISOString().slice(0, 10),
      order_id: orderId,
      customer_id: order.customer_id ?? null,
      source_type: 'order', source_id: String(orderId),
    }, String(order.store_code || 'moto'));
  }
  throw erro(400, 'Ação inválida: ' + action);
}

// Frete: Melhor Envio só com token no servidor (env MELHOR_ENVIO_TOKEN);
// sem token, mesma opção fallback da Edge Function (não trava o checkout).
async function calcularFrete(env, body) {
  const fallback = { id: 0, name: 'Frete a calcular (contate a loja)', company: 'Loja', price: 0, delivery_time: null };
  const fromCep = String(body.from || '').replace(/\D/g, '') || String(env.MELHOR_ENVIO_FROM_CEP || '');
  const toCep = String(body.to || '').replace(/\D/g, '');
  if (!env.MELHOR_ENVIO_TOKEN || !fromCep) {
    return {
      options: [fallback],
      warning: 'Frete automático ainda não configurado na API Neon (falta o token do Melhor Envio ' +
        'como secret do Worker motos03 e o CEP de origem em Configurações). O valor será ajustado pela loja.',
    };
  }
  if (toCep.length !== 8) return { error: 'CEP de destino inválido. Informe um CEP com 8 dígitos.' };
  const params = new URLSearchParams({
    from: fromCep, to: toCep,
    weight: String(body.weight || 100), width: String(body.width || 90),
    height: String(body.height || 120), length: String(body.length || 200),
    insurance_value: String(body.insurance_value || 0),
  });
  const res = await fetch('https://www.melhorenvio.com.br/api/v2/me/shipment/calculate?' + params, {
    headers: {
      Accept: 'application/json',
      Authorization: 'Bearer ' + env.MELHOR_ENVIO_TOKEN,
      'Content-Type': 'application/json',
      'User-Agent': 'Motos03 (contato@emotostore.com.br)',
    },
  }).catch(() => null);
  if (!res || !res.ok) {
    return {
      options: [fallback],
      warning: 'Não foi possível calcular o frete automático (Melhor Envio' +
        (res ? ' status ' + res.status : ' sem resposta') + '). O valor será ajustado manualmente pela loja.',
    };
  }
  const data = await res.json().catch(() => []);
  const options = (Array.isArray(data) ? data : [])
    .filter((o) => o && !o.error && (o.price || o.custom_price))
    .map((o) => ({
      id: o.id, name: o.name,
      company: (o.company && o.company.name) || 'Transportadora',
      price: parseFloat(String(o.price || o.custom_price || '0').replace(',', '.')),
      delivery_time: o.delivery_time ?? o.custom_delivery_time ?? null,
    }))
    .sort((a, b) => a.price - b.price);
  return { options: options.length ? options : [fallback] };
}

// Stripe: só com STRIPE_SECRET_KEY como secret do Worker; sem a chave,
// erro claro (o pedido já ficou salvo como pendente no checkout).
async function stripeCheckout(req, env, body) {
  if (!env.STRIPE_SECRET_KEY)
    throw erro(503, 'Pagamento Stripe não configurado na API Neon: falta a chave secreta do Stripe ' +
      'como secret do Worker motos03 (STRIPE_SECRET_KEY). O pedido ficou salvo como pagamento pendente.');
  const items = Array.isArray(body.items) ? body.items : [];
  if (!items.length) throw erro(400, 'Nenhum item para pagar.');
  const form = new URLSearchParams();
  form.set('mode', 'payment');
  form.set('success_url', String(body.success_url || 'https://e-motos.net.br/pedido-confirmado'));
  form.set('cancel_url', String(body.cancel_url || 'https://e-motos.net.br/checkout'));
  if (body.customer_email) form.set('customer_email', String(body.customer_email));
  form.set('payment_method_types[0]', body.payment_method === 'pix' ? 'pix' : 'card');
  items.forEach((item, i) => {
    form.set('line_items[' + i + '][quantity]', String(Math.max(1, numF(item.quantity) || 1)));
    form.set('line_items[' + i + '][price_data][currency]', 'brl');
    form.set('line_items[' + i + '][price_data][unit_amount]',
      String(Math.round(numF(item.price) * 100)));
    form.set('line_items[' + i + '][price_data][product_data][name]',
      String(item.name || 'Produto').slice(0, 250));
  });
  const res = await fetch('https://api.stripe.com/v1/checkout/sessions', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + env.STRIPE_SECRET_KEY,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: form,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw erro(502, 'Stripe: ' + ((data.error && data.error.message) || ('HTTP ' + res.status)));
  return { ok: true, url: data.url, sessionId: data.id };
}

async function purchasingF(env, body, action, store) {
  if (action === 'list_supplier_links') {
    const [links, suppliers] = await Promise.all([
      listaF(env, 'product_suppliers', { eq: { store_code: store }, order: 'product_id' }),
      listaF(env, 'suppliers', { eq: { store_code: store }, order: 'name' }),
    ]);
    const supMap = new Map(suppliers.map((s) => [numF(s.id), s]));
    return { links: links.map((l) => ({ ...l, supplier: supMap.get(numF(l.supplier_id)) || null })) };
  }
  if (action === 'save_supplier_link') {
    const productId = numF(body.product_id);
    const supplierId = numF(body.supplier_id);
    if (!productId || !supplierId) throw erro(400, 'Produto e fornecedor são obrigatórios.');
    const res = await salvarF(env, 'product_suppliers', body, store);
    let appliedPrice = null;
    if (body.apply_price && numF(body.cost_price) > 0 && body.markup_percentage != null) {
      appliedPrice = round2F(numF(body.cost_price) * (1 + numF(body.markup_percentage) / 100));
      await atualizar(env, 'product_items',
        { price: appliedPrice, cost_price: numF(body.cost_price) }, { id: productId });
    }
    return { ...res, product_id: productId, price: appliedPrice };
  }
  if (action === 'delete_supplier_link') {
    await excluir(env, 'product_suppliers', { id: numF(body.id) });
    return { ok: true };
  }
  if (action === 'link_po_items') {
    for (const u of Array.isArray(body.updates) ? body.updates : []) {
      const itemId = numF(u.purchase_order_item_id);
      if (!itemId) continue;
      await atualizar(env, 'purchase_order_items',
        { product_id: u.product_id ? numF(u.product_id) : null }, { id: itemId });
    }
    return { ok: true };
  }
  if (action === 'receive_items') {
    const purchaseOrderId = numF(body.purchase_order_id);
    if (!purchaseOrderId) throw erro(400, 'ID da ordem inválido.');
    const items = Array.isArray(body.items) ? body.items : [];
    if (!items.length) throw erro(400, 'Nenhum item para receber.');
    const order = await umF(env, 'purchase_orders', { id: purchaseOrderId, store_code: store });
    if (!order) throw erro(400, 'Ordem não encontrada.');
    const allItems = await listaF(env, 'purchase_order_items',
      { eq: { purchase_order_id: purchaseOrderId, store_code: store } });
    const merchTotal = allItems.reduce(
      (s, i) => s + (numF(i.total_price) || numF(i.quantity) * numF(i.unit_price)), 0);
    const extras = numF(order.shipping_cost) + numF(order.insurance_cost) +
      numF(order.customs_cost) + numF(order.other_costs) + numF(order.ii_amount) +
      numF(order.ipi_amount) + numF(order.icms_amount) + numF(order.afrmm_amount);
    let isImport = Boolean(order.is_import);
    let sourceCountry = order.source_country || null;
    if (order.supplier_id) {
      const sup = await umF(env, 'suppliers', { id: numF(order.supplier_id) }, 'country');
      if (sup && sup.country) {
        sourceCountry = String(sup.country);
        isImport = !['brasil', 'brazil', 'br'].includes(sourceCountry.trim().toLowerCase());
      }
    }
    for (const raw of items) {
      const itemId = numF(raw.purchase_order_item_id);
      if (!itemId) throw erro(400, 'Item inválido.');
      const newReceived = numF(raw.received_quantity);
      const existing = await umF(env, 'purchase_order_items', { id: itemId, store_code: store });
      if (!existing || numF(existing.purchase_order_id) !== purchaseOrderId)
        throw erro(400, 'Item não encontrado na ordem.');
      const delta = newReceived - numF(existing.received_quantity);
      const itemMerch = numF(existing.total_price) || numF(existing.quantity) * numF(existing.unit_price);
      const share = merchTotal > 0 ? itemMerch / merchTotal : 1 / Math.max(1, allItems.length);
      const qty = numF(existing.quantity) || 1;
      const unitCost = (itemMerch + extras * share) / qty;
      await atualizar(env, 'purchase_order_items',
        { received_quantity: newReceived, unit_cost: round2F(unitCost) }, { id: itemId });
      if (existing.product_id && delta !== 0) {
        const prod = await umF(env, 'product_items', { id: numF(existing.product_id), store_code: store });
        if (prod) {
          const stockBefore = numF(prod.stock);
          const costBefore = numF(prod.cost_price);
          const newStock = Math.max(0, stockBefore + delta);
          let newAvgCost = costBefore;
          if (delta > 0) {
            const q = Math.max(0, stockBefore);
            newAvgCost = (q + delta) > 0 ? (q * costBefore + delta * unitCost) / (q + delta) : unitCost;
          }
          await atualizar(env, 'product_items', {
            stock: newStock, cost_price: round2F(newAvgCost),
            cost_updated_at: new Date().toISOString(),
          }, { id: numF(existing.product_id) });
          await inserir(env, 'product_cost_movements', {
            product_id: numF(existing.product_id),
            movement_type: delta > 0 ? 'entrada' : 'saida',
            source_type: isImport ? 'importacao' : 'compra',
            source_id: purchaseOrderId,
            quantity: Math.abs(delta), unit_cost: round2F(unitCost),
            total_cost: round2F(Math.abs(delta) * unitCost),
            direction: delta > 0 ? 'in' : 'out',
            qty_before: stockBefore, avg_cost_before: costBefore,
            qty_after: newStock, avg_cost_after: round2F(newAvgCost),
            notes: 'Recebimento da ordem #' + purchaseOrderId, store_code: store,
          }).catch(() => null);
        }
      }
    }
    const poItems = await listaF(env, 'purchase_order_items',
      { eq: { purchase_order_id: purchaseOrderId, store_code: store } });
    const allReceived = poItems.length > 0 &&
      poItems.every((i) => numF(i.received_quantity) >= numF(i.quantity));
    await atualizar(env, 'purchase_orders', {
      status: allReceived ? 'entregue' : 'parcial',
      is_import: isImport, source_country: sourceCountry,
    }, { id: purchaseOrderId });
    return { ok: true, allReceived };
  }
  if (action === 'update_product_cost') {
    const productId = numF(body.product_id);
    if (!productId) throw erro(400, 'Produto inválido.');
    const costPrice = numF(body.cost_price);
    const markup = body.markup_percentage != null && body.markup_percentage !== ''
      ? numF(body.markup_percentage) : null;
    const patch = {
      cost_price: costPrice,
      cost_method: String(body.cost_method || 'moving_average'),
      cost_updated_at: new Date().toISOString(),
    };
    let appliedPrice = null;
    if (body.apply_price && markup != null && markup >= 0) {
      const salePrice = round2F(costPrice * (1 + markup / 100));
      if (salePrice > 0) { patch.price = salePrice; appliedPrice = salePrice; }
    }
    await atualizar(env, 'product_items', patch, { id: productId });
    return { ok: true, product_id: productId, price: appliedPrice };
  }
  if (action === 'apply_revaluation') {
    const purchaseOrderId = numF(body.purchase_order_id);
    const amount = numF(body.amount);
    if (!purchaseOrderId) throw erro(400, 'Ordem de compra inválida.');
    if (amount <= 0) throw erro(400, 'Informe um valor de reavaliação maior que zero.');
    const items = await listaF(env, 'purchase_order_items',
      { eq: { purchase_order_id: purchaseOrderId, store_code: store } });
    const comProduto = items.filter((i) => i.product_id);
    const totalValor = comProduto.reduce(
      (s, i) => s + (numF(i.total_price) || numF(i.quantity) * numF(i.unit_price)), 0);
    let affected = 0;
    for (const item of comProduto) {
      const prod = await umF(env, 'product_items', { id: numF(item.product_id), store_code: store });
      if (!prod) continue;
      const itemValor = numF(item.total_price) || numF(item.quantity) * numF(item.unit_price);
      const share = totalValor > 0 ? itemValor / totalValor : 1 / comProduto.length;
      const qty = Math.max(1, numF(prod.stock) || numF(item.quantity) || 1);
      const extraUnit = (amount * share) / qty;
      const oldCost = numF(prod.cost_price);
      const newCost = round2F(oldCost + extraUnit);
      await atualizar(env, 'product_items',
        { cost_price: newCost, cost_updated_at: new Date().toISOString() },
        { id: numF(item.product_id) });
      await inserir(env, 'cost_revaluations', {
        product_id: numF(item.product_id), old_cost: oldCost, new_cost: newCost,
        reason: body.reason ? String(body.reason) : 'Reavaliação da ordem #' + purchaseOrderId,
        purchase_order_id: purchaseOrderId, amount: round2F(amount * share),
        method: String(body.method || 'by_value'),
        applied_at: new Date().toISOString(), store_code: store,
      }).catch(() => null);
      affected++;
    }
    return { ok: true, affected };
  }
  if (action === 'run_closing') {
    const period = String(body.period || '');
    if (!period) throw erro(400, 'Período inválido.');
    const prods = await listaF(env, 'product_items',
      { columns: 'stock, cost_price', eq: { store_code: store } });
    const totalQty = prods.reduce((s, p) => s + numF(p.stock), 0);
    const totalValue = prods.reduce((s, p) => s + numF(p.stock) * numF(p.cost_price), 0);
    await inserir(env, 'cost_closings', {
      store_code: store, period, method: String(body.method || 'moving_average'),
      products_count: prods.length, total_qty: totalQty,
      total_cost: round2F(totalValue), total_value: round2F(totalValue),
      notes: 'Fechamento automático (' + prods.length + ' produtos)',
    });
    return { ok: true };
  }
  throw erro(400, 'Ação desconhecida: ' + action);
}

const AUTOMATION_DEFAULTS = {
  replenishment_enabled: false, default_min_stock: 3, auto_create_orders: false,
  payment_sync_enabled: false, payment_allocation_percent: 60,
  payment_source_account_id: null,
};
async function automationConfigF(env, store) {
  const raw = await getSettingF(env, 'automation_config:' + store);
  if (!raw) return { ...AUTOMATION_DEFAULTS };
  try { return { ...AUTOMATION_DEFAULTS, ...JSON.parse(raw) }; }
  catch { return { ...AUTOMATION_DEFAULTS }; }
}
async function automationF(env, body, action, store) {
  if (action === 'getConfig') return { ok: true, config: await automationConfigF(env, store) };
  if (action === 'saveConfig') {
    const merged = { ...(await automationConfigF(env, store)), ...(body.config || {}) };
    await setSettingF(env, 'automation_config:' + store, JSON.stringify(merged));
    return { ok: true };
  }
  if (action === 'setProductMinStock') {
    const productId = numF(body.product_id);
    if (!productId) throw erro(400, 'Produto inválido.');
    await atualizar(env, 'product_items',
      { replenish_min_stock: body.min_stock == null ? null : numF(body.min_stock) },
      { id: productId });
    return { ok: true };
  }
  if (action === 'getReplenishment') {
    const cfg = await automationConfigF(env, store);
    const [products, links, suppliers] = await Promise.all([
      listaF(env, 'product_items', {
        columns: 'id, name, stock, replenish_min_stock, operation_model, currency, price, media',
        eq: { store_code: store, status: 'active', operation_model: 'own_stock' }, order: 'name',
      }),
      listaF(env, 'product_suppliers', { eq: { store_code: store } }),
      listaF(env, 'suppliers', { columns: 'id, name, country, platform', eq: { store_code: store } }),
    ]);
    const supMap = new Map(suppliers.map((s) => [numF(s.id), s]));
    const primary = new Map();
    const byProduct = new Map();
    for (const l of links) {
      const pid = numF(l.product_id);
      if (!byProduct.has(pid)) byProduct.set(pid, []);
      byProduct.get(pid).push(l);
      if (l.is_primary && !primary.has(pid)) primary.set(pid, l);
    }
    const defaultMin = numF(cfg.default_min_stock) || 3;
    const rows = products.map((p) => {
      const pid = numF(p.id);
      const minStock = p.replenish_min_stock != null ? numF(p.replenish_min_stock) : null;
      const effectiveMin = minStock != null ? minStock : defaultMin;
      const stock = numF(p.stock);
      const prim = primary.get(pid);
      const needsOrder = effectiveMin > 0 && stock < effectiveMin;
      return {
        id: pid, name: String(p.name || ''),
        operation_model: String(p.operation_model || 'own_stock'),
        stock, min_stock_set: minStock, effective_min_stock: effectiveMin,
        needs_order: needsOrder,
        suggested_quantity: needsOrder
          ? Math.max(numF(prim && prim.min_order_quantity) || 1, effectiveMin - stock) : 0,
        currency: String(p.currency || 'BRL'), price: numF(p.price),
        media: Array.isArray(p.media) ? p.media : [],
        supplier: prim ? { ...prim, supplier: supMap.get(numF(prim.supplier_id)) || null } : null,
        supplier_count: (byProduct.get(pid) || []).length,
      };
    });
    return { ok: true, config: cfg, products: rows, needs_order: rows.filter((r) => r.needs_order) };
  }
  if (action === 'createReplenishmentOrders') {
    const orders = Array.isArray(body.orders) ? body.orders : [];
    if (!orders.length) throw erro(400, 'Nenhuma ordem para criar.');
    const created = [];
    for (const o of orders) {
      const supplierId = numF(o.supplier_id);
      const items = Array.isArray(o.items) ? o.items : [];
      if (!supplierId || !items.length) continue;
      const supplier = await umF(env, 'suppliers', { id: supplierId, store_code: store });
      if (!supplier) continue;
      const subtotal = items.reduce((s, it) => s + numF(it.quantity) * numF(it.unit_price), 0);
      const header = await inserir(env, 'purchase_orders', {
        supplier_id: supplierId,
        status: body.status ? String(body.status) : 'rascunho',
        order_date: new Date().toISOString().slice(0, 10),
        currency: String(body.currency || 'BRL'),
        subtotal: round2F(subtotal), total_amount: round2F(subtotal),
        shipping_cost: 0, insurance_cost: 0, customs_cost: 0, other_costs: 0,
        notes: String(body.notes || 'Gerada automaticamente pela reposição de estoque.'),
        store_code: store,
      });
      const itemRows = items.map((it) => ({
        purchase_order_id: Number(header[0].id),
        product_id: numF(it.product_id) || null,
        product_name: String(it.product_name || ''),
        quantity: numF(it.quantity) || 1,
        unit_price: numF(it.unit_price),
        total_price: round2F(numF(it.quantity) * numF(it.unit_price)),
        received_quantity: 0,
        notes: it.notes ? String(it.notes) : null, store_code: store,
      }));
      await inserir(env, 'purchase_order_items', itemRows);
      created.push({
        id: Number(header[0].id), order_number: 'OC #' + header[0].id,
        supplier_name: String(supplier.name || ''),
        items: itemRows.length, total: round2F(subtotal),
      });
    }
    return { ok: true, created };
  }
  if (action === 'getProductCreation') {
    const [listings, suppliers, cats] = await Promise.all([
      listaF(env, 'supplier_listings', { eq: { store_code: store }, ordens: [{ col: 'created_at', ascending: false }] }),
      listaF(env, 'suppliers', { eq: { store_code: store } }),
      listaF(env, 'product_categories', { columns: 'id, name', eq: { store_code: store }, order: 'sort_order' }),
    ]);
    const supMap = new Map(suppliers.map((s) => [numF(s.id), s]));
    const unlinked = listings
      .map((l) => ({ ...l, supplier: supMap.get(numF(l.supplier_id)) || null }))
      .filter((l) => !l.product_id);
    return { ok: true, unlinked, categories: cats };
  }
  if (action === 'createProductFromListing') {
    const listingId = numF(body.listing_id);
    if (!listingId) throw erro(400, 'Item inválido.');
    const listing = await umF(env, 'supplier_listings', { id: listingId, store_code: store });
    if (!listing) throw erro(404, 'Item garimpado não encontrado.');
    if (listing.product_id) throw erro(409, 'Este item já está vinculado a um produto.');
    const markup = body.markup_percentage ? numF(body.markup_percentage) : 40;
    const cost = numF(listing.price);
    const currency = String(listing.currency || 'BRL');
    const product = await inserir(env, 'product_items', {
      name: String(listing.product_name || listing.name || ''),
      category_id: body.category_id ? numF(body.category_id) : null,
      status: 'draft', description: String(listing.notes || ''),
      currency, price: round2F(cost * (1 + markup / 100)), stock: 0,
      operation_model: String(body.operation_model || 'dropshipping'),
      discount_enabled: false, media: [], store_code: store,
    });
    await inserir(env, 'product_suppliers', {
      product_id: Number(product[0].id), supplier_id: numF(listing.supplier_id),
      cost_price: cost, markup_percentage: markup, currency,
      supplier_sku: listing.sku ? String(listing.sku) : null,
      supplier_url: listing.url ? String(listing.url) : null,
      min_order_quantity: listing.min_order_qty ? numF(listing.min_order_qty) : null,
      lead_time_days: listing.lead_time_days ? numF(listing.lead_time_days) : null,
      is_primary: true, notes: String(listing.notes || ''), store_code: store,
    }).catch(() => null);
    await atualizar(env, 'supplier_listings',
      { product_id: Number(product[0].id), status: 'vinculado' }, { id: listingId });
    return {
      ok: true, product_id: Number(product[0].id),
      product_name: String(listing.product_name || listing.name || ''),
    };
  }
  if (action === 'getPaymentSync') {
    const cfg = await automationConfigF(env, store);
    const [receivables, rInst, payables, pInst, accounts] = await Promise.all([
      listaF(env, 'receivables', { eq: { store_code: store } }),
      listaF(env, 'receivable_installments', { eq: { store_code: store } }),
      listaF(env, 'payables', { eq: { store_code: store } }),
      listaF(env, 'payable_installments', { eq: { store_code: store }, order: 'due_date' }),
      listaF(env, 'finance_accounts', { eq: { store_code: store, status: 'active' } }),
    ]);
    const rMap = new Map(receivables.map((r) => [numF(r.id), r]));
    const received = rInst.filter((i) => i.status === 'paid').map((i) => ({
      id: numF(i.id), amount: numF(i.amount),
      paid_at: i.paid_at ? String(i.paid_at) : null,
      due_date: i.due_date ? String(i.due_date) : null,
      receivable_id: numF(i.receivable_id),
      description: (rMap.get(numF(i.receivable_id)) || {}).description || 'Recebimento da loja',
    })).sort((a, b) => String(a.paid_at || '').localeCompare(String(b.paid_at || '')));
    const pMap = new Map(payables.map((p) => [numF(p.id), p]));
    const pending = pInst.filter((i) => i.status !== 'paid').map((i) => ({
      id: numF(i.id), payable_id: numF(i.payable_id),
      installment_number: numF(i.installment_number),
      due_date: i.due_date ? String(i.due_date) : null,
      amount: numF(i.amount),
      remaining: round2F(numF(i.amount) - numF(i.paid_amount)),
      description: (pMap.get(numF(i.payable_id)) || {}).description || 'Conta a pagar',
      supplier_name: (pMap.get(numF(i.payable_id)) || {}).supplier_name || null,
    })).sort((a, b) => String(a.due_date || '9999').localeCompare(String(b.due_date || '9999')));
    const totalReceived = round2F(received.reduce((s, i) => s + i.amount, 0));
    const allocationPercent = numF(cfg.payment_allocation_percent) || 60;
    const allocatable = round2F(totalReceived * allocationPercent / 100);
    const totalPending = round2F(pending.reduce((s, i) => s + i.remaining, 0));
    const plan = [];
    let budget = allocatable;
    for (const p of pending) {
      if (budget <= 0) break;
      const pay = Math.min(p.remaining, budget);
      plan.push({ installment_id: p.id, amount: round2F(pay), payable_id: p.payable_id, description: p.description });
      budget = round2F(budget - pay);
    }
    return {
      ok: true, config: cfg, received, total_received: totalReceived,
      allocatable, allocation_percent: allocationPercent,
      pending, total_pending: totalPending, plan, accounts,
    };
  }
  if (action === 'applyPaymentSync') {
    const payments = Array.isArray(body.payments) ? body.payments : [];
    if (!payments.length) throw erro(400, 'Nenhum pagamento selecionado.');
    const accountId = numF(body.account_id);
    if (!accountId) throw erro(400, 'Selecione a conta bancária para pagar o fornecedor.');
    const done = [];
    for (const raw of payments) {
      const instId = numF(raw.installment_id);
      const amount = numF(raw.amount);
      if (!instId || amount <= 0) continue;
      const inst = await umF(env, 'payable_installments', { id: instId, store_code: store });
      if (!inst || inst.status === 'paid') continue;
      const payableId = numF(inst.payable_id);
      const parent = await umF(env, 'payables', { id: payableId, store_code: store });
      if (!parent) continue;
      const finalPaid = Math.min(numF(inst.amount), round2F(numF(inst.paid_amount) + amount));
      const newStatus = finalPaid >= numF(inst.amount) ? 'paid' : 'partial';
      await atualizar(env, 'payable_installments', {
        paid_amount: round2F(finalPaid), status: newStatus,
        paid_at: newStatus === 'paid' ? new Date().toISOString() : (inst.paid_at ?? null),
        account_id: accountId,
      }, { id: instId });
      await inserir(env, 'finance_transactions', {
        account_id: accountId, type: 'out', category: 'pagar',
        reference_type: 'payable', reference_id: String(instId),
        description: strF(parent.description, 'Pagamento fornecedor') +
          ' - Parcela ' + inst.installment_number,
        amount: round2F(finalPaid - numF(inst.paid_amount)),
        date: new Date().toISOString().slice(0, 10), store_code: store,
      });
      const allInst = await listaF(env, 'payable_installments',
        { eq: { payable_id: payableId, store_code: store } });
      await atualizar(env, 'payables', { status: parentStatusF(allInst) }, { id: payableId });
      done.push({
        id: instId, amount: round2F(finalPaid - numF(inst.paid_amount)),
        description: String(parent.description || ''),
      });
    }
    return { ok: true, paid: done };
  }
  throw erro(400, 'Ação inválida: ' + action);
}

// Dropshipping: status + gerar OC por fornecedor primário (a RPC do
// Supabase process_dropshipping_for_order reimplementada aqui).
async function processarDropshippingF(env, orderId) {
  const order = await umF(env, 'order_headers', { id: orderId });
  if (!order) throw erro(404, 'Pedido não encontrado.');
  const existentes = await listaF(env, 'purchase_orders', { eq: { source_order_id: orderId } });
  if (existentes.length)
    return { ok: true, po_ids: existentes.map((p) => numF(p.id)), ja_processado: true };
  const store = String(order.store_code || 'moto');
  const items = await listaF(env, 'order_items', { eq: { order_id: orderId } });
  const links = await listaF(env, 'product_suppliers',
    { eq: { store_code: store, is_primary: true } });
  const linkMap = new Map(links.map((l) => [String(l.product_id), l]));
  const porFornecedor = new Map();
  const semFornecedor = [];
  for (const item of items) {
    const link = linkMap.get(String(item.product_id));
    if (!link) { semFornecedor.push(String(item.product_name || '')); continue; }
    const sid = numF(link.supplier_id);
    if (!porFornecedor.has(sid)) porFornecedor.set(sid, []);
    porFornecedor.get(sid).push({ item, link });
  }
  const poIds = [];
  for (const [supplierId, grupo] of porFornecedor) {
    const total = grupo.reduce((s, g) =>
      s + numF(g.item.quantity) * (numF(g.link.cost_price) + numF(g.link.freight_cost)), 0);
    const ordem = await inserir(env, 'purchase_orders', {
      supplier_id: supplierId, status: 'rascunho',
      order_date: new Date().toISOString().slice(0, 10),
      currency: 'BRL', total_amount: round2F(total),
      source_order_id: String(orderId),
      notes: 'Dropshipping do pedido #' + orderId, store_code: store,
    });
    await inserir(env, 'purchase_order_items', grupo.map((g) => ({
      purchase_order_id: Number(ordem[0].id),
      product_id: numF(g.item.product_id) || null,
      product_name: String(g.item.product_name || ''),
      quantity: numF(g.item.quantity) || 1,
      unit_price: round2F(numF(g.link.cost_price) + numF(g.link.freight_cost)),
      total_price: round2F(numF(g.item.quantity) *
        (numF(g.link.cost_price) + numF(g.link.freight_cost))),
      received_quantity: 0, store_code: store,
    })));
    poIds.push(Number(ordem[0].id));
  }
  await inserir(env, 'fulfillment_processed', {
    order_id: orderId, po_ids: poIds, store_code: store,
  }).catch(() => null);
  return { ok: true, po_ids: poIds, missing_supplier_items: semFornecedor };
}
async function dropshippingF(env, body, action) {
  if (action === 'processOrder') {
    const orderId = numF(body.order_id);
    if (!orderId) throw erro(400, 'ID do pedido inválido.');
    return processarDropshippingF(env, orderId);
  }
  if (action === 'processPending') {
    const orders = await listaF(env, 'order_headers',
      { columns: 'id, status', eq: { status: 'paid' }, order: 'id' });
    const processed = [];
    for (const o of orders) {
      const pos = await listaF(env, 'purchase_orders', { eq: { source_order_id: numF(o.id) } });
      if (pos.length) continue;
      const r = await processarDropshippingF(env, numF(o.id)).catch(() => null);
      if (r) processed.push({ order_id: numF(o.id), po_ids: r.po_ids || [] });
    }
    return { ok: true, processed };
  }
  if (action === 'status') {
    const orderId = numF(body.order_id);
    if (!orderId) throw erro(400, 'ID do pedido inválido.');
    const order = await umF(env, 'order_headers', { id: orderId });
    if (!order) throw erro(404, 'Pedido não encontrado.');
    const store = String(order.store_code || 'moto');
    const [pos, items, links] = await Promise.all([
      listaF(env, 'purchase_orders', { eq: { source_order_id: orderId }, order: 'id' }),
      listaF(env, 'order_items', { eq: { order_id: orderId } }),
      listaF(env, 'product_suppliers', { eq: { store_code: store, is_primary: true } }),
    ]);
    const supplierIds = [...new Set(pos.map((p) => numF(p.supplier_id)).filter(Boolean))];
    const sups = supplierIds.length
      ? await listaF(env, 'suppliers', { filtros: [{ col: 'id', op: 'in', val: supplierIds }] }) : [];
    const supMap = new Map(sups.map((s) => [numF(s.id), s]));
    const productIds = items.map((i) => numF(i.product_id)).filter(Boolean);
    const prods = productIds.length
      ? await listaF(env, 'product_items', {
          columns: 'id, operation_model, price, cost_price',
          filtros: [{ col: 'id', op: 'in', val: productIds }],
        }) : [];
    const prodMap = new Map(prods.map((p) => [numF(p.id), p]));
    const linkMap = new Map(links.map((l) => [String(l.product_id), l]));
    const itemBreakdown = items.map((i) => {
      const prod = prodMap.get(numF(i.product_id)) || {};
      const model = String(prod.operation_model || 'dropshipping');
      const link = linkMap.get(String(i.product_id));
      const hasSupplier = Boolean(link);
      const needsSupplier = model === 'dropshipping' || (model === 'own_stock' && hasSupplier);
      const salePrice = numF(prod.price);
      const dropCost = link ? numF(link.cost_price) + numF(link.freight_cost) : 0;
      return {
        product_id: numF(i.product_id),
        product_name: String(i.product_name || ''),
        quantity: numF(i.quantity),
        operation_model: model,
        has_primary_supplier: hasSupplier,
        fulfilled_by: model === 'own_stock' ? 'estoque_proprio' : 'dropshipping',
        missing_supplier: needsSupplier && !hasSupplier,
        sale_price: salePrice, real_cost: numF(prod.cost_price),
        drop_cost: dropCost,
        margin_percent: salePrice > 0 && dropCost > 0
          ? Number((((salePrice - dropCost) / salePrice) * 100).toFixed(1)) : 0,
      };
    });
    const poIdList = pos.map((p) => numF(p.id));
    const poItems = poIdList.length
      ? await listaF(env, 'purchase_order_items',
          { filtros: [{ col: 'purchase_order_id', op: 'in', val: poIdList }] }) : [];
    const itemsByPo = new Map();
    for (const it of poItems) {
      const k = numF(it.purchase_order_id);
      if (!itemsByPo.has(k)) itemsByPo.set(k, []);
      itemsByPo.get(k).push({
        product_name: String(it.product_name || ''),
        quantity: numF(it.quantity),
        unit_price: numF(it.unit_price), total_price: numF(it.total_price),
      });
    }
    return {
      ok: true, order_id: orderId, order_status: String(order.status),
      items: itemBreakdown,
      generated: pos.map((p) => {
        const sup = supMap.get(numF(p.supplier_id)) || {};
        return {
          po_id: numF(p.id), order_number: String(p.order_number || ''),
          supplier_id: numF(p.supplier_id),
          supplier_name: String(sup.name || 'Fornecedor'),
          supplier_email: String(sup.contact_email || ''),
          supplier_phone: String(sup.contact_phone || ''),
          supplier_website: String(sup.website_url || ''),
          status: String(p.status || ''), total: numF(p.total_amount),
          items: itemsByPo.get(numF(p.id)) || [],
        };
      }),
      replenishment: [],
      missing_supplier_items: itemBreakdown.filter((i) => i.missing_supplier)
        .map((i) => i.product_name).filter(Boolean),
    };
  }
  throw erro(400, 'Ação inválida: ' + action);
}

// Canais (sales-channels): cadastro no Neon; chave só criptografada
// (material do canais.cjs) e nunca devolvida — só os 4 últimos.
async function salesChannelsF(env, body, action) {
  const sitePublico = (s) => ({
    id: Number(s.id),
    channelType: String(s.channel_type || 'sales'),
    channelKey: String(s.channel_key || ''),
    name: String(s.name || ''),
    siteUrl: String(s.site_url || ''),
    siteId: String(s.site_id || ''),
    apiKeyLast4: String(s.api_key_last4 || ''),
    hasKey: Boolean(s.api_key_last4),
    affectedTables: Array.isArray(s.affected_tables) ? s.affected_tables : [],
    codeSnippet: String(s.code_snippet || ''),
    enabled: s.enabled !== false,
    isPrimary: Boolean(s.is_primary),
    lastSyncedAt: s.last_synced_at || null,
    updatedAt: s.updated_at || null,
  });
  if (action === 'list') {
    const rows = await listaF(env, 'channel_sites', {
      eq: { channel_type: 'sales' },
      ordens: [{ col: 'is_primary', ascending: false }, { col: 'id', ascending: true }],
    });
    const seen = new Set();
    const channels = [];
    for (const c of rows) {
      const key = String(c.channel_key || '');
      if (!key || seen.has(key)) continue;
      seen.add(key);
      channels.push({
        key, name: String(c.name || key),
        siteUrl: String(c.site_url || ''), siteId: String(c.site_id || ''),
        apiKeyLast4: String(c.api_key_last4 || ''),
        hasKey: Boolean(c.api_key_last4),
        enabled: c.enabled !== false, updatedAt: c.updated_at || null,
      });
    }
    return { ok: true, channels };
  }
  if (action === 'list_sites') {
    const rows = await listaF(env, 'channel_sites', {
      ordens: [
        { col: 'channel_type', ascending: true },
        { col: 'channel_key', ascending: true },
        { col: 'id', ascending: true },
      ],
    });
    return { ok: true, sites: rows.map(sitePublico) };
  }
  if (action === 'save' || action === 'save_site') {
    const channelKey = strF(body.channel_key);
    if (!channelKey) throw erro(400, 'Informe o canal do site.');
    const payload = {
      channel_type: String(body.channel_type || 'sales'),
      channel_key: channelKey,
      name: strF(body.name) || channelKey,
      site_url: strF(body.site_url) || null,
      site_id: strF(body.site_id) || null,
    };
    if (action === 'save_site') {
      if (!strF(body.name)) throw erro(400, 'Informe um nome para o site.');
      payload.affected_tables = Array.isArray(body.affected_tables)
        ? body.affected_tables.map(String).filter(Boolean) : ['products'];
      payload.code_snippet = typeof body.code_snippet === 'string' ? body.code_snippet : null;
      payload.enabled = body.enabled === undefined ? true : Boolean(body.enabled);
      payload.is_primary = Boolean(body.is_primary);
    }
    if (typeof body.api_key === 'string' && body.api_key.trim()) {
      payload.api_key_encrypted = await cifrarCredencialCanal(env, body.api_key.trim());
      payload.api_key_last4 = body.api_key.trim().slice(-4);
    }
    let id = numF(body.id);
    if (!id && action === 'save') {
      const atual = await listaF(env, 'channel_sites', {
        eq: { channel_type: 'sales', channel_key: channelKey },
        ordens: [{ col: 'is_primary', ascending: false }, { col: 'id', ascending: true }],
        limit: 1,
      });
      id = atual.length ? numF(atual[0].id) : 0;
      if (!id) {
        payload.affected_tables = ['products', 'categories', 'contacts', 'orders', 'inbox'];
        payload.enabled = true;
        payload.is_primary = true;
      }
    }
    if (id) {
      await atualizar(env, 'channel_sites', payload, { id });
      return { ok: true, id };
    }
    const rows = await inserir(env, 'channel_sites', payload);
    return { ok: true, id: Number(rows[0].id) };
  }
  if (action === 'clear_key' || action === 'clear_site_key') {
    const patch = { api_key_encrypted: null, api_key_last4: null };
    if (action === 'clear_site_key') await atualizar(env, 'channel_sites', patch, { id: numF(body.id) });
    else {
      const rows = await listaF(env, 'channel_sites',
        { eq: { channel_type: 'sales', channel_key: strF(body.channel_key) } });
      for (const r of rows) await atualizar(env, 'channel_sites', patch, { id: numF(r.id) });
    }
    return { ok: true };
  }
  if (action === 'touch_site') {
    await atualizar(env, 'channel_sites',
      { last_synced_at: new Date().toISOString() }, { id: numF(body.id) });
    return { ok: true };
  }
  if (action === 'list_site_versions') {
    const id = numF(body.id);
    const rows = await listaF(env, 'channel_site_code_versions', {
      eq: { site_id: id }, ordens: [{ col: 'created_at', ascending: false }], limit: 50,
    });
    return {
      ok: true,
      versions: rows.map((v) => ({
        id: Number(v.id), siteId: Number(v.site_id),
        note: String(v.note || ''), createdAt: v.created_at,
        code: String(v.code || ''), length: String(v.code || '').length,
      })),
    };
  }
  if (action === 'save_site_code') {
    const id = numF(body.id);
    if (!id) throw erro(400, 'Site inválido.');
    const code = typeof body.code === 'string' ? body.code : '';
    await atualizar(env, 'channel_sites', { code_snippet: code }, { id });
    const version = await inserir(env, 'channel_site_code_versions', {
      site_id: id, channel_site_id: id, code,
      note: strF(body.note) || null,
    });
    return { ok: true, versionId: Number(version[0].id), createdAt: version[0].created_at };
  }
  if (action === 'restore_site_version') {
    const id = numF(body.id);
    const versionId = numF(body.version_id);
    if (!id || !versionId) throw erro(400, 'Versão inválida.');
    const version = await umF(env, 'channel_site_code_versions', { id: versionId, site_id: id });
    if (!version) throw erro(404, 'Versão não encontrada.');
    const code = String(version.code || '');
    await atualizar(env, 'channel_sites', { code_snippet: code }, { id });
    await inserir(env, 'channel_site_code_versions', {
      site_id: id, channel_site_id: id, code,
      note: 'Restaurado da versão #' + versionId,
    });
    return { ok: true };
  }
  if (action === 'delete_site') {
    const id = numF(body.id);
    await excluir(env, 'channel_site_code_versions', { site_id: id }).catch(() => null);
    await excluir(env, 'channel_sites', { id });
    return { ok: true };
  }
  if (action === 'test' || action === 'test_site') {
    // Teste real de conexão é o channel-sync (testar-conexao); aqui só o
    // estado do cadastro, sem fingir que falou com o canal.
    const rows = action === 'test_site'
      ? [await umF(env, 'channel_sites', { id: numF(body.id) })].filter(Boolean)
      : await listaF(env, 'channel_sites',
          { eq: { channel_type: 'sales', channel_key: strF(body.channel_key || 'wix') }, limit: 1 });
    const site = rows[0];
    if (!site) return { ok: false, error: 'Canal não encontrado. Salve o canal antes de testar.' };
    const enc = await sql(env,
      'select api_key_encrypted from channel_sites where id = $1', [numF(site.id)]);
    if (!enc.length || !enc[0].api_key_encrypted)
      return { ok: false, error: 'Nenhuma chave salva para este canal. Cadastre a credencial e tente de novo.' };
    if (String(site.channel_key) === 'wix' && !site.site_id)
      return { ok: false, error: 'Informe o ID do site (Wix Site ID).' };
    return {
      ok: true,
      message: 'Cadastro do canal completo. Para testar a conexão de verdade, use "Testar conexão" do canal.',
    };
  }
  throw erro(400, 'Ação desconhecida: ' + action);
}

async function blingCredsF(env, channelId) {
  let row = null;
  if (channelId) {
    const rows = await sql(env,
      'select id, site_id, api_key_encrypted, api_key_last4 from channel_sites where id = $1',
      [channelId]);
    row = rows[0] || null;
  }
  if (!row) {
    const rows = await sql(env,
      "select id, site_id, api_key_encrypted, api_key_last4 from channel_sites " +
      "where channel_key = 'bling' order by is_primary desc, id asc limit 1", []);
    row = rows[0] || null;
  }
  if (!row) return null;
  const claro = await abrirCredencialCanal(env, row.api_key_encrypted);
  const creds = { clientId: String(row.site_id || ''), clientSecret: '', accessToken: '', refreshToken: '', expiresAt: 0 };
  if (claro.trim().startsWith('{')) {
    try {
      const obj = JSON.parse(claro);
      creds.clientId = String(obj.client_id || creds.clientId);
      creds.clientSecret = String(obj.client_secret || '');
      creds.accessToken = String(obj.access_token || '');
      creds.refreshToken = String(obj.refresh_token || '');
      creds.expiresAt = numF(obj.expires_at);
    } catch { creds.clientSecret = claro.trim(); }
  } else if (claro.trim()) creds.clientSecret = claro.trim();
  return { row, creds };
}
async function blingSalvarF(env, id, creds) {
  const texto = JSON.stringify({
    client_id: creds.clientId, client_secret: creds.clientSecret,
    access_token: creds.accessToken, refresh_token: creds.refreshToken,
    expires_at: creds.expiresAt,
  });
  await atualizar(env, 'channel_sites', {
    api_key_encrypted: await cifrarCredencialCanal(env, texto),
    api_key_last4: texto.slice(-4),
    site_id: creds.clientId || null,
  }, { id });
}
async function blingTokenF(creds, params) {
  const form = new URLSearchParams(params);
  const res = await fetch('https://www.bling.com.br/Api/v3/oauth/token', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Authorization: 'Basic ' + btoa(creds.clientId + ':' + creds.clientSecret),
    },
    body: form,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token)
    throw erro(400, 'Bling recusou a troca do código: ' +
      ((data.error && (data.error.description || data.error.type)) || data.error || ('HTTP ' + res.status)));
  return {
    ...creds,
    accessToken: String(data.access_token),
    refreshToken: String(data.refresh_token || creds.refreshToken || ''),
    expiresAt: Date.now() + numF(data.expires_in || 21600) * 1000,
  };
}
async function blingOauthF(env, body, action) {
  const achado = await blingCredsF(env, numF(body.channel_id));
  if (!achado) throw erro(400, 'Salve o canal Bling antes de autorizar o acesso.');
  const { row, creds } = achado;
  if (action === 'status') {
    let atual = creds;
    if (atual.accessToken && atual.expiresAt <= Date.now() && atual.refreshToken) {
      try {
        atual = await blingTokenF(atual, { grant_type: 'refresh_token', refresh_token: atual.refreshToken });
        await blingSalvarF(env, numF(row.id), atual);
      } catch { /* reporta o estado vencido */ }
    }
    const authorized = Boolean(atual.accessToken) && atual.expiresAt > Date.now();
    return {
      ok: true, authorized,
      expires_at: authorized ? new Date(atual.expiresAt).toISOString() : null,
      has_client_id: Boolean(atual.clientId),
      has_secret: Boolean(atual.clientSecret),
      channel_id: Number(row.id),
    };
  }
  if (action === 'auth_url') {
    if (!creds.clientId)
      throw erro(400, 'Informe o Client ID do aplicativo do Bling e salve o canal.');
    const url = 'https://www.bling.com.br/Api/v3/oauth/authorize?response_type=code&client_id=' +
      encodeURIComponent(creds.clientId) + '&state=' + crypto.randomUUID();
    return { ok: true, url };
  }
  if (action === 'exchange') {
    const code = strF(body.code);
    if (!code) throw erro(400, 'Cole o código de autorização que apareceu no endereço.');
    if (!creds.clientId || !creds.clientSecret)
      throw erro(400, 'Informe o Client ID e o Client Secret do aplicativo do Bling e salve o canal antes de autorizar.');
    const autorizado = await blingTokenF(creds, { grant_type: 'authorization_code', code });
    await blingSalvarF(env, numF(row.id), autorizado);
    return { ok: true, authorized: true, expires_at: new Date(autorizado.expiresAt).toISOString() };
  }
  if (action === 'disconnect') {
    await blingSalvarF(env, numF(row.id),
      { ...creds, accessToken: '', refreshToken: '', expiresAt: 0 });
    return { ok: true, authorized: false };
  }
  throw erro(400, 'Ação desconhecida: ' + action);
}

// WhatsApp: config/eventos/conversas no Neon; envio pelo provedor
// configurado (Z-API/Evolution/360dialog/Twilio), igual à Edge Function.
// Segredos do provedor ficam em settings (whatsapp_fields) e NÃO saem
// na leitura pública de settings nem no get_config (só mascarados).
const WA_PROVIDERS = [
  { key: 'zapi', name: 'Z-API', hint: 'Usa um chip comum por QR Code. Rápido de ligar.',
    fields: [
      { key: 'instance', label: 'Instance ID', required: true, secret: false },
      { key: 'token', label: 'Token', required: true, secret: true },
      { key: 'clientToken', label: 'Client-Token (opcional)', required: false, secret: true },
    ] },
  { key: 'evolution', name: 'Evolution API (open source)',
    hint: 'Usa um chip comum por QR Code. Self-hosted, sem custo de mensageria.',
    fields: [
      { key: 'baseUrl', label: 'URL do servidor Evolution', required: true, secret: false },
      { key: 'instance', label: 'Instância', required: true, secret: false },
      { key: 'apiKey', label: 'API Key', required: true, secret: true },
    ] },
  { key: '360dialog', name: '360dialog',
    hint: 'Provedor oficial (WhatsApp Business API). Exige número aprovado.',
    fields: [
      { key: 'apiKey', label: 'D360 API Key', required: true, secret: true },
      { key: 'phoneNumberId', label: 'Phone Number ID', required: true, secret: false },
    ] },
  { key: 'twilio', name: 'Twilio',
    hint: 'Provedor global. Ótimo para escala, configuração em minutos.',
    fields: [
      { key: 'accountSid', label: 'Account SID', required: true, secret: false },
      { key: 'authToken', label: 'Auth Token', required: true, secret: true },
      { key: 'fromNumber', label: 'Número remetente (ex: +14155238886)', required: true, secret: false },
    ] },
];
const WA_EVENTS = {
  order_paid: { label: 'Pedido pago', description: 'Enviado ao cliente quando o pedido é confirmado como pago.', enabled: false,
    template: 'Olá {nome}, seu pedido #{ref} na {loja} foi confirmado! Valor: {valor}. Qualquer dúvida, é só responder por aqui.' },
  supplier_order: { label: 'Ordem de compra ao fornecedor', description: 'Enviado ao fornecedor quando a ordem de compra é disparada.', enabled: false,
    template: 'Olá {nome}, aqui é da {loja}. Estamos enviando a ordem de compra #{ref} no valor de {valor}. Pode confirmar o recebimento e o prazo de entrega?' },
  installment_due: { label: 'Parcela a vencer', description: 'Lembrete de parcela próxima do vencimento.', enabled: false,
    template: 'Olá {nome}, lembrando que a parcela {ref} no valor de {valor} vence em {vencimento}. Se já pagou, pode desconsiderar.' },
  cart_abandoned: { label: 'Carrinho abandonado', description: 'Lembrete para quem deixou itens no carrinho.', enabled: false,
    template: 'Olá {nome}, vi que você deixou itens no carrinho da {loja}. Quer que eu te ajude a finalizar?' },
};
const waPhone = (raw) => String(raw || '').replace(/[^0-9]/g, '');
async function waConfigF(env) {
  const [provider, phone, enabled, token, fieldsRaw] = await Promise.all([
    getSettingF(env, 'whatsapp_provider'), getSettingF(env, 'whatsapp_phone'),
    getSettingF(env, 'whatsapp_enabled'), getSettingF(env, 'whatsapp_webhook_token'),
    getSettingF(env, 'whatsapp_fields'),
  ]);
  let fields = {};
  if (fieldsRaw) { try { fields = JSON.parse(fieldsRaw); } catch { fields = {}; } }
  return {
    provider: provider || 'none', phone: phone || '',
    enabled: enabled === 'true', token: token || '', fields,
  };
}
async function waEventsF(env) {
  const raw = await getSettingF(env, 'whatsapp_events');
  let saved = {};
  if (raw) { try { saved = JSON.parse(raw); } catch { saved = {}; } }
  const out = {};
  for (const key of Object.keys(WA_EVENTS)) {
    const def = WA_EVENTS[key];
    const custom = saved[key] || {};
    out[key] = {
      label: def.label, description: def.description,
      enabled: custom.enabled !== undefined ? Boolean(custom.enabled) : def.enabled,
      template: custom.template || def.template,
    };
  }
  return out;
}
async function waSendF(provider, fields, to, message) {
  const phone = waPhone(to);
  if (!phone) throw erro(400, 'Número de destino inválido.');
  if (provider === 'zapi') {
    const headers = { 'Content-Type': 'application/json' };
    if (fields.clientToken) headers['Client-Token'] = fields.clientToken;
    const res = await fetch(
      'https://api.z-api.io/instances/' + fields.instance + '/token/' + fields.token + '/send-text',
      { method: 'POST', headers, body: JSON.stringify({ phone, message }) });
    if (!res.ok) throw erro(502, 'Z-API: ' + (await res.text()).slice(0, 300));
    return;
  }
  if (provider === 'evolution') {
    const base = String(fields.baseUrl || '').replace(/\/+$/, '');
    const res = await fetch(base + '/message/sendText/' + fields.instance, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: fields.apiKey || '' },
      body: JSON.stringify({ number: phone, text: message }),
    });
    if (!res.ok) throw erro(502, 'Evolution: ' + (await res.text()).slice(0, 300));
    return;
  }
  if (provider === '360dialog') {
    const res = await fetch('https://waba-v2.360dialog.io/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'D360-API-KEY': fields.apiKey || '' },
      body: JSON.stringify({
        messaging_product: 'whatsapp', recipient_type: 'individual',
        to: phone, type: 'text', text: { body: message },
      }),
    });
    if (!res.ok) throw erro(502, '360dialog: ' + (await res.text()).slice(0, 300));
    return;
  }
  if (provider === 'twilio') {
    const form = new URLSearchParams({
      From: 'whatsapp:' + fields.fromNumber, To: 'whatsapp:+' + phone, Body: message,
    });
    const res = await fetch(
      'https://api.twilio.com/2010-04-01/Accounts/' + fields.accountSid + '/Messages.json', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Authorization: 'Basic ' + btoa(fields.accountSid + ':' + fields.authToken),
        },
        body: form,
      });
    if (!res.ok) throw erro(502, 'Twilio: ' + (await res.text()).slice(0, 300));
    return;
  }
  throw erro(400, 'Nenhum provedor de WhatsApp configurado.');
}
async function waContactF(env, phoneRaw, name, storeCode) {
  const digits = waPhone(phoneRaw);
  if (!digits) return null;
  const found = await listaF(env, 'contacts', {
    columns: 'id, store_code',
    filtros: [{ col: 'phone', op: 'in', val: [digits, '+' + digits] }], limit: 1,
  });
  if (found.length) return found[0];
  const created = await inserir(env, 'contacts', {
    name: name || ('WhatsApp +' + digits), phone: '+' + digits,
    plataforma: 'CRM,WhatsApp', canal: 'WhatsApp', contact_type: 'cliente',
    source: 'whatsapp', status: 'ativo', external_source: 'whatsapp',
    external_id: digits, store_code: storeCode || 'moto',
  });
  return created[0] || null;
}
async function waLogF(env, p) {
  await inserir(env, 'crm_interactions', {
    contact_id: p.contactId ?? null, type: 'whatsapp', content: p.message,
    direction: p.direction, phone: p.phone || null,
    read_at: p.direction === 'out' ? new Date().toISOString() : null,
    external_source: 'whatsapp', external_id: p.externalId || null,
    store_code: p.storeCode || 'moto',
  }).catch(() => null);
}
async function whatsappWebhook(env, body) {
  const cfg = await waConfigF(env);
  const provided = String(body.token || '');
  if (!cfg.token || provided !== cfg.token)
    throw erro(401, 'Token do webhook inválido.');
  let phone = ''; let name = ''; let message = ''; let externalId = '';
  if (body.phone && (body.text || body.message)) {
    phone = String(body.phone);
    name = String(body.senderName || body.name || '');
    message = String((body.text && body.text.message) || body.message || '');
    externalId = String(body.messageId || '');
  } else if (body.data && body.data.key && body.data.key.remoteJid) {
    const msg = body.data.message || {};
    phone = String(body.data.key.remoteJid);
    name = String(body.data.pushName || '');
    message = String(msg.conversation ||
      (msg.extendedTextMessage && msg.extendedTextMessage.text) || '');
    externalId = String(body.data.key.id || '');
  } else if (body.From) {
    phone = String(body.From).replace('whatsapp:', '');
    name = String(body.ProfileName || '');
    message = String(body.Body || '');
    externalId = String(body.MessageSid || '');
  } else {
    phone = String(body.phone || body.from || '');
    name = String(body.name || '');
    message = String(body.message || body.body || body.text || '');
    externalId = String(body.externalId || body.id || '');
  }
  if (!phone || !message) return { ok: true, ignored: true };
  const storeCode = String(body.storeCode || 'moto');
  const contact = await waContactF(env, phone, name, storeCode);
  await waLogF(env, {
    contactId: contact ? Number(contact.id) : null,
    phone: '+' + waPhone(phone), message, direction: 'in',
    storeCode: (contact && contact.store_code) || storeCode, externalId,
  });
  return { ok: true };
}
async function whatsappF(req, env, body, action) {
  const webhookUrl = new URL(req.url).origin + '/api/invoke/whatsapp';
  if (action === 'providers') return { ok: true, providers: WA_PROVIDERS };
  if (action === 'get_config') {
    const cfg = await waConfigF(env);
    const spec = WA_PROVIDERS.find((p) => p.key === cfg.provider);
    const fields = {};
    for (const f of spec ? spec.fields : []) {
      const v = cfg.fields[f.key];
      fields[f.key] = v ? (f.secret ? '••••••••' : v) : '';
    }
    return {
      ok: true, provider: cfg.provider, phone: cfg.phone, enabled: cfg.enabled,
      hasToken: Boolean(cfg.token), webhookUrl, fields,
    };
  }
  if (action === 'save_config') {
    await setSettingF(env, 'whatsapp_provider', String(body.provider || 'none'));
    await setSettingF(env, 'whatsapp_phone', String(body.phone || ''));
    await setSettingF(env, 'whatsapp_enabled', body.enabled === true ? 'true' : 'false');
    if (!(await getSettingF(env, 'whatsapp_webhook_token')))
      await setSettingF(env, 'whatsapp_webhook_token', crypto.randomUUID().replace(/-/g, ''));
    const cfg = await waConfigF(env);
    const current = { ...cfg.fields };
    for (const [k, v] of Object.entries(body.fields || {}))
      if (v !== undefined && v !== null && v !== '••••••••') current[k] = String(v);
    await setSettingF(env, 'whatsapp_fields', JSON.stringify(current));
    return { ok: true };
  }
  if (action === 'test') {
    const cfg = await waConfigF(env);
    const spec = WA_PROVIDERS.find((p) => p.key === cfg.provider);
    if (!spec) return { ok: false, error: 'Selecione um provedor.' };
    const missing = spec.fields.filter((f) => f.required && !cfg.fields[f.key]).map((f) => f.label);
    if (missing.length) return { ok: false, error: 'Campos faltando: ' + missing.join(', ') };
    return { ok: true, message: 'Configuração da ' + spec.name + ' parece completa.' };
  }
  if (action === 'connect_qr') {
    const cfg = await waConfigF(env);
    if (cfg.provider === 'zapi') {
      if (!cfg.fields.instance || !cfg.fields.token)
        return { ok: false, error: 'Preencha Instance ID e Token da Z-API.' };
      const headers = {};
      if (cfg.fields.clientToken) headers['Client-Token'] = cfg.fields.clientToken;
      const res = await fetch('https://api.z-api.io/instances/' + cfg.fields.instance +
        '/token/' + cfg.fields.token + '/qr-image', { headers });
      const text = await res.text();
      if (!res.ok) return { ok: false, error: 'Z-API: ' + text.slice(0, 300) };
      let qr = String(text || '').trim();
      try { const p = JSON.parse(text); qr = String(p.value || p.qr || p.base64 || ''); } catch { /* imagem direta */ }
      if (qr && !qr.startsWith('data:')) qr = 'data:image/png;base64,' + qr;
      return { ok: true, qr };
    }
    if (cfg.provider === 'evolution') {
      const base = String(cfg.fields.baseUrl || '').replace(/\/+$/, '');
      if (!base || !cfg.fields.instance)
        return { ok: false, error: 'Preencha a URL da Evolution e a instância.' };
      const res = await fetch(base + '/instance/connect/' + cfg.fields.instance,
        { headers: { apikey: cfg.fields.apiKey || '' } });
      const text = await res.text();
      if (!res.ok) return { ok: false, error: 'Evolution: ' + text.slice(0, 300) };
      let payload = {};
      try { payload = JSON.parse(text); } catch { payload = {}; }
      const b64 = String(payload.base64 || (payload.qrcode && payload.qrcode.base64) || '');
      const code = String(payload.code || (payload.qrcode && payload.qrcode.code) || '');
      return {
        ok: true,
        qr: b64 ? (b64.startsWith('data:') ? b64 : 'data:image/png;base64,' + b64) : '',
        code,
      };
    }
    return { ok: false, error: 'Este provedor não usa QR Code (é oficial).' };
  }
  if (action === 'events') return { ok: true, events: await waEventsF(env) };
  if (action === 'save_events') {
    const incoming = body.events || {};
    const current = await waEventsF(env);
    const next = {};
    for (const key of Object.keys(WA_EVENTS)) {
      const item = incoming[key] || {};
      next[key] = {
        enabled: item.enabled !== undefined ? Boolean(item.enabled) : current[key].enabled,
        template: item.template || current[key].template,
      };
    }
    await setSettingF(env, 'whatsapp_events', JSON.stringify(next));
    return { ok: true };
  }
  if (action === 'send' || action === 'test_send') {
    const cfg = await waConfigF(env);
    if (cfg.provider === 'none') return { ok: false, error: 'Configure um provedor de WhatsApp.' };
    const to = String(body.to || '');
    const message = String(body.message || '') ||
      (action === 'test_send'
        ? 'Teste de conexão do WhatsApp — se você recebeu esta mensagem, a integração está funcionando.'
        : '');
    if (!to || !message) return { ok: false, error: 'Informe o número e a mensagem.' };
    await waSendF(cfg.provider, cfg.fields, to, message);
    let contactId = body.contactId != null ? numF(body.contactId) : null;
    let storeCode = String(body.storeCode || 'moto');
    if (!contactId) {
      const contact = await waContactF(env, to, String(body.name || ''), storeCode);
      if (contact) { contactId = Number(contact.id); storeCode = contact.store_code || storeCode; }
    }
    await waLogF(env, {
      contactId, phone: '+' + waPhone(to), message, direction: 'out', storeCode,
    });
    return { ok: true };
  }
  if (action === 'notify') {
    const events = await waEventsF(env);
    const ev = events[String(body.event || '')];
    if (!ev) return { ok: false, error: 'Evento desconhecido.' };
    if (!ev.enabled) return { ok: true, skipped: 'Evento desativado.' };
    const cfg = await waConfigF(env);
    if (cfg.provider === 'none' || !cfg.enabled)
      return { ok: true, skipped: 'WhatsApp não conectado.' };
    const to = String(body.to || '');
    if (!waPhone(to)) return { ok: true, skipped: 'Sem telefone.' };
    const ctx = body.context || {};
    const vars = {
      nome: String(body.name || 'cliente'), loja: String(ctx.loja || 'nossa loja'),
      ref: String(ctx.ref || ''), valor: String(ctx.valor || ''),
      vencimento: String(ctx.vencimento || ''), extra: String(ctx.extra || ''),
    };
    const message = String(ev.template).replace(/\{(\w+)\}/g, (_m, k) => vars[k] ?? '');
    await waSendF(cfg.provider, cfg.fields, to, message);
    const storeCode = String(body.storeCode || 'moto');
    const contact = await waContactF(env, to, String(body.name || ''), storeCode);
    await waLogF(env, {
      contactId: contact ? Number(contact.id) : null,
      phone: '+' + waPhone(to), message, direction: 'out',
      storeCode: (contact && contact.store_code) || storeCode,
    });
    return { ok: true, message };
  }
  if (action === 'threads') {
    const eq = { type: 'whatsapp' };
    if (body.storeCode) eq.store_code = String(body.storeCode);
    const rows = await listaF(env, 'crm_interactions', {
      columns: 'id, contact_id, content, direction, phone, read_at, created_at',
      eq, ordens: [{ col: 'created_at', ascending: false }], limit: 800,
    });
    const grouped = new Map();
    for (const row of rows) {
      const contactId = numF(row.contact_id);
      if (!contactId) continue;
      const unread = String(row.direction || 'in') === 'in' && !row.read_at;
      const current = grouped.get(contactId);
      if (!current) {
        grouped.set(contactId, {
          contactId, lastMessage: String(row.content || ''),
          lastAt: String(row.created_at || ''),
          direction: String(row.direction || 'in'),
          phone: String(row.phone || ''), unread: unread ? 1 : 0,
        });
      } else if (unread) current.unread += 1;
    }
    const ids = [...grouped.keys()];
    const contacts = ids.length
      ? await listaF(env, 'contacts', {
          columns: 'id, name, phone, contact_type',
          filtros: [{ col: 'id', op: 'in', val: ids }],
        }) : [];
    const contactMap = new Map(contacts.map((c) => [numF(c.id), c]));
    const conversations = [...grouped.values()].map((g) => {
      const c = contactMap.get(g.contactId) || {};
      return {
        contactId: g.contactId, lastMessage: g.lastMessage, lastAt: g.lastAt,
        direction: g.direction, unread: g.unread,
        name: String(c.name || ('Contato #' + g.contactId)),
        phone: String(c.phone || g.phone || ''),
        contactType: String(c.contact_type || 'cliente'),
      };
    }).sort((a, b) => new Date(b.lastAt) - new Date(a.lastAt));
    return {
      ok: true, conversations,
      totalUnread: conversations.reduce((s, c) => s + c.unread, 0),
    };
  }
  if (action === 'thread') {
    const contactId = numF(body.contactId);
    if (!contactId) throw erro(400, 'Contato inválido.');
    const messages = await listaF(env, 'crm_interactions', {
      columns: 'id, content, direction, created_at, read_at',
      eq: { type: 'whatsapp', contact_id: contactId },
      ordens: [{ col: 'created_at', ascending: true }], limit: 300,
    });
    if (body.markRead !== false) {
      await sql(env,
        "update crm_interactions set read_at = now() where type = 'whatsapp' " +
        "and contact_id = $1 and dados->>'direction' = 'in' and dados->>'read_at' is null",
        [contactId]).catch(() => null);
    }
    return { ok: true, messages };
  }
  if (action === 'mark_read') {
    const contactId = numF(body.contactId);
    if (contactId) {
      await sql(env,
        "update crm_interactions set read_at = now() where type = 'whatsapp' " +
        "and contact_id = $1 and dados->>'direction' = 'in' and dados->>'read_at' is null",
        [contactId]).catch(() => null);
    }
    return { ok: true };
  }
  throw erro(400, 'Ação desconhecida: ' + action);
}

// channel-sync além de testar/listar (canais.cjs): histórico e filtros
// leem o Neon; pull/push de produto/pedido exigem envio real ao canal,
// que ainda não existe sem credencial cadastrada — erro claro.
async function channelSyncExtraF(env, body, action) {
  if (action === 'history') {
    const rows = await listaF(env, 'sync_history', {
      ordens: [{ col: 'created_at', ascending: false }],
      limit: Math.min(Math.max(numF(body.limit) || 50, 1), 500),
    });
    return { ok: true, history: rows };
  }
  if (action === 'get_filters' || action === 'filters') {
    const raw = await getSettingF(env, 'channel_filters');
    let filters = {};
    if (raw) { try { filters = JSON.parse(raw); } catch { filters = {}; } }
    return { ok: true, filters };
  }
  if (action === 'save_filters') {
    await setSettingF(env, 'channel_filters', JSON.stringify(body.filters || {}));
    return { ok: true };
  }
  if (action === 'test') {
    const site = await umF(env, 'channel_sites',
      { channel_key: strF(body.channel_key), channel_type: 'sales' });
    if (!site) return { ok: false, error: 'Canal não encontrado. Salve o canal antes de testar.' };
    if (!site.api_key_last4)
      return { ok: false, error: 'Nenhuma credencial salva para este canal. Cadastre a credencial do canal e tente de novo.' };
    return { ok: true, message: 'Credencial cadastrada. Use "Testar conexão" para falar com o canal.' };
  }
  throw erro(501, 'Sincronização "' + action + '" com o canal ainda não migrada para a API Neon: ' +
    'o envio/recebimento real depende da credencial do canal cadastrada (hoje nenhum canal tem ' +
    'credencial). Testar conexão e listar produtos já funcionam pela API Neon.');
}

// Wix: contagens locais no Neon; pull/push/delete no Wix dependem da
// credencial Wix cadastrada no canal — sem ela, erro claro.
async function wixF(env, nome, body, action) {
  if (action === 'counts') {
    const channelId = numF(body.channel_id);
    const contar = async (tabela) => {
      const res = await consultar(env, tabela, {
        eq: channelId ? { channel_id: channelId } : {},
        count: true, head: true, admin: true,
      }).catch(() => ({ count: 0 }));
      return res.count || 0;
    };
    const [categories, products, contacts, orders, inbox] = await Promise.all([
      contar('product_categories'), contar('product_items'),
      contar('contacts'), contar('order_headers'), contar('crm_interactions'),
    ]);
    return { ok: true, categories, products, contacts, orders, inbox };
  }
  if (action === 'delete_entity') {
    const mapa = {
      categories: 'product_categories', products: 'product_items',
      contacts: 'contacts', orders: 'order_headers', inbox: 'crm_interactions',
    };
    const tabela = mapa[String(body.entity || '')];
    const channelId = numF(body.channel_id);
    if (!tabela || !channelId) throw erro(400, 'Informe a entidade e o canal.');
    const rows = await excluir(env, tabela, { channel_id: channelId });
    return { ok: true, deleted: rows.length };
  }
  throw erro(501, 'Sincronização Wix "' + action + '" ainda não migrada para a API Neon: depende da ' +
    'chave de API do Wix cadastrada no canal (hoje nenhum canal tem credencial). ' +
    'Cadastre a credencial em Canais e a sincronização será ligada sobre ela.');
}

// Cliente logado (sessão conferida no Neon, sessoes_login): leitura e
// escrita só nos próprios registros. Admin não passa por aqui.
function filtroEq(op, col) {
  if (op.eq && op.eq[col] !== undefined) return op.eq[col];
  for (const f of Array.isArray(op.filtros) ? op.filtros : [])
    if (f.col === col && f.op === 'eq') return f.val;
  return undefined;
}
async function pedidosDoCliente(env, userId, ids) {
  const rows = await consultar(env, 'order_headers', {
    columns: 'id, customer_id', admin: true, limit: 5000,
    filtros: [{ col: 'id', op: 'in', val: ids.map(String) }],
  }).catch(() => []);
  return rows.length === ids.length &&
    rows.every((r) => String(r.customer_id || '') === String(userId));
}
async function leituraDoCliente(req, env, tabela, op) {
  // Pedido confirmado pelo link do Stripe: a sessão é o segredo.
  if (tabela === 'order_headers') {
    const sessao = filtroEq(op, 'checkout_session_id');
    if (sessao && String(sessao).length >= 8) return true;
  }
  const user = await usuarioDaSessao(req, env);
  if (!user) return false;
  const uid = String(user.id);
  if (tabela === 'carts' || tabela === 'contacts')
    return String(filtroEq(op, 'user_id') || '') === uid;
  if (tabela === 'order_headers')
    return String(filtroEq(op, 'customer_id') || '') === uid;
  if (tabela === 'order_items') {
    const um = filtroEq(op, 'order_id');
    let ids = um !== undefined ? [um] : null;
    if (!ids && op.in && op.in.column === 'order_id') ids = op.in.values;
    if (!ids) {
      for (const f of Array.isArray(op.filtros) ? op.filtros : [])
        if (f.col === 'order_id' && f.op === 'in') ids = f.val;
    }
    if (!ids || !ids.length) return false;
    return pedidosDoCliente(env, uid, ids);
  }
  return false;
}
async function escritaDoCliente(req, env, tabela, corpo) {
  const user = await usuarioDaSessao(req, env);
  if (!user) return false;
  const uid = String(user.id);
  const linhas = Array.isArray(corpo.dados) ? corpo.dados : [corpo.dados || {}];
  if (corpo.acao === 'insert' || corpo.acao === 'upsert') {
    if (tabela === 'order_headers')
      return linhas.every((l) => String(l.customer_id || '') === uid);
    if (tabela === 'carts' || tabela === 'contacts')
      return linhas.every((l) => String(l.user_id || '') === uid);
    if (tabela === 'order_items') {
      const ids = [...new Set(linhas.map((l) => l.order_id).filter(Boolean))];
      return ids.length > 0 && pedidosDoCliente(env, uid, ids);
    }
    return false;
  }
  if (corpo.acao === 'update') {
    const match = corpo.match || {};
    if (tabela === 'contacts' || tabela === 'carts')
      return String(match.user_id || '') === uid &&
        (corpo.dados.role === undefined || corpo.dados.role === 'user');
    if (tabela === 'order_headers' && match.id !== undefined) {
      // Só vincular a sessão de pagamento ao próprio pedido.
      const campos = Object.keys(corpo.dados || {});
      return campos.every((c) => ['checkout_session_id', 'status'].includes(c)) &&
        pedidosDoCliente(env, uid, [match.id]);
    }
    return false;
  }
  return false;
}

async function tratar(req, env) {
  const url = new URL(req.url);
  const caminho = url.pathname.replace(/\/+$/, '') || '/';
  try {
    if (req.method === 'OPTIONS') return json(204, {});
    if (req.method === 'GET' && (caminho === '/' || caminho === '/index.html')) return paginaInicial();
    if (caminho === '/api/versao') return json(200, { versao: VERSAO, servico: 'motos03' });
    if (caminho === '/api/health') {
      let banco = 'sem DATABASE_URL';
      if (env.DATABASE_URL) {
        try { await sql(env, 'select 1 as ok', []); banco = 'neon conectado'; }
        catch (e) { banco = 'erro: ' + e.message; }
      }
      return json(200, { ok: true, versao: VERSAO, database: banco, escrita: env.ADMIN_TOKEN ? 'com token Admin' : 'desligada (sem ADMIN_TOKEN)' });
    }
    const respAuth = await tratarAuth(req, env, caminho);
    if (respAuth) return respAuth;
    const respModo = await tratarModoAcesso(req, env, caminho);
    if (respModo) return respModo;
    if (caminho.startsWith('/api/configurar')) return await tratarConfigurar(req, env, caminho);
    const respCanais = await criarCanaisModulo({ sql: (q, p) => sql(env, q, p), fetchImpl: fetch, ehAdmin, exigirAdmin: exigirAdminOuDesenvolvimento }).tratar(req, env);
    if (respCanais) return respCanais;

    // Mídia do Admin (antes Supabase Storage): upload Admin grava no
    // Neon; a imagem é servida pública por id (URL vai no produto).
    if (caminho === '/api/midia' && req.method === 'POST') {
      await exigirAdminOuDesenvolvimento(req, env);
      await garantirTabelasMigracao(env);
      const corpo = await req.json().catch(() => ({}));
      const base64 = String(corpo.base64 || '');
      if (!base64) throw erro(400, 'Arquivo vazio.');
      if (base64.length > 9 * 1024 * 1024) throw erro(400, 'Arquivo excede 5MB.');
      const rows = await sql(env,
        'insert into midia_arquivos (nome, tipo, conteudo) values ($1, $2, $3) returning id',
        [String(corpo.nome || 'arquivo').slice(0, 200),
         String(corpo.tipo || 'application/octet-stream').slice(0, 100), base64]);
      const id = rows[0].id;
      return json(200, { ok: true, id: Number(id), url: url.origin + '/api/midia/' + id });
    }
    const mMidia = caminho.match(/^\/api\/midia\/(\d+)$/);
    if (mMidia && req.method === 'GET') {
      await garantirTabelasMigracao(env);
      const rows = await sql(env,
        'select nome, tipo, conteudo from midia_arquivos where id = $1', [mMidia[1]]);
      if (!rows.length) return json(404, { erro: 'Arquivo não encontrado' });
      const binario = Uint8Array.from(atob(rows[0].conteudo), (c) => c.charCodeAt(0));
      return new Response(binario, {
        status: 200,
        headers: {
          'Content-Type': rows[0].tipo || 'application/octet-stream',
          'Access-Control-Allow-Origin': '*',
          'Cache-Control': 'public, max-age=31536000, immutable',
        },
      });
    }

    const mDados = caminho.match(/^\/api\/dados\/([a-z_][a-z0-9_]*)$/);
    const mInvoke = caminho.match(/^\/api\/invoke\/([a-z0-9-]+)$/);

    if (mInvoke) {
      const corpo = await req.json().catch(() => ({}));
      try {
        if (mInvoke[1] === 'admin-backup')
          return json(200, await adminBackup(req, env, corpo));
        if (mInvoke[1] === 'manage-products')
          return json(200, await manageProducts(req, env, corpo));
        const resultado = await funcoesInvoke(req, env, mInvoke[1], corpo || {});
        if (resultado === null)
          return json(501, {
            ok: false,
            erro: 'Função ainda não migrada para a API Neon: ' + mInvoke[1],
            error: 'Função ainda não migrada para a API Neon: ' + mInvoke[1],
          });
        return json(200, resultado);
      } catch (e) {
        const msg = e.message || 'Erro interno';
        return json(e.status || 500, { ok: false, erro: msg, error: msg });
      }
    }
    if (!mDados) return json(404, { erro: 'Rota não encontrada: ' + caminho });

    const tabela = mDados[1];
    validarTabela(tabela);
    const corpo = req.method === 'GET' ? {} : await req.json().catch(() => ({}));

    if (req.method === 'GET' || corpo.acao === 'select') {
      const admin = await ehAdminOuDesenvolvimento(req, env);
      const op = Object.assign({}, corpo, { admin });
      if (req.method === 'GET') {
        op.eq = {};
        for (const [k, v] of url.searchParams.entries()) {
          if (k === 'ordem') op.order = v;
          else if (k === 'limite') op.limit = v;
          else if (k === 'colunas') op.columns = v;
          else op.eq[k] = v;
        }
      }
      if (!PUBLICAS.has(tabela) && !admin) {
        // Cliente logado só lê o que é dele (carrinho, perfil, pedidos).
        const okCliente = await leituraDoCliente(req, env, tabela, op);
        if (!okCliente) {
          throw erro(401, 'Leitura desta tabela exige Admin ou, em desenvolvimento, ' +
            'o acesso direto da tela de login. Cliente logado só lê os próprios dados.');
        }
      }
      const resultado = await consultar(env, tabela, op);
      if (corpo.count || corpo.head) return json(200, resultado);
      return json(200, corpo.maybeSingle ? (resultado[0] || null) : resultado);
    }

    // Escrita: Admin (token/passe/login admin) ou cliente nos próprios
    // registros (pedido, itens do pedido, carrinho, perfil).
    const admin = await ehAdminOuDesenvolvimento(req, env);
    if (!admin) {
      const okCliente = await escritaDoCliente(req, env, tabela, corpo);
      if (!okCliente) {
        throw erro(401, 'Escrita exige Admin ou, em desenvolvimento, o acesso direto ' +
          'da tela de login. Cliente logado só grava os próprios dados.');
      }
    }
    if (corpo.acao === 'insert') return json(200, await inserir(env, tabela, corpo.dados));
    if (corpo.acao === 'update') return json(200, await atualizar(env, tabela, corpo.dados, corpo.match));
    if (corpo.acao === 'delete') return json(200, await excluir(env, tabela, corpo.match));
    if (corpo.acao === 'upsert') return json(200, await upsert(env, tabela, corpo.dados, corpo.conflito));
    return json(400, { erro: 'Ação inválida. Use select, insert, update, delete ou upsert.' });
  } catch (e) {
    return json(e.status || 500, { erro: e.message || 'Erro interno' });
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { tratar, VERSAO, TABELAS, PUBLICAS,
    _teste: { CATALOGO, padronizarNome, criptografarCom, descriptografarCom,
      estadoModo, ehAcessoDireto, ehAdminRealConfigurar, adminBackup, achatarLinha,
      novaSenhaHash, conferirSenhaHash, validarCadastroLogin, usuarioPublico } };
}
