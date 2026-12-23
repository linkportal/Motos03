// Testes do importador Supabase -> Neon (scripts/importar-supabase-neon.cjs).
// - Unitários: CSV, transformação, upsert — sempre rodam.
// - Integração: com DATABASE_URL (Neon motos, só em memória), importa
//   dados de exemplo (com produto 29) num schema temporário
//   teste_importacao_motos03, confere contagens/produto 29, reimporta
//   com preço novo (upsert sem duplicar) e apaga o schema no fim.
//   As tabelas reais NÃO são tocadas.
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { parseCsv, transformarLinha, montarUpsert, criarSql, lerPasta, importar } =
  require('../scripts/importar-supabase-neon.cjs');

function unitarios() {
  const csv = 'id,name,price,active,media\n' +
    '29,"Produto ""29"", teste",199.90,true,"[{""url"":""a.jpg""}]"\n' +
    '30,Outro,10,false,\n';
  const linhas = parseCsv(csv);
  assert.strictEqual(linhas.length, 2);
  assert.strictEqual(linhas[0].id, 29);
  assert.strictEqual(linhas[0].name, 'Produto "29", teste');
  assert.strictEqual(linhas[0].price, 199.9);
  assert.strictEqual(linhas[0].active, true);
  assert.deepStrictEqual(linhas[0].media, [{ url: 'a.jpg' }]);
  assert.strictEqual(linhas[1].media, null);

  const colunas = new Set(['id', 'name', 'price', 'media', 'dados']);
  const campos = transformarLinha(
    { id: 29, name: 'P29', price: 199.9, media: [{ url: 'a.jpg' }], campo_novo: 'x', outro: 1 },
    colunas);
  assert.strictEqual(campos.id, 29);
  assert.strictEqual(campos.media, '[{"url":"a.jpg"}]');
  assert.deepStrictEqual(JSON.parse(campos.dados), { campo_novo: 'x', outro: 1 });

  const { query, params } = montarUpsert('public', 'product_items', campos);
  assert.ok(query.startsWith('insert into public.product_items ('));
  assert.ok(query.includes('on conflict (id) do update set'));
  assert.strictEqual(params.length, Object.keys(campos).length);

  // Pasta de exportação (JSON + CSV)
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'motos-import-'));
  fs.writeFileSync(path.join(dir, 'product_items.json'),
    JSON.stringify([{ id: 29, name: 'Produto 29 exemplo', price: 199.9 }]));
  fs.writeFileSync(path.join(dir, 'product_categories.csv'), 'id,name\n1,Motos\n');
  const fonte = lerPasta(dir);
  assert.strictEqual(fonte.product_items[0].id, 29);
  assert.strictEqual(fonte.product_categories[0].name, 'Motos');
  fs.rmSync(dir, { recursive: true, force: true });
  console.log('OK unitários importador: CSV, transformação (extras -> dados), upsert, pasta.');
}

async function integracao() {
  const sql = criarSql(process.env.DATABASE_URL);
  const schema = 'teste_importacao_motos03';
  await sql('drop schema if exists ' + schema + ' cascade', []);
  await sql('create schema ' + schema, []);
  try {
    for (const t of ['product_categories', 'product_items', 'settings']) {
      await sql('create table ' + schema + '.' + t + ' (like public.' + t + ' including all)', []);
    }
    const fonte = {
      product_categories: [{ id: 1, name: 'Motos', store_code: 'loja1' }],
      product_items: [
        { id: 29, name: 'Produto 29 exemplo', price: 199.9, category_id: 1,
          media: [{ url: 'https://exemplo.invalid/29.jpg' }], campo_do_supabase: 'preservar' },
        { id: 30, name: 'Produto 30 exemplo', price: 50 },
      ],
      settings: [{ id: 1, key: 'nome_loja', value: { texto: 'E-Motos' } }],
    };
    const silencioso = () => {};

    // Simulação não grava
    let resumo = await importar({ fonte, sql, schema, aplicar: false, log: silencioso });
    assert.strictEqual(resumo.tabelas.product_items.totalDestino, 0);
    assert.strictEqual(resumo.produto29.confere, false);

    // Aplicar grava preservando ids e confere
    resumo = await importar({ fonte, sql, schema, aplicar: true, log: silencioso });
    assert.strictEqual(resumo.tabelas.product_items.origem, 2);
    assert.strictEqual(resumo.tabelas.product_items.idsPresentesNoDestino, 2);
    assert.strictEqual(resumo.tabelas.product_items.ok, true);
    assert.strictEqual(resumo.produto29.confere, true, JSON.stringify(resumo.produto29));
    const dados29 = await sql(
      'select dados from ' + schema + '.product_items where id = 29', []);
    assert.strictEqual(dados29[0].dados.campo_do_supabase, 'preservar',
      'campo desconhecido preservado em dados');

    // Reimportar com preço novo: upsert, sem duplicar
    fonte.product_items[0].price = 179.9;
    resumo = await importar({ fonte, sql, schema, aplicar: true, log: silencioso });
    assert.strictEqual(resumo.tabelas.product_items.totalDestino, 2, 'sem duplicar');
    assert.strictEqual(Number(resumo.produto29.destino.price), 179.9);
    assert.strictEqual(resumo.produto29.confere, true);

    // Sequência de id continua depois do maior importado
    const novo = await sql(
      "insert into " + schema + ".product_items (name) values ('novo') returning id", []);
    assert.ok(Number(novo[0].id) > 30, 'id novo depois do importado: ' + novo[0].id);
    console.log('OK integração importador: simulação, aplicar, produto 29, upsert, sequência.');
  } finally {
    await sql('drop schema if exists ' + schema + ' cascade', []);
  }
}

(async () => {
  unitarios();
  if (process.env.DATABASE_URL) await integracao();
  else console.log('(sem DATABASE_URL: integração pulada)');
  console.log('TODOS OS TESTES DO IMPORTADOR PASSARAM');
})().catch((e) => { console.error('FALHOU:', e.message); process.exit(1); });
