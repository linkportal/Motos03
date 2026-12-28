/**
 * Acesso direto de desenvolvimento (padrão Renato).
 *
 * Em desenvolvimento (interruptor de produção desligado em
 * Admin → Chaves e Configurações), a tela de login mostra o botão
 * "Acesso direto (desenvolvimento)": ele pede o passe à API
 * (POST /api/acesso-direto), guarda o passe só nesta sessão do
 * navegador (sessionStorage, igual ao token Admin) e o Admin abre
 * sem senha. As chamadas Admin levam o passe no header
 * X-Acesso-Desenvolvimento; a API confere assinatura, validade
 * (12h) e o modo a cada chamada — ligou produção, o passe para de
 * valer na hora e o botão some da tela de login.
 *
 * O passe NÃO substitui o token Admin (letra A) para salvar chave,
 * aplicar nas plataformas ou mexer no interruptor de produção:
 * isso continua pedindo o token de verdade, como a API exige.
 */

export const API_BASE_MOTOS = (
  (import.meta.env.VITE_MOTOS_API_URL as string) ||
  'https://motos03.linkportal.workers.dev'
).replace(/\/+$/, '');

export const PASSE_DESENVOLVIMENTO_KEY = 'motos-acesso-desenvolvimento';
export const ACESSO_DESENVOLVIMENTO_EVENT = 'motos-acesso-desenvolvimento';

export interface ModoProjeto {
  producao: boolean;
  desenvolvimento: boolean;
  acessoDireto: boolean;
}

function avisarMudanca() {
  try {
    window.dispatchEvent(new Event(ACESSO_DESENVOLVIMENTO_EVENT));
  } catch { /* sem window (SSR/teste) */ }
}

export function lerPasseDesenvolvimento(): string {
  try {
    return sessionStorage.getItem(PASSE_DESENVOLVIMENTO_KEY) || '';
  } catch {
    return '';
  }
}

export function guardarPasseDesenvolvimento(passe: string) {
  try {
    if (passe) sessionStorage.setItem(PASSE_DESENVOLVIMENTO_KEY, passe);
    else sessionStorage.removeItem(PASSE_DESENVOLVIMENTO_KEY);
  } catch { /* sessionStorage indisponível */ }
  avisarMudanca();
}

export function limparPasseDesenvolvimento() {
  guardarPasseDesenvolvimento('');
}

/**
 * O passe guardado ainda está dentro da validade? Só lê o prazo
 * escrito nele (a assinatura quem confere é a API, a cada chamada).
 * Serve para o AdminGuard abrir direto ao recarregar a página,
 * sem esperar rede.
 */
export function passeDesenvolvimentoValido(): boolean {
  const passe = lerPasseDesenvolvimento();
  if (!passe) return false;
  try {
    const corpo = passe.split('.')[0];
    const json = atob(corpo.replace(/-/g, '+').replace(/_/g, '/'));
    const dados = JSON.parse(json) as { tipo?: string; exp?: number };
    return dados.tipo === 'desenvolvimento' && typeof dados.exp === 'number' && dados.exp > Date.now();
  } catch {
    return false;
  }
}

/** Headers de credencial Admin para chamadas à API (token e/ou passe). */
export function headersAcessoAdmin(): Record<string, string> {
  const headers: Record<string, string> = {};
  try {
    const token = sessionStorage.getItem('motos-admin-token');
    if (token) headers['X-Admin-Token'] = token;
  } catch { /* sessionStorage indisponível */ }
  const passe = lerPasseDesenvolvimento();
  if (passe) headers['X-Acesso-Desenvolvimento'] = passe;
  return headers;
}

/** GET /api/modo — null se a API não responder (botão fica escondido). */
export async function consultarModo(): Promise<ModoProjeto | null> {
  try {
    const r = await fetch(API_BASE_MOTOS + '/api/modo');
    if (!r.ok) return null;
    const dados = (await r.json().catch(() => null)) as Partial<ModoProjeto> | null;
    if (!dados) return null;
    return {
      producao: Boolean(dados.producao),
      desenvolvimento: Boolean(dados.desenvolvimento),
      acessoDireto: Boolean(dados.acessoDireto),
    };
  } catch {
    return null;
  }
}

/**
 * Pede o passe à API e guarda na sessão. Devolve null se deu certo
 * ou a mensagem de erro (fixa, para mostrar na tela).
 */
let garantindoPasse: Promise<void> | null = null;

/**
 * Nas telas do Admin, em desenvolvimento, pede o passe sozinha ao
 * abrir (igual ao Dinka02): quem entra pelo login real, sem clicar
 * no botão "Acesso direto", também lê as tabelas protegidas
 * (contatos, financeiro, B2B, WhatsApp) em vez de ver tela vazia
 * ou erro de permissão. Fora do /admin não pede nada; em produção
 * a API recusa e nada muda.
 */
export function garantirPasseDesenvolvimento(): Promise<void> {
  if (passeDesenvolvimentoValido()) return Promise.resolve();
  try {
    if (!window.location.pathname.startsWith('/admin')) return Promise.resolve();
  } catch {
    return Promise.resolve();
  }
  if (!garantindoPasse) {
    garantindoPasse = (async () => {
      const modo = await consultarModo();
      if (modo?.acessoDireto && !passeDesenvolvimentoValido()) {
        await obterPasseDesenvolvimento();
      }
    })().finally(() => { garantindoPasse = null; });
  }
  return garantindoPasse;
}

export async function obterPasseDesenvolvimento(): Promise<string | null> {
  try {
    const r = await fetch(API_BASE_MOTOS + '/api/acesso-direto', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    const dados = (await r.json().catch(() => null)) as { acesso?: string; erro?: string } | null;
    if (!r.ok || !dados?.acesso) {
      limparPasseDesenvolvimento();
      return dados?.erro || ('A API recusou o acesso direto (HTTP ' + r.status + ').');
    }
    guardarPasseDesenvolvimento(String(dados.acesso));
    return null;
  } catch (e) {
    return 'Não consegui falar com a API do Motos03 (' + API_BASE_MOTOS + '): ' +
      (e instanceof Error ? e.message : String(e));
  }
}
