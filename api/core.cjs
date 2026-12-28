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
//   POST /api/invoke/:funcao      (501 até migrar cada Edge Function)
//   GET  /api/configurar          (catálogo A–F + só configurada/não)
//   POST /api/configurar          ({ nome, valor } salva UMA chave,
//                                  criptografada na tabela configurar)
//   POST /api/configurar/aplicar  (grava DATABASE_URL/ADMIN_TOKEN como
//                                  secrets do Worker via API Cloudflare)
//   GET  /api/modo                (desenvolvimento ou produção)
//   POST /api/acesso-direto       (passe sem senha, só desenvolvimento)
//   POST /api/modo                (interruptor, só token Admin real)
//
// Acesso direto de desenvolvimento: o passe (header
// X-Acesso-Desenvolvimento, emitido por /api/acesso-direto) vale como
// Admin nas chamadas do Admin — leitura/escrita em /api/dados, canais,
// manage-products e backup — enquanto a produção estiver desligada.
// Salvar chave, aplicar nas plataformas e o interruptor de produção
// continuam exigindo o token Admin de verdade (letra A).
'use strict';

const VERSAO = '0.5.3';
const criarCanaisModulo = typeof criarCanais !== 'undefined' ? criarCanais : require('./canais.cjs').criarCanais;
const WORKER_NOME = 'motos03';

// Tabelas do banco `motos` (db/schema-neon.sql). Fora da lista = 404.
const TABELAS = new Set(('carts channel_sites competitor_price_history competitor_products competitors contacts cost_closings cost_revaluations crm_deals crm_interactions crm_pipeline_stages crm_tasks finance_accounts finance_transactions import_trackings marketing_posts order_headers order_items payable_installments payables payment_conditions product_categories product_channel_links product_cost_movements product_items product_skus product_suppliers product_variants product_custom_fields product_custom_values purchase_order_items purchase_orders receivable_installments receivables referrals settings stock_valuation_layers supplier_listings suppliers tax_profiles sync_history sales_channels users').split(' '));

// Leitura pública: só catálogo/vitrine. Todo o resto (users, financeiro,
// pedidos, CRM, canais com credenciais, contatos...) exige token Admin.
const PUBLICAS = new Set(['product_items', 'product_categories', 'product_skus',
  'product_variants', 'product_custom_fields', 'product_custom_values',
  'settings', 'marketing_posts']);

// Nunca expostas, nem com token, pela API genérica de dados.
// (A tabela configurar só é acessada pelas rotas /api/configurar, que
// nunca devolvem valores — só "configurada / não configurada".)
const BLOQUEADAS = new Set(['configurar', 'configuracoes']);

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
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Admin-Token, X-Acesso-Desenvolvimento, X-User-Token, X-Auth-Url, apikey',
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

async function colunas(env, tabela) {
  if (cacheColunas.has(tabela)) return cacheColunas.get(tabela);
  const rows = await sql(env,
    'select column_name from information_schema.columns where table_schema = $1 and table_name = $2',
    ['public', tabela]);
  const cols = new Set(rows.map((r) => r.column_name));
  if (cols.size) cacheColunas.set(tabela, cols);
  return cols;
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

// Admin de verdade OU passe de desenvolvimento válido (produção
// desligada). ehAcessoDireto é declarado mais abaixo neste arquivo
// (function declaration: vale aqui também) e confere assinatura,
// validade e o modo a cada chamada.
async function ehAdminOuDesenvolvimento(req, env) {
  return ehAdmin(req, env) || await ehAcessoDireto(req, env);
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

function validarColuna(cols, col) {
  if (!IDENT.test(col) || !cols.has(col)) {
    throw erro(400, 'Coluna inválida: ' + col);
  }
}

// Separa campos conhecidos (colunas) dos dinâmicos (vão para `dados` JSONB).
function separar(cols, dados) {
  const conhecidos = {};
  const extras = {};
  for (const [k, v] of Object.entries(dados || {})) {
    if (k === 'dados' && v && typeof v === 'object') Object.assign(extras, v);
    else if (cols.has(k)) conhecidos[k] = v;
    else extras[k] = v;
  }
  if (Object.keys(extras).length && cols.has('dados')) conhecidos.dados = JSON.stringify(extras);
  return conhecidos;
}

async function consultar(env, tabela, op) {
  const cols = await colunas(env, tabela);
  if (!cols.size) throw erro(502, 'Tabela sem colunas no banco: ' + tabela);
  let selecao = '*';
  if (op.columns && op.columns !== '*') {
    const lista = String(op.columns).split(',').map((c) => c.trim()).filter(Boolean);
    lista.forEach((c) => validarColuna(cols, c));
    selecao = lista.join(', ');
  }
  const onde = [];
  const params = [];
  const add = (trecho, valor) => { params.push(valor); onde.push(trecho.replace('?', '$' + params.length)); };
  for (const [col, val] of Object.entries(op.eq || {})) {
    validarColuna(cols, col);
    if (val === null) onde.push(col + ' is null');
    else add(col + ' = ?', val);
  }
  if (op.ilike) {
    validarColuna(cols, op.ilike.column);
    add(op.ilike.column + ' ilike ?', op.ilike.value);
  }
  if (op.in && Array.isArray(op.in.values) && op.in.values.length) {
    validarColuna(cols, op.in.column);
    const marcas = op.in.values.map((v) => { params.push(v); return '$' + params.length; });
    onde.push(op.in.column + ' in (' + marcas.join(', ') + ')');
  }
  // settings público nunca vaza chave com cara de segredo.
  if (tabela === 'settings' && !op.admin) {
    onde.push("key !~* '(secret|token|senha|password|api[_-]?key|chave)'");
  }
  let query = 'select ' + selecao + ' from ' + tabela;
  if (onde.length) query += ' where ' + onde.join(' and ');
  if (op.order) {
    validarColuna(cols, op.order);
    query += ' order by ' + op.order + (op.ascending === false ? ' desc' : ' asc');
  }
  const limite = Math.min(Math.max(parseInt(op.limit, 10) || 1000, 1), 5000);
  query += ' limit ' + limite;
  return sql(env, query, params);
}

async function inserir(env, tabela, dados) {
  const cols = await colunas(env, tabela);
  const linhas = Array.isArray(dados) ? dados : [dados];
  const saida = [];
  for (const linha of linhas) {
    const campos = separar(cols, linha);
    const nomes = Object.keys(campos);
    if (!nomes.length) throw erro(400, 'Nada para inserir');
    const marcas = nomes.map((_, i) => '$' + (i + 1));
    const rows = await sql(env,
      'insert into ' + tabela + ' (' + nomes.join(', ') + ') values (' + marcas.join(', ') + ') returning *',
      nomes.map((n) => campos[n]));
    saida.push(rows[0]);
  }
  return saida;
}

async function atualizar(env, tabela, dados, match) {
  const cols = await colunas(env, tabela);
  const campos = separar(cols, dados);
  const nomes = Object.keys(campos);
  const chaves = Object.keys(match || {});
  if (!nomes.length) throw erro(400, 'Nada para atualizar');
  if (!chaves.length) throw erro(400, 'Atualização sem filtro é proibida');
  chaves.forEach((c) => validarColuna(cols, c));
  const params = nomes.map((n) => campos[n]);
  const sets = nomes.map((n, i) => n + ' = $' + (i + 1));
  if (cols.has('updated_at') && !nomes.includes('updated_at')) sets.push('updated_at = now()');
  const onde = chaves.map((c) => { params.push(match[c]); return c + ' = $' + params.length; });
  return sql(env,
    'update ' + tabela + ' set ' + sets.join(', ') + ' where ' + onde.join(' and ') + ' returning *',
    params);
}

async function excluir(env, tabela, match) {
  const cols = await colunas(env, tabela);
  const chaves = Object.keys(match || {});
  if (!chaves.length) throw erro(400, 'Exclusão sem filtro é proibida');
  chaves.forEach((c) => validarColuna(cols, c));
  const params = [];
  const onde = chaves.map((c) => { params.push(match[c]); return c + ' = $' + params.length; });
  return sql(env, 'delete from ' + tabela + ' where ' + onde.join(' and ') + ' returning *', params);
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
// do login atual conferida no provedor de autenticação + papel admin em
// contacts (user_id).
async function exigirCadastro(req, env) {
  if (ehAdmin(req, env)) return;
  if (await ehAcessoDireto(req, env)) return;
  const userToken = req.headers.get('x-user-token');
  const apikey = req.headers.get('apikey');
  const authUrl = req.headers.get('x-auth-url') || '';
  let hostOk = false;
  try {
    const u = new URL(authUrl);
    hostOk = u.protocol === 'https:' && (u.hostname.endsWith('.helloreaddy.com') || u.hostname.endsWith('.supabase.co'));
  } catch { hostOk = false; }
  if (!userToken || !apikey || !hostOk) {
    throw erro(401, 'Sessão expirada. Faça login novamente e tente de novo.');
  }
  const r = await fetch(authUrl.replace(/\/+$/, '') + '/auth/v1/user', {
    headers: { apikey, Authorization: 'Bearer ' + userToken },
  }).catch(() => null);
  if (!r || !r.ok) throw erro(401, 'Sessão expirada. Faça login novamente e tente de novo.');
  const user = await r.json().catch(() => null);
  if (!user || !user.id) throw erro(401, 'Sessão expirada. Faça login novamente e tente de novo.');
  const rows = await sql(env, 'select role from contacts where user_id = $1 limit 1', [String(user.id)]);
  if (!rows.length || rows[0].role !== 'admin') {
    throw erro(403, 'Este login não tem permissão de administrador para cadastrar produtos.');
  }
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
    "and table_name not in ('configurar','configuracoes') order by table_name", []);
  return rows.map((r) => r.table_name).filter((t) => IDENT.test(t));
}
function achatarLinha(linha) {
  const { dados, ...resto } = linha || {};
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
      fora_do_arquivo: ['configurar (chaves A–F: recadastrar em Admin → Configurações)'],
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
    const respModo = await tratarModoAcesso(req, env, caminho);
    if (respModo) return respModo;
    if (caminho.startsWith('/api/configurar')) return await tratarConfigurar(req, env, caminho);
    const respCanais = await criarCanaisModulo({ sql: (q, p) => sql(env, q, p), fetchImpl: fetch, ehAdmin, exigirAdmin: exigirAdminOuDesenvolvimento }).tratar(req, env);
    if (respCanais) return respCanais;

    const mDados = caminho.match(/^\/api\/dados\/([a-z_][a-z0-9_]*)$/);
    const mInvoke = caminho.match(/^\/api\/invoke\/([a-z0-9-]+)$/);

    if (mInvoke) {
      // Edge Functions do Supabase viram rotas aqui uma a uma (ver MIGRACAO-NEON.md).
      if (mInvoke[1] === 'admin-backup') {
        const corpo = await req.json().catch(() => ({}));
        try {
          return json(200, await adminBackup(req, env, corpo));
        } catch (e) {
          return json(e.status || 500, { ok: false, error: e.message || 'Erro interno' });
        }
      }
      if (mInvoke[1] === 'manage-products') {
        const corpo = await req.json().catch(() => ({}));
        try {
          return json(200, await manageProducts(req, env, corpo));
        } catch (e) {
          return json(e.status || 500, { ok: false, error: e.message || 'Erro interno' });
        }
      }
      return json(501, { erro: 'Função ainda não migrada para a API Neon: ' + mInvoke[1] });
    }
    if (!mDados) return json(404, { erro: 'Rota não encontrada: ' + caminho });

    const tabela = mDados[1];
    validarTabela(tabela);
    const corpo = req.method === 'GET' ? {} : await req.json().catch(() => ({}));

    if (req.method === 'GET' || corpo.acao === 'select') {
      const admin = await ehAdminOuDesenvolvimento(req, env);
      if (!PUBLICAS.has(tabela) && !admin) {
        throw erro(401, 'Leitura desta tabela exige token Admin ou, em desenvolvimento, ' +
          'o acesso direto da tela de login');
      }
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
      const rows = await consultar(env, tabela, op);
      return json(200, corpo.maybeSingle ? (rows[0] || null) : rows);
    }

    await exigirAdminOuDesenvolvimento(req, env);
    if (corpo.acao === 'insert') return json(200, await inserir(env, tabela, corpo.dados));
    if (corpo.acao === 'update') return json(200, await atualizar(env, tabela, corpo.dados, corpo.match));
    if (corpo.acao === 'delete') return json(200, await excluir(env, tabela, corpo.match));
    return json(400, { erro: 'Ação inválida. Use select, insert, update ou delete.' });
  } catch (e) {
    return json(e.status || 500, { erro: e.message || 'Erro interno' });
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { tratar, VERSAO, TABELAS, PUBLICAS,
    _teste: { CATALOGO, padronizarNome, criptografarCom, descriptografarCom,
      estadoModo, ehAcessoDireto, ehAdminRealConfigurar, adminBackup, achatarLinha } };
}
