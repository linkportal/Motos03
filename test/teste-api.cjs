// Testes do Motos03 0.7.0 (Worker motos03 site+API, padrão nomeNN) (api/core.cjs).
// - Unitários: sempre rodam, sem banco.
// - Integração: só com DATABASE_URL no ambiente (projeto Neon motos,
//   connection string só em memória — nunca impressa nem salva).
//   * tabela configurar REAL: lista estado (sem valores), padroniza
//     nomes e tenta Aplicar (token Cloudflare inválido => erro claro;
//     se um dia estiver válido, grava os secrets — é o comportamento
//     desejado). Nenhum valor de chave é impresso.
//   * tabela temporária configurar_teste_motos03: fluxo completo de
//     salvar uma por vez criptografado + aplicar com Cloudflare mock;
//     apagada no fim.
'use strict';
const assert = require('assert');
const { tratar, VERSAO, _teste } = require('../api/core.cjs');
const { padronizarNome, criptografarCom, descriptografarCom, CATALOGO,
  novaSenhaHash, conferirSenhaHash, validarCadastroLogin, usuarioPublico } = _teste;

const req = (metodo, caminho, corpo, token) => new Request('http://localhost' + caminho, {
  method: metodo,
  headers: { 'Content-Type': 'application/json', ...(token ? { 'X-Admin-Token': token } : {}) },
  body: corpo ? JSON.stringify(corpo) : undefined,
});

async function unitarios() {
  assert.strictEqual(VERSAO, '0.7.0');
  assert.strictEqual(CATALOGO.length, 6);
  assert.strictEqual(CATALOGO.map((c) => c.letra).join(''), 'ABCDEF');

  // Padronização de nomes (espaço, caixa, apelidos antigos)
  assert.strictEqual(padronizarNome('URL_DO_BANCO_DE_DADOS'), 'DATABASE_URL');
  assert.strictEqual(padronizarNome('Backups'), 'PASTA_BACKUP');
  assert.strictEqual(padronizarNome(' ADMIN_TOKEN '), 'ADMIN_TOKEN');
  assert.strictEqual(padronizarNome('pasta de backup'), 'PASTA_BACKUP');
  assert.strictEqual(padronizarNome('DATABASE_URL'), 'DATABASE_URL');

  // Criptografia AES-256-GCM: ida e volta, sem vazar, chave errada falha
  const cifrado = await criptografarCom('material-de-teste', 'valor-secreto-de-teste');
  assert.ok(cifrado.startsWith('enc:v1:'));
  assert.ok(!cifrado.includes('valor-secreto'));
  assert.strictEqual(await descriptografarCom('material-de-teste', cifrado), 'valor-secreto-de-teste');
  await assert.rejects(descriptografarCom('outro-material', cifrado), /não consegui abrir/i);
  assert.strictEqual(await descriptografarCom('x', 'valor-antigo-em-claro'), 'valor-antigo-em-claro');
  await assert.rejects(criptografarCom(null, 'x'), /CHAVE_INTERNA/);

  // Sem DATABASE_URL: configurar responde 503 claro; versao/health ok
  let r = await tratar(req('GET', '/api/versao'), {});
  assert.deepStrictEqual(await r.json(), { versao: '0.7.0', servico: 'motos03' });
  r = await tratar(req('GET', '/api/configurar'), {});
  assert.strictEqual(r.status, 503);
  assert.ok((await r.json()).erro.includes('DATABASE_URL'));
  r = await tratar(req('GET', '/api/dados/configurar'), {});
  assert.strictEqual(r.status, 403, 'configurar bloqueada na API genérica');
  // Raiz do Worker motos03: página da loja (não JSON), apontando p/ o
  // site oficial e-motos.net.br, que continua intacto no GitHub Pages.
  r = await tratar(req('GET', '/'), {});
  assert.strictEqual(r.status, 200);
  assert.ok((r.headers.get('content-type') || '').includes('text/html'));
  const pagina = await r.text();
  assert.ok(pagina.includes('https://e-motos.net.br/'), 'página aponta p/ a loja oficial');
  assert.ok(pagina.includes('Motos03'), 'página tem a marca');
  // Acesso direto de desenvolvimento valendo nas chamadas Admin:
  // sem banco o modo é desenvolvimento; com ADMIN_TOKEN a API emite
  // o passe e ele libera leitura/escrita/canais/cadastro (a chamada
  // só para no 503 de DATABASE_URL, não no 401). Sem passe = 401.
  const envDev = { ADMIN_TOKEN: 'token-admin-de-teste-local' };
  const reqPasse = (metodo, caminho, corpo, passe) => new Request('http://localhost' + caminho, {
    method: metodo,
    headers: { 'Content-Type': 'application/json', ...(passe ? { 'X-Acesso-Desenvolvimento': passe } : {}) },
    body: corpo ? JSON.stringify(corpo) : undefined,
  });
  r = await tratar(req('GET', '/api/modo'), envDev);
  assert.deepStrictEqual(
    (({ producao, desenvolvimento, acessoDireto }) => ({ producao, desenvolvimento, acessoDireto }))(await r.json()),
    { producao: false, desenvolvimento: true, acessoDireto: true });
  r = await tratar(req('POST', '/api/acesso-direto', {}), envDev);
  assert.strictEqual(r.status, 200);
  const passe = (await r.json()).acesso;
  assert.ok(passe, 'passe emitido');
  // Leitura de tabela não pública: sem passe 401, com passe passa da auth.
  r = await tratar(reqPasse('POST', '/api/dados/contacts', { acao: 'select' }), envDev);
  assert.strictEqual(r.status, 401, 'sem passe não lê tabela Admin');
  r = await tratar(reqPasse('POST', '/api/dados/contacts', { acao: 'select' }, passe), envDev);
  assert.strictEqual(r.status, 503, 'com passe passa da auth (para no banco ausente)');
  // Escrita: idem.
  r = await tratar(reqPasse('POST', '/api/dados/contacts', { acao: 'insert', dados: {} }), envDev);
  assert.strictEqual(r.status, 401, 'sem passe não escreve');
  r = await tratar(reqPasse('POST', '/api/dados/contacts', { acao: 'insert', dados: {} }, passe), envDev);
  assert.strictEqual(r.status, 503, 'com passe a escrita passa da auth');
  // Passe adulterado não vale.
  r = await tratar(reqPasse('POST', '/api/dados/contacts', { acao: 'select' }, passe + 'x'), envDev);
  assert.strictEqual(r.status, 401, 'passe adulterado recusado');
  // Canais e cadastro de produtos aceitam o passe.
  r = await tratar(reqPasse('GET', '/api/canais/estado'), envDev);
  assert.strictEqual(r.status, 401, 'canais sem passe = 401');
  r = await tratar(reqPasse('GET', '/api/canais/estado', null, passe), envDev);
  assert.strictEqual(r.status, 503, 'canais com passe passa da auth');
  r = await tratar(reqPasse('POST', '/api/invoke/manage-products', { action: 'x' }), envDev);
  assert.strictEqual(r.status, 401, 'cadastro sem passe/sessão = 401');
  r = await tratar(reqPasse('POST', '/api/invoke/manage-products', { action: 'x' }, passe), envDev);
  assert.strictEqual(r.status, 503, 'cadastro com passe passa da auth');
  // Mas salvar chave e o interruptor de produção seguem só com token real.
  r = await tratar(reqPasse('POST', '/api/modo', { producao: true }, passe), envDev);
  assert.strictEqual(r.status, 401, 'passe não liga produção');

  // Invoke migradas do Supabase (28/12/2026): Admin sem passe = 401,
  // com passe passa da auth; desconhecida = 501 claro; frete sem
  // token cai na opção reserva; Stripe sem chave = 503 claro.
  r = await tratar(reqPasse('POST', '/api/invoke/admin-finance', { action: 'list' }), envDev);
  assert.strictEqual(r.status, 401, 'admin-finance sem passe = 401');
  r = await tratar(reqPasse('POST', '/api/invoke/admin-finance', { action: 'list' }, passe), envDev);
  assert.strictEqual(r.status, 503, 'admin-finance com passe para no banco ausente');
  r = await tratar(reqPasse('POST', '/api/invoke/funcao-que-nao-existe', {}, passe), envDev);
  assert.strictEqual(r.status, 501, 'invoke desconhecida = 501');
  r = await tratar(req('POST', '/api/invoke/calculate-shipping', { cepDestino: '01310100' }), envDev);
  assert.strictEqual(r.status, 200, 'frete fallback sem token');
  const d = await r.json();
  assert.ok(Array.isArray(d.options) && d.options.length === 1 && d.warning, 'opção reserva + aviso');
  r = await tratar(req('POST', '/api/invoke/create-stripe-checkout', { items: [{ nome: 'x', preco: 10, quantidade: 1 }] }), envDev);
  assert.strictEqual(r.status, 503, 'stripe sem chave = 503 claro');
  r = await tratar(req('POST', '/api/invoke/get-my-role', {}), envDev);
  assert.strictEqual(r.status, 401, 'get-my-role sem sessão = 401');
  r = await tratar(reqPasse('POST', '/api/midia', { nome: 'x.jpg', tipo: 'image/jpeg', base64: 'AA==' }), envDev);
  assert.strictEqual(r.status, 401, 'mídia sem Admin = 401');
  r = await tratar(reqPasse('POST', '/api/invoke/channel-sync', { action: 'history' }), envDev);
  assert.strictEqual(r.status, 401, 'channel-sync history sem passe = 401');
  r = await tratar(reqPasse('POST', '/api/invoke/channel-sync', { action: 'history' }, passe), envDev);
  assert.strictEqual(r.status, 503, 'channel-sync history com passe para no banco ausente');

  // Login Neon (0.7.0): hash PBKDF2 com sal, sem senha em claro,
  // validação de cadastro e perfil público sem segredo.
  const hash1 = await novaSenhaHash('senha-de-teste-123');
  const hash2 = await novaSenhaHash('senha-de-teste-123');
  assert.ok(hash1.startsWith('pbkdf2$100000$'), 'formato do hash');
  assert.ok(!hash1.includes('senha-de-teste'), 'hash não vaza a senha');
  assert.notStrictEqual(hash1, hash2, 'sal aleatório: hashes diferentes');
  assert.strictEqual(await conferirSenhaHash(hash1, 'senha-de-teste-123'), true);
  assert.strictEqual(await conferirSenhaHash(hash1, 'senha-errada-123'), false);
  assert.strictEqual(await conferirSenhaHash('lixo', 'senha-de-teste-123'), false);
  assert.throws(() => validarCadastroLogin({ nome: 'A', email: 'a@b.com', senha: 'curta' }, true),
    /pelo menos 8/);
  assert.throws(() => validarCadastroLogin({ nome: 'A', email: 'sem-arroba', senha: '12345678' }, true),
    /e-mail válido/);
  assert.deepStrictEqual(
    validarCadastroLogin({ nome: ' Renato ', email: 'R@Exemplo.COM', senha: '12345678' }, true),
    { nome: 'Renato', email: 'r@exemplo.com', senha: '12345678' });
  const publico = usuarioPublico({ id: 'u1', nome: 'R', email: 'r@exemplo.com',
    perfil: 'admin', senha_hash: 'NUNCA' });
  assert.strictEqual(publico.perfil, 'admin');
  assert.ok(!JSON.stringify(publico).includes('NUNCA'), 'perfil público sem hash');
  // Sem banco: login responde 503 claro; tabelas de login bloqueadas
  // na API genérica mesmo com passe de desenvolvimento.
  r = await tratar(req('GET', '/api/auth/estado'), envDev);
  assert.strictEqual(r.status, 503, 'auth sem banco = 503');
  r = await tratar(req('POST', '/api/auth/login', { email: 'a@b.com', senha: '12345678' }), envDev);
  assert.strictEqual(r.status, 503, 'login sem banco = 503');
  r = await tratar(reqPasse('POST', '/api/dados/usuarios_login', { acao: 'select' }, passe), envDev);
  assert.strictEqual(r.status, 403, 'usuarios_login bloqueada na API genérica');
  r = await tratar(reqPasse('POST', '/api/dados/sessoes_login', { acao: 'select' }, passe), envDev);
  assert.strictEqual(r.status, 403, 'sessoes_login bloqueada na API genérica');

  console.log('OK unitários: versão, catálogo A–F, padronização, criptografia, 503/403, raiz HTML, passe de desenvolvimento, login Neon (hash/validação/bloqueios).');
}

async function integracao() {
  const databaseUrl = process.env.DATABASE_URL;
  const host = new URL(databaseUrl).host;
  const sqlDireto = async (query, params) => {
    const r = await fetch('https://' + host + '/sql', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Neon-Connection-String': databaseUrl },
      body: JSON.stringify({ query, params: params || [] }),
    });
    const d = await r.json().catch(() => null);
    if (!r.ok) throw new Error((d && d.message) || ('Neon HTTP ' + r.status));
    return d.rows || [];
  };

  // ---- tabela configurar REAL (só nomes/estado; valores nunca impressos)
  const envReal = { DATABASE_URL: databaseUrl, ADMIN_TOKEN: 'token-admin-de-teste-local' };
  let r = await tratar(req('GET', '/api/health'), envReal);
  let d = await r.json();
  assert.strictEqual(d.database, 'neon conectado', JSON.stringify(d));

  // Desenvolvimento: abre sozinha com acesso direto, sem token.
  r = await tratar(req('GET', '/api/modo'), envReal);
  d = await r.json();
  assert.strictEqual(r.status, 200, JSON.stringify(d));
  r = await tratar(req('POST', '/api/acesso-direto', {}), envReal);
  d = await r.json();
  if (!d.producao) assert.strictEqual(r.status, 200, JSON.stringify(d));
  r = await tratar(req('GET', '/api/configurar'), envReal);
  if (d.producao) assert.strictEqual(r.status, 401, 'produção pede token');
  else assert.strictEqual(r.status, 200, 'desenvolvimento abre sem token');
  // Salvar sem token: recusado com mensagem do que fazer.
  r = await tratar(req('POST', '/api/configurar', { nome: 'PASTA_BACKUP', valor: 'x' }), envReal);
  assert.strictEqual(r.status, 401, 'salvar exige token real');
  assert.ok((await r.json()).erro.includes('letra A'), 'mensagem diz o que fazer');
  r = await tratar(req('GET', '/api/configurar', null, 'token-admin-de-teste-local'), envReal);
  d = await r.json();
  assert.strictEqual(r.status, 200, JSON.stringify(d));
  assert.strictEqual(d.chaves.length, 6);
  assert.ok(d.chaves.every((c) => !('valor' in c)), 'valor nunca volta');
  console.log('configurar real: ' + d.chaves.map((c) =>
    c.letra + ') ' + c.nome + '=' + (c.configurada ? 'configurada' : 'NÃO')).join(' | '));
  console.log('padronização de nomes: ' + JSON.stringify(d.padronizacao));

  // Aplicar real: token Cloudflare guardado está inválido => erro claro.
  // (Se um dia estiver válido, grava os secrets e responde 200.)
  r = await tratar(req('POST', '/api/configurar/aplicar', {}, 'token-admin-de-teste-local'), envReal);
  d = await r.json();
  if (r.status === 200) {
    console.log('aplicar real: OK, secrets gravados: ' + d.aplicados.join(', '));
  } else {
    assert.strictEqual(r.status, 502, JSON.stringify(d));
    assert.ok(/Cloudflare recusou|Faltam chaves/.test(d.erro), d.erro);
    assert.ok(!/postgres(ql)?:\/\//.test(d.erro), 'erro não vaza valor');
    console.log('aplicar real: erro claro como esperado -> ' + d.erro.slice(0, 160) + '…');
  }

  // Leitura pública de catálogo (tabela ainda vazia até a importação)
  r = await tratar(req('GET', '/api/dados/product_items'), envReal);
  assert.strictEqual(r.status, 200);
  assert.ok(Array.isArray(await r.json()));

  // ---- tabela temporária: fluxo completo com Cloudflare mock
  const tabelaTeste = 'configurar_teste_motos03';
  await sqlDireto('drop table if exists ' + tabelaTeste, []);
  const fetchReal = global.fetch;
  const chamadasCf = [];
  global.fetch = async (url, op) => {
    if (String(url).includes('api.cloudflare.com')) {
      chamadasCf.push(String(url));
      if (op.headers.Authorization.includes('token-invalido')) {
        return { ok: false, status: 401, json: async () => ({ success: false, errors: [{ message: 'Invalid API Token' }] }) };
      }
      return { ok: true, status: 200, json: async () => ({ success: true }) };
    }
    return fetchReal(url, op);
  };
  try {
    const env = { DATABASE_URL: databaseUrl, ADMIN_TOKEN: 'token-admin-de-teste-local',
      CHAVE_INTERNA: 'chave-interna-de-teste', CONFIGURAR_TABELA: tabelaTeste };
    // Semeia nomes antigos (com espaço e apelidos) como os do Renato.
    await tratar(req('GET', '/api/configurar', null, 'token-admin-de-teste-local'), env); // cria tabela
    await sqlDireto('insert into ' + tabelaTeste + ' (nome, valor) values ($1,$2),($3,$4),($5,$6)',
      ['URL_DO_BANCO_DE_DADOS', 'postgresql://exemplo-teste', 'Backups', 'C:\\Bak', ' ADMIN_TOKEN ', 'token-antigo']);

    r = await tratar(req('GET', '/api/configurar', null, 'token-admin-de-teste-local'), env);
    d = await r.json();
    assert.strictEqual(r.status, 200, JSON.stringify(d));
    assert.strictEqual(d.padronizacao.renomeadas.length, 3, JSON.stringify(d.padronizacao));
    const estado = Object.fromEntries(d.chaves.map((c) => [c.nome, c.configurada]));
    assert.ok(estado.DATABASE_URL && estado.PASTA_BACKUP && estado.ADMIN_TOKEN,
      'nomes antigos reconhecidos: ' + JSON.stringify(estado));
    assert.ok(!JSON.stringify(d).includes('postgresql://'), 'valor não vaza na lista');

    // Salvar uma por vez: segredo criptografado, não-segredo em claro
    for (const [nome, valor] of [
      ['ADMIN_TOKEN', 'token-admin-novo-teste'],
      ['DATABASE_URL', 'postgresql://banco-teste'],
      ['CLOUDFLARE_API_TOKEN', 'cf-token-valido-teste'],
      ['CLOUDFLARE_ACCOUNT_ID', 'conta-teste-123'],
    ]) {
      r = await tratar(req('POST', '/api/configurar', { nome, valor }, 'token-admin-de-teste-local'), env);
      assert.strictEqual(r.status, 200, nome + ' ' + JSON.stringify(await r.clone().json().catch(() => ({}))));
    }
    const guardados = await sqlDireto('select nome, valor from ' + tabelaTeste, []);
    const porNome = Object.fromEntries(guardados.map((g) => [g.nome, g.valor]));
    assert.ok(porNome.DATABASE_URL.startsWith('enc:v1:') && !porNome.DATABASE_URL.includes('banco-teste'),
      'DATABASE_URL criptografado no banco');
    assert.strictEqual(porNome.CLOUDFLARE_ACCOUNT_ID, 'conta-teste-123');
    assert.strictEqual(porNome.PASTA_BACKUP, 'C:\\Bak', 'valor antigo preservado na renomeação');

    // Divergência secret x letra A: salvar aceita o token da letra A
    // salvo na configurar ('token-antigo' virou ADMIN_TOKEN, depois
    // regravado acima como 'token-admin-novo-teste').
    r = await tratar(req('POST', '/api/configurar',
      { nome: 'PASTA_BACKUP', valor: 'C:\\Bak2' }, 'token-admin-novo-teste'), env);
    assert.strictEqual(r.status, 200, 'aceita token da letra A: ' +
      JSON.stringify(await r.clone().json().catch(() => ({}))));
    r = await tratar(req('POST', '/api/configurar',
      { nome: 'PASTA_BACKUP', valor: 'C:\\Bak3' }, 'token-errado'), env);
    assert.strictEqual(r.status, 401, 'token errado recusado');
    assert.ok((await r.json()).erro.includes('letra A'));

    // Erros claros
    r = await tratar(req('POST', '/api/configurar', { nome: 'XYZ', valor: '1' }, 'token-admin-de-teste-local'), env);
    assert.strictEqual(r.status, 400);
    r = await tratar(req('POST', '/api/configurar', { nome: 'NEON_API_KEY', valor: ' ' }, 'token-admin-de-teste-local'), env);
    assert.strictEqual(r.status, 400);

    // Aplicar (mock): grava DATABASE_URL, ADMIN_TOKEN e CHAVE_INTERNA
    r = await tratar(req('POST', '/api/configurar/aplicar', {}, 'token-admin-de-teste-local'), env);
    d = await r.json();
    assert.strictEqual(r.status, 200, JSON.stringify(d));
    assert.deepStrictEqual(d.aplicados, ['DATABASE_URL', 'ADMIN_TOKEN', 'CHAVE_INTERNA']);
    assert.ok(chamadasCf[0].includes('/accounts/conta-teste-123/workers/scripts/motos03/secrets'));

    // Token Cloudflare inválido: erro fixo e claro, sem vazar valor
    await tratar(req('POST', '/api/configurar',
      { nome: 'CLOUDFLARE_API_TOKEN', valor: 'token-invalido' }, 'token-admin-de-teste-local'), env);
    r = await tratar(req('POST', '/api/configurar/aplicar', {}, 'token-admin-de-teste-local'), env);
    d = await r.json();
    assert.strictEqual(r.status, 502);
    assert.ok(d.erro.includes('Invalid API Token') && d.erro.includes('letra D)'), d.erro);
    assert.ok(!d.erro.includes('postgresql://'));
    console.log('OK integração tabela temporária: renomear, salvar criptografado, aplicar (mock), erro claro.');
  } finally {
    global.fetch = fetchReal;
    await sqlDireto('drop table if exists ' + tabelaTeste, []);
  }
  console.log('OK integração banco motos real (configurar sem valores, health, catálogo).');
}

(async () => {
  await unitarios();
  if (process.env.DATABASE_URL) await integracao();
  else console.log('(sem DATABASE_URL: integração pulada)');
  console.log('TODOS OS TESTES DA API PASSARAM');
})().catch((e) => { console.error('FALHOU:', e.message); process.exit(1); });
