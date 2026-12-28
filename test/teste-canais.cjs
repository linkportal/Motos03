// Testes dos adaptadores de canal (api/canais.cjs) — sql e fetch
// mockados, nenhum canal real é chamado e nenhum segredo real é usado.
// Rodar: node test/teste-canais.cjs
'use strict';
const assert = require('assert');
const { criarCanais, CANAIS, _teste } = require('../api/canais.cjs');

const ENV = { ADMIN_TOKEN: 'token-admin-de-teste', DATABASE_URL: 'postgres://u:p@host-teste/db' };
const SEGREDOS = {
  mercadolivre: 'ml-token-secreto-1234',
  nuvemshop: 'ns-token-secreto-5678',
  wix: 'wix-chave-secreta-9012',
  shopeeKey: 'shopee-partner-key-secreta',
  shopeeToken: 'shopee-access-secreto',
  blingSecret: 'bling-client-secret-secreto',
  blingRefresh: 'bling-refresh-secreto',
  blingAccessNovo: 'bling-access-novo-secreto',
};

// ---- sql mockado: channel_sites em memória, só os formatos do módulo ----
function sqlMock(linhasIniciais) {
  const linhas = linhasIniciais.map((l) => Object.assign(
    { channel_type: 'sales', is_primary: true, store_code: 'moto', site_url: null,
      api_key_encrypted: null, api_key_last4: null, dados: {}, updated_at: null }, l));
  const chamadas = [];
  const publicacoes = [];
  let seqPublicacao = 1;
  const copia = (l) => JSON.parse(JSON.stringify(l));
  const sql = async (query, params) => {
    chamadas.push({ query, params });
    const q = query.replace(/\s+/g, ' ').trim();
    if (q.startsWith('alter table channel_sites')) return [];
    if (q.startsWith('create table if not exists publicacoes_canal')) return [];
    if (q.startsWith('create unique index if not exists publicacoes_canal')) return [];
    if (q.includes('from publicacoes_canal where channel_site_id')) {
      const r = publicacoes.find((x) => x.channel_site_id === params[0] && x.chave === params[1]);
      return r ? [copia(r)] : [];
    }
    if (q.startsWith('insert into publicacoes_canal')) {
      if (publicacoes.some((x) => x.channel_site_id === params[0] && x.chave === params[2])) return [];
      const r = { id: seqPublicacao++, channel_site_id: params[0], canal: params[1],
        chave: params[2], estado: 'enviando', external_id: null, url: null,
        erro: null, dados: JSON.parse(params[3]), atualizado_em: new Date().toISOString() };
      publicacoes.push(r);
      return [{ id: r.id }];
    }
    if (q.includes("update publicacoes_canal set estado = 'enviando'")) {
      const r = publicacoes.find((x) => x.id === params[0] && x.estado === params[1]);
      if (!r) return [];
      r.estado = 'enviando'; r.erro = null; r.atualizado_em = new Date().toISOString();
      return [{ id: r.id }];
    }
    if (q.includes("update publicacoes_canal set estado = 'publicado'")) {
      const r = publicacoes.find((x) => x.id === params[2]);
      if (r) { r.estado = 'publicado'; r.external_id = params[0]; r.url = params[1]; r.erro = null; }
      return [];
    }
    if (q.includes("update publicacoes_canal set estado = 'erro'")) {
      const r = publicacoes.find((x) => x.id === params[3]);
      if (r) { r.estado = 'erro'; r.external_id = params[0] || r.external_id;
        r.url = params[1] || r.url; r.erro = params[2]; }
      return [];
    }
    if (q.startsWith('update channel_sites set site_id = dados')) return [];
    if (q.startsWith('update channel_sites set site_url = dados')) return [];
    if (q.startsWith('select ') && q.includes('where id = $1')) {
      const l = linhas.find((x) => x.id === params[0]);
      return l ? [copia(l)] : [];
    }
    if (q.startsWith('select ') && q.includes('where channel_key = $1')) {
      const achadas = linhas.filter((x) => x.channel_key === params[0])
        .sort((a, b) => (b.is_primary - a.is_primary) || (a.id - b.id));
      return achadas.length ? [copia(achadas[0])] : [];
    }
    if (q.startsWith('select ') && q.includes('from channel_sites order by')) {
      return linhas.map(copia);
    }
    if (q.includes('set api_key_encrypted = $1, api_key_last4 = $2')) {
      const l = linhas.find((x) => x.id === params[3]);
      if (!l) return [];
      l.api_key_encrypted = params[0];
      l.api_key_last4 = params[1];
      if (params[2] != null) l.site_id = params[2];
      delete l.dados.canal_teste;
      return [{ id: l.id }];
    }
    if (q.includes('set api_key_encrypted = $1, updated_at')) {
      const l = linhas.find((x) => x.id === params[1]);
      if (l) l.api_key_encrypted = params[0];
      return [];
    }
    if (q.includes('set site_id = $1')) {
      const l = linhas.find((x) => x.id === params[1]);
      if (l) l.site_id = params[0];
      return [];
    }
    if (q.includes("dados = coalesce(dados, '{}'::jsonb) || $1::jsonb")) {
      const l = linhas.find((x) => x.id === params[1]);
      if (l) Object.assign(l.dados, JSON.parse(params[0]));
      return [];
    }
    throw new Error('sql mock não conhece a consulta: ' + q);
  };
  return { sql, linhas, chamadas, publicacoes };
}

// ---- fetch mockado dos 5 canais (modo ok | erro) ----
function fetchMock(modo) {
  const chamadas = [];
  const resp = (status, corpo) => new Response(JSON.stringify(corpo), { status });
  const fetchImpl = async (url, init) => {
    const u = String(url);
    const metodo = (init && init.method) || 'GET';
    chamadas.push({ url: u, metodo, headers: (init && init.headers) || {}, body: init && init.body });
    const modoAtual = modo && typeof modo === 'object' ? modo.atual : modo;
    const erro = modoAtual === 'erro';

    // ---- publicação (publicar-produto) ----
    if (u === 'https://api.mercadolibre.com/items' && metodo === 'POST') {
      const corpo = JSON.parse(init.body);
      assert.strictEqual(corpo.category_id, 'MLB1234');
      assert.strictEqual(corpo.currency_id, 'BRL');
      assert.ok(corpo.pictures[0].source.startsWith('https://'));
      assert.ok(corpo.attributes.some((a) => a.id === 'SELLER_SKU'));
      if (modoAtual === 'erro-publicar') return resp(400, { message: 'Validation error',
        cause: [{ code: 'item.attribute.missing', message: 'Falta atributo BRAND' }] });
      return resp(201, { id: 'MLB999', status: 'active',
        permalink: 'https://produto.mercadolivre.com.br/MLB-999-capacete' });
    }
    if (u === 'https://api.mercadolibre.com/items/MLB999/description') {
      assert.ok(JSON.parse(init.body).plain_text.length > 0);
      return resp(200, { plain_text: 'ok' });
    }
    if (u.startsWith('https://api.tiendanube.com/v1/456/products/sku/')) {
      return resp(404, { description: 'Product not found' });
    }
    if (u.startsWith('https://api.tiendanube.com/v1/456/categories')) {
      if (metodo === 'POST') return resp(201, { id: 77, name: { pt: 'Capacetes' } });
      return resp(200, []);
    }
    if (u === 'https://api.tiendanube.com/v1/456/products' && metodo === 'POST') {
      const corpo = JSON.parse(init.body);
      assert.strictEqual(corpo.published, true);
      assert.deepStrictEqual(corpo.categories, [77]);
      return resp(201, { id: 700, canonical_url: 'https://loja-ns.example/produtos/capacete/',
        variants: [{ id: 701 }] });
    }
    if (u === 'https://api.tiendanube.com/v1/456/products/700' && metodo === 'PUT') {
      return resp(200, { id: 700, canonical_url: 'https://loja-ns.example/produtos/capacete/',
        variants: [{ id: 701 }] });
    }
    if (u === 'https://api.tiendanube.com/v1/456/products/700/variants/701' && metodo === 'PUT') {
      const corpo = JSON.parse(init.body);
      assert.strictEqual(corpo.stock, 3);
      assert.ok(Number(corpo.price) > 0 && corpo.sku);
      if (modoAtual === 'ns-variante-erro') return resp(422, { description: 'variant invalid' });
      return resp(200, { id: 701 });
    }
    if (u.startsWith('https://api.bling.com.br/Api/v3/produtos?') && u.includes('codigo=')) {
      return resp(200, { data: [] });
    }
    if (u.startsWith('https://api.bling.com.br/Api/v3/categorias/produtos')) {
      return resp(200, { data: [{ id: 5, descricao: 'Capacetes' }] });
    }
    if (u === 'https://api.bling.com.br/Api/v3/produtos' && metodo === 'POST') {
      const corpo = JSON.parse(init.body);
      assert.strictEqual(corpo.codigo, 'CAP-1');
      assert.strictEqual(corpo.situacao, 'A');
      assert.deepStrictEqual(corpo.categoria, { id: 5 });
      return resp(201, { data: { id: 900 } });
    }
    if (u === 'https://api.bling.com.br/Api/v3/depositos') {
      return resp(200, { data: [{ id: 1, padrao: true }] });
    }
    if (u === 'https://api.bling.com.br/Api/v3/estoques' && metodo === 'POST') {
      const corpo = JSON.parse(init.body);
      assert.strictEqual(corpo.quantidade, 3);
      assert.strictEqual(corpo.produto.id, 900);
      return resp(201, { data: {} });
    }
    if (u === 'https://www.wixapis.com/stores/v3/products-with-inventory' && metodo === 'POST') {
      const corpo = JSON.parse(init.body);
      const variante = corpo.product.variantsInfo.variants[0];
      assert.strictEqual(variante.inventoryItem.quantity, 3);
      assert.strictEqual(typeof variante.price.actualPrice.amount, 'string');
      assert.ok(corpo.product.media.itemsInfo.items[0].url.startsWith('https://'));
      return resp(200, { product: { id: 'wix-1', slug: 'capacete',
          url: { base: 'https://loja-wix.example', path: '/product-page/capacete' } },
        inventoryResults: { error: null, results: [] } });
    }
    if (u.startsWith('https://api.mercadolibre.com/users/123/items/search')) {
      return erro ? resp(401, { message: 'invalid token' }) : resp(200, { results: ['MLB1'] });
    }
    if (u.startsWith('https://api.mercadolibre.com/items?ids=')) {
      return resp(200, [{ body: { id: 'MLB1', title: 'Capacete', price: 199.9, currency_id: 'BRL',
        available_quantity: 3, status: 'active', seller_custom_field: 'CAP-1',
        pictures: [{ secure_url: 'https://img/cap.jpg' }] } }]);
    }
    if (u.startsWith('https://api.mercadolibre.com/users/')) {
      return erro ? resp(401, { message: 'invalid token' }) : resp(200, { id: 123, nickname: 'LOJA_TESTE' });
    }
    if (u.startsWith('https://api.tiendanube.com/v1/456/store')) {
      return erro ? resp(401, { description: 'invalid' }) : resp(200, { id: 456, name: { pt: 'Loja NS' } });
    }
    if (u.startsWith('https://api.tiendanube.com/v1/456/products')) {
      return erro ? resp(401, {}) : resp(200, [{ id: 7, name: { pt: 'Luva' }, description: { pt: 'Luva couro' },
        price: '89.90', promotional_price: '79.90', published: true,
        images: [{ src: 'https://img/luva.jpg' }], variants: [{ sku: 'LUV-1', stock: 5 }] }]);
    }
    if (u === 'https://www.bling.com.br/Api/v3/oauth/token') {
      assert.ok(String(init.headers.Authorization).startsWith('Basic '), 'Bling token usa Basic');
      if (erro) return resp(401, { error: { message: 'invalid_grant' } });
      return resp(200, { access_token: SEGREDOS.blingAccessNovo, refresh_token: 'bling-refresh-novo', expires_in: 3600 });
    }
    if (u.startsWith('https://api.bling.com.br/Api/v3/produtos')) {
      assert.strictEqual(init.headers.Authorization, 'Bearer ' + SEGREDOS.blingAccessNovo,
        'Bling usa o access_token renovado');
      return erro ? resp(401, { error: { message: 'unauthorized' } })
        : resp(200, { data: [{ id: 9, nome: 'Baú', preco: 349, situacao: 'A', codigo: 'BAU-1', estoque: 2 }] });
    }
    if (u === 'https://www.wixapis.com/stores/v3/provision/version') {
      return erro ? resp(401, { message: 'unauthorized' }) : resp(200, { version: 'CATALOG_V3' });
    }
    if (u === 'https://www.wixapis.com/stores/v3/products/query') {
      assert.strictEqual(metodo, 'POST');
      return erro ? resp(401, { message: 'unauthorized' })
        : resp(200, { products: [{ id: 'w1', name: 'Jaqueta', visible: true,
            variantsInfo: { variants: [{ price: { actualPrice: 299, currency: 'BRL' },
              inventory: { quantity: 4 }, sku: 'JAQ-1' }] },
            media: { items: [{ image: { url: 'https://img/jaq.jpg' } }] } }] });
    }
    if (u.startsWith('https://partner.shopeemobile.com/api/v2/shop/get_shop_info')) {
      assert.strictEqual(metodo, 'GET', 'Shopee só GET');
      assert.ok(u.includes('sign='), 'Shopee assina a chamada');
      return erro ? resp(200, { error: 'error_auth', message: 'invalid access_token' })
        : resp(200, { response: { shop_id: 789, shop_name: 'Loja Shopee', region: 'BR' } });
    }
    if (u.startsWith('https://partner.shopeemobile.com/api/v2/product/get_item_list')) {
      assert.strictEqual(metodo, 'GET', 'Shopee só GET');
      return resp(200, { response: { item: [{ item_id: 55 }], has_next_page: false } });
    }
    if (u.startsWith('https://partner.shopeemobile.com/api/v2/product/get_item_base_info')) {
      assert.strictEqual(metodo, 'GET', 'Shopee só GET');
      return resp(200, { response: { item_list: [{ item_id: 55, item_name: 'Retrovisor',
        description: 'Par', item_status: 'NORMAL', item_sku: 'RET-1',
        price_info: [{ current_price: 59.9, currency: 'BRL' }],
        stock_info_v2: { seller_stock: [{ stock: 8 }] },
        image: { image_url_list: ['https://img/ret.jpg'] } }] } });
    }
    throw new Error('fetch mock não conhece a URL (host/caminho): ' + u.split('?')[0]);
  };
  return { fetchImpl, chamadas };
}

function montar(linhas, modo) {
  const banco = sqlMock(linhas);
  const rede = fetchMock(modo || 'ok');
  const canais = criarCanais({
    sql: banco.sql,
    fetchImpl: rede.fetchImpl,
    ehAdmin: (req, env) => req.headers.get('x-admin-token') === env.ADMIN_TOKEN,
    exigirAdmin: (req, env) => {
      if (req.headers.get('x-admin-token') !== env.ADMIN_TOKEN) {
        throw Object.assign(new Error('Token Admin ausente ou inválido'), { status: 401 });
      }
    },
  });
  return { canais, banco, rede };
}
const req = (metodo, caminho, corpo, comToken) => new Request('http://localhost' + caminho, {
  method: metodo,
  headers: { 'Content-Type': 'application/json', ...(comToken === false ? {} : { 'X-Admin-Token': ENV.ADMIN_TOKEN }) },
  body: corpo ? JSON.stringify(corpo) : undefined,
});
const linhasBase = () => ([
  { id: 1, channel_key: 'mercadolivre', name: 'ML principal', site_id: '123' },
  { id: 2, channel_key: 'nuvemshop', name: 'NS principal', site_id: '456' },
  { id: 3, channel_key: 'bling', name: 'Bling', site_id: 'bling-client-id' },
  { id: 4, channel_key: 'wix', name: 'Wix invistatop', site_id: 'site-wix-1' },
  { id: 5, channel_key: 'shopee', name: 'Shopee', site_id: '789' },
]);
const credenciais = () => ({
  1: SEGREDOS.mercadolivre,
  2: SEGREDOS.nuvemshop,
  3: { client_id: 'bling-client-id', client_secret: SEGREDOS.blingSecret,
       access_token: 'bling-access-vencido', refresh_token: SEGREDOS.blingRefresh, expires_at: 1 },
  4: SEGREDOS.wix,
  5: { partner_id: '1001', partner_key: SEGREDOS.shopeeKey, shop_id: '789', access_token: SEGREDOS.shopeeToken },
});
async function salvarTodas(canais) {
  for (const [id, credencial] of Object.entries(credenciais())) {
    const r = await canais.tratar(req('POST', '/api/canais/credencial',
      { channel_site_id: Number(id), credencial }), ENV);
    const d = await r.json();
    assert.strictEqual(r.status, 200, JSON.stringify(d));
    assert.strictEqual(d.estado, 'pronto_para_testar', JSON.stringify(d));
    assert.deepStrictEqual(d.falta, []);
  }
}
const semSegredos = (textoJson, onde) => {
  for (const s of Object.values(SEGREDOS)) {
    assert.ok(!textoJson.includes(s), 'segredo vazou em ' + onde);
  }
};

async function main() {
  assert.deepStrictEqual(Object.keys(CANAIS),
    ['mercadolivre', 'nuvemshop', 'bling', 'wix', 'shopee']);

  // ---- sem credencial: estado, falta exata, nenhum fetch, rota alheia ----
  {
    const { canais, rede } = montar(linhasBase());
    let r = await canais.tratar(req('GET', '/api/canais/estado'), ENV);
    assert.strictEqual(r.status, 200);
    let d = await r.json();
    assert.strictEqual(d.canais.length, 5);
    for (const c of d.canais) {
      assert.strictEqual(c.tem_credencial, false, c.canal);
      assert.strictEqual(c.estado, 'sem_credencial', c.canal);
      assert.ok(c.falta.length >= 1, c.canal + ' diz o que falta');
      assert.ok(!('api_key_encrypted' in c) && !('api_key_last4' in c), 'sem credencial na saída');
    }
    const ml = d.canais.find((c) => c.canal === 'mercadolivre');
    assert.ok(ml.falta[0].includes('Access Token do Mercado Livre'));
    const shopee = d.canais.find((c) => c.canal === 'shopee');
    assert.strictEqual(shopee.somente_leitura, true);
    assert.ok(shopee.falta[0].includes('partner_id'));
    const bling = d.canais.find((c) => c.canal === 'bling');
    assert.ok(bling.link_autorizacao.includes('bling.com.br/Api/v3/oauth/authorize'));

    r = await canais.tratar(req('POST', '/api/invoke/channel-sync',
      { acao: 'testar-conexao', canal: 'wix' }), ENV);
    assert.strictEqual(r.status, 400);
    d = await r.json();
    assert.strictEqual(d.estado, 'sem_credencial');
    assert.ok(d.falta.some((f) => f.includes('Chave de API do Wix')));
    assert.strictEqual(rede.chamadas.length, 0, 'sem credencial não chama o canal');

    // Admin exigido nas três rotas; rota de outro módulo devolve null.
    for (const [m, p, corpo] of [['GET', '/api/canais/estado', null],
      ['POST', '/api/canais/credencial', { channel_site_id: 1, credencial: 'x' }],
      ['POST', '/api/invoke/channel-sync', { acao: 'testar-conexao', canal: 'wix' }]]) {
      const sem = await canais.tratar(req(m, p, corpo, false), ENV);
      assert.strictEqual(sem.status, 401, p + ' sem Admin');
    }
    assert.strictEqual(await canais.tratar(req('GET', '/api/versao'), ENV), null);
    console.log('OK sem credencial: estado/falta por canal, sem fetch, Admin exigido.');
  }

  // ---- canal conhecido sem registro aparece no estado ----
  {
    const { canais } = montar([{ id: 1, channel_key: 'mercadolivre', name: 'ML', site_id: '123' }]);
    const d = await (await canais.tratar(req('GET', '/api/canais/estado'), ENV)).json();
    assert.strictEqual(d.canais.length, 5);
    const shopee = d.canais.find((c) => c.canal === 'shopee');
    assert.strictEqual(shopee.channel_site_id, null);
    assert.ok(shopee.falta[0].includes('Criar o canal Shopee'));
    console.log('OK estado: canal sem registro aparece com o que falta.');
  }

  // ---- credencial grava cifrada e não vaza; site_id sozinho ----
  {
    const { canais, banco } = montar(linhasBase());
    await salvarTodas(canais);
    for (const linha of banco.linhas) {
      assert.ok(linha.api_key_encrypted.startsWith('enc:v1:'), linha.channel_key + ' cifrada');
      semSegredos(linha.api_key_encrypted, 'banco ' + linha.channel_key);
    }
    const claro = await _teste.descriptografarCredencial(ENV, banco.linhas[0].api_key_encrypted);
    assert.strictEqual(claro, SEGREDOS.mercadolivre, 'ida e volta da criptografia');
    const outroEnv = { ADMIN_TOKEN: 'outro', DATABASE_URL: ENV.DATABASE_URL };
    assert.strictEqual(
      await _teste.descriptografarCredencial(outroEnv, banco.linhas[0].api_key_encrypted), null,
      'material diferente não abre');

    const r = await canais.tratar(req('GET', '/api/canais/estado'), ENV);
    const textoEstado = await r.text();
    semSegredos(textoEstado, 'GET /api/canais/estado');
    const d = JSON.parse(textoEstado);
    assert.ok(d.canais.every((c) => c.tem_credencial && c.estado === 'pronto_para_testar'));

    // Só site_id, sem tocar na credencial.
    const antes = banco.linhas[0].api_key_encrypted;
    const r2 = await canais.tratar(req('POST', '/api/canais/credencial',
      { channel_site_id: 1, site_id: '123' }), ENV);
    assert.strictEqual(r2.status, 200);
    assert.strictEqual(banco.linhas[0].api_key_encrypted, antes);
    console.log('OK credencial: cifrada AES-256-GCM, sem vazar, pronto_para_testar.');
  }

  // ---- teste de conexão OK por canal (+ refresh do Bling) ----
  {
    const { canais, banco, rede } = montar(linhasBase());
    await salvarTodas(canais);
    for (const canal of Object.keys(CANAIS)) {
      const r = await canais.tratar(req('POST', '/api/invoke/channel-sync',
        { acao: 'testar-conexao', canal }), ENV);
      const textoResposta = await r.text();
      semSegredos(textoResposta, 'testar ' + canal);
      const d = JSON.parse(textoResposta);
      assert.strictEqual(r.status, 200, canal + ' ' + textoResposta);
      assert.strictEqual(d.ok, true, canal);
      assert.strictEqual(d.estado, 'conectado', canal);
    }
    const refresh = rede.chamadas.find((c) => c.url.includes('bling.com.br/Api/v3/oauth/token'));
    assert.ok(refresh && String(refresh.body).includes('grant_type=refresh_token'),
      'Bling renova com refresh_token');
    const blingClaro = await _teste.descriptografarCredencial(ENV, banco.linhas[2].api_key_encrypted);
    assert.ok(blingClaro.includes(SEGREDOS.blingAccessNovo), 'token renovado persistido cifrado');
    semSegredos(banco.linhas[2].api_key_encrypted, 'banco bling após refresh');

    const d = await (await canais.tratar(req('GET', '/api/canais/estado'), ENV)).json();
    assert.ok(d.canais.every((c) => c.estado === 'conectado' && c.ultimo_teste.ok),
      'estado conectado persistido');
    console.log('OK testar-conexao: 5 canais conectados, refresh do Bling persistido.');
  }

  // ---- teste de conexão com erro por canal vira estado erro ----
  {
    const { canais } = montar(linhasBase(), 'erro');
    await salvarTodas(canais);
    for (const canal of Object.keys(CANAIS)) {
      const r = await canais.tratar(req('POST', '/api/invoke/channel-sync',
        { acao: 'testar-conexao', canal }), ENV);
      const textoResposta = await r.text();
      semSegredos(textoResposta, 'erro ' + canal);
      const d = JSON.parse(textoResposta);
      assert.strictEqual(d.ok, false, canal);
      assert.strictEqual(d.estado, 'erro', canal);
      assert.ok(d.erro && d.erro.length > 5, canal + ' explica o erro');
    }
    const d = await (await canais.tratar(req('GET', '/api/canais/estado'), ENV)).json();
    assert.ok(d.canais.every((c) => c.estado === 'erro' && c.ultimo_teste.erro),
      'estado erro persistido');
    console.log('OK testar-conexao com erro: 5 canais em estado erro, sem vazar segredo.');
  }

  // ---- listar-produtos por canal; Shopee sem escrita ----
  {
    const { canais, rede } = montar(linhasBase());
    await salvarTodas(canais);
    const esperado = { mercadolivre: 'Capacete', nuvemshop: 'Luva', bling: 'Baú', wix: 'Jaqueta', shopee: 'Retrovisor' };
    for (const canal of Object.keys(CANAIS)) {
      const r = await canais.tratar(req('POST', '/api/invoke/channel-sync',
        { acao: 'listar-produtos', canal, limite: 10 }), ENV);
      const textoResposta = await r.text();
      semSegredos(textoResposta, 'listar ' + canal);
      const d = JSON.parse(textoResposta);
      assert.strictEqual(d.ok, true, canal + ' ' + textoResposta);
      assert.strictEqual(d.total, 1, canal);
      assert.strictEqual(d.produtos[0].nome, esperado[canal], canal);
      assert.ok(d.produtos[0].external_id && d.produtos[0].preco > 0, canal);
    }
    const chamadasShopee = rede.chamadas.filter((c) => c.url.includes('shopeemobile'));
    assert.ok(chamadasShopee.length >= 2 && chamadasShopee.every((c) => c.metodo === 'GET'),
      'Shopee só fez GET');

    const antes = rede.chamadas.length;
    // Ações fora de testar-conexao/listar-produtos são do core
    // (funcoesInvoke responde 501 claro); canais devolve null e
    // nenhuma escrita na Shopee é tentada.
    const r = await canais.tratar(req('POST', '/api/invoke/channel-sync',
      { acao: 'enviar-produtos', canal: 'shopee' }), ENV);
    assert.strictEqual(r, null);
    assert.strictEqual(rede.chamadas.length, antes, 'escrita na Shopee nem tenta');
    console.log('OK listar-produtos: 5 canais normalizados; Shopee somente leitura.');
  }

  // ---- Bling: código OAuth trocado no salvar; incompleto diz a falta ----
  {
    const { canais, banco } = montar(linhasBase());
    let r = await canais.tratar(req('POST', '/api/canais/credencial', {
      channel_site_id: 3,
      credencial: { client_id: 'bling-client-id', client_secret: SEGREDOS.blingSecret, codigo: 'codigo-teste' },
    }), ENV);
    let d = await r.json();
    assert.strictEqual(r.status, 200, JSON.stringify(d));
    assert.strictEqual(d.estado, 'pronto_para_testar');
    semSegredos(banco.linhas[2].api_key_encrypted, 'banco bling código');
    const claro = await _teste.descriptografarCredencial(ENV, banco.linhas[2].api_key_encrypted);
    assert.ok(claro.includes(SEGREDOS.blingAccessNovo), 'código virou token guardado');

    const outro = montar(linhasBase());
    r = await outro.canais.tratar(req('POST', '/api/canais/credencial',
      { channel_site_id: 3, credencial: SEGREDOS.blingSecret }), ENV);
    d = await r.json();
    assert.strictEqual(d.estado, 'sem_credencial', 'só client_secret não basta');
    assert.ok(d.falta.some((f) => f.includes('Autorização OAuth do Bling')));
    assert.ok(d.link_autorizacao.includes('client_id=bling-client-id'));
    console.log('OK Bling: código OAuth troca e guarda; sem autorização diz a falta.');
  }

  // ---- publicar-produto: sem credencial / Shopee / validação ----
  const anuncioBase = (extra) => Object.assign({
    anuncio_id: 10, produto_id: 20, sku: 'CAP-1',
    titulo: 'Capacete fechado preto tamanho 58',
    descricao: 'Capacete fechado com viseira cristal.',
    preco: 199.9, estoque: 3, categoria: 'Capacetes',
    categoria_canal: 'MLB1234', imagens: ['https://img.example/cap.jpg'],
    link_origem: 'https://e-motos.net.br/produto/cap-1',
  }, extra || {});
  // categoria_canal é por canal, como a Dinka02 monta (ML=MLBxxxx,
  // Nuvemshop/Bling=nome ou id da categoria, Wix=coleção ou vazio).
  const anuncioPara = (canal, extra) => anuncioBase(Object.assign({
    categoria_canal: canal === 'mercadolivre' ? 'MLB1234'
      : canal === 'wix' ? '' : 'Capacetes',
  }, extra || {}));
  const publicar = async (canais, canal, anuncio, channelSiteId) => {
    const r = await canais.tratar(req('POST', '/api/invoke/channel-sync',
      { acao: 'publicar-produto', canal, channel_site_id: channelSiteId || null, anuncio }), ENV);
    const textoResposta = await r.text();
    semSegredos(textoResposta, 'publicar ' + canal);
    return { status: r.status, d: JSON.parse(textoResposta) };
  };
  {
    const { canais, rede } = montar(linhasBase());
    for (const canal of ['mercadolivre', 'nuvemshop', 'bling', 'wix']) {
      const { status, d } = await publicar(canais, canal, anuncioBase());
      assert.strictEqual(status, 400, canal);
      assert.strictEqual(d.ok, false, canal);
      assert.strictEqual(d.publicado, false, canal);
      assert.strictEqual(d.estado, 'sem_credencial', canal);
      assert.ok(d.falta.length >= 1 && d.erro.includes('Falta'), canal + ' diz o que falta');
      assert.ok(!d.anuncio_id && !d.id_externo, canal + ' não finge id');
    }
    const shopee = await publicar(canais, 'shopee', anuncioBase());
    assert.strictEqual(shopee.status, 400);
    assert.strictEqual(shopee.d.somente_leitura, true);
    assert.ok(shopee.d.erro.includes('somente leitura'));
    assert.strictEqual(rede.chamadas.length, 0, 'sem credencial/Shopee não chama canal nenhum');
    console.log('OK publicar sem credencial: falta nomeada por canal, Shopee bloqueada, sem fetch.');
  }
  {
    const { canais, rede } = montar(linhasBase());
    await salvarTodas(canais);
    const casos = [
      ['mercadolivre', anuncioBase({ categoria_canal: 'Capacetes' }), 'category_id'],
      ['mercadolivre', anuncioBase({ titulo: 'x'.repeat(61) }), 'máximo 60'],
      ['nuvemshop', anuncioBase({ preco: 0 }), 'preco'],
      ['nuvemshop', anuncioBase({ imagens: [] }), 'imagens'],
      ['bling', anuncioBase({ sku: '' }), 'sku'],
      ['wix', anuncioBase({ estoque: 0 }), 'estoque'],
      ['wix', anuncioBase({ imagens: ['http://img.example/x.jpg'] }), 'https'],
      ['mercadolivre', anuncioBase({ anuncio_id: null, produto_id: null }), 'idempotência'],
    ];
    for (const [canal, anuncio, trecho] of casos) {
      const antes = rede.chamadas.length;
      const { status, d } = await publicar(canais, canal, anuncio);
      assert.strictEqual(status, 422, canal + ' ' + trecho + ' ' + JSON.stringify(d));
      assert.strictEqual(d.publicado, false);
      assert.ok(d.falta.some((f) => f.includes(trecho)), canal + ' falta nomeia ' + trecho);
      assert.strictEqual(rede.chamadas.length, antes, canal + ' inválido não escreve no canal');
    }
    // Shopee com credencial continua bloqueada, sem fetch.
    const antes = rede.chamadas.length;
    const shopee = await publicar(canais, 'shopee', anuncioBase());
    assert.strictEqual(shopee.status, 400);
    assert.strictEqual(rede.chamadas.length, antes, 'Shopee nunca escreve');
    console.log('OK publicar validação: anúncio inválido barrado por canal, Shopee bloqueada com credencial.');
  }

  // ---- publicar-produto: sucesso nos 4 canais + idempotência ----
  {
    const { canais, banco, rede } = montar(linhasBase());
    await salvarTodas(canais);
    const esperado = {
      mercadolivre: { id: 'MLB999', url: 'https://produto.mercadolivre.com.br/MLB-999-capacete' },
      nuvemshop: { id: '700', url: 'https://loja-ns.example/produtos/capacete/' },
      bling: { id: '900', url: null },
      wix: { id: 'wix-1', url: 'https://loja-wix.example/product-page/capacete' },
    };
    for (const canal of Object.keys(esperado)) {
      const { status, d } = await publicar(canais, canal, anuncioPara(canal));
      assert.strictEqual(status, 200, canal + ' ' + JSON.stringify(d));
      assert.strictEqual(d.ok, true, canal);
      assert.strictEqual(d.publicado, true, canal);
      assert.strictEqual(d.ja_publicado, false, canal);
      assert.strictEqual(d.anuncio_id, esperado[canal].id, canal);
      assert.strictEqual(d.id_externo, esperado[canal].id, canal);
      assert.strictEqual(d.url, esperado[canal].url, canal);
      const registro = banco.publicacoes.find((x) => x.canal === canal);
      assert.ok(registro && registro.estado === 'publicado' &&
        registro.external_id === esperado[canal].id, canal + ' registro publicado');
      // Repetir o mesmo envio: mesmo id, nenhuma chamada nova.
      const antes = rede.chamadas.length;
      const repetido = await publicar(canais, canal, anuncioPara(canal));
      assert.strictEqual(repetido.status, 200, canal);
      assert.strictEqual(repetido.d.ja_publicado, true, canal);
      assert.strictEqual(repetido.d.anuncio_id, esperado[canal].id, canal);
      assert.strictEqual(rede.chamadas.length, antes, canal + ' repetido não chama o canal');
    }
    console.log('OK publicar: ML/Nuvemshop/Bling/Wix com id/url reais; repetição idempotente sem duplicar.');
  }

  // ---- publicar-produto: erro do canal nomeado + retomada ----
  {
    const modo = { atual: 'erro-publicar' };
    const { canais, banco } = montar(linhasBase(), modo);
    await salvarTodas(canais);
    const falhou = await publicar(canais, 'mercadolivre', anuncioBase());
    assert.strictEqual(falhou.status, 502);
    assert.strictEqual(falhou.d.ok, false);
    assert.strictEqual(falhou.d.publicado, false);
    assert.ok(falhou.d.erro.includes('Mercado Livre recusou (400)'), falhou.d.erro);
    assert.ok(falhou.d.erro.includes('Falta atributo BRAND'), 'causa do canal nomeada');
    let registro = banco.publicacoes.find((x) => x.canal === 'mercadolivre');
    assert.strictEqual(registro.estado, 'erro');
    assert.strictEqual(registro.external_id, null);
    modo.atual = 'ok';
    const retomou = await publicar(canais, 'mercadolivre', anuncioBase());
    assert.strictEqual(retomou.status, 200, JSON.stringify(retomou.d));
    assert.strictEqual(retomou.d.anuncio_id, 'MLB999');
    registro = banco.publicacoes.find((x) => x.canal === 'mercadolivre');
    assert.strictEqual(registro.estado, 'publicado');
    assert.strictEqual(banco.publicacoes.filter((x) => x.canal === 'mercadolivre').length, 1,
      'um registro só por anúncio/canal');
    console.log('OK publicar erro ML: causa nomeada, sem fingir sucesso; retomada publica no mesmo registro.');
  }
  {
    // Nuvemshop: produto criado, variante falha -> id guardado;
    // nova tentativa ATUALIZA o mesmo produto (não cria outro).
    const modo = { atual: 'ns-variante-erro' };
    const { canais, banco, rede } = montar(linhasBase(), modo);
    await salvarTodas(canais);
    const falhou = await publicar(canais, 'nuvemshop', anuncioPara('nuvemshop'));
    assert.strictEqual(falhou.status, 502, JSON.stringify(falhou.d));
    assert.strictEqual(falhou.d.publicado, false);
    assert.strictEqual(falhou.d.id_externo, '700', 'id criado guardado para retomar');
    assert.ok(falhou.d.erro.includes('variante'), falhou.d.erro);
    modo.atual = 'ok';
    const retomou = await publicar(canais, 'nuvemshop', anuncioPara('nuvemshop'));
    assert.strictEqual(retomou.status, 200, JSON.stringify(retomou.d));
    assert.strictEqual(retomou.d.anuncio_id, '700');
    const criacoes = rede.chamadas.filter((c) =>
      c.url === 'https://api.tiendanube.com/v1/456/products' && c.metodo === 'POST');
    assert.strictEqual(criacoes.length, 1, 'retomada não duplicou o produto na Nuvemshop');
    const registro = banco.publicacoes.find((x) => x.canal === 'nuvemshop');
    assert.strictEqual(registro.estado, 'publicado');
    console.log('OK publicar retomada Nuvemshop: erro pós-criação guarda id e atualiza o mesmo produto.');
  }
  {
    // Envio concorrente do mesmo anúncio: 409, sem chamar o canal.
    const { canais, banco, rede } = montar(linhasBase());
    await salvarTodas(canais);
    banco.publicacoes.push({ id: 99, channel_site_id: 1, canal: 'mercadolivre',
      chave: 'anuncio:555', estado: 'enviando', external_id: null, url: null,
      erro: null, dados: {}, atualizado_em: new Date().toISOString() });
    const antes = rede.chamadas.length;
    const { status, d } = await publicar(canais, 'mercadolivre', anuncioBase({ anuncio_id: 555 }));
    assert.strictEqual(status, 409, JSON.stringify(d));
    assert.strictEqual(d.publicado, false);
    assert.ok(d.erro.includes('em andamento'));
    assert.strictEqual(rede.chamadas.length, antes, 'concorrente não chama o canal');
    console.log('OK publicar concorrência: envio em andamento devolve 409 sem duplicar.');
  }

  console.log('TODOS OS TESTES DE CANAIS PASSARAM');
}

main().catch((e) => { console.error(e); process.exit(1); });
