// Motos03 API — servidor local (Node, sem dependências) + gerador do Worker.
// Uso local:  DATABASE_URL=... ADMIN_TOKEN=... node api/server.cjs   (porta 3403)
// Nuvem:      montarWorker() gera o Worker com o mesmo núcleo (api/core.cjs);
//             DATABASE_URL e ADMIN_TOKEN entram como secrets do Worker.
'use strict';

const fs = require('fs');
const http = require('http');
const path = require('path');
const { tratar, VERSAO } = require('./core.cjs');

const PORTA = parseInt(process.env.PORT, 10) || 3403;

function montarWorker() {
  const nucleo = fs.readFileSync(path.join(__dirname, 'core.cjs'), 'utf8')
    .replace(/if \(typeof module !== 'undefined'[\s\S]*$/, '');
  const canais = fs.readFileSync(path.join(__dirname, 'canais.cjs'), 'utf8')
    .replace(/if \(typeof module !== 'undefined'[\s\S]*?\n\}\n/, '');
  return '// Motos03 API Worker ' + VERSAO + ' — gerado por api/server.cjs (montarWorker). Não edite aqui.\n' +
    canais + '\n' + nucleo +
    '\nexport default { fetch: (req, env) => tratar(req, env) };\n';
}

if (require.main === module) {
  const env = { DATABASE_URL: process.env.DATABASE_URL, ADMIN_TOKEN: process.env.ADMIN_TOKEN,
    CHAVE_INTERNA: process.env.CHAVE_INTERNA };
  const servidor = http.createServer(async (req, res) => {
    const partes = [];
    for await (const p of req) partes.push(p);
    const corpo = Buffer.concat(partes);
    const pedido = new Request('http://localhost:' + PORTA + req.url, {
      method: req.method,
      headers: req.headers,
      body: ['GET', 'HEAD'].includes(req.method) ? undefined : corpo,
    });
    const resposta = await tratar(pedido, env);
    res.writeHead(resposta.status, Object.fromEntries(resposta.headers.entries()));
    res.end(Buffer.from(await resposta.arrayBuffer()));
  });
  servidor.listen(PORTA, '0.0.0.0', () => {
    console.log('Motos03 API ' + VERSAO + ' em http://localhost:' + PORTA +
      ' | banco: ' + (env.DATABASE_URL ? 'DATABASE_URL presente' : 'SEM DATABASE_URL') +
      ' | escrita: ' + (env.ADMIN_TOKEN ? 'com token Admin' : 'desligada'));
  });
}

module.exports = { montarWorker };
