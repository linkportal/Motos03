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
//                                      'listar-produtos', canal,
//                                      channel_site_id?, limite? }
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

  async function mlChamar(ctx, caminho) {
    const res = await chamar('https://api.mercadolibre.com' + caminho, {
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + ctx.dados.token },
    }, ctx.segredos);
    const { texto: corpo, dados: json } = await lerJson(res);
    if (!res.ok) {
      if (res.status === 401) throw erroCanais(502, 'O Mercado Livre recusou o Access Token (401). Gere um novo token no Mercado Livre Developers e cole por inteiro.');
      if (res.status === 404) throw erroCanais(502, 'O Mercado Livre não encontrou esse vendedor (404). Confira o Seller ID (site_id do canal).');
      throw erroCanais(502, 'Mercado Livre ' + res.status + ': ' + redigir(corpo, ctx.segredos));
    }
    return json;
  }

  async function nsChamar(ctx, caminho) {
    const res = await chamar('https://api.tiendanube.com/v1/' + ctx.dados.siteId + caminho, {
      headers: {
        'Content-Type': 'application/json',
        Authentication: 'bearer ' + ctx.dados.token,
        'User-Agent': 'Motos03 Integracao (contato@e-motos.net.br)',
      },
    }, ctx.segredos);
    const { texto: corpo, dados: json } = await lerJson(res);
    if (!res.ok) {
      if (res.status === 401) throw erroCanais(502, 'A Nuvemshop recusou o Access Token (401). Confira se o token foi copiado por inteiro e se ele pertence a essa loja.');
      if (res.status === 404) throw erroCanais(502, 'A Nuvemshop não encontrou essa loja (404). Confira o ID da loja (site_id do canal).');
      throw erroCanais(502, 'Nuvemshop ' + res.status + ': ' + redigir(corpo, ctx.segredos));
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
  async function blingChamar(ctx, caminho) {
    const executar = async (token) => {
      const res = await chamar('https://api.bling.com.br/Api/v3' + caminho, {
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', Accept: 'application/json' },
      }, ctx.segredos);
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
      throw erroCanais(502, r.res.status === 401
        ? 'O Bling recusou o acesso (401). Reconecte o canal Bling para gerar um novo acesso. Detalhe: ' + redigir(detalhe, ctx.segredos)
        : 'Bling ' + r.res.status + ': ' + redigir(detalhe, ctx.segredos));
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
      { wixStatus: res.status, wixCorpo: corpo });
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

  // ---- POST /api/invoke/channel-sync ----
  async function channelSync(env, corpo) {
    const acao = texto(corpo.acao || corpo.action).trim();
    const canal = normalizarCanal(corpo.canal || corpo.channel_key || corpo.channel);
    if (!canal) {
      throw erroCanais(400, 'Canal inválido. Use mercadolivre, nuvemshop, bling, wix ou shopee.');
    }
    if (acao !== 'testar-conexao' && acao !== 'listar-produtos') {
      throw erroCanais(400, canal === 'shopee'
        ? 'Shopee é somente leitura neste módulo: use testar-conexao ou listar-produtos. Envio/publicação na Shopee não é feito aqui.'
        : 'Ação desconhecida: ' + (acao || '(vazia)') + '. Use testar-conexao ou listar-produtos.');
    }

    const idPedido = numero(corpo.channel_site_id || corpo.channel_id || corpo.id);
    const linha = idPedido ? await buscarPorId(idPedido) : await buscarPorCanal(canal);
    if (!linha) {
      return { status: 404, corpo: { ok: false, canal, channel_site_id: idPedido || null,
        estado: 'sem_credencial',
        falta: ['Criar o canal ' + CANAIS[canal].nome + ' em channel_sites (channel_key=' + canal + ')']
          .concat(analisarCredencial(canal, '', '').falta),
        erro: 'Canal ' + CANAIS[canal].nome + ' não encontrado em channel_sites.' } };
    }
    if (normalizarCanal(linha.channel_key) !== canal) {
      throw erroCanais(400, 'channel_site_id ' + linha.id + ' é do canal ' +
        texto(linha.channel_key) + ', não de ' + canal + '.');
    }

    if (!linha.api_key_encrypted) {
      const falta = analisarCredencial(canal, '', linha.site_id).falta;
      return { status: 400, corpo: { ok: false, canal, channel_site_id: Number(linha.id),
        estado: 'sem_credencial', falta,
        erro: 'Sem credencial no canal ' + CANAIS[canal].nome + '. Falta: ' + falta.join(' ') } };
    }
    const claro = await descriptografarCredencial(env, linha.api_key_encrypted);
    if (claro == null) {
      const falta = ['Recadastrar a credencial deste canal: a guardada não abre mais (ADMIN_TOKEN ou DATABASE_URL do servidor mudou)'];
      return { status: 400, corpo: { ok: false, canal, channel_site_id: Number(linha.id),
        estado: 'erro', falta, erro: falta[0] } };
    }
    const analise = analisarCredencial(canal, claro, linha.site_id);
    if (analise.falta.length) {
      return { status: 400, corpo: { ok: false, canal, channel_site_id: Number(linha.id),
        estado: 'sem_credencial', falta: analise.falta,
        erro: 'Credencial incompleta no canal ' + CANAIS[canal].nome + '. Falta: ' + analise.falta.join(' ') } };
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
      const produtos = await ADAPTADORES[canal].listar(ctx, limite);
      await gravarTeste(Number(linha.id), true, null);
      return { status: 200, corpo: { ok: true, canal, channel_site_id: Number(linha.id),
        estado: 'conectado', somente_leitura: CANAIS[canal].somenteLeitura,
        total: produtos.length, produtos } };
    } catch (e) {
      const msg = redigir(e && e.message, ctx.segredos) || 'Erro falando com o canal';
      await gravarTeste(Number(linha.id), false, msg);
      return { status: acao === 'testar-conexao' ? 200 : (e.status || 502),
        corpo: { ok: false, canal, channel_site_id: Number(linha.id),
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
      // clone: ações de channel-sync fora daqui (history, filters, pull...)
      // são do core (funcoesInvoke) e precisam ler o corpo de novo.
      const corpo = await req.clone().json().catch(() => ({}));
      if (ehCredencial) return jsonCanais(200, await salvarCredencial(ambiente, objeto(corpo)));
      const acaoSync = texto(objeto(corpo).acao || objeto(corpo).action).trim();
      if (acaoSync !== 'testar-conexao' && acaoSync !== 'listar-produtos') return null;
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
    _teste: { criptografarCredencial, descriptografarCredencial, analisarCredencial },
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
