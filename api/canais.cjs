// Motos03 API — adaptadores de canal (channel-sync migrado do Supabase).
// Sem dependências. Roda no Node (require) e no Cloudflare Worker
// (concatenado antes do core.cjs pelo montarWorker — ver integração no
// fim deste arquivo). Banco: Neon Postgres, tabela channel_sites.
//
// O que este módulo faz (e só isso):
//   GET  /api/canais/estado            lista os canais, SEM credencial,
//                                      com tem_credencial, estado real
//                                      (sem_credencial | pronto_para_testar
//                                      | conectado | erro) e o que falta.
//   POST /api/canais/credencial        { channel_site_id, credencial,
//                                      site_id? } grava a credencial
//                                      criptografada AES-256-GCM em
//                                      channel_sites.api_key_encrypted.
//                                      Valor nunca volta, nunca é logado.
//                                      Sem `credencial`, só atualiza site_id.
//   POST /api/invoke/channel-sync      { acao: 'testar-conexao' |
//                                      'listar-produtos' |
//                                      'publicar-produto', canal,
//                                      channel_site_id?, limite?,
//                                      anuncio? }
// Publicar (contrato da Dinka02): anuncio { anuncio_id, produto_id,
// sku, titulo, descricao, preco, estoque, categoria,
// categoria_canal, imagens[], link_origem } -> cria/atualiza o
// produto na API oficial do canal (ML/Nuvemshop/Bling/Wix; Shopee
// somente leitura, bloqueia) e devolve anuncio_id/id_externo/url
// REAIS do canal. Sem credencial ou com anúncio inválido: erro
// nomeado com `falta`, nenhuma chamada de escrita, nada fingido.
// Idempotência: tabela publicacoes_canal, chave por
// (channel_site_id, anuncio_id) — repetir o envio devolve o mesmo
// id/url sem criar outro anúncio; erro depois de criar guarda o
// id externo e a nova tentativa atualiza o mesmo produto.
// Canais: mercadolivre, nuvemshop, bling, wix, shopee (Shopee só leitura).
// Todas as rotas exigem Admin (ehAdmin/exigirAdmin vêm do core via deps).
//
// Credenciais NÃO vieram no backup do Supabase: cada canal nasce
// sem_credencial e o Renato recadastra uma vez pela rota de credencial.
// A chave de criptografia deriva de ADMIN_TOKEN + DATABASE_URL do
// servidor (estável enquanto os dois não mudarem; se mudarem, a tela
// pede para recadastrar a credencial do canal — nada é salvo em claro).
//
// Formato da credencial por canal (texto puro ou objeto/JSON):
//   mercadolivre: access token; site_id do canal = Seller ID.
//   nuvemshop:    access token; site_id do canal = ID da loja.
//   wix:          chave de API; site_id do canal = ID do site Wix.
//   shopee:       JSON { partner_id, partner_key, shop_id, access_token }
//                 do app aprovado na Shopee Open Platform (legado).
//   bling:        JSON { client_id, client_secret, access_token?,
//                 refresh_token?, expires_at? } ou só o client_secret em
//                 texto (client_id = site_id do canal, como no legado).
//                 Com { client_id, client_secret, codigo } o módulo troca
//                 o código OAuth por tokens e guarda tudo criptografado;
//                 depois renova sozinho com o refresh_token (legado
//                 bling-oauth/channel-sync).
'use strict';

// ---------------------------------------------------------------------
// Catálogo dos canais: nome, o que o Renato precisa fornecer e onde.
// `falta` usa estes textos — é a resposta exata do "o que falta".
// ---------------------------------------------------------------------
const CANAIS = {
  mercadolivre: {
    nome: 'Mercado Livre',
    somenteLeitura: false,
    faltaCredencial: 'Access Token do Mercado Livre (Mercado Livre Developers → sua aplicação → gerar o token da conta vendedora) — cole em credencial',
    faltaSiteId: 'Seller ID (ID do vendedor do Mercado Livre) — grave em site_id do canal',
  },
  nuvemshop: {
    nome: 'Nuvemshop',
    somenteLeitura: false,
    faltaCredencial: 'Access Token da Nuvemshop (painel da loja/aplicativo autorizado) — cole em credencial',
    faltaSiteId: 'ID da loja Nuvemshop — grave em site_id do canal',
  },
  bling: {
    nome: 'Bling',
    somenteLeitura: false,
    faltaClientId: 'Client ID do aplicativo Bling (Bling → Preferências → API → aplicativo) — grave em site_id do canal ou em credencial.client_id',
    faltaClientSecret: 'Client Secret do aplicativo Bling — cole em credencial.client_secret (ou credencial em texto puro)',
    faltaAutorizacao: 'Autorização OAuth do Bling: abra o link_autorizacao, autorize e envie o código em credencial.codigo (ou um refresh_token já obtido em credencial.refresh_token)',
  },
  wix: {
    nome: 'Wix',
    somenteLeitura: false,
    faltaCredencial: 'Chave de API do Wix (dev.wix.com → API Keys, na MESMA conta dona do site, com permissão de Produtos/Stores) — cole em credencial',
    faltaSiteId: 'ID do site Wix (trecho logo depois de manage.wix.com/dashboard/ no painel; não é o ID da conta) — grave em site_id do canal',
  },
  shopee: {
    nome: 'Shopee',
    somenteLeitura: true,
    faltaJson: 'Credencial da Shopee em JSON com partner_id, partner_key, shop_id e access_token do app aprovado na Shopee Open Platform — cole o objeto em credencial',
  },
};
const APELIDOS_CANAL = {
  mercadolivre: 'mercadolivre', mercado_livre: 'mercadolivre', ml: 'mercadolivre',
  nuvemshop: 'nuvemshop', tiendanube: 'nuvemshop', nuvem_shop: 'nuvemshop',
  bling: 'bling', wix: 'wix', shopee: 'shopee',
};
const normalizarCanal = (v) => APELIDOS_CANAL[String(v || '').trim().toLowerCase()] || null;

// ---------------------------------------------------------------------
// Publicação: regras por canal (espelho da pré-validação da Dinka02,
// anuncios-marketplace REGRAS_CANAIS — a motos03 revalida porque é
// quem escreve no canal; anúncio inválido não sai daqui).
// ---------------------------------------------------------------------
const REGRAS_PUBLICACAO = {
  mercadolivre: { tituloMin: 10, tituloMax: 60, estoqueMin: 1, imagensMin: 1, imagensMax: 12 },
  nuvemshop: { tituloMin: 3, tituloMax: 255, estoqueMin: 1, imagensMin: 1, imagensMax: 20 },
  bling: { tituloMin: 3, tituloMax: 120, estoqueMin: 0, imagensMin: 0, imagensMax: 20 },
  wix: { tituloMin: 3, tituloMax: 80, estoqueMin: 1, imagensMin: 1, imagensMax: 15 },
  shopee: { tituloMin: 3, tituloMax: 120, estoqueMin: 1, imagensMin: 1, imagensMax: 9 },
};

function normalizarAnuncio(bruto) {
  const a = objeto(bruto);
  const imagensBrutas = Array.isArray(a.imagens) ? a.imagens
    : typeof a.imagens === 'string' ? a.imagens.split(/[\n,]+/) : [];
  return {
    anuncio_id: numero(a.anuncio_id) || null,
    produto_id: numero(a.produto_id) || null,
    sku: texto(a.sku).trim(),
    titulo: texto(a.titulo || a.nome || a.title).trim(),
    descricao: texto(a.descricao || a.description).trim(),
    preco: a.preco == null || a.preco === '' ? null : numero(a.preco),
    estoque: a.estoque == null || a.estoque === '' ? null : numero(a.estoque),
    categoria: texto(a.categoria).trim(),
    categoria_canal: texto(a.categoria_canal).trim(),
    imagens: imagensBrutas.map((i) => texto(typeof i === 'string' ? i
      : objeto(i).url || objeto(i).src).trim()).filter(Boolean),
    link_origem: texto(a.link_origem).trim(),
    marca: texto(a.marca).trim(),
    modelo: texto(a.modelo).trim(),
    gtin: texto(a.gtin || a.ean).trim(),
    condicao: texto(a.condicao).trim().toLowerCase() === 'used' ? 'used' : 'new',
    listing_type_id: texto(a.listing_type_id).trim(),
    atributos: (Array.isArray(a.atributos) ? a.atributos : [])
      .map(objeto)
      .filter((at) => texto(at.id).trim() &&
        (texto(at.value_name).trim() || texto(at.value_id).trim()))
      .map((at) => texto(at.value_id).trim()
        ? { id: texto(at.id).trim(), value_id: texto(at.value_id).trim() }
        : { id: texto(at.id).trim(), value_name: texto(at.value_name).trim() }),
    chave_idempotencia: texto(a.chave_idempotencia).trim(),
  };
}

// Devolve lista de faltas nomeadas (vazia = pode publicar).
function validarAnuncioPublicacao(canal, anuncio) {
  const regra = REGRAS_PUBLICACAO[canal];
  const nome = CANAIS[canal] ? CANAIS[canal].nome : canal;
  const falta = [];
  if (!regra) return ['Canal inválido para publicar: ' + texto(canal)];
  if (CANAIS[canal].somenteLeitura) {
    falta.push(nome + ' é somente leitura neste sistema: nunca publica/envia anúncio (só testar-conexao e listar-produtos).');
    return falta;
  }
  if (!anuncio.anuncio_id && !anuncio.produto_id && !anuncio.chave_idempotencia) {
    falta.push('anuncio.anuncio_id (ou produto_id) do anúncio aprovado: sem ele não há chave de idempotência e repetir o envio duplicaria o anúncio no ' + nome + '.');
  }
  if (!anuncio.titulo) falta.push('anuncio.titulo vazio: informe o título do anúncio.');
  else if (anuncio.titulo.length < regra.tituloMin) {
    falta.push('anuncio.titulo curto demais para o ' + nome + ': ' + anuncio.titulo.length + ' caracteres, mínimo ' + regra.tituloMin + '.');
  } else if (anuncio.titulo.length > regra.tituloMax) {
    falta.push('anuncio.titulo longo demais para o ' + nome + ': ' + anuncio.titulo.length + ' caracteres, máximo ' + regra.tituloMax + '. Encurte o título deste canal.');
  }
  if (anuncio.preco == null || !(anuncio.preco > 0)) {
    falta.push('anuncio.preco precisa ser maior que zero (preço de origem verificado); veio: ' + texto(anuncio.preco) + '.');
  }
  if (anuncio.estoque == null) {
    falta.push('anuncio.estoque desconhecido: informe o estoque real antes de publicar no ' + nome + ' (anunciar sem estoque gera cancelamento).');
  } else if (!Number.isInteger(anuncio.estoque) || anuncio.estoque < 0) {
    falta.push('anuncio.estoque precisa ser número inteiro maior ou igual a zero; veio: ' + texto(anuncio.estoque) + '.');
  } else if (anuncio.estoque < regra.estoqueMin) {
    falta.push('anuncio.estoque ' + anuncio.estoque + ' abaixo do mínimo do ' + nome + ' (' + regra.estoqueMin + '): reponha antes de publicar.');
  }
  if (anuncio.imagens.length < regra.imagensMin) {
    falta.push('anuncio.imagens: o ' + nome + ' exige pelo menos ' + regra.imagensMin + ' imagem(ns) https do produto e nenhuma veio.');
  }
  if (anuncio.imagens.length > regra.imagensMax) {
    falta.push('anuncio.imagens: ' + anuncio.imagens.length + ' imagens, o ' + nome + ' aceita no máximo ' + regra.imagensMax + ' neste fluxo.');
  }
  for (const url of anuncio.imagens) {
    let valida = false;
    try { valida = new URL(url).protocol === 'https:'; } catch { /* inválida */ }
    if (!valida) falta.push('anuncio.imagens com URL inválida (precisa ser https): ' + url);
  }
  if (!anuncio.categoria) {
    falta.push('anuncio.categoria (categoria de origem) vazia: sincronize o catálogo ou informe a categoria.');
  }
  if (canal === 'mercadolivre' && !/^MLB\d+$/i.test(anuncio.categoria_canal)) {
    falta.push('anuncio.categoria_canal precisa ser o category_id do Mercado Livre (ex.: MLBxxxx, categoria final que aceita anúncio); veio: "' + (anuncio.categoria_canal || '(vazia)') + '".');
  }
  if (canal === 'bling' && !anuncio.sku) {
    falta.push('anuncio.sku (código do produto) é obrigatório no Bling: informe o SKU.');
  }
  return falta;
}

function chaveIdempotencia(anuncio) {
  if (anuncio.chave_idempotencia) return anuncio.chave_idempotencia.slice(0, 200);
  if (anuncio.anuncio_id) return 'anuncio:' + anuncio.anuncio_id;
  return 'produto:' + anuncio.produto_id + ':' + (anuncio.sku || anuncio.titulo).slice(0, 120);
}

const erroCanais = (status, msg) => Object.assign(new Error(msg), { status });
const texto = (v) => (v == null ? '' : String(v));
const numero = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const objeto = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});

function jsonCanais(status, corpo) {
  return new Response(status === 204 ? null : JSON.stringify(corpo), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Admin-Token, X-Acesso-Desenvolvimento, X-User-Token, X-Auth-Url, apikey',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    },
  });
}

// ---------------------------------------------------------------------
// Criptografia AES-256-GCM (WebCrypto: Node 20+ e Worker), mesmo
// formato enc:v1:<iv b64>:<cifrado b64> da tabela configurar do core.
// Material: ADMIN_TOKEN + DATABASE_URL do servidor. Sem os dois, nada
// é gravado — erro claro em vez de texto puro.
// ---------------------------------------------------------------------
function materialCanais(env) {
  if (!env || !env.ADMIN_TOKEN || !env.DATABASE_URL) return null;
  return env.ADMIN_TOKEN + '::' + env.DATABASE_URL + '::motos03-canais-v1';
}
async function chaveCanais(env) {
  const material = materialCanais(env);
  if (!material) {
    throw erroCanais(503, 'Servidor sem ADMIN_TOKEN e/ou DATABASE_URL: não dá para criptografar a credencial do canal. Cadastre os dois secrets do Worker motos03 e tente de novo.');
  }
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(material));
  return crypto.subtle.importKey('raw', hash, 'AES-GCM', false, ['encrypt', 'decrypt']);
}
const paraB64Canais = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const deB64Canais = (t) => Uint8Array.from(atob(t), (c) => c.charCodeAt(0));

async function criptografarCredencial(env, claro) {
  const k = await chaveCanais(env);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cifrado = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k, new TextEncoder().encode(claro));
  return 'enc:v1:' + paraB64Canais(iv) + ':' + paraB64Canais(cifrado);
}
async function descriptografarCredencial(env, guardado) {
  if (!guardado || !String(guardado).startsWith('enc:v1:')) return null;
  const k = await chaveCanais(env);
  const partes = String(guardado).split(':');
  try {
    const claro = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: deB64Canais(partes[2]) }, k, deB64Canais(partes[3]));
    return new TextDecoder().decode(claro);
  } catch {
    return null; // ADMIN_TOKEN/DATABASE_URL mudaram: recadastrar
  }
}

// Tira qualquer ocorrência de segredo de uma mensagem antes de devolver.
function redigir(msg, segredos) {
  let saida = texto(msg);
  for (const s of segredos || []) {
    if (s && String(s).length >= 4) saida = saida.split(String(s)).join('[oculto]');
  }
  return saida.slice(0, 500);
}

// ---------------------------------------------------------------------
// Leitura da credencial já descriptografada: o que tem, o que falta.
// Nunca devolve segredo para fora do módulo — `dados` é uso interno.
// ---------------------------------------------------------------------
function analisarCredencial(canal, claro, siteIdCanal) {
  const meta = CANAIS[canal];
  const siteId = texto(siteIdCanal).trim();
  const bruto = texto(claro).trim();
  let obj = null;
  if (bruto.startsWith('{')) {
    try { obj = objeto(JSON.parse(bruto)); } catch { obj = null; }
  }
  const falta = [];
  const dados = { siteId };

  if (canal === 'mercadolivre' || canal === 'nuvemshop' || canal === 'wix') {
    dados.token = obj
      ? texto(obj.access_token || obj.api_key || obj.token || obj.key).trim()
      : bruto;
    if (!dados.siteId && obj) {
      dados.siteId = texto(obj.site_id || obj.seller_id || obj.store_id || obj.shop_id).trim();
    }
    if (!dados.token) falta.push(meta.faltaCredencial);
    if (!dados.siteId) falta.push(meta.faltaSiteId);
    return { falta, dados, segredos: [dados.token] };
  }

  if (canal === 'shopee') {
    const o = obj || {};
    dados.partnerId = texto(o.partner_id).trim();
    dados.partnerKey = texto(o.partner_key).trim();
    dados.shopId = texto(o.shop_id || siteId).trim();
    dados.accessToken = texto(o.access_token).trim();
    if (!obj) falta.push(meta.faltaJson);
    else {
      if (!dados.partnerId) falta.push('partner_id da Shopee (app aprovado na Shopee Open Platform) em credencial.partner_id');
      if (!dados.partnerKey) falta.push('partner_key da Shopee (app aprovado na Shopee Open Platform) em credencial.partner_key');
      if (!dados.shopId) falta.push('shop_id da loja Shopee em credencial.shop_id (ou site_id do canal)');
      if (!dados.accessToken) falta.push('access_token da Shopee (autorização da loja no app aprovado) em credencial.access_token');
    }
    dados.siteId = dados.shopId;
    return { falta, dados, segredos: [dados.partnerKey, dados.accessToken] };
  }

  // bling
  const o = obj || {};
  dados.clientId = texto(o.client_id || siteId).trim();
  dados.clientSecret = obj ? texto(o.client_secret).trim() : bruto;
  dados.accessToken = texto(o.access_token).trim();
  dados.refreshToken = texto(o.refresh_token).trim();
  dados.expiresAt = numero(o.expires_at);
  dados.siteId = dados.clientId;
  if (!dados.clientId) falta.push(meta.faltaClientId);
  if (!dados.clientSecret) falta.push(meta.faltaClientSecret);
  if (!dados.accessToken && !dados.refreshToken) falta.push(meta.faltaAutorizacao);
  return { falta, dados, segredos: [dados.clientSecret, dados.accessToken, dados.refreshToken] };
}

// Últimos 4 do segredo principal, só para a coluna legada
// api_key_last4 (compatível com a tela antiga). Nunca sai na resposta.
function ultimo4(canal, claro) {
  const { dados } = analisarCredencial(canal, claro, '');
  const principal = dados.token || dados.accessToken || dados.partnerKey || dados.clientSecret || texto(claro).trim();
  return principal ? principal.slice(-4) : null;
}

// ---------------------------------------------------------------------
// Fábrica do módulo. deps:
//   sql(query, params) -> linhas   (obrigatório; no core: (q,p)=>sql(env,q,p))
//   fetchImpl(url, init)           (padrão: fetch global)
//   ehAdmin(req, env) / exigirAdmin(req, env)  (do core; um dos dois)
//   env                            (opcional; tratar(req, env) tem prioridade)
// Devolve { tratar, estado, salvarCredencial, channelSync, CANAIS }.
// tratar(req, env) -> Response, ou null se a rota não é deste módulo
// (o core segue o fluxo dele).
// ---------------------------------------------------------------------
const colunasProntasPorSql = new WeakSet();

function criarCanais(deps) {
  const opcoes = deps || {};
  if (typeof opcoes.sql !== 'function') {
    throw erroCanais(500, 'criarCanais precisa de deps.sql(query, params)');
  }
  const sql = opcoes.sql;
  const fetchImpl = typeof opcoes.fetchImpl === 'function'
    ? opcoes.fetchImpl
    : (typeof fetch !== 'undefined' ? fetch : null);
  if (!fetchImpl) throw erroCanais(500, 'criarCanais precisa de deps.fetchImpl (sem fetch global)');

  // Colunas que o Neon importado não tinha (o Supabase tinha). Criadas
  // uma vez por sql, sem apagar dados; site_id/site_url antigos que
  // estavam em `dados` (jsonb) são aproveitados.
  async function garantirColunas() {
    if (colunasProntasPorSql.has(sql)) return;
    const ddl = [
      'alter table channel_sites add column if not exists api_key_encrypted text',
      'alter table channel_sites add column if not exists api_key_last4 text',
      'alter table channel_sites add column if not exists site_id text',
      'alter table channel_sites add column if not exists site_url text',
      "update channel_sites set site_id = dados->>'site_id' where site_id is null and dados ? 'site_id'",
      "update channel_sites set site_url = dados->>'site_url' where site_url is null and dados ? 'site_url'",
      // Idempotência da publicação: 1 linha por (canal, anúncio).
      // estado enviando|publicado|erro; external_id guardado mesmo
      // em erro pós-criação para a nova tentativa atualizar o
      // mesmo produto em vez de duplicar no canal.
      'create table if not exists publicacoes_canal (id bigint generated by default as identity primary key, channel_site_id bigint not null, canal text not null, chave text not null, estado text not null default \'enviando\', external_id text, url text, erro text, dados jsonb not null default \'{}\'::jsonb, criado_em timestamptz not null default now(), atualizado_em timestamptz not null default now())',
      'create unique index if not exists publicacoes_canal_chave_idx on publicacoes_canal (channel_site_id, chave)',
    ];
    for (const q of ddl) await sql(q, []);
    colunasProntasPorSql.add(sql);
  }

  const COLUNAS = 'id, channel_key, channel_type, name, is_primary, store_code, site_id, site_url, api_key_encrypted, api_key_last4, dados, updated_at';

  async function buscarPorId(id) {
    await garantirColunas();
    const rows = await sql('select ' + COLUNAS + ' from channel_sites where id = $1', [id]);
    return rows[0] || null;
  }
  async function buscarPorCanal(canal) {
    await garantirColunas();
    const rows = await sql(
      'select ' + COLUNAS + ' from channel_sites where channel_key = $1 ' +
      "order by (channel_type = 'sales') desc, is_primary desc nulls last, id asc limit 1",
      [canal]);
    return rows[0] || null;
  }
  async function listarLinhas() {
    await garantirColunas();
    return sql(
      'select ' + COLUNAS + ' from channel_sites order by channel_key asc nulls last, is_primary desc nulls last, id asc',
      []);
  }

  function exigirAdmin(req, env) {
    if (typeof opcoes.exigirAdmin === 'function') return opcoes.exigirAdmin(req, env);
    if (typeof opcoes.ehAdmin === 'function') {
      if (!opcoes.ehAdmin(req, env)) throw erroCanais(401, 'Token Admin ausente ou inválido');
      return undefined;
    }
    // Sem deps do core: mesma regra do core (X-Admin-Token ou Bearer).
    if (!env || !env.ADMIN_TOKEN) throw erroCanais(503, 'ADMIN_TOKEN não configurado no servidor; escrita desligada');
    const cab = req.headers.get('x-admin-token') ||
      (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
    if (!cab || cab !== env.ADMIN_TOKEN) throw erroCanais(401, 'Token Admin ausente ou inválido');
    return undefined;
  }

  // fetch com tempo-limite (legado: 20s) e erro sem URL (a URL da
  // Shopee carrega access_token na query — nunca pode vazar).
  async function chamar(url, init, segredos) {
    let ctrl = null;
    let timer = null;
    const op = Object.assign({}, init || {});
    if (typeof AbortController !== 'undefined' && !op.signal) {
      ctrl = new AbortController();
      op.signal = ctrl.signal;
      timer = setTimeout(() => ctrl.abort(), 20000);
    }
    try {
      return await fetchImpl(url, op);
    } catch (e) {
      const msg = e && e.name === 'AbortError'
        ? 'tempo esgotado falando com o canal'
        : 'falha de rede falando com o canal: ' + redigir(e && e.message, segredos);
      throw erroCanais(502, msg);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
  async function lerJson(res) {
    const t = await res.text().catch(() => '');
    try { return { texto: t, dados: JSON.parse(t) }; } catch { return { texto: t, dados: null }; }
  }

  // ---- estado de uma linha (sem credencial na saída) ----
  async function resumir(env, linha) {
    const canal = normalizarCanal(linha.channel_key);
    const temCredencial = Boolean(linha.api_key_encrypted);
    const dadosLinha = objeto(linha.dados);
    const ultimoTeste = objeto(dadosLinha.canal_teste).em ? dadosLinha.canal_teste : null;
    const resumo = {
      channel_site_id: linha.id == null ? null : Number(linha.id),
      canal: canal || texto(linha.channel_key) || null,
      nome: texto(linha.name) || (canal ? CANAIS[canal].nome : texto(linha.channel_key)),
      channel_type: linha.channel_type || null,
      is_primary: Boolean(linha.is_primary),
      store_code: linha.store_code || null,
      site_id: linha.site_id || null,
      site_url: linha.site_url || null,
      tem_credencial: temCredencial,
      estado: 'sem_credencial',
      falta: [],
      ultimo_teste: ultimoTeste
        ? { ok: Boolean(ultimoTeste.ok), em: ultimoTeste.em, erro: ultimoTeste.erro || null }
        : null,
    };
    if (!canal) {
      resumo.falta = ['Adaptador ainda não migrado para este canal (' + texto(linha.channel_key) + ')'];
      return resumo;
    }
    resumo.somente_leitura = CANAIS[canal].somenteLeitura;

    let falta = [];
    if (!temCredencial) {
      falta = analisarCredencial(canal, '', linha.site_id).falta;
    } else {
      const claro = await descriptografarCredencial(env, linha.api_key_encrypted).catch(() => null);
      if (claro == null) {
        resumo.estado = 'erro';
        resumo.falta = ['Recadastrar a credencial deste canal: a guardada não abre mais (ADMIN_TOKEN ou DATABASE_URL do servidor mudou)'];
        return resumo;
      }
      falta = analisarCredencial(canal, claro, linha.site_id).falta;
    }
    resumo.falta = falta;
    if (canal === 'bling') {
      const clientId = texto(linha.site_id).trim();
      if (clientId) {
        resumo.link_autorizacao = 'https://www.bling.com.br/Api/v3/oauth/authorize' +
          '?response_type=code&client_id=' + encodeURIComponent(clientId);
      }
    }
    if (falta.length) resumo.estado = 'sem_credencial';
    else if (ultimoTeste && ultimoTeste.ok) resumo.estado = 'conectado';
    else if (ultimoTeste && !ultimoTeste.ok) resumo.estado = 'erro';
    else resumo.estado = 'pronto_para_testar';
    return resumo;
  }

  async function estado(env) {
    const linhas = await listarLinhas();
    const canais = [];
    for (const linha of linhas) canais.push(await resumir(env, linha));
    // Canal conhecido sem nenhum registro: aparece como falta criar.
    for (const canal of Object.keys(CANAIS)) {
      if (!canais.some((c) => c.canal === canal)) {
        canais.push({
          channel_site_id: null, canal, nome: CANAIS[canal].nome,
          channel_type: null, is_primary: false, store_code: null,
          site_id: null, site_url: null, tem_credencial: false,
          estado: 'sem_credencial',
          falta: ['Criar o canal ' + CANAIS[canal].nome + ' em channel_sites (channel_key=' + canal + ')']
            .concat(analisarCredencial(canal, '', '').falta),
          ultimo_teste: null, somente_leitura: CANAIS[canal].somenteLeitura,
        });
      }
    }
    return { ok: true, canais };
  }

  async function gravarTeste(id, ok, erroMsg) {
    const registro = { canal_teste: { ok: Boolean(ok), em: new Date().toISOString(), erro: erroMsg || null } };
    await sql(
      "update channel_sites set dados = coalesce(dados, '{}'::jsonb) || $1::jsonb, updated_at = now() where id = $2",
      [JSON.stringify(registro), id]).catch(() => []);
  }

  // ---- Bling OAuth: troca de código e renovação (legado bling-oauth) ----
  async function blingToken(dados, form) {
    const segredos = [dados.clientSecret, dados.accessToken, dados.refreshToken];
    const res = await chamar('https://www.bling.com.br/Api/v3/oauth/token', {
      method: 'POST',
      headers: {
        Authorization: 'Basic ' + btoa(dados.clientId + ':' + dados.clientSecret),
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: new URLSearchParams(form).toString(),
    }, segredos);
    const { texto: corpo, dados: json } = await lerJson(res);
    if (!res.ok) {
      const err = objeto(objeto(json).error);
      const detalhe = texto(err.message || err.description || objeto(json).message || corpo).slice(0, 300);
      throw erroCanais(502, res.status === 401
        ? 'O Bling recusou o acesso (401). A autorização pode ter expirado — gere um novo código e conecte de novo. Detalhe: ' + redigir(detalhe, segredos)
        : 'Bling ' + res.status + ': ' + redigir(detalhe, segredos));
    }
    const accessToken = texto(objeto(json).access_token);
    if (!accessToken) throw erroCanais(502, 'O Bling não devolveu o token de acesso.');
    return Object.assign({}, dados, {
      accessToken,
      refreshToken: texto(objeto(json).refresh_token) || dados.refreshToken,
      expiresAt: Date.now() + (numero(objeto(json).expires_in) || 3600) * 1000,
    });
  }
  const serializarBling = (d) => JSON.stringify({
    client_id: d.clientId, client_secret: d.clientSecret,
    access_token: d.accessToken, refresh_token: d.refreshToken,
    expires_at: d.expiresAt,
  });

  // ---- POST /api/canais/credencial ----
  async function salvarCredencial(env, corpo) {
    const id = numero(corpo.channel_site_id || corpo.channel_id || corpo.id);
    if (!id) throw erroCanais(400, 'Informe channel_site_id (id do canal em channel_sites)');
    const linha = await buscarPorId(id);
    if (!linha) throw erroCanais(404, 'Canal não encontrado em channel_sites: id ' + id);
    const canal = normalizarCanal(linha.channel_key);
    if (!canal) throw erroCanais(400, 'Adaptador ainda não migrado para este canal (' + texto(linha.channel_key) + ')');

    const siteIdNovo = corpo.site_id == null ? null : texto(corpo.site_id).trim() || null;
    const credencial = corpo.credencial;

    if (credencial == null || credencial === '') {
      if (siteIdNovo == null) {
        throw erroCanais(400, 'Cole a credencial do canal ' + CANAIS[canal].nome + ' antes de salvar');
      }
      // Só site_id (ex.: Seller ID / ID da loja / ID do site Wix).
      await sql('update channel_sites set site_id = $1, updated_at = now() where id = $2',
        [siteIdNovo, id]);
      const atualizada = await buscarPorId(id);
      const resumo = await resumir(env, atualizada);
      return { ok: true, channel_site_id: id, canal, tem_credencial: resumo.tem_credencial,
        estado: resumo.estado, falta: resumo.falta,
        mensagem: 'site_id salvo no canal ' + CANAIS[canal].nome + '.' };
    }

    let claro = typeof credencial === 'string' ? credencial.trim() : JSON.stringify(credencial);
    if (!claro || claro === '{}') {
      throw erroCanais(400, 'Cole a credencial do canal ' + CANAIS[canal].nome + ' antes de salvar');
    }
    const siteIdEfetivo = siteIdNovo || linha.site_id || '';

    // Bling com código de autorização: troca por tokens já no salvar.
    if (canal === 'bling') {
      const obj = typeof credencial === 'object' ? objeto(credencial) : null;
      const codigo = obj ? texto(obj.codigo || obj.code).trim() : '';
      if (codigo) {
        const analise = analisarCredencial('bling', claro, siteIdEfetivo);
        if (!analise.dados.clientId || !analise.dados.clientSecret) {
          throw erroCanais(400, 'Para trocar o código do Bling faltam: ' +
            [!analise.dados.clientId && 'Client ID', !analise.dados.clientSecret && 'Client Secret']
              .filter(Boolean).join(' e ') + '. Envie junto em credencial.');
        }
        const autorizado = await blingToken(analise.dados,
          { grant_type: 'authorization_code', code: codigo });
        claro = serializarBling(autorizado);
      }
    }

    const analise = analisarCredencial(canal, claro, siteIdEfetivo);
    const siteIdGravar = siteIdNovo || (analise.dados.siteId && analise.dados.siteId !== texto(linha.site_id).trim()
      ? analise.dados.siteId : null);
    const cifrado = await criptografarCredencial(env, claro);
    // Credencial nova apaga o último teste: volta a pronto_para_testar
    // (ou sem_credencial, se ainda faltar alguma parte).
    const rows = await sql(
      'update channel_sites set api_key_encrypted = $1, api_key_last4 = $2, ' +
      'site_id = coalesce($3, site_id), ' +
      "dados = coalesce(dados, '{}'::jsonb) - 'canal_teste', updated_at = now() " +
      'where id = $4 returning id',
      [cifrado, ultimo4(canal, claro), siteIdGravar, id]);
    if (!rows.length) throw erroCanais(404, 'Canal não encontrado em channel_sites: id ' + id);

    const resumo = await resumir(env, await buscarPorId(id));
    return { ok: true, channel_site_id: id, canal, tem_credencial: true,
      estado: resumo.estado, falta: resumo.falta,
      ...(resumo.link_autorizacao ? { link_autorizacao: resumo.link_autorizacao } : {}),
      mensagem: 'Credencial do canal ' + CANAIS[canal].nome + ' salva criptografada em channel_sites.' +
        (resumo.falta.length ? ' Ainda falta: ' + resumo.falta.join(' ') : ' Pronto para testar a conexão.') };
  }

  // -------------------------------------------------------------------
  // Adaptadores de leitura (legado channel-sync + wix-products).
  // Cada um recebe ctx { linha, dados, segredos, env } já validado
  // (sem falta) e devolve { detalhe } no teste / produtos na listagem.
  // -------------------------------------------------------------------
  const produto = (p) => ({
    external_id: texto(p.externalId), nome: texto(p.name) || 'Produto ' + texto(p.externalId),
    descricao: texto(p.description), preco: numero(p.price),
    moeda: texto(p.currency) || 'BRL',
    estoque: p.stock == null ? null : numero(p.stock),
    status: p.status === 'active' ? 'active' : 'inactive',
    sku: p.sku ? texto(p.sku) : null,
    media: (p.media || []).filter(Boolean),
  });

  async function mlChamar(ctx, caminho, init) {
    const res = await chamar('https://api.mercadolibre.com' + caminho, Object.assign({}, init || {}, {
      headers: Object.assign({ 'Content-Type': 'application/json', Authorization: 'Bearer ' + ctx.dados.token },
        (init && init.headers) || {}),
    }), ctx.segredos);
    const { texto: corpo, dados: json } = await lerJson(res);
    if (!res.ok) {
      if (res.status === 401) throw erroCanais(502, 'O Mercado Livre recusou o Access Token (401). Gere um novo token no Mercado Livre Developers e cole por inteiro.');
      if (res.status === 404 && caminho.startsWith('/users/')) throw erroCanais(502, 'O Mercado Livre não encontrou esse vendedor (404). Confira o Seller ID (site_id do canal).');
      const causas = (Array.isArray(objeto(json).cause) ? objeto(json).cause : [])
        .map((c) => texto(objeto(c).message || objeto(c).code)).filter(Boolean);
      const detalhe = texto(objeto(json).message || objeto(json).error || corpo).slice(0, 300);
      throw Object.assign(erroCanais(502, 'Mercado Livre recusou (' + res.status + '): ' +
        redigir(detalhe + (causas.length ? ' — ' + causas.join('; ') : ''), ctx.segredos)),
        { canalStatus: res.status });
    }
    return json;
  }

  async function nsChamar(ctx, caminho, init) {
    const res = await chamar('https://api.tiendanube.com/v1/' + ctx.dados.siteId + caminho,
      Object.assign({}, init || {}, {
        headers: Object.assign({
          'Content-Type': 'application/json',
          Authentication: 'bearer ' + ctx.dados.token,
          'User-Agent': 'Motos03 Integracao (contato@e-motos.net.br)',
        }, (init && init.headers) || {}),
      }), ctx.segredos);
    const { texto: corpo, dados: json } = await lerJson(res);
    if (!res.ok) {
      if (res.status === 401) throw erroCanais(502, 'A Nuvemshop recusou o Access Token (401). Confira se o token foi copiado por inteiro e se ele pertence a essa loja (escopo de escrita em produtos).');
      if (res.status === 404 && caminho === '/store') throw erroCanais(502, 'A Nuvemshop não encontrou essa loja (404). Confira o ID da loja (site_id do canal).');
      const detalhe = texto(objeto(json).description || objeto(json).message ||
        objeto(json).error || corpo).slice(0, 300);
      throw Object.assign(erroCanais(502, 'Nuvemshop recusou (' + res.status + '): ' +
        redigir(detalhe, ctx.segredos)), { canalStatus: res.status });
    }
    return json;
  }
  const nsLocalizado = (v) => {
    if (typeof v === 'string') return v;
    const o = objeto(v);
    return texto(o.pt || o.pt_BR || o.es || o.en || Object.values(o)[0] || '');
  };

  // Bling: garante access_token válido (refresh do legado) e persiste o
  // token renovado criptografado no próprio canal.
  async function blingGarantirToken(ctx, forcar) {
    const d = ctx.dados;
    if (!forcar && d.accessToken && d.expiresAt - Date.now() > 120000) return d;
    if (!d.refreshToken) {
      throw erroCanais(400, 'O Bling ainda não foi autorizado neste canal. ' + CANAIS.bling.faltaAutorizacao);
    }
    const renovado = await blingToken(d, { grant_type: 'refresh_token', refresh_token: d.refreshToken });
    ctx.dados = renovado;
    ctx.segredos = [renovado.clientSecret, renovado.accessToken, renovado.refreshToken];
    const cifrado = await criptografarCredencial(ctx.env, serializarBling(renovado));
    await sql('update channel_sites set api_key_encrypted = $1, updated_at = now() where id = $2',
      [cifrado, Number(ctx.linha.id)]);
    return renovado;
  }
  async function blingChamar(ctx, caminho, init) {
    const executar = async (token) => {
      const res = await chamar('https://api.bling.com.br/Api/v3' + caminho,
        Object.assign({}, init || {}, {
          headers: Object.assign({ Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', Accept: 'application/json' },
            (init && init.headers) || {}),
        }), ctx.segredos);
      const lido = await lerJson(res);
      return { res, corpo: lido.texto, json: lido.dados };
    };
    let d = await blingGarantirToken(ctx, false);
    let r = await executar(d.accessToken);
    if (r.res.status === 401 && d.refreshToken) {
      d = await blingGarantirToken(ctx, true);
      r = await executar(d.accessToken);
    }
    if (!r.res.ok) {
      const err = objeto(objeto(r.json).error);
      const detalhe = texto(err.message || err.description || objeto(r.json).message || r.corpo).slice(0, 300);
      throw Object.assign(erroCanais(502, r.res.status === 401
        ? 'O Bling recusou o acesso (401). Reconecte o canal Bling para gerar um novo acesso. Detalhe: ' + redigir(detalhe, ctx.segredos)
        : 'Bling recusou (' + r.res.status + '): ' + redigir(detalhe, ctx.segredos)),
        { canalStatus: r.res.status });
    }
    return objeto(r.json);
  }

  function wixErro(status, corpo, segredos) {
    const bruto = redigir(corpo, segredos);
    if (status === 401) return 'O Wix recusou a chave de API (401). Confira se a chave foi copiada por inteiro e se ela pertence à MESMA conta dona do site. Detalhe do Wix: ' + bruto;
    if (status === 403) return 'O Wix negou o acesso (403). Em dev.wix.com, edite essa chave e habilite a permissão de Produtos (Wix Stores / eCommerce). Detalhe do Wix: ' + bruto;
    if (status === 404) return 'O Wix não encontrou esse site (404). Confira o ID do SITE (site_id do canal, trecho depois de manage.wix.com/dashboard/), e se o app Wix Stores está instalado nele. Detalhe do Wix: ' + bruto;
    return 'Wix ' + status + ': ' + bruto;
  }
  async function wixChamar(ctx, caminho, init) {
    const res = await chamar('https://www.wixapis.com' + caminho, Object.assign({}, init || {}, {
      headers: Object.assign({
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + ctx.dados.token,
        'wix-site-id': ctx.dados.siteId,
      }, (init && init.headers) || {}),
    }), ctx.segredos);
    const { texto: corpo, dados: json } = await lerJson(res);
    if (!res.ok) throw Object.assign(erroCanais(502, wixErro(res.status, corpo, ctx.segredos)),
      { wixStatus: res.status, canalStatus: res.status, wixCorpo: corpo });
    return objeto(json);
  }
  // Catálogo V1 x V3 (legado wix-products/sales-channels): descobre a
  // versão e troca uma vez se cair na errada (428/CATALOG_V1).
  async function wixProdutos(ctx, limite) {
    let versao = 'v3';
    try {
      const v = await wixChamar(ctx, '/stores/v3/provision/version', { method: 'GET' });
      const t = JSON.stringify(v).toUpperCase();
      if (t.includes('CATALOG_V1') || t.includes('"V1"')) versao = 'v1';
    } catch (e) {
      if (e.wixStatus === 401 || e.wixStatus === 403) throw e;
      versao = 'v3';
    }
    const consultar = (v) => wixChamar(ctx, '/stores/' + v + '/products/query', {
      method: 'POST',
      body: JSON.stringify({ query: { paging: { limit: limite } } }),
    });
    try {
      const dados = await consultar(versao);
      return { versao, produtos: Array.isArray(dados.products) ? dados.products : [] };
    } catch (e) {
      if (e.wixStatus === 428 || /CATALOG_V1/i.test(e.wixCorpo || '')) {
        versao = versao === 'v1' ? 'v3' : 'v1';
        const dados = await consultar(versao);
        return { versao, produtos: Array.isArray(dados.products) ? dados.products : [] };
      }
      throw e;
    }
  }

  // Shopee Open Platform v2: assinatura HMAC-SHA256 (legado), só GET.
  async function hmacHex(segredo, mensagem) {
    const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(segredo),
      { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const sig = await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(mensagem));
    return Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  async function shopeeChamar(ctx, caminho, extras) {
    const d = ctx.dados;
    const timestamp = Math.floor(Date.now() / 1000);
    const base = d.partnerId + caminho + timestamp + d.accessToken + d.shopId;
    const sign = await hmacHex(d.partnerKey, base);
    const params = new URLSearchParams(Object.assign({
      partner_id: d.partnerId, timestamp: String(timestamp),
      access_token: d.accessToken, shop_id: d.shopId, sign,
    }, extras || {}));
    const res = await chamar('https://partner.shopeemobile.com' + caminho + '?' + params.toString(),
      { method: 'GET' }, ctx.segredos);
    const { dados: json } = await lerJson(res);
    const corpo = objeto(json);
    if (!res.ok || corpo.error) {
      throw erroCanais(502, 'Shopee: ' + redigir(texto(corpo.message || corpo.error || ('HTTP ' + res.status)), ctx.segredos));
    }
    return objeto(corpo.response);
  }

  // -------------------------------------------------------------------
  // Publicação real por canal (publicar-produto). Cada publicar()
  // recebe o anúncio já validado e o id externo de uma tentativa
  // anterior (ou null): com id, ATUALIZA o mesmo produto (retomada
  // idempotente); sem id, cria. Devolve { externalId, url, avisos }
  // com id/url devolvidos pelo canal — nunca inventados. Erro depois
  // de criar carrega e.externalId/e.url para o registro guardar.
  // -------------------------------------------------------------------
  const comExterno = (e, externalId, url) => Object.assign(e,
    { externalId: externalId || e.externalId || null, url: url || e.url || null });

  async function mlPublicar(ctx, anuncio, externalId) {
    const avisos = [];
    const atributos = anuncio.atributos.slice();
    const temAtributo = (id) => atributos.some((a) => a.id === id);
    if (anuncio.marca && !temAtributo('BRAND')) atributos.push({ id: 'BRAND', value_name: anuncio.marca });
    if (anuncio.modelo && !temAtributo('MODEL')) atributos.push({ id: 'MODEL', value_name: anuncio.modelo });
    if (anuncio.gtin && !temAtributo('GTIN')) atributos.push({ id: 'GTIN', value_name: anuncio.gtin });
    if (anuncio.sku && !temAtributo('SELLER_SKU')) atributos.push({ id: 'SELLER_SKU', value_name: anuncio.sku });
    const pictures = anuncio.imagens.map((source) => ({ source }));
    let item;
    if (externalId) {
      item = objeto(await mlChamar(ctx, '/items/' + encodeURIComponent(externalId), {
        method: 'PUT',
        body: JSON.stringify({ title: anuncio.titulo, price: anuncio.preco,
          available_quantity: anuncio.estoque, pictures,
          ...(anuncio.sku ? { seller_custom_field: anuncio.sku } : {}) }),
      }));
    } else {
      item = objeto(await mlChamar(ctx, '/items', {
        method: 'POST',
        body: JSON.stringify({
          title: anuncio.titulo,
          category_id: anuncio.categoria_canal.toUpperCase(),
          price: anuncio.preco,
          currency_id: 'BRL',
          available_quantity: anuncio.estoque,
          buying_mode: 'buy_it_now',
          condition: anuncio.condicao,
          listing_type_id: anuncio.listing_type_id || 'gold_special',
          pictures,
          ...(anuncio.sku ? { seller_custom_field: anuncio.sku } : {}),
          ...(atributos.length ? { attributes: atributos } : {}),
        }),
      }));
    }
    const id = texto(item.id || externalId);
    if (!id) throw erroCanais(502, 'O Mercado Livre respondeu sem id do anúncio: não marco como publicado sem prova.');
    const url = texto(item.permalink) || null;
    if (item.status && texto(item.status) !== 'active') {
      avisos.push('Anúncio criado no Mercado Livre com estado "' + texto(item.status) +
        '" (não ativo): confira no painel do Mercado Livre (revisão/pausa).');
    }
    if (anuncio.descricao) {
      try {
        await mlChamar(ctx, '/items/' + encodeURIComponent(id) + '/description', {
          method: externalId ? 'PUT' : 'POST',
          body: JSON.stringify({ plain_text: anuncio.descricao }),
        });
      } catch (e) {
        avisos.push('Anúncio publicado, mas a descrição não foi aceita pelo Mercado Livre: ' +
          redigir(e.message, ctx.segredos));
      }
    }
    return { externalId: id, url, avisos };
  }

  // Categoria Nuvemshop por nome (legado): acha ou cria; falha vira
  // aviso e o produto segue sem categoria (não derruba a publicação).
  async function nsCategoriaId(ctx, anuncio, avisos) {
    if (/^\d+$/.test(anuncio.categoria_canal)) return Number(anuncio.categoria_canal);
    const nome = anuncio.categoria_canal || anuncio.categoria;
    if (!nome) return null;
    try {
      const lista = await nsChamar(ctx, '/categories?per_page=200&page=1');
      const achada = (Array.isArray(lista) ? lista : []).map(objeto)
        .find((c) => nsLocalizado(c.name).trim().toLowerCase() === nome.trim().toLowerCase());
      if (achada) return numero(achada.id) || null;
      const criada = objeto(await nsChamar(ctx, '/categories', {
        method: 'POST', body: JSON.stringify({ name: { pt: nome } }),
      }));
      return numero(criada.id) || null;
    } catch (e) {
      avisos.push('Categoria "' + nome + '" não foi garantida na Nuvemshop (' +
        redigir(e.message, ctx.segredos) + '); produto publicado sem categoria da loja.');
      return null;
    }
  }

  async function nsPublicar(ctx, anuncio, externalId) {
    const avisos = [];
    // Idempotência também pelo SKU: se a loja já tem produto com
    // esse SKU (ex.: tentativa anterior cuja resposta se perdeu),
    // atualiza ele em vez de duplicar. 404 = ainda não existe.
    let id = externalId || '';
    if (!id && anuncio.sku) {
      try {
        const achado = objeto(await nsChamar(ctx,
          '/products/sku/' + encodeURIComponent(anuncio.sku)));
        if (achado.id) {
          id = texto(achado.id);
          avisos.push('Já existia produto com SKU "' + anuncio.sku +
            '" na Nuvemshop (id ' + id + '): atualizado em vez de duplicar.');
        }
      } catch (e) {
        if (e.canalStatus !== 404) throw e;
      }
    }
    const categoriaId = await nsCategoriaId(ctx, anuncio, avisos);
    const corpoProduto = {
      name: { pt: anuncio.titulo },
      description: { pt: anuncio.descricao },
      published: true,
      ...(anuncio.imagens.length
        ? { images: anuncio.imagens.slice(0, 9).map((src) => ({ src })) } : {}),
      ...(categoriaId ? { categories: [categoriaId] } : {}),
    };
    let produto;
    const enviarProduto = async (corpo) => objeto(await nsChamar(ctx,
      id ? '/products/' + encodeURIComponent(id) : '/products',
      { method: id ? 'PUT' : 'POST', body: JSON.stringify(corpo) }));
    try {
      produto = await enviarProduto(corpoProduto);
    } catch (e) {
      // Legado: algumas lojas recusam imagem no cadastro (422).
      if (e.canalStatus === 422 && corpoProduto.images && /image|imagem/i.test(e.message)) {
        const semImagens = Object.assign({}, corpoProduto);
        delete semImagens.images;
        produto = await enviarProduto(semImagens);
        avisos.push('A Nuvemshop recusou as imagens no cadastro (422): produto publicado SEM foto; adicione as fotos no painel da loja.');
      } else throw comExterno(e, id || null, null);
    }
    id = texto(produto.id || id);
    if (!id) throw erroCanais(502, 'A Nuvemshop respondeu sem id do produto: não marco como publicado sem prova.');
    const url = texto(produto.canonical_url) || null;
    // Preço/estoque/SKU moram na variante (API oficial): sem essa
    // etapa o produto ficaria com preço/estoque errados, então
    // falha aqui é erro nomeado com o id guardado para retomar.
    try {
      const variante = {
        price: anuncio.preco.toFixed(2),
        stock: anuncio.estoque,
        stock_management: true,
        ...(anuncio.sku ? { sku: anuncio.sku } : {}),
      };
      const variantes = Array.isArray(produto.variants) ? produto.variants.map(objeto) : [];
      let varianteId = variantes.length ? texto(variantes[0].id) : '';
      if (!varianteId) {
        const lista = await nsChamar(ctx, '/products/' + encodeURIComponent(id) + '/variants?per_page=200');
        const primeira = (Array.isArray(lista) ? lista : []).map(objeto)[0];
        varianteId = primeira ? texto(primeira.id) : '';
      }
      if (varianteId) {
        await nsChamar(ctx, '/products/' + encodeURIComponent(id) +
          '/variants/' + encodeURIComponent(varianteId),
          { method: 'PUT', body: JSON.stringify(variante) });
      } else {
        await nsChamar(ctx, '/products/' + encodeURIComponent(id) + '/variants',
          { method: 'POST', body: JSON.stringify(Object.assign({ values: [{ pt: 'Padrão' }] }, variante)) });
      }
    } catch (e) {
      throw comExterno(erroCanais(502, 'Produto criado na Nuvemshop (id ' + id +
        '), mas preço/estoque/SKU da variante não foram gravados: ' +
        redigir(e.message, ctx.segredos) +
        ' Envie de novo: a nova tentativa atualiza o mesmo produto.'), id, url);
    }
    return { externalId: id, url, avisos };
  }

  async function blingCategoriaId(ctx, anuncio, avisos) {
    const nome = anuncio.categoria_canal || anuncio.categoria;
    if (!nome) return null;
    if (/^\d+$/.test(nome)) return Number(nome);
    try {
      const r = await blingChamar(ctx, '/categorias/produtos?pagina=1&limite=100');
      const achada = (Array.isArray(r.data) ? r.data : []).map(objeto)
        .find((c) => texto(c.descricao || c.nome).trim().toLowerCase() === nome.trim().toLowerCase());
      if (achada) return numero(achada.id) || null;
      const criada = await blingChamar(ctx, '/categorias/produtos', {
        method: 'POST', body: JSON.stringify({ descricao: nome.slice(0, 120) }),
      });
      return numero(objeto(criada.data).id) || null;
    } catch (e) {
      avisos.push('Categoria "' + nome + '" não foi garantida no Bling (' +
        redigir(e.message, ctx.segredos) + '); produto publicado sem categoria.');
      return null;
    }
  }

  async function blingPublicar(ctx, anuncio, externalId) {
    const avisos = [];
    let id = externalId || '';
    // Idempotência também pelo código/SKU (filtro oficial ?codigo=).
    if (!id && anuncio.sku) {
      const r = await blingChamar(ctx,
        '/produtos?pagina=1&limite=100&codigo=' + encodeURIComponent(anuncio.sku));
      const achado = (Array.isArray(r.data) ? r.data : []).map(objeto)
        .find((p) => texto(p.codigo).trim() === anuncio.sku);
      if (achado && achado.id) {
        id = texto(achado.id);
        avisos.push('Já existia produto com código "' + anuncio.sku +
          '" no Bling (id ' + id + '): atualizado em vez de duplicar.');
      }
    }
    const categoriaId = await blingCategoriaId(ctx, anuncio, avisos);
    const corpo = {
      nome: anuncio.titulo.slice(0, 120),
      codigo: anuncio.sku,
      tipo: 'P',
      situacao: 'A',
      formato: 'S',
      unidade: 'UN',
      preco: anuncio.preco,
      ...(anuncio.descricao
        ? { descricaoCurta: anuncio.descricao.slice(0, 200),
            descricaoComplementar: anuncio.descricao } : {}),
      ...(categoriaId ? { categoria: { id: categoriaId } } : {}),
      ...(anuncio.imagens.length ? { imagem: [{ link: anuncio.imagens[0] }] } : {}),
    };
    if (id) {
      await blingChamar(ctx, '/produtos/' + encodeURIComponent(id),
        { method: 'PUT', body: JSON.stringify(corpo) })
        .catch((e) => { throw comExterno(e, id, null); });
    } else {
      const criado = await blingChamar(ctx, '/produtos',
        { method: 'POST', body: JSON.stringify(corpo) });
      id = texto(objeto(criado.data).id);
      if (!id) throw erroCanais(502, 'O Bling respondeu sem id do produto: não marco como publicado sem prova.');
    }
    // Estoque é recurso separado no Bling (depósito padrão, legado).
    try {
      const dep = await blingChamar(ctx, '/depositos');
      const lista = Array.isArray(dep.data) ? dep.data.map(objeto) : [];
      const deposito = lista.find((d) => d.padrao === true) || lista[0];
      if (!deposito || !deposito.id) {
        throw erroCanais(502, 'O Bling não devolveu depósito para gravar o estoque; cadastre um depósito padrão no Bling.');
      }
      await blingChamar(ctx, '/estoques', {
        method: 'POST',
        body: JSON.stringify({ produto: { id: Number(id) }, operacao: 'B',
          quantidade: anuncio.estoque, deposito: { id: deposito.id } }),
      });
    } catch (e) {
      throw comExterno(erroCanais(502, 'Produto gravado no Bling (id ' + id +
        '), mas o estoque não foi acertado: ' + redigir(e.message, ctx.segredos) +
        ' Envie de novo: a nova tentativa atualiza o mesmo produto.'), id, null);
    }
    if (anuncio.imagens.length > 1) {
      avisos.push('No Bling foi enviada só a primeira imagem (formato do cadastro); as demais ficam no anúncio de origem.');
    }
    // Bling é ERP: não há URL pública do produto, só o id.
    return { externalId: id, url: null, avisos };
  }

  async function wixVersao(ctx) {
    try {
      const v = await wixChamar(ctx, '/stores/v3/provision/version', { method: 'GET' });
      const t = JSON.stringify(v).toUpperCase();
      if (t.includes('CATALOG_V1') || t.includes('"V1"')) return 'v1';
      return 'v3';
    } catch (e) {
      if (e.wixStatus === 401 || e.wixStatus === 403) throw e;
      return 'v3';
    }
  }
  function wixUrlDoProduto(ctx, produto) {
    const bruto = produto.url || produto.productPageUrl;
    if (typeof bruto === 'string' && bruto) {
      if (/^https:\/\//i.test(bruto)) return bruto;
      const base = texto(ctx.linha && ctx.linha.site_url).replace(/\/+$/, '');
      return base ? base + (bruto.startsWith('/') ? bruto : '/' + bruto) : null;
    }
    const o = objeto(bruto);
    if (o.base && o.path) return texto(o.base).replace(/\/+$/, '') + texto(o.path);
    const slug = texto(produto.slug);
    const base = texto(ctx.linha && ctx.linha.site_url).replace(/\/+$/, '');
    return slug && base ? base + '/product-page/' + slug : null;
  }

  async function wixPublicar(ctx, anuncio, externalId) {
    const avisos = [];
    let versao = await wixVersao(ctx);
    const tentar = async (v) => {
      if (v === 'v3') {
        const variante = {
          price: { actualPrice: { amount: anuncio.preco.toFixed(2) } },
          physicalProperties: {},
          visible: true,
          ...(anuncio.sku ? { sku: anuncio.sku } : {}),
        };
        const produto = {
          name: anuncio.titulo,
          productType: 'PHYSICAL',
          physicalProperties: {},
          visible: true,
          ...(anuncio.descricao ? { plainDescription: anuncio.descricao } : {}),
          ...(anuncio.imagens.length ? { media: { itemsInfo: {
            items: anuncio.imagens.map((url) => ({ url, altText: anuncio.titulo })) } } } : {}),
          variantsInfo: { variants: [variante] },
        };
        if (!externalId) {
          // Com estoque: endpoint oficial com inventário, quantity
          // na variante; erro de inventário na resposta = erro
          // nomeado com id guardado (não finge estoque gravado).
          variante.inventoryItem = { quantity: anuncio.estoque };
          const r = await wixChamar(ctx, '/stores/v3/products-with-inventory', {
            method: 'POST',
            body: JSON.stringify({ product: produto, fields: ['MEDIA_ITEMS_INFO', 'URL'] }),
          });
          const criado = objeto(r.product);
          const id = texto(criado.id);
          if (!id) throw erroCanais(502, 'O Wix respondeu sem id do produto: não marco como publicado sem prova.');
          const erroInventario = objeto(r.inventoryResults).error;
          if (erroInventario) {
            throw comExterno(erroCanais(502, 'Produto criado no Wix (id ' + id +
              '), mas o estoque não foi gravado: ' +
              redigir(texto(objeto(erroInventario).message || JSON.stringify(erroInventario)).slice(0, 300), ctx.segredos) +
              ' Envie de novo: a nova tentativa atualiza o mesmo produto.'),
              id, wixUrlDoProduto(ctx, criado));
          }
          return { externalId: id, url: wixUrlDoProduto(ctx, criado) };
        }
        // Atualização V3 exige revision atual (GET antes do PATCH).
        const atual = objeto((await wixChamar(ctx,
          '/stores/v3/products/' + encodeURIComponent(externalId) + '?fields=URL',
          { method: 'GET' })).product);
        const variantesAtuais = Array.isArray(objeto(atual.variantsInfo).variants)
          ? objeto(atual.variantsInfo).variants.map(objeto) : [];
        if (variantesAtuais.length > 1) {
          // variantsInfo no PATCH substitui o conjunto inteiro:
          // preserva as demais variantes como estão e mexe só na 1ª.
          avisos.push('Produto no Wix tem ' + variantesAtuais.length +
            ' variantes: atualizei nome/descrição/fotos e a primeira variante (preço/SKU); as demais foram preservadas como estavam.');
          produto.variantsInfo = { variants: variantesAtuais.map((v, i) => i === 0
            ? Object.assign({}, v, variante, { id: v.id })
            : v) };
        } else if (variantesAtuais[0] && variantesAtuais[0].id) {
          variante.id = variantesAtuais[0].id;
        }
        const r = await wixChamar(ctx, '/stores/v3/products/' + encodeURIComponent(externalId), {
          method: 'PATCH',
          body: JSON.stringify({ product: Object.assign({}, produto,
            { id: externalId, revision: atual.revision }), fields: ['URL'] }),
        }).catch((e) => { throw comExterno(e, externalId, wixUrlDoProduto(ctx, atual)); });
        const atualizado = objeto(r.product);
        // Estoque V3 é item de inventário separado da variante.
        try {
          const q = await wixChamar(ctx, '/stores/v3/inventory-items/query', {
            method: 'POST',
            body: JSON.stringify({ query: { filter: { productId: { $in: [externalId] } } } }),
          });
          const itens = Array.isArray(q.inventoryItems) ? q.inventoryItems.map(objeto) : [];
          const item = itens.find((i) => !variante.id || texto(i.variantId) === texto(variante.id)) || itens[0];
          if (!item || !item.id) throw erroCanais(502, 'item de inventário do produto não encontrado no Wix');
          await wixChamar(ctx, '/stores/v3/inventory-items/' + encodeURIComponent(item.id), {
            method: 'PATCH',
            body: JSON.stringify({ inventoryItem: { id: item.id, revision: item.revision,
              quantity: anuncio.estoque, trackQuantity: true } }),
          });
        } catch (e) {
          throw comExterno(erroCanais(502, 'Produto atualizado no Wix (id ' + externalId +
            '), mas o estoque não foi acertado: ' + redigir(e.message, ctx.segredos) +
            ' Envie de novo: a nova tentativa atualiza o mesmo produto.'),
            externalId, wixUrlDoProduto(ctx, atualizado) || wixUrlDoProduto(ctx, atual));
        }
        return { externalId, url: wixUrlDoProduto(ctx, atualizado) || wixUrlDoProduto(ctx, atual) };
      }
      // Catálogo V1 (legado): preço no produto, descrição em texto,
      // mídia é endpoint separado — sem foto aqui, com aviso.
      const produtoV1 = {
        name: anuncio.titulo,
        productType: 'physical',
        visible: true,
        priceData: { price: anuncio.preco, currency: 'BRL' },
        ...(anuncio.descricao ? { description: anuncio.descricao } : {}),
        ...(anuncio.sku ? { sku: anuncio.sku } : {}),
        stock: { trackInventory: true, quantity: anuncio.estoque, inStock: anuncio.estoque > 0 },
      };
      const enviarV1 = (corpo) => wixChamar(ctx,
        externalId ? '/stores/v1/products/' + encodeURIComponent(externalId) : '/stores/v1/products',
        { method: externalId ? 'PUT' : 'POST', body: JSON.stringify({ product: corpo }) });
      let r;
      try {
        r = await enviarV1(produtoV1);
      } catch (e) {
        if (e.wixStatus !== 400 && e.wixStatus !== 422) throw comExterno(e, externalId, null);
        const semEstoque = Object.assign({}, produtoV1);
        delete semEstoque.stock;
        r = await enviarV1(semEstoque).catch((e2) => { throw comExterno(e2, externalId, null); });
        avisos.push('O Wix (catálogo V1) recusou o estoque no cadastro: produto publicado sem quantidade controlada; confira o estoque no painel do site.');
      }
      const salvo = objeto(r.product);
      const id = texto(salvo.id || externalId);
      if (!id) throw erroCanais(502, 'O Wix respondeu sem id do produto: não marco como publicado sem prova.');
      if (anuncio.imagens.length) {
        avisos.push('Site Wix em catálogo V1: as imagens não foram enviadas (mídia V1 é endpoint separado); produto publicado sem foto, adicione no painel do site.');
      }
      return { externalId: id, url: wixUrlDoProduto(ctx, salvo) };
    };
    try {
      const r = await tentar(versao);
      return { externalId: r.externalId, url: r.url, avisos };
    } catch (e) {
      // Versão de catálogo errada (428/CATALOG_V1): troca uma vez,
      // como na leitura — mas só se nada foi criado ainda.
      if (!e.externalId && (e.wixStatus === 428 || /CATALOG_V1/i.test(e.wixCorpo || ''))) {
        versao = versao === 'v1' ? 'v3' : 'v1';
        const r = await tentar(versao);
        return { externalId: r.externalId, url: r.url, avisos };
      }
      throw e;
    }
  }

  const PUBLICADORES = {
    mercadolivre: mlPublicar,
    nuvemshop: nsPublicar,
    bling: blingPublicar,
    wix: wixPublicar,
    // shopee: sem publicador de propósito (somente leitura).
  };

  const ADAPTADORES = {
    mercadolivre: {
      async testar(ctx) {
        const u = objeto(await mlChamar(ctx, '/users/' + encodeURIComponent(ctx.dados.siteId)));
        return { seller_id: texto(u.id || ctx.dados.siteId), apelido: texto(u.nickname) || null };
      },
      async listar(ctx, limite) {
        const busca = objeto(await mlChamar(ctx,
          '/users/' + encodeURIComponent(ctx.dados.siteId) + '/items/search?limit=' + limite + '&offset=0'));
        const ids = (Array.isArray(busca.results) ? busca.results : []).map(texto).filter(Boolean);
        if (!ids.length) return [];
        const lote = await mlChamar(ctx, '/items?ids=' + ids.slice(0, 20).join(','));
        const saida = [];
        for (const entrada of Array.isArray(lote) ? lote : []) {
          const b = objeto(objeto(entrada).body);
          if (!b.id) continue;
          const fotos = (Array.isArray(b.pictures) ? b.pictures : [])
            .map((p) => texto(objeto(p).secure_url || objeto(p).url)).filter(Boolean);
          if (!fotos.length && b.thumbnail) fotos.push(texto(b.thumbnail));
          saida.push(produto({
            externalId: b.id, name: b.title, description: '', price: b.price,
            currency: b.currency_id, stock: b.available_quantity, media: fotos,
            status: texto(b.status) === 'active' ? 'active' : 'inactive',
            sku: texto(b.seller_custom_field) || null,
          }));
        }
        return saida;
      },
    },
    nuvemshop: {
      async testar(ctx) {
        const loja = objeto(await nsChamar(ctx, '/store'));
        return { loja_id: texto(loja.id || ctx.dados.siteId), loja: nsLocalizado(loja.name) || null };
      },
      async listar(ctx, limite) {
        const lista = await nsChamar(ctx, '/products?per_page=' + limite + '&page=1');
        return (Array.isArray(lista) ? lista : []).map((bruto) => {
          const p = objeto(bruto);
          const variantes = Array.isArray(p.variants) ? p.variants.map(objeto) : [];
          let estoque = p.stock != null ? numero(p.stock) : null;
          if (estoque == null && variantes.length) {
            estoque = variantes.reduce((soma, v) => soma + numero(v.stock), 0);
          }
          const sku = variantes.map((v) => texto(v.sku)).find(Boolean) || null;
          const preco = numero(p.price);
          const promo = numero(p.promotional_price);
          return produto({
            externalId: p.id, name: nsLocalizado(p.name) || 'Produto ' + texto(p.id),
            description: nsLocalizado(p.description),
            price: promo > 0 && promo < preco ? promo : preco, currency: 'BRL',
            stock: estoque,
            media: (Array.isArray(p.images) ? p.images : [])
              .map((i) => texto(objeto(i).src || objeto(i).url)).filter(Boolean),
            status: p.published === false ? 'inactive' : 'active', sku,
          });
        });
      },
    },
    bling: {
      async testar(ctx) {
        const r = await blingChamar(ctx, '/produtos?limite=1');
        return { produtos_visiveis: Array.isArray(r.data) ? r.data.length : 0 };
      },
      async listar(ctx, limite) {
        const r = await blingChamar(ctx, '/produtos?pagina=1&limite=' + limite);
        return (Array.isArray(r.data) ? r.data : []).map((bruto) => {
          const p = objeto(bruto);
          const estoqueBruto = p.estoque;
          return produto({
            externalId: p.id, name: p.nome,
            description: p.descricaoCurta || p.descricaoComplementar,
            price: p.preco, currency: 'BRL',
            stock: estoqueBruto == null ? null
              : typeof estoqueBruto === 'object' ? numero(objeto(estoqueBruto).saldoVirtualTotal)
              : numero(estoqueBruto),
            media: [], status: texto(p.situacao).toUpperCase() === 'A' ? 'active' : 'inactive',
            sku: texto(p.codigo) || null,
          });
        }).filter((p) => p.external_id);
      },
    },
    wix: {
      async testar(ctx) {
        const r = await wixProdutos(ctx, 1);
        return { catalogo: r.versao === 'v1' ? 'CATALOG_V1' : 'CATALOG_V3',
          produtos_visiveis: r.produtos.length };
      },
      async listar(ctx, limite) {
        const r = await wixProdutos(ctx, limite);
        return r.produtos.map((bruto) => {
          const p = objeto(bruto);
          const variantes = Array.isArray(objeto(p.variantsInfo).variants)
            ? objeto(p.variantsInfo).variants.map(objeto)
            : (Array.isArray(p.variants) ? p.variants.map(objeto) : []);
          const primeira = objeto(variantes[0]);
          const precoVar = objeto(primeira.price);
          const priceData = objeto(p.priceData);
          const mediaItens = Array.isArray(objeto(p.media).items) ? objeto(p.media).items : [];
          return produto({
            externalId: p.id, name: p.name,
            description: typeof p.description === 'string' ? p.description : '',
            price: precoVar.actualPrice ?? priceData.discountedPrice ?? priceData.price ?? p.price,
            currency: texto(precoVar.currency || priceData.currency || p.currency || 'BRL'),
            stock: objeto(primeira.inventory).quantity ?? p.stock ?? primeira.stock ?? null,
            media: mediaItens.map((i) => texto(objeto(objeto(i).image).url || objeto(i).url)).filter(Boolean),
            status: p.visible === false ? 'inactive' : 'active',
            sku: texto(primeira.sku || p.sku) || null,
          });
        }).filter((p) => p.external_id);
      },
    },
    shopee: {
      // Somente leitura: nenhum método de escrita existe aqui.
      async publicar() {
        throw erroCanais(400, 'Shopee é somente leitura neste sistema: publicação/envio na Shopee não é feito aqui.');
      },
      async testar(ctx) {
        const loja = await shopeeChamar(ctx, '/api/v2/shop/get_shop_info');
        return { shop_id: texto(loja.shop_id || ctx.dados.shopId),
          loja: texto(loja.shop_name) || null, regiao: texto(loja.region) || null };
      },
      async listar(ctx, limite) {
        const lista = await shopeeChamar(ctx, '/api/v2/product/get_item_list', {
          offset: '0', page_size: String(limite), item_status: 'NORMAL',
        });
        const itens = Array.isArray(lista.item) ? lista.item.map(objeto) : [];
        const ids = itens.map((i) => texto(i.item_id)).filter(Boolean);
        if (!ids.length) return [];
        const info = await shopeeChamar(ctx, '/api/v2/product/get_item_base_info', {
          item_id_list: ids.join(','),
        });
        return (Array.isArray(info.item_list) ? info.item_list : []).map((bruto) => {
          const p = objeto(bruto);
          const precoInfo = objeto((Array.isArray(p.price_info) ? p.price_info : [])[0]);
          const estoqueVendedor = objeto(
            (Array.isArray(objeto(p.stock_info_v2).seller_stock)
              ? objeto(p.stock_info_v2).seller_stock : [])[0]);
          return produto({
            externalId: p.item_id, name: p.item_name, description: p.description,
            price: precoInfo.current_price, currency: texto(precoInfo.currency) || 'BRL',
            stock: estoqueVendedor.stock != null ? numero(estoqueVendedor.stock) : null,
            media: (Array.isArray(objeto(p.image).image_url_list)
              ? objeto(p.image).image_url_list : []).map(texto).filter(Boolean),
            status: texto(p.item_status) === 'NORMAL' ? 'active' : 'inactive',
            sku: texto(p.item_sku) || null,
          });
        }).filter((p) => p.external_id);
      },
    },
  };

  // ---- registro de idempotência (publicacoes_canal) ----
  async function buscarPublicacao(channelSiteId, chave) {
    await garantirColunas();
    const rows = await sql(
      'select id, channel_site_id, canal, chave, estado, external_id, url, erro, dados, atualizado_em ' +
      'from publicacoes_canal where channel_site_id = $1 and chave = $2',
      [channelSiteId, chave]);
    return rows[0] || null;
  }
  // Reivindica o envio: devolve { registro, jaPublicado } ou lança
  // 409 se outro envio do mesmo anúncio está em andamento (repetir
  // agora duplicaria no canal). Erro anterior retoma do id externo.
  async function reivindicarPublicacao(linha, canal, anuncio) {
    const chave = chaveIdempotencia(anuncio);
    const channelSiteId = Number(linha.id);
    let registro = await buscarPublicacao(channelSiteId, chave);
    if (!registro) {
      const inserido = await sql(
        'insert into publicacoes_canal (channel_site_id, canal, chave, estado, dados) ' +
        "values ($1, $2, $3, 'enviando', $4::jsonb) " +
        'on conflict (channel_site_id, chave) do nothing returning id',
        [channelSiteId, canal, chave, JSON.stringify({
          anuncio_id: anuncio.anuncio_id, produto_id: anuncio.produto_id,
          sku: anuncio.sku, titulo: anuncio.titulo })]);
      if (inserido.length) {
        return { registro: { id: Number(inserido[0].id), estado: 'enviando',
          external_id: null, url: null }, jaPublicado: false };
      }
      registro = await buscarPublicacao(channelSiteId, chave); // corrida
      if (!registro) throw erroCanais(409, 'Envio deste anúncio já está em andamento no canal ' +
        CANAIS[canal].nome + '; aguarde e tente de novo (não duplique).');
    }
    if (registro.estado === 'publicado' && registro.external_id) {
      return { registro, jaPublicado: true };
    }
    if (registro.estado === 'enviando') {
      const idadeMs = Date.now() - new Date(registro.atualizado_em || 0).getTime();
      if (idadeMs < 10 * 60 * 1000) {
        throw erroCanais(409, 'Envio deste anúncio já está em andamento no canal ' +
          CANAIS[canal].nome + ' (começou há menos de 10 minutos); aguarde e tente de novo — ' +
          'repetir agora poderia duplicar o anúncio.');
      }
      // Envio anterior morreu no meio (timeout/queda): retoma. Se já
      // havia id externo, atualiza o mesmo produto; sem id, os
      // canais com busca por SKU (Nuvemshop/Bling) reaproveitam.
    }
    const retomado = await sql(
      "update publicacoes_canal set estado = 'enviando', erro = null, atualizado_em = now() " +
      'where id = $1 and estado = $2 returning id',
      [Number(registro.id), registro.estado]);
    if (!retomado.length) {
      throw erroCanais(409, 'Envio deste anúncio já está em andamento no canal ' +
        CANAIS[canal].nome + '; aguarde e tente de novo (não duplique).');
    }
    return { registro, jaPublicado: false };
  }
  async function concluirPublicacao(registroId, externalId, url) {
    await sql(
      "update publicacoes_canal set estado = 'publicado', external_id = $1, url = $2, " +
      'erro = null, atualizado_em = now() where id = $3',
      [externalId, url || null, registroId]).catch(() => []);
  }
  async function falharPublicacao(registroId, externalId, url, erroMsg) {
    await sql(
      "update publicacoes_canal set estado = 'erro', " +
      'external_id = coalesce($1, external_id), url = coalesce($2, url), ' +
      'erro = $3, atualizado_em = now() where id = $4',
      [externalId || null, url || null, erroMsg, registroId]).catch(() => []);
  }

  // ---- POST /api/invoke/channel-sync ----
  async function channelSync(env, corpo) {
    const acao = texto(corpo.acao || corpo.action).trim();
    const canal = normalizarCanal(corpo.canal || corpo.channel_key || corpo.channel);
    if (!canal) {
      throw erroCanais(400, 'Canal inválido. Use mercadolivre, nuvemshop, bling, wix ou shopee.');
    }
    if (acao !== 'testar-conexao' && acao !== 'listar-produtos' && acao !== 'publicar-produto') {
      throw erroCanais(400, canal === 'shopee'
        ? 'Shopee é somente leitura neste módulo: use testar-conexao ou listar-produtos. Envio/publicação na Shopee não é feito aqui.'
        : 'Ação desconhecida: ' + (acao || '(vazia)') + '. Use testar-conexao, listar-produtos ou publicar-produto.');
    }
    const publicar = acao === 'publicar-produto';
    const anuncio = publicar ? normalizarAnuncio(corpo.anuncio || corpo.produto) : null;
    // Validação do anúncio é pura (sem rede/banco): Shopee bloqueia
    // aqui, antes de credencial e de qualquer chamada ao canal.
    const faltaAnuncio = publicar ? validarAnuncioPublicacao(canal, anuncio) : [];
    if (publicar && canal === 'shopee') {
      return { status: 400, corpo: { ok: false, publicado: false, canal,
        channel_site_id: numero(corpo.channel_site_id) || null,
        estado: 'erro', somente_leitura: true, falta: faltaAnuncio,
        erro: faltaAnuncio[0] } };
    }

    const idPedido = numero(corpo.channel_site_id || corpo.channel_id || corpo.id);
    const linha = idPedido ? await buscarPorId(idPedido) : await buscarPorCanal(canal);
    if (!linha) {
      const falta = ['Criar o canal ' + CANAIS[canal].nome + ' em channel_sites (channel_key=' + canal + ')']
        .concat(analisarCredencial(canal, '', '').falta, faltaAnuncio);
      return { status: 404, corpo: { ok: false, ...(publicar ? { publicado: false } : {}),
        canal, channel_site_id: idPedido || null,
        estado: 'sem_credencial', falta,
        erro: 'Canal ' + CANAIS[canal].nome + ' não encontrado em channel_sites. Falta: ' + falta.join(' ') } };
    }
    if (normalizarCanal(linha.channel_key) !== canal) {
      throw erroCanais(400, 'channel_site_id ' + linha.id + ' é do canal ' +
        texto(linha.channel_key) + ', não de ' + canal + '.');
    }

    if (!linha.api_key_encrypted) {
      const falta = analisarCredencial(canal, '', linha.site_id).falta.concat(faltaAnuncio);
      return { status: 400, corpo: { ok: false, ...(publicar ? { publicado: false } : {}),
        canal, channel_site_id: Number(linha.id),
        estado: 'sem_credencial', falta,
        erro: 'Sem credencial no canal ' + CANAIS[canal].nome + '. Falta: ' + falta.join(' ') } };
    }
    const claro = await descriptografarCredencial(env, linha.api_key_encrypted);
    if (claro == null) {
      const falta = ['Recadastrar a credencial deste canal: a guardada não abre mais (ADMIN_TOKEN ou DATABASE_URL do servidor mudou)']
        .concat(faltaAnuncio);
      return { status: 400, corpo: { ok: false, ...(publicar ? { publicado: false } : {}),
        canal, channel_site_id: Number(linha.id),
        estado: 'erro', falta, erro: falta.join(' ') } };
    }
    const analise = analisarCredencial(canal, claro, linha.site_id);
    if (analise.falta.length) {
      const falta = analise.falta.concat(faltaAnuncio);
      return { status: 400, corpo: { ok: false, ...(publicar ? { publicado: false } : {}),
        canal, channel_site_id: Number(linha.id),
        estado: 'sem_credencial', falta,
        erro: 'Credencial incompleta no canal ' + CANAIS[canal].nome + '. Falta: ' + falta.join(' ') } };
    }
    if (publicar && faltaAnuncio.length) {
      return { status: 422, corpo: { ok: false, publicado: false, canal,
        channel_site_id: Number(linha.id), estado: 'erro', falta: faltaAnuncio,
        erro: 'Anúncio inválido para o ' + CANAIS[canal].nome + ': ' + faltaAnuncio.join(' ') } };
    }

    const ctx = { env, linha, dados: analise.dados, segredos: analise.segredos };
    const limite = Math.min(Math.max(parseInt(corpo.limite, 10) || 50, 1), 100);
    try {
      if (acao === 'testar-conexao') {
        const detalhe = await ADAPTADORES[canal].testar(ctx);
        await gravarTeste(Number(linha.id), true, null);
        return { status: 200, corpo: { ok: true, canal, channel_site_id: Number(linha.id),
          estado: 'conectado', detalhe,
          mensagem: 'Conexão com ' + CANAIS[canal].nome + ' OK.' } };
      }
      if (acao === 'listar-produtos') {
        const produtos = await ADAPTADORES[canal].listar(ctx, limite);
        await gravarTeste(Number(linha.id), true, null);
        return { status: 200, corpo: { ok: true, canal, channel_site_id: Number(linha.id),
          estado: 'conectado', somente_leitura: CANAIS[canal].somenteLeitura,
          total: produtos.length, produtos } };
      }
      // publicar-produto: reivindica a chave antes de escrever no
      // canal; já publicado devolve o mesmo id/url sem nova chamada.
      const { registro, jaPublicado } = await reivindicarPublicacao(linha, canal, anuncio);
      if (jaPublicado) {
        return { status: 200, corpo: { ok: true, publicado: true, ja_publicado: true,
          canal, channel_site_id: Number(linha.id), estado: 'conectado',
          anuncio_id: texto(registro.external_id), id_externo: texto(registro.external_id),
          external_id: texto(registro.external_id),
          url: registro.url || null, url_externa: registro.url || null,
          avisos: ['Este anúncio já estava publicado no ' + CANAIS[canal].nome +
            ' (id ' + texto(registro.external_id) + '): nada foi criado de novo. ' +
            'Edições posteriores no anúncio não são aplicadas por reenvio.'],
          mensagem: 'Já publicado no ' + CANAIS[canal].nome + ' (id ' +
            texto(registro.external_id) + '); envio repetido não duplicou.' } };
      }
      try {
        const r = await PUBLICADORES[canal](ctx, anuncio, registro.external_id || null);
        await concluirPublicacao(Number(registro.id), r.externalId, r.url);
        await gravarTeste(Number(linha.id), true, null);
        return { status: 200, corpo: { ok: true, publicado: true, ja_publicado: false,
          canal, channel_site_id: Number(linha.id), estado: 'conectado',
          anuncio_id: r.externalId, id_externo: r.externalId, external_id: r.externalId,
          url: r.url || null, url_externa: r.url || null,
          avisos: r.avisos || [],
          mensagem: 'Publicado no ' + CANAIS[canal].nome + ' (id ' + r.externalId + ')' +
            (r.url ? ': ' + r.url : '') + '.' +
            ((r.avisos || []).length ? ' Avisos: ' + r.avisos.join(' ') : '') } };
      } catch (e) {
        const msg = redigir(e && e.message, ctx.segredos) || 'Erro publicando no canal';
        await falharPublicacao(Number(registro.id), e.externalId || null, e.url || null, msg);
        return { status: e.status || 502, corpo: { ok: false, publicado: false,
          canal, channel_site_id: Number(linha.id), estado: 'erro', falta: [],
          id_externo: e.externalId || registro.external_id || null,
          url_externa: e.url || registro.url || null,
          erro: msg } };
      }
    } catch (e) {
      const msg = redigir(e && e.message, ctx.segredos) || 'Erro falando com o canal';
      // 409 de idempotência não é erro de conexão do canal.
      if (!(publicar && e.status === 409)) await gravarTeste(Number(linha.id), false, msg);
      return { status: acao === 'testar-conexao' ? 200 : (e.status || 502),
        corpo: { ok: false, ...(publicar ? { publicado: false } : {}),
          canal, channel_site_id: Number(linha.id),
          estado: 'erro', falta: [], erro: msg } };
    }
  }

  // ---- roteador: Response ou null (rota de outro módulo) ----
  async function tratar(req, env) {
    const ambiente = env || opcoes.env || {};
    const url = new URL(req.url);
    const caminho = url.pathname.replace(/\/+$/, '') || '/';
    const ehEstado = caminho === '/api/canais/estado';
    const ehCredencial = caminho === '/api/canais/credencial';
    const ehSync = caminho === '/api/invoke/channel-sync';
    if (!ehEstado && !ehCredencial && !ehSync) return null;
    try {
      if (req.method === 'OPTIONS') return jsonCanais(204, {});
      // await: no core, exigirAdmin também aceita o passe de
      // desenvolvimento (conferência assíncrona). Sem await, a
      // recusa viraria promessa solta e a rota abriria sem Admin.
      await exigirAdmin(req, ambiente);
      if (ehEstado) {
        if (req.method !== 'GET') return jsonCanais(405, { ok: false, erro: 'Use GET em /api/canais/estado' });
        return jsonCanais(200, await estado(ambiente));
      }
      if (req.method !== 'POST') return jsonCanais(405, { ok: false, erro: 'Use POST nesta rota' });
      // clone: ações de channel-sync fora daqui (history, filters, pull/push antigos...)
      // são do core (funcoesInvoke) e precisam ler o corpo de novo.
      const corpo = await req.clone().json().catch(() => ({}));
      if (ehCredencial) return jsonCanais(200, await salvarCredencial(ambiente, objeto(corpo)));
      const acaoSync = texto(objeto(corpo).acao || objeto(corpo).action).trim();
      if (acaoSync !== 'testar-conexao' && acaoSync !== 'listar-produtos' && acaoSync !== 'publicar-produto') return null;
      const r = await channelSync(ambiente, objeto(corpo));
      return jsonCanais(r.status, r.corpo);
    } catch (e) {
      return jsonCanais(e.status || 500, { ok: false, erro: e.message || 'Erro interno' });
    }
  }

  return { tratar, estado, salvarCredencial, channelSync, CANAIS };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    criarCanais, CANAIS, normalizarCanal,
    _teste: { criptografarCredencial, descriptografarCredencial, analisarCredencial,
      normalizarAnuncio, validarAnuncioPublicacao, chaveIdempotencia, REGRAS_PUBLICACAO },
  };
}

// ---------------------------------------------------------------------
// INTEGRAÇÃO NO core.cjs (trecho — este arquivo não edita o core):
//
// 1) No topo do core.cjs, depois das constantes:
//      const criarCanaisModulo =
//        typeof criarCanais !== 'undefined' ? criarCanais
//        : require('./canais.cjs').criarCanais;
//    (no Worker o canais.cjs vem concatenado antes e `criarCanais`
//    já existe; no Node o require resolve.)
//
// 2) Dentro de tratar(req, env), logo depois do bloco /api/configurar
//    e ANTES do mInvoke (para channel-sync não cair no 501):
//      const canais = criarCanaisModulo({
//        sql: (query, params) => sql(env, query, params),
//        fetchImpl: fetch, ehAdmin, exigirAdmin,
//      });
//      const respostaCanais = await canais.tratar(req, env);
//      if (respostaCanais) return respostaCanais;
//
// 3) Em api/server.cjs, montarWorker(): concatenar canais.cjs ANTES do
//    core.cjs, tirando o bloco module.exports dele:
//      const canaisSrc = fs.readFileSync(path.join(__dirname, 'canais.cjs'), 'utf8')
//        .replace(/if \(typeof module !== 'undefined'[\s\S]*?\n\}\n/, '');
//      return cabecalho + canaisSrc + '\n' + nucleo + exportDefault;
//    Sem isso o Worker publicado não conhece criarCanais. (Concatenação
//    conferida em teste local: sem colisão de nomes com o core.)
// ---------------------------------------------------------------------
