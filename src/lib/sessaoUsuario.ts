import { API_BASE_MOTOS } from '@/lib/acessoDesenvolvimento';

/**
 * Sessão do login Neon (0.7.0): usuários e sessões moram no banco
 * `motos` (usuarios_login/sessoes_login), sem Supabase. O navegador
 * guarda só o token da sessão (localStorage, para continuar logado
 * ao recarregar) e o perfil público; a senha nunca fica guardada e
 * o banco guarda só o hash do token. A API confere a sessão a cada
 * chamada pelo header X-User-Token.
 */

export interface UsuarioLogin {
  id: string;
  email: string;
  nome: string;
  perfil: 'admin' | 'cliente';
  role: 'admin' | 'user';
  user_metadata: { name: string };
}

const TOKEN_KEY = 'motos-sessao-token';
const USUARIO_KEY = 'motos-sessao-usuario';
export const SESSAO_USUARIO_EVENT = 'motos-sessao-usuario';

function avisar() {
  try {
    window.dispatchEvent(new Event(SESSAO_USUARIO_EVENT));
  } catch { /* sem window */ }
}

export function lerTokenSessao(): string {
  try {
    return localStorage.getItem(TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

export function lerUsuarioSessao(): UsuarioLogin | null {
  try {
    const bruto = localStorage.getItem(USUARIO_KEY);
    if (!bruto) return null;
    const u = JSON.parse(bruto) as UsuarioLogin;
    return u && u.id && u.email ? u : null;
  } catch {
    return null;
  }
}

export function guardarSessao(token: string, usuario: UsuarioLogin) {
  try {
    localStorage.setItem(TOKEN_KEY, token);
    localStorage.setItem(USUARIO_KEY, JSON.stringify(usuario));
  } catch { /* localStorage indisponível */ }
  avisar();
}

export function limparSessao() {
  try {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USUARIO_KEY);
    localStorage.removeItem('e_moto_admin_uid');
  } catch { /* localStorage indisponível */ }
  avisar();
}

export async function headersSessaoUsuario(): Promise<Record<string, string>> {
  const token = lerTokenSessao();
  return token ? { 'X-User-Token': token } : {};
}

interface RespostaAuth {
  ok?: boolean;
  erro?: string;
  user?: UsuarioLogin;
  isAdmin?: boolean;
  token?: string;
  mensagem?: string;
  temAdmin?: boolean;
  producao?: boolean;
  acessoDireto?: boolean;
}

async function chamarAuth(
  caminho: string,
  corpo?: Record<string, unknown>,
  headersExtra: Record<string, string> = {},
): Promise<{ dados: RespostaAuth; status: number }> {
  const token = lerTokenSessao();
  const r = await fetch(API_BASE_MOTOS + caminho, {
    method: corpo ? 'POST' : 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { 'X-User-Token': token } : {}),
      ...headersExtra,
    },
    body: corpo ? JSON.stringify(corpo) : undefined,
  });
  const dados = (await r.json().catch(() => ({}))) as RespostaAuth;
  return { dados, status: r.status };
}

function erroDe(dados: RespostaAuth, status: number): string {
  return dados.erro || ('A API do Motos03 recusou (HTTP ' + status + ').');
}

/** Estado do login: já existe admin recadastrado? produção ligada? */
export async function estadoLogin(): Promise<{
  temAdmin: boolean;
  producao: boolean;
  acessoDireto: boolean;
} | null> {
  try {
    const { dados, status } = await chamarAuth('/api/auth/estado');
    if (status !== 200) return null;
    return {
      temAdmin: Boolean(dados.temAdmin),
      producao: Boolean(dados.producao),
      acessoDireto: Boolean(dados.acessoDireto),
    };
  } catch {
    return null;
  }
}

/** Confere a sessão guardada na API; null = visitante/sessão vencida. */
export async function conferirSessao(): Promise<UsuarioLogin | null> {
  if (!lerTokenSessao()) return null;
  try {
    const { dados, status } = await chamarAuth('/api/auth/eu');
    if (status !== 200 || !dados.user) {
      limparSessao();
      return null;
    }
    try {
      localStorage.setItem(USUARIO_KEY, JSON.stringify(dados.user));
    } catch { /* segue com o que veio */ }
    return dados.user;
  } catch {
    // Sem rede: mantém o perfil guardado para a tela não piscar;
    // a API continua conferindo o token em cada chamada de dados.
    return lerUsuarioSessao();
  }
}

export async function entrarLogin(
  email: string,
  senha: string,
): Promise<{ usuario: UsuarioLogin | null; erro: string | null }> {
  try {
    const { dados, status } = await chamarAuth('/api/auth/login', { email, senha });
    if (status !== 200 || !dados.user || !dados.token)
      return { usuario: null, erro: erroDe(dados, status) };
    guardarSessao(dados.token, dados.user);
    return { usuario: dados.user, erro: null };
  } catch (e) {
    return { usuario: null, erro: 'Não consegui falar com a API do Motos03: ' +
      (e instanceof Error ? e.message : String(e)) };
  }
}

export async function cadastrarLogin(
  nome: string,
  email: string,
  senha: string,
): Promise<{ usuario: UsuarioLogin | null; erro: string | null }> {
  try {
    const { dados, status } = await chamarAuth('/api/auth/cadastro', { nome, email, senha });
    if (status !== 200 || !dados.user || !dados.token)
      return { usuario: null, erro: erroDe(dados, status) };
    guardarSessao(dados.token, dados.user);
    return { usuario: dados.user, erro: null };
  } catch (e) {
    return { usuario: null, erro: 'Não consegui falar com a API do Motos03: ' +
      (e instanceof Error ? e.message : String(e)) };
  }
}

/**
 * Recadastra o administrador (migração do login antigo): define nome,
 * e-mail e a senha que o Renato escolher — sem senha padrão. Exige
 * autoridade: passe de desenvolvimento (desenvolvimento) ou token
 * Admin letra A / sessão de admin (produção). Os headers de acesso
 * vão junto; a API decide.
 */
export async function recadastrarAdmin(
  nome: string,
  email: string,
  senha: string,
  headersAcesso: Record<string, string>,
): Promise<{ usuario: UsuarioLogin | null; erro: string | null; mensagem?: string }> {
  try {
    const { dados, status } = await chamarAuth(
      '/api/auth/recadastrar-admin', { nome, email, senha }, headersAcesso);
    if (status !== 200 || !dados.user || !dados.token)
      return { usuario: null, erro: erroDe(dados, status) };
    guardarSessao(dados.token, dados.user);
    return { usuario: dados.user, erro: null, mensagem: dados.mensagem };
  } catch (e) {
    return { usuario: null, erro: 'Não consegui falar com a API do Motos03: ' +
      (e instanceof Error ? e.message : String(e)) };
  }
}

export async function sairLogin(): Promise<void> {
  try {
    await chamarAuth('/api/auth/sair', {});
  } catch { /* encerra local mesmo sem rede */ }
  limparSessao();
}
