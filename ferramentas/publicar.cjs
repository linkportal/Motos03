#!/usr/bin/env node
// Publica o Worker `motos03` (site+API, padrão nomeNN sem "-api") e
// absorve o antigo `motos03-api`. Segredos só por dentro: DATABASE_URL e
// ADMIN_TOKEN são lidos da tabela `configurar` do Neon motos e gravados
// como secrets do Worker; nenhum valor é impresso ou gravado em arquivo.
// O token Cloudflare é o da letra D da configurar do motos; se ele não
// autenticar (401), usa o da configurar do dinka02 (mesma conta, padrão
// A–F replicado) só para publicar — a letra D do motos deve ser regravada.
// Uso:
//   node ferramentas/publicar.cjs                 publica o motos03 e verifica
//   node ferramentas/publicar.cjs --migrar-bindings
//        aponta os service bindings que ainda miram motos03-api para
//        motos03, republicando o MESMO código vivo de cada Worker
//        (vfp05 API_EXTERNA_MOTOS03, dinka02-api API_MOTOS03) com
//        keep_bindings secret_text — secrets preservados.
//   node ferramentas/publicar.cjs --desligar-api
//        só depois de verificar: nenhum Worker ativo pode depender de
//        motos03-api por binding; então o endereço antigo vira só
//        redirect 308 para motos03, SEM secrets (reversível: o script
//        continua existindo, basta republicar a API nele).
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { montarWorker } = require('../api/server.cjs');
const { VERSAO } = require('../api/core.cjs');

const RAIZ = path.join(__dirname, '..');
const NEON_AJUDANTE = process.env.NEON_AJUDANTE ||
  path.join(RAIZ, '..', 'framework-renato', 'ferramentas', 'neon-conector.py');
const URL_NOVA = 'https://motos03.linkportal.workers.dev';
const URL_ANTIGA = 'https://motos03-api.linkportal.workers.dev';

function neonApi(metodo, caminho) {
  const r = spawnSync('python3', [NEON_AJUDANTE], {
    input: JSON.stringify({ metodo, caminho }),
    encoding: 'utf8', timeout: 120000, maxBuffer: 8 * 1024 * 1024 });
  let saida = null;
  try { saida = JSON.parse(r.stdout); } catch { /* abaixo */ }
  if (!saida || saida.status >= 400)
    throw new Error('Neon HTTP ' + (saida && saida.status));
  return saida.dados;
}

async function sqlNeon(uri, query, params) {
  const u = new URL(uri);
  const r = await fetch('https://' + u.host + '/sql', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Neon-Connection-String': uri },
    body: JSON.stringify({ query, params: params || [] }),
  });
  const d = await r.json().catch(() => null);
  if (!r.ok) throw new Error((d && (d.message || d.error)) || ('Neon HTTP ' + r.status));
  return (d && d.rows) || [];
}

// enc:v1: abre com o material da DATABASE_URL (padrão framework) ou com
// o ADMIN_TOKEN (padrão antigo do Motos); valor em claro vale como está.
async function descriptografar(uri, guardado, adminToken) {
  if (!guardado || !String(guardado).startsWith('enc:v1:')) return guardado;
  const [, , ivB64, dadosB64] = String(guardado).split(':');
  const deB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  for (const material of [uri, adminToken]) {
    if (!material) continue;
    try {
      const hash = await crypto.subtle.digest('SHA-256',
        new TextEncoder().encode(material));
      const k = await crypto.subtle.importKey('raw', hash, 'AES-GCM', false, ['decrypt']);
      const claro = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: deB64(ivB64) }, k, deB64(dadosB64));
      return new TextDecoder().decode(claro);
    } catch { /* tenta o próximo material */ }
  }
  return null;
}

async function lerConfigurar(projetoNeon, bancoPreferido) {
  const lista = neonApi('GET', '/projects?limit=100');
  const projeto = (lista.projects || []).find((p) => p.name === projetoNeon);
  if (!projeto) throw new Error('projeto Neon não encontrado: ' + projetoNeon);
  const branches = neonApi('GET', '/projects/' + projeto.id + '/branches').branches || [];
  const branch = branches.find((b) => b.primary) || branches[0];
  const bancos = neonApi('GET', '/projects/' + projeto.id +
    '/branches/' + branch.id + '/databases').databases || [];
  const banco = bancos.find((b) => b.name === bancoPreferido) || bancos[0];
  const q = '?branch_id=' + encodeURIComponent(branch.id) +
    '&database_name=' + encodeURIComponent(banco.name) +
    '&role_name=' + encodeURIComponent(banco.owner_name || 'neondb_owner');
  const uri = neonApi('GET', '/projects/' + projeto.id + '/connection_uri' + q).uri;
  if (!uri) throw new Error('Neon não devolveu connection string: ' + projetoNeon);
  const cols = await sqlNeon(uri,
    "select column_name from information_schema.columns where table_schema='public' and table_name='configurar'", []);
  const nomes = cols.map((c) => c.column_name);
  const cChave = ['chave', 'nome', 'key', 'item'].find((c) => nomes.includes(c));
  const rows = await sqlNeon(uri,
    'select ' + cChave + ' as nome, valor from configurar', []);
  const bruto = {};
  for (const r of rows) bruto[r.nome] = r.valor;
  const cfg = {};
  for (const [nome, valor] of Object.entries(bruto))
    cfg[nome] = valor ? await descriptografar(uri, valor, bruto.ADMIN_TOKEN) : null;
  cfg.__uri = uri; cfg.__colunaChave = cChave; // uso interno, nunca impresso
  return cfg;
}

let CONTA = null;
let TOKEN = null;
async function cf(metodo, caminho, corpo, form) {
  const r = await fetch('https://api.cloudflare.com/client/v4/accounts/' +
    CONTA + caminho, {
      method: metodo,
      headers: Object.assign({ Authorization: 'Bearer ' + TOKEN },
        form ? {} : { 'Content-Type': 'application/json' }),
      body: form || (corpo === undefined ? undefined : JSON.stringify(corpo)),
    });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || d.success === false)
    throw new Error('Cloudflare ' + metodo + ' ' + caminho + ': ' +
      ((d.errors && d.errors[0] && d.errors[0].message) || ('HTTP ' + r.status)));
  return d;
}

async function publicarScript(nome, codigo, metadataExtra) {
  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify(Object.assign({
    main_module: 'worker.js', compatibility_date: '2025-01-01',
    keep_bindings: ['secret_text', 'service'] }, metadataExtra || {}))],
    { type: 'application/json' }));
  form.append('worker.js', new Blob([codigo],
    { type: 'application/javascript+module' }), 'worker.js');
  await cf('PUT', '/workers/scripts/' + nome, undefined, form);
}

const esperar = async (fn) => {
  let ultimo;
  for (let i = 0; i < 15; i++) {
    try { return await fn(); } catch (e) {
      ultimo = e; await new Promise((res) => setTimeout(res, 3000));
    }
  }
  throw ultimo;
};

async function criptografar(uri, texto) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(uri));
  const k = await crypto.subtle.importKey('raw', hash, 'AES-GCM', false, ['encrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cifrado = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k,
    new TextEncoder().encode(texto));
  const b64 = (b) => btoa(String.fromCharCode(...new Uint8Array(b)));
  return 'enc:v1:' + b64(iv) + ':' + b64(cifrado);
}

async function verificarNovo(cfg) {
  const health = await esperar(async () => {
    const r = await fetch(URL_NOVA + '/api/health');
    const d = await r.json();
    if (!r.ok || d.database !== 'neon conectado' || d.versao !== VERSAO)
      throw new Error('health ainda não verde: ' + JSON.stringify(d));
    return d;
  });
  console.log('health motos03: ' + JSON.stringify(health));
  const versao = await (await fetch(URL_NOVA + '/api/versao')).json();
  console.log('versao motos03: ' + JSON.stringify(versao));
  if (versao.servico !== 'motos03' || versao.versao !== VERSAO)
    throw new Error('versao/servico inesperados');
  const raiz = await fetch(URL_NOVA + '/');
  const html = await raiz.text();
  console.log('raiz motos03: HTTP ' + raiz.status + ' ' +
    raiz.headers.get('content-type') + ' aponta-e-motos=' +
    html.includes('https://e-motos.net.br/'));
  if (!raiz.ok || !html.includes('e-motos.net.br'))
    throw new Error('raiz do motos03 não é a página da loja');
  const itens = await (await fetch(
    URL_NOVA + '/api/dados/product_items?limite=5000')).json();
  const cats = await (await fetch(
    URL_NOVA + '/api/dados/product_categories?limite=5000')).json();
  console.log('catálogo público: ' + itens.length + ' itens, ' +
    cats.length + ' categorias');
  if (!Array.isArray(itens) || itens.length < 1)
    throw new Error('catálogo vazio no motos03');
  const pre = await fetch(URL_NOVA + '/api/dados/product_items',
    { method: 'OPTIONS' });
  console.log('preflight CORS: HTTP ' + pre.status);
  const conf = await fetch(URL_NOVA + '/api/configurar',
    { headers: { 'X-Admin-Token': cfg.ADMIN_TOKEN } });
  const confDados = await conf.json().catch(() => ({}));
  console.log('configurar motos03: HTTP ' + conf.status + ' worker=' +
    confDados.worker + ' chaves=' +
    (confDados.chaves || []).map((c) =>
      c.letra + '=' + (c.configurada ? 'configurada' : 'NÃO')).join(' '));
  if (!conf.ok || confDados.worker !== 'motos03')
    throw new Error('configurar do motos03 não abriu com o token Admin');
  // Desenvolvimento: tela abre sozinha (acesso direto), sem token;
  // salvar sem token é recusado; salvar com a letra A funciona.
  const modo = await (await fetch(URL_NOVA + '/api/modo')).json();
  console.log('modo motos03: ' + JSON.stringify(modo));
  const semTokenConf = await esperar(async () => {
    const r = await fetch(URL_NOVA + '/api/configurar');
    if (!modo.producao && r.status !== 200)
      throw new Error('cópia antiga do Worker ainda propagando: HTTP ' + r.status);
    return r;
  });
  console.log('configurar sem token: HTTP ' + semTokenConf.status +
    (modo.producao ? ' (produção: 401 esperado)' : ' (desenvolvimento: 200 esperado)'));
  if (!modo.producao && semTokenConf.status !== 200)
    throw new Error('configurar não abriu com acesso direto em desenvolvimento');
  if (!modo.producao) {
    const passe = await fetch(URL_NOVA + '/api/acesso-direto', { method: 'POST' });
    console.log('acesso-direto: HTTP ' + passe.status);
    if (!passe.ok) throw new Error('acesso-direto falhou em desenvolvimento');
  }
  const salvarSem = await fetch(URL_NOVA + '/api/configurar', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ nome: 'PASTA_BACKUP', valor: cfg.PASTA_BACKUP || 'C:\\Bak' }) });
  console.log('salvar sem token (esperado 401): HTTP ' + salvarSem.status);
  if (salvarSem.status !== 401) throw new Error('salvar sem token não foi recusado');
  if (cfg.PASTA_BACKUP) {
    const salvarCom = await fetch(URL_NOVA + '/api/configurar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Token': cfg.ADMIN_TOKEN },
      body: JSON.stringify({ nome: 'PASTA_BACKUP', valor: cfg.PASTA_BACKUP }) });
    console.log('salvar teste com letra A (mesmo valor de F): HTTP ' + salvarCom.status);
    if (!salvarCom.ok) throw new Error('salvar com token da letra A falhou');
  }
  const semToken = await fetch(URL_NOVA + '/api/dados/order_headers');
  console.log('order_headers sem token (esperado 401): HTTP ' + semToken.status);
  const site = await fetch('https://e-motos.net.br/');
  console.log('e-motos.net.br: HTTP ' + site.status);
  if (!site.ok) throw new Error('e-motos.net.br quebrou!');
}

async function dependentesApi() {
  const scripts = (await cf('GET', '/workers/scripts')).result || [];
  const deps = [];
  for (const s of scripts) {
    if (s.id === 'motos03-api') continue;
    const st = await cf('GET', '/workers/scripts/' + s.id + '/settings')
      .catch(() => null);
    const bindings = (st && st.result && st.result.bindings) || [];
    const mira = bindings.filter((b) => b.type === 'service' &&
      b.service === 'motos03-api');
    if (mira.length) {
      const sub = await cf('GET', '/workers/scripts/' + s.id + '/subdomain')
        .catch(() => null);
      deps.push({ worker: s.id, bindings: mira.map((b) => b.name),
        ativo: Boolean(sub && sub.result && sub.result.enabled) });
    }
  }
  return { total: scripts.length, deps };
}

async function migrarBindings() {
  const { deps } = await dependentesApi();
  console.log('bindings p/ motos03-api: ' +
    (deps.map((d) => d.worker + '(' + d.bindings.join(',') + ')' +
      (d.ativo ? '' : ' [rota desligada]')).join('; ') || 'nenhum'));
  for (const dep of deps) {
    // dinka02 incluído: troca só o binding no código vivo; o rename
    // das URLs no código-fonte dele acompanha a próxima versão dele.
    // Mesmo código vivo, só o binding muda; secrets preservados.
    const st = await cf('GET', '/workers/scripts/' + dep.worker + '/settings');
    const compat = (st.result && st.result.compatibility_date) || '2025-01-01';
    const flags = (st.result && st.result.compatibility_flags) || [];
    const bindingsAtuais = (st.result && st.result.bindings) || [];
    const servicos = bindingsAtuais.filter((b) => b.type === 'service')
      .map((b) => ({ type: 'service', name: b.name,
        service: b.service === 'motos03-api' ? 'motos03' : b.service }));
    const r = await fetch('https://api.cloudflare.com/client/v4/accounts/' +
      CONTA + '/workers/scripts/' + dep.worker, {
        headers: { Authorization: 'Bearer ' + TOKEN,
          Accept: 'application/javascript' } });
    if (!r.ok) throw new Error('ler script ' + dep.worker + ': HTTP ' + r.status);
    let codigo = await r.text();
    const tipo = r.headers.get('content-type') || '';
    if (tipo.includes('multipart')) {
      // Extrai a parte worker.js do multipart devolvido pela API,
      // usando o boundary declarado no Content-Type.
      const m = tipo.match(/boundary=(?:"([^"]+)"|([^;]+))/);
      const boundary = m && (m[1] || m[2]).trim();
      if (!boundary) throw new Error('multipart sem boundary: ' + dep.worker);
      const partes = codigo.split('--' + boundary);
      const parte = partes.find((x) => x.includes('name="worker.js"')) || '';
      const corte = parte.indexOf('\r\n\r\n');
      if (corte < 0) throw new Error('parte worker.js não achada: ' + dep.worker);
      codigo = parte.slice(corte + 4).replace(/\r\n$/, '');
    }
    if (!codigo || codigo.length < 100)
      throw new Error('script vivo de ' + dep.worker + ' veio vazio');
    await publicarScript(dep.worker, codigo, {
      compatibility_date: compat, compatibility_flags: flags,
      bindings: servicos, keep_bindings: ['secret_text'] });
    console.log(dep.worker + ': binding ' + dep.bindings.join(',') +
      ' -> motos03 (mesmo código vivo, ' + codigo.length + ' bytes, ' +
      'secrets preservados)');
  }
  const depois = await dependentesApi();
  console.log('bindings p/ motos03-api depois: ' +
    (depois.deps.map((d) => d.worker).join(', ') || 'nenhum'));
}

async function desligarApi() {
  const { total, deps } = await dependentesApi();
  console.log('Workers conferidos: ' + total +
    '; bindings p/ motos03-api: ' +
    (deps.map((d) => d.worker + (d.ativo ? '' : ' [rota desligada]'))
      .join(', ') || 'nenhum'));
  const ativos = deps.filter((d) => d.ativo);
  if (ativos.length)
    throw new Error('motos03-api ainda tem dependentes ativos: ' +
      ativos.map((d) => d.worker).join(', ') + ' — não desligo.');
  const codigo = fs.readFileSync(
    path.join(RAIZ, 'worker-api-absorvido.js'), 'utf8');
  // Sem keep_bindings e bindings vazios: secrets saem do endereço antigo.
  await publicarScript('motos03-api', codigo,
    { bindings: [], keep_bindings: [] });
  await cf('POST', '/workers/scripts/motos03-api/subdomain',
    { enabled: true });
  // Secret não sai com bindings vazios no PUT: apaga um a um pela API
  // de secrets (só os nomes são lidos; valor nunca aparece).
  const antes = await cf('GET', '/workers/scripts/motos03-api/settings');
  for (const b of ((antes.result && antes.result.bindings) || [])) {
    if (b.type === 'secret_text') {
      await cf('DELETE',
        '/workers/scripts/motos03-api/secrets/' + encodeURIComponent(b.name));
      console.log('secret removido do motos03-api: ' + b.name);
    }
  }
  const st = await cf('GET', '/workers/scripts/motos03-api/settings');
  const bindings = (st.result && st.result.bindings) || [];
  console.log('motos03-api bindings depois: ' +
    (bindings.map((b) => b.type + ':' + b.name).join(', ') || 'nenhum'));
  if (bindings.length)
    throw new Error('motos03-api ainda tem bindings/secrets');
  const r = await esperar(async () => {
    const resp = await fetch(URL_ANTIGA + '/api/health',
      { redirect: 'manual' });
    if (resp.status !== 308)
      throw new Error('redirect ainda não ativo: HTTP ' + resp.status);
    return resp;
  });
  console.log('motos03-api/api/health: HTTP 308 -> ' +
    r.headers.get('location'));
  const seguido = await fetch(URL_ANTIGA + '/api/health');
  console.log('seguindo o redirect: HTTP ' + seguido.status + ' ' +
    JSON.stringify(await seguido.json()));
}

async function principal() {
  const cfg = await lerConfigurar('motos', 'neondb');
  for (const nome of ['ADMIN_TOKEN', 'DATABASE_URL', 'CLOUDFLARE_ACCOUNT_ID'])
    if (!cfg[nome]) throw new Error('configurar motos sem ' + nome);
  CONTA = cfg.CLOUDFLARE_ACCOUNT_ID;
  TOKEN = cfg.CLOUDFLARE_API_TOKEN;
  const teste = await fetch('https://api.cloudflare.com/client/v4/accounts/' +
    CONTA + '/workers/subdomain',
    { headers: { Authorization: 'Bearer ' + TOKEN } }).catch(() => null);
  // Diagnóstico A x secret (só status, valor nunca impresso): o código
  // antigo só aceitava o secret; se a letra A divergia, dava 401 aqui.
  const diagA = await fetch(URL_NOVA + '/api/configurar',
    { headers: { 'X-Admin-Token': cfg.ADMIN_TOKEN } }).catch(() => null);
  console.log('diagnóstico letra A no Worker atual: HTTP ' + (diagA && diagA.status) +
    ' (401 = secret divergia da letra A; a publicação ressincroniza)');
  if (!teste || !teste.ok) {
    console.log('letra D da configurar motos não autenticou (HTTP ' +
      (teste && teste.status) + '); usando a da configurar dinka02 ' +
      '(mesma conta) para publicar e regravando a D do motos.');
    const cfgDinka = await lerConfigurar('dinka02', 'dinka02');
    if (!cfgDinka.CLOUDFLARE_API_TOKEN)
      throw new Error('configurar dinka02 sem CLOUDFLARE_API_TOKEN');
    TOKEN = cfgDinka.CLOUDFLARE_API_TOKEN;
    // Regrava a D do motos com a fonte válida da mesma conta,
    // criptografada com o material estável (DATABASE_URL).
    await sqlNeon(cfg.__uri,
      'update configurar set valor = $2 where ' + cfg.__colunaChave + ' = $1',
      ['CLOUDFLARE_API_TOKEN', await criptografar(cfg.__uri, TOKEN)]);
    const teste2 = await fetch('https://api.cloudflare.com/client/v4/accounts/' +
      CONTA + '/workers/subdomain', { headers: { Authorization: 'Bearer ' + TOKEN } });
    console.log('letra D regravada na configurar do motos; Cloudflare responde HTTP ' + teste2.status);
    if (!teste2.ok) throw new Error('D regravada não autenticou');
  } else {
    console.log('letra D da configurar motos autenticou (HTTP ' + teste.status + ')');
  }
  if (process.argv.includes('--migrar-bindings')) {
    await migrarBindings();
    return;
  }
  if (process.argv.includes('--desligar-api')) {
    await verificarNovo(cfg);
    await desligarApi();
    return;
  }
  await publicarScript('motos03', montarWorker());
  for (const nome of ['DATABASE_URL', 'ADMIN_TOKEN'])
    await cf('PUT', '/workers/scripts/motos03/secrets',
      { name: nome, text: cfg[nome], type: 'secret_text' });
  await cf('POST', '/workers/scripts/motos03/subdomain', { enabled: true });
  console.log('Worker publicado: ' + URL_NOVA + ' (versão ' + VERSAO + ')');
  await verificarNovo(cfg);
  const { deps } = await dependentesApi();
  console.log('dependentes de motos03-api por binding: ' +
    (deps.map((d) => d.worker + (d.ativo ? '' : ' [rota desligada]'))
      .join(', ') || 'nenhum'));
}

principal().catch((e) => { console.error('ERRO:', e.message); process.exit(1); });
