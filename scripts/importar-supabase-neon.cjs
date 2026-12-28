// Importador Supabase -> Neon (Motos03). Preserva os ids, confere as
// contagens e o produto 29 dos dois lados. Campos que o Neon não tem
// como coluna caem em `dados` JSONB — nada se perde.
//
// Fontes (uma das duas):
//   1) Pasta de exportação:  node scripts/importar-supabase-neon.cjs --dir <pasta>
//      com um arquivo por tabela: <tabela>.json (array de linhas) ou
//      <tabela>.csv (exportado do painel do Supabase/Readdy).
//   2) API REST do Supabase: SUPABASE_URL=... SUPABASE_SERVICE_KEY=...
//      node scripts/importar-supabase-neon.cjs --supabase
//      (chave só por variável de ambiente; nunca no código nem no chat)
//
// Destino: DATABASE_URL do projeto Neon `motos` (só por ambiente).
// Sem --aplicar é simulação (dry-run): só lê e confere, não grava nada.
// Com --aplicar grava com upsert por id (rodar de novo não duplica) e
// ajusta as sequências de id para continuar depois do maior id importado.
'use strict';

const fs = require('fs');
const path = require('path');

// Mesmas tabelas de db/schema-neon.sql. `configurar` nunca entra aqui.
const TABELAS = ('carts channel_sites competitor_price_history competitor_products competitors contacts cost_closings cost_revaluations crm_deals crm_interactions crm_pipeline_stages crm_tasks finance_accounts finance_transactions import_trackings marketing_posts order_headers order_items payable_installments payables payment_conditions product_categories product_channel_links product_cost_movements product_items product_skus product_suppliers product_variants product_custom_fields product_custom_values purchase_order_items purchase_orders receivable_installments receivables referrals settings stock_valuation_layers supplier_listings suppliers tax_profiles sync_history sales_channels users promotions blog_posts videos coupons cart_recovery fulfillment_processed import_orders import_order_items channel_site_code_versions').split(' ');

const IDENT = /^[a-z_][a-z0-9_]*$/;

// ---------- CSV simples (aspas, vírgula, quebra de linha dentro de aspas) ----------
function parseCsv(texto) {
  const linhas = [];
  let campo = ''; let linha = []; let aspas = false;
  const s = String(texto).replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (aspas) {
      if (ch === '"' && s[i + 1] === '"') { campo += '"'; i++; }
      else if (ch === '"') aspas = false;
      else campo += ch;
    } else if (ch === '"') aspas = true;
    else if (ch === ',') { linha.push(campo); campo = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      linha.push(campo); campo = '';
      if (linha.some((c) => c !== '')) linhas.push(linha);
      linha = [];
    } else campo += ch;
  }
  linha.push(campo);
  if (linha.some((c) => c !== '')) linhas.push(linha);
  if (!linhas.length) return [];
  const cabecalho = linhas[0].map((c) => c.trim());
  return linhas.slice(1).map((cols) => {
    const obj = {};
    cabecalho.forEach((nome, i) => { obj[nome] = converterCsv(cols[i]); });
    return obj;
  });
}

function converterCsv(valor) {
  if (valor === undefined || valor === '') return null;
  if (valor === 'true') return true;
  if (valor === 'false') return false;
  if (/^-?\d+(\.\d+)?$/.test(valor) && !/^0\d/.test(valor)) return Number(valor);
  if ((valor.startsWith('{') && valor.endsWith('}')) || (valor.startsWith('[') && valor.endsWith(']'))) {
    try { return JSON.parse(valor); } catch { return valor; }
  }
  return valor;
}

// ---------- transformação linha origem -> colunas destino ----------
function transformarLinha(linha, colunas) {
  const campos = {};
  const extras = {};
  for (const [k, v] of Object.entries(linha || {})) {
    if (k === 'dados' && v && typeof v === 'object' && !Array.isArray(v)) Object.assign(extras, v);
    else if (colunas.has(k)) campos[k] = (v !== null && typeof v === 'object') ? JSON.stringify(v) : v;
    else extras[k] = v;
  }
  if (Object.keys(extras).length && colunas.has('dados')) {
    const atuais = campos.dados ? JSON.parse(campos.dados) : {};
    campos.dados = JSON.stringify(Object.assign({}, atuais, extras));
  }
  return campos;
}

function montarUpsert(schema, tabela, campos) {
  const nomes = Object.keys(campos);
  const marcas = nomes.map((_, i) => '$' + (i + 1));
  let query = 'insert into ' + schema + '.' + tabela +
    ' (' + nomes.join(', ') + ') values (' + marcas.join(', ') + ')';
  if (nomes.includes('id')) {
    const atualiza = nomes.filter((n) => n !== 'id')
      .map((n) => n + ' = excluded.' + n);
    query += ' on conflict (id) do ' +
      (atualiza.length ? 'update set ' + atualiza.join(', ') : 'nothing');
  }
  return { query, params: nomes.map((n) => campos[n]) };
}

// ---------- Neon via endpoint SQL HTTP ----------
function criarSql(databaseUrl) {
  const host = new URL(databaseUrl).host;
  return async function sql(query, params) {
    const r = await fetch('https://' + host + '/sql', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Neon-Connection-String': databaseUrl },
      body: JSON.stringify({ query, params: params || [] }),
    });
    const dados = await r.json().catch(() => null);
    if (!r.ok) throw new Error((dados && (dados.message || dados.error)) || ('Neon HTTP ' + r.status));
    return (dados && dados.rows) || [];
  };
}

// ---------- fontes ----------
function lerPasta(dir) {
  const fonte = {};
  for (const tabela of TABELAS) {
    const json = path.join(dir, tabela + '.json');
    const csv = path.join(dir, tabela + '.csv');
    if (fs.existsSync(json)) {
      const dados = JSON.parse(fs.readFileSync(json, 'utf8'));
      fonte[tabela] = Array.isArray(dados) ? dados : (dados.rows || dados.data || []);
    } else if (fs.existsSync(csv)) {
      fonte[tabela] = parseCsv(fs.readFileSync(csv, 'utf8'));
    }
  }
  return fonte;
}

async function lerSupabase(url, chave) {
  const fonte = {};
  for (const tabela of TABELAS) {
    const linhas = [];
    for (let de = 0; ; de += 1000) {
      const r = await fetch(url.replace(/\/+$/, '') + '/rest/v1/' + tabela + '?select=*', {
        headers: {
          apikey: chave, Authorization: 'Bearer ' + chave,
          Range: de + '-' + (de + 999), 'Range-Unit': 'items',
        },
      });
      if (r.status === 404) break; // tabela não existe na origem
      if (!r.ok) throw new Error('Supabase REST ' + tabela + ': HTTP ' + r.status);
      const lote = await r.json();
      linhas.push(...lote);
      if (lote.length < 1000) break;
    }
    if (linhas.length) fonte[tabela] = linhas;
  }
  return fonte;
}

// ---------- importação ----------
async function importar({ fonte, sql, schema, aplicar, log }) {
  const dizer = log || ((m) => console.log(m));
  if (!IDENT.test(schema)) throw new Error('Schema inválido: ' + schema);
  const resumo = { aplicar: Boolean(aplicar), schema, tabelas: {}, produto29: null };

  for (const tabela of TABELAS) {
    const linhas = fonte[tabela];
    if (!linhas) continue;
    const colsRows = await sql(
      'select column_name from information_schema.columns where table_schema=$1 and table_name=$2',
      [schema, tabela]);
    const colunas = new Set(colsRows.map((r) => r.column_name));
    if (!colunas.size) throw new Error('Tabela destino não existe: ' + schema + '.' + tabela +
      ' (aplique db/schema-neon.sql antes)');
    const ids = linhas.map((l) => l.id).filter((id) => id !== null && id !== undefined);
    dizer(tabela + ': ' + linhas.length + ' linha(s) na origem' +
      (ids.length ? ', ids ' + Math.min(...ids) + '…' + Math.max(...ids) : ''));

    if (aplicar) {
      for (const linha of linhas) {
        const { query, params } = montarUpsert(schema, tabela, transformarLinha(linha, colunas));
        await sql(query, params);
      }
      if (colunas.has('id')) {
        await sql("select setval(pg_get_serial_sequence($1, 'id'), " +
          'coalesce((select max(id) from ' + schema + '.' + tabela + '), 1))',
          [schema + '.' + tabela]).catch(() => []);
      }
    }

    // Conferência: quantos ids da origem já estão no destino.
    let presentes = 0;
    if (ids.length) {
      const rows = await sql(
        'select count(*)::int as n from ' + schema + '.' + tabela + ' where id = any($1::bigint[])',
        ['{' + ids.join(',') + '}']);
      presentes = rows[0].n;
    }
    const total = await sql('select count(*)::int as n from ' + schema + '.' + tabela, []);
    resumo.tabelas[tabela] = {
      origem: linhas.length, idsPresentesNoDestino: presentes, totalDestino: total[0].n,
      ok: aplicar ? presentes === ids.length : undefined,
    };
    dizer('  destino: ' + presentes + '/' + ids.length + ' ids presentes, total ' + total[0].n +
      (aplicar ? '' : ' (simulação, nada gravado)'));
  }

  // Produto 29: o marco de conferência combinado com o Renato.
  const origem29 = (fonte.product_items || []).find((p) => Number(p.id) === 29) || null;
  const destino29 = await sql(
    'select id, name, price from ' + schema + '.product_items where id = 29', [])
    .then((r) => r[0] || null).catch(() => null);
  resumo.produto29 = {
    origem: origem29 ? { id: 29, name: origem29.name ?? null, price: origem29.price ?? null } : null,
    destino: destino29,
    confere: Boolean(origem29 && destino29 &&
      String(origem29.name ?? '') === String(destino29.name ?? '') &&
      Number(origem29.price ?? 0) === Number(destino29.price ?? 0)),
  };
  dizer('produto 29: origem=' + JSON.stringify(resumo.produto29.origem) +
    ' destino=' + JSON.stringify(resumo.produto29.destino) +
    ' confere=' + resumo.produto29.confere);
  return resumo;
}

async function main() {
  const args = process.argv.slice(2);
  const aplicar = args.includes('--aplicar');
  const dirIdx = args.indexOf('--dir');
  const schema = process.env.IMPORT_SCHEMA || 'public';
  if (!process.env.DATABASE_URL) {
    console.error('Falta DATABASE_URL (projeto Neon motos) no ambiente. Nunca cole no chat/código.');
    process.exit(2);
  }
  let fonte;
  if (dirIdx >= 0) fonte = lerPasta(args[dirIdx + 1]);
  else if (args.includes('--supabase')) {
    if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_KEY) {
      console.error('Faltam SUPABASE_URL e SUPABASE_SERVICE_KEY no ambiente.');
      process.exit(2);
    }
    fonte = await lerSupabase(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);
  } else {
    console.error('Uso: --dir <pasta exportada> | --supabase   [--aplicar]');
    process.exit(2);
  }
  const tabelas = Object.keys(fonte);
  console.log('Fonte: ' + tabelas.length + ' tabela(s) com dados: ' + tabelas.join(', '));
  console.log(aplicar ? 'MODO APLICAR: gravando no Neon…' : 'SIMULAÇÃO (dry-run): nada será gravado. Use --aplicar para gravar.');
  const resumo = await importar({ fonte, sql: criarSql(process.env.DATABASE_URL), schema, aplicar });
  console.log(JSON.stringify(resumo, null, 2));
}

if (require.main === module) {
  main().catch((e) => { console.error('FALHOU:', e.message); process.exit(1); });
}

module.exports = { TABELAS, parseCsv, transformarLinha, montarUpsert, criarSql, lerPasta, importar };
