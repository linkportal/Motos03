// motos03-api — ABSORVIDO pelo motos03 em 27/12/2026 (0.5.0, padrão
// nomeNN: site+API no Worker `motos03`, sem "-api").
// Este endereço antigo só redireciona (308, preserva método e corpo)
// para o mesmo caminho em motos03, para nenhum link salvo quebrar.
// Sem secrets e sem banco: a API de verdade é o motos03.
// Dependências conferidas antes de desligar: front e-motos.net.br
// apontando p/ motos03, Dinka02 binding API_MOTOS03 -> motos03 e
// VFP05 binding API_EXTERNA_MOTOS03 -> motos03.
export default {
  async fetch(req) {
    const url = new URL(req.url);
    const destino = 'https://motos03.linkportal.workers.dev' +
      url.pathname + url.search;
    return Response.redirect(destino, 308);
  },
};
