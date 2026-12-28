import { useEffect, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import Navbar from '@/components/feature/Navbar';
import Footer from '@/components/feature/Footer';
import { useAuth } from '@/hooks/useAuth';
import {
  consultarModo,
  headersAcessoAdmin,
  obterPasseDesenvolvimento,
} from '@/lib/acessoDesenvolvimento';
import { trackCompleteRegistration } from '@/lib/tracking';
import { estadoLogin, recadastrarAdmin } from '@/lib/sessaoUsuario';

export default function AuthPage() {
  const [tab, setTab] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [successMsg, setSuccessMsg] = useState('');
  const [mostrarSenha, setMostrarSenha] = useState(false);
  // Desenvolvimento (produção desligada): mostra o botão de acesso
  // direto sem senha. Em produção o botão some.
  const [acessoDiretoDisponivel, setAcessoDiretoDisponivel] = useState(false);
  const [entrandoDireto, setEntrandoDireto] = useState(false);
  // Recadastro do administrador (login Neon, sem senha padrão): aparece
  // enquanto nenhum admin foi recadastrado; depois, continua acessível
  // pelo link discreto (redefinir a senha do admin exige autoridade).
  const [temAdmin, setTemAdmin] = useState<boolean | null>(null);
  const [mostrarRecadastro, setMostrarRecadastro] = useState(false);
  const [tokenAdmin, setTokenAdmin] = useState('');
  const [mostrarToken, setMostrarToken] = useState(false);

  const { signIn, signUp, user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();

  useEffect(() => {
    let vivo = true;
    consultarModo().then((modo) => {
      if (vivo) setAcessoDiretoDisponivel(Boolean(modo?.acessoDireto));
    });
    estadoLogin().then((estado) => {
      if (!vivo || !estado) return;
      setTemAdmin(estado.temAdmin);
      if (!estado.temAdmin) setMostrarRecadastro(true);
    });
    return () => { vivo = false; };
  }, []);

  const entrarDireto = async () => {
    setError('');
    setEntrandoDireto(true);
    const erro = await obterPasseDesenvolvimento();
    setEntrandoDireto(false);
    if (erro) {
      setError(erro);
      // Se a API recusou porque entrou em produção, o botão some.
      consultarModo().then((modo) => setAcessoDiretoDisponivel(Boolean(modo?.acessoDireto)));
      return;
    }
    const deOndeVeio = (location.state as { from?: string } | null)?.from;
    navigate(deOndeVeio && deOndeVeio.startsWith('/admin') ? deOndeVeio : '/admin', { replace: true });
  };

  if (user) {
    const redirect = searchParams.get('redirect') || '/meus-pedidos';
    navigate(redirect, { replace: true });
    return null;
  }

  const handleLogin = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    const result = await signIn(email, password);
    setSubmitting(false);
    if (result.error) {
      setError(result.error);
      return;
    }
    if (result.isAdmin) {
      navigate('/admin', { replace: true });
      return;
    }
    const redirect = searchParams.get('redirect') || '/meus-pedidos';
    navigate(redirect, { replace: true });
  };

  const handleRecadastrarAdmin = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');
    if (!name.trim()) {
      setError('Informe o nome do administrador.');
      return;
    }
    if (password.length < 8) {
      setError('A senha do administrador precisa ter pelo menos 8 caracteres.');
      return;
    }
    setSubmitting(true);
    // Autoridade: em desenvolvimento o passe é pedido na hora; em
    // produção vale o token Admin (letra A) colado no campo abaixo
    // ou uma sessão de admin já aberta. A API confere tudo.
    if (acessoDiretoDisponivel) await obterPasseDesenvolvimento();
    const headers = headersAcessoAdmin();
    if (tokenAdmin.trim()) headers['X-Admin-Token'] = tokenAdmin.trim();
    const result = await recadastrarAdmin(name.trim(), email, password, headers);
    setSubmitting(false);
    if (result.erro || !result.usuario) {
      setError(result.erro || 'Não consegui recadastrar o administrador.');
      return;
    }
    setTemAdmin(true);
    setSuccessMsg(result.mensagem || 'Administrador recadastrado.');
    navigate('/admin', { replace: true });
  };

  const handleRegister = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');
    if (password.length < 8) {
      setError('A senha deve ter pelo menos 8 caracteres.');
      return;
    }
    setSubmitting(true);
    const result = await signUp(email, password, name);
    setSubmitting(false);
    if (result.error) {
      setError(result.error);
    } else {
      trackCompleteRegistration();
      setSuccessMsg('Conta criada e login feito. Bem-vindo(a)!');
      const redirect = searchParams.get('redirect') || '/meus-pedidos';
      navigate(redirect, { replace: true });
    }
  };

  return (
    <div className="min-h-screen bg-background-50">
      <Navbar />
      <main className="pt-16 md:pt-18 flex items-center justify-center min-h-[calc(100vh-64px)] px-4">
        <div className="w-full max-w-md">
          <div className="bg-background-50 border border-background-200/70 rounded-lg p-6 md:p-8">
            <h1 className="font-heading font-bold text-2xl text-foreground-900 text-center mb-1">
              {tab === 'login' ? 'Entrar' : 'Criar Conta'}
            </h1>
            <p className="text-sm text-foreground-500 text-center mb-6">
              {tab === 'login'
                ? 'Acesse sua conta para acompanhar seus pedidos.'
                : 'Cadastre-se para gerenciar suas compras.'}
            </p>

            <div className="flex bg-background-100 rounded-full p-1 mb-6">
              <button
                type="button"
                onClick={() => { setTab('login'); setError(''); setSuccessMsg(''); }}
                className={`flex-1 py-2 text-xs font-semibold rounded-full transition-all whitespace-nowrap cursor-pointer ${
                  tab === 'login'
                    ? 'bg-primary-500 text-background-50'
                    : 'text-foreground-500 hover:text-foreground-700'
                }`}
              >
                Entrar
              </button>
              <button
                type="button"
                onClick={() => { setTab('register'); setError(''); setSuccessMsg(''); }}
                className={`flex-1 py-2 text-xs font-semibold rounded-full transition-all whitespace-nowrap cursor-pointer ${
                  tab === 'register'
                    ? 'bg-primary-500 text-background-50'
                    : 'text-foreground-500 hover:text-foreground-700'
                }`}
              >
                Criar Conta
              </button>
            </div>

            {tab === 'login' ? (
              <form onSubmit={handleLogin}>
                <div className="space-y-4">
                  <div>
                    <label htmlFor="login-email" className="block text-xs font-medium text-foreground-600 mb-1.5">E-mail</label>
                    <input
                      id="login-email"
                      name="email"
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className="w-full px-3 py-2.5 text-sm bg-background-50 border border-background-200/70 rounded-lg focus:outline-none focus:border-primary-400 text-foreground-900 placeholder:text-foreground-400"
                      placeholder="seu@email.com"
                    />
                  </div>
                  <div>
                    <label htmlFor="login-password" className="block text-xs font-medium text-foreground-600 mb-1.5">Senha</label>
                    <div className="relative">
                      <input
                        id="login-password"
                        name="password"
                        type={mostrarSenha ? 'text' : 'password'}
                        required
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        className="w-full px-3 py-2.5 pr-11 text-sm bg-background-50 border border-background-200/70 rounded-lg focus:outline-none focus:border-primary-400 text-foreground-900 placeholder:text-foreground-400"
                        placeholder="••••••••"
                      />
                      <button
                        type="button"
                        onClick={() => setMostrarSenha((v) => !v)}
                        aria-label={mostrarSenha ? 'Ocultar a senha' : 'Mostrar a senha (olhinho)'}
                        title={mostrarSenha ? 'Ocultar a senha' : 'Mostrar a senha'}
                        className="absolute right-1 top-1/2 -translate-y-1/2 w-9 h-9 flex items-center justify-center text-foreground-500 hover:text-foreground-800 cursor-pointer"
                      >
                        <i className={`${mostrarSenha ? 'ri-eye-off-line' : 'ri-eye-line'} text-lg`}></i>
                      </button>
                    </div>
                  </div>
                </div>

                {error && (
                  <div className="mt-4 bg-accent-50 border border-accent-200/60 rounded-lg p-3 select-text">
                    <p className="text-xs text-accent-700">{error}</p>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full mt-6 px-5 py-3 bg-primary-500 text-background-50 text-sm font-semibold rounded-lg hover:bg-primary-600 disabled:opacity-60 disabled:cursor-not-allowed transition-colors whitespace-nowrap cursor-pointer flex items-center justify-center gap-2"
                >
                  {submitting ? (
                    <>
                      <span className="w-4 h-4 flex items-center justify-center animate-spin">
                        <i className="ri-loader-4-line"></i>
                      </span>
                      Entrando...
                    </>
                  ) : (
                    'Entrar'
                  )}
                </button>

                {acessoDiretoDisponivel && (
                  <>
                    <div className="flex items-center gap-3 mt-6" aria-hidden="true">
                      <span className="flex-1 border-t border-background-200/70"></span>
                      <span className="text-xs text-foreground-400">ou</span>
                      <span className="flex-1 border-t border-background-200/70"></span>
                    </div>
                    <button
                      type="button"
                      onClick={() => void entrarDireto()}
                      disabled={entrandoDireto}
                      className="w-full mt-4 px-5 py-3 border border-primary-500 text-primary-700 text-sm font-semibold rounded-lg hover:bg-primary-50 disabled:opacity-60 disabled:cursor-not-allowed transition-colors whitespace-nowrap cursor-pointer flex items-center justify-center gap-2"
                    >
                      {entrandoDireto ? (
                        <>
                          <span className="w-4 h-4 flex items-center justify-center animate-spin">
                            <i className="ri-loader-4-line"></i>
                          </span>
                          Abrindo o Admin...
                        </>
                      ) : (
                        'Acesso direto (desenvolvimento)'
                      )}
                    </button>
                    <p className="mt-2 text-center text-xs text-foreground-400">
                      Sem senha enquanto o projeto está em desenvolvimento.
                      Ao ligar a produção em Admin → Chaves e Configurações, este botão some.
                    </p>
                  </>
                )}

                <p className="mt-4 text-center text-xs text-foreground-400">
                  Não tem conta?{' '}
                  <button
                    type="button"
                    onClick={() => { setTab('register'); setError(''); }}
                    className="text-primary-600 hover:text-primary-700 font-medium cursor-pointer"
                  >
                    Criar conta
                  </button>
                </p>
              </form>
            ) : (
              <form onSubmit={handleRegister}>
                <div className="space-y-4">
                  <div>
                    <label htmlFor="reg-name" className="block text-xs font-medium text-foreground-600 mb-1.5">Nome</label>
                    <input
                      id="reg-name"
                      name="name"
                      type="text"
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      className="w-full px-3 py-2.5 text-sm bg-background-50 border border-background-200/70 rounded-lg focus:outline-none focus:border-primary-400 text-foreground-900 placeholder:text-foreground-400"
                      placeholder="Seu nome completo"
                    />
                  </div>
                  <div>
                    <label htmlFor="reg-email" className="block text-xs font-medium text-foreground-600 mb-1.5">E-mail</label>
                    <input
                      id="reg-email"
                      name="reg_email"
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className="w-full px-3 py-2.5 text-sm bg-background-50 border border-background-200/70 rounded-lg focus:outline-none focus:border-primary-400 text-foreground-900 placeholder:text-foreground-400"
                      placeholder="seu@email.com"
                    />
                  </div>
                  <div>
                    <label htmlFor="reg-password" className="block text-xs font-medium text-foreground-600 mb-1.5">Senha</label>
                    <div className="relative">
                      <input
                        id="reg-password"
                        name="reg_password"
                        type={mostrarSenha ? 'text' : 'password'}
                        required
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        className="w-full px-3 py-2.5 pr-11 text-sm bg-background-50 border border-background-200/70 rounded-lg focus:outline-none focus:border-primary-400 text-foreground-900 placeholder:text-foreground-400"
                        placeholder="Mínimo 8 caracteres"
                      />
                      <button
                        type="button"
                        onClick={() => setMostrarSenha((v) => !v)}
                        aria-label={mostrarSenha ? 'Ocultar a senha' : 'Mostrar a senha (olhinho)'}
                        title={mostrarSenha ? 'Ocultar a senha' : 'Mostrar a senha'}
                        className="absolute right-1 top-1/2 -translate-y-1/2 w-9 h-9 flex items-center justify-center text-foreground-500 hover:text-foreground-800 cursor-pointer"
                      >
                        <i className={`${mostrarSenha ? 'ri-eye-off-line' : 'ri-eye-line'} text-lg`}></i>
                      </button>
                    </div>
                  </div>
                </div>

                {error && (
                  <div className="mt-4 bg-accent-50 border border-accent-200/60 rounded-lg p-3 select-text">
                    <p className="text-xs text-accent-700">{error}</p>
                  </div>
                )}

                {successMsg && (
                  <div className="mt-4 bg-primary-50 border border-primary-200/60 rounded-lg p-3">
                    <p className="text-xs text-primary-700">{successMsg}</p>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full mt-6 px-5 py-3 bg-primary-500 text-background-50 text-sm font-semibold rounded-lg hover:bg-primary-600 disabled:opacity-60 disabled:cursor-not-allowed transition-colors whitespace-nowrap cursor-pointer flex items-center justify-center gap-2"
                >
                  {submitting ? (
                    <>
                      <span className="w-4 h-4 flex items-center justify-center animate-spin">
                        <i className="ri-loader-4-line"></i>
                      </span>
                      Criando conta...
                    </>
                  ) : (
                    'Criar Conta'
                  )}
                </button>

                <p className="mt-4 text-center text-xs text-foreground-400">
                  Já tem conta?{' '}
                  <button
                    type="button"
                    onClick={() => { setTab('login'); setError(''); }}
                    className="text-primary-600 hover:text-primary-700 font-medium cursor-pointer"
                  >
                    Entrar
                  </button>
                </p>
              </form>
            )}
            {/* Recadastro do administrador: login Neon sem senha padrão.
                Enquanto nenhum admin foi recadastrado, o bloco já vem
                aberto; depois fica atrás do link discreto abaixo. */}
            {mostrarRecadastro ? (
              <form onSubmit={handleRecadastrarAdmin} className="mt-6 border-t border-background-200/70 pt-6">
                <h2 className="font-heading font-bold text-base text-foreground-900 mb-1">
                  Recadastrar o administrador
                </h2>
                <p className="text-xs text-foreground-500 mb-4">
                  {temAdmin === false
                    ? 'O login agora mora no banco Neon da loja e ainda não tem administrador recadastrado. Defina nome, e-mail e a senha que você quiser (mínimo 8 caracteres) — não existe senha padrão. '
                    : 'Redefina a senha do administrador com a senha que você quiser (mínimo 8 caracteres). '}
                  {acessoDiretoDisponivel
                    ? 'Em desenvolvimento, o acesso direto autoriza este recadastro.'
                    : 'Em produção, cole o token Admin (letra A) para autorizar.'}
                </p>
                <div className="space-y-4">
                  <div>
                    <label htmlFor="admin-name" className="block text-xs font-medium text-foreground-600 mb-1.5">Nome do administrador</label>
                    <input
                      id="admin-name"
                      name="admin_name"
                      type="text"
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      className="w-full px-3 py-2.5 text-sm bg-background-50 border border-background-200/70 rounded-lg focus:outline-none focus:border-primary-400 text-foreground-900 placeholder:text-foreground-400"
                      placeholder="Seu nome"
                    />
                  </div>
                  <div>
                    <label htmlFor="admin-email" className="block text-xs font-medium text-foreground-600 mb-1.5">E-mail do administrador</label>
                    <input
                      id="admin-email"
                      name="admin_email"
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className="w-full px-3 py-2.5 text-sm bg-background-50 border border-background-200/70 rounded-lg focus:outline-none focus:border-primary-400 text-foreground-900 placeholder:text-foreground-400"
                      placeholder="seu@email.com"
                    />
                  </div>
                  <div>
                    <label htmlFor="admin-password" className="block text-xs font-medium text-foreground-600 mb-1.5">Nova senha do administrador</label>
                    <div className="relative">
                      <input
                        id="admin-password"
                        name="admin_password"
                        type={mostrarSenha ? 'text' : 'password'}
                        required
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        className="w-full px-3 py-2.5 pr-11 text-sm bg-background-50 border border-background-200/70 rounded-lg focus:outline-none focus:border-primary-400 text-foreground-900 placeholder:text-foreground-400"
                        placeholder="Mínimo 8 caracteres"
                      />
                      <button
                        type="button"
                        onClick={() => setMostrarSenha((v) => !v)}
                        aria-label={mostrarSenha ? 'Ocultar a senha' : 'Mostrar a senha (olhinho)'}
                        title={mostrarSenha ? 'Ocultar a senha' : 'Mostrar a senha'}
                        className="absolute right-1 top-1/2 -translate-y-1/2 w-9 h-9 flex items-center justify-center text-foreground-500 hover:text-foreground-800 cursor-pointer"
                      >
                        <i className={`${mostrarSenha ? 'ri-eye-off-line' : 'ri-eye-line'} text-lg`}></i>
                      </button>
                    </div>
                  </div>
                  {!acessoDiretoDisponivel && (
                    <div>
                      <label htmlFor="admin-token" className="block text-xs font-medium text-foreground-600 mb-1.5">Token Admin (letra A)</label>
                      <div className="relative">
                        <input
                          id="admin-token"
                          name="admin_token"
                          type={mostrarToken ? 'text' : 'password'}
                          value={tokenAdmin}
                          onChange={(e) => setTokenAdmin(e.target.value)}
                          className="w-full px-3 py-2.5 pr-11 text-sm bg-background-50 border border-background-200/70 rounded-lg focus:outline-none focus:border-primary-400 text-foreground-900 placeholder:text-foreground-400"
                          placeholder="Cole o token da letra A"
                        />
                        <button
                          type="button"
                          onClick={() => setMostrarToken((v) => !v)}
                          aria-label={mostrarToken ? 'Ocultar o token' : 'Mostrar o token (olhinho)'}
                          title={mostrarToken ? 'Ocultar o token' : 'Mostrar o token'}
                          className="absolute right-1 top-1/2 -translate-y-1/2 w-9 h-9 flex items-center justify-center text-foreground-500 hover:text-foreground-800 cursor-pointer"
                        >
                          <i className={`${mostrarToken ? 'ri-eye-off-line' : 'ri-eye-line'} text-lg`}></i>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
                {error && tab === 'login' && (
                  <div className="mt-4 bg-accent-50 border border-accent-200/60 rounded-lg p-3 select-text">
                    <p className="text-xs text-accent-700">{error}</p>
                  </div>
                )}
                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full mt-6 px-5 py-3 border border-primary-500 text-primary-700 text-sm font-semibold rounded-lg hover:bg-primary-50 disabled:opacity-60 disabled:cursor-not-allowed transition-colors whitespace-nowrap cursor-pointer flex items-center justify-center gap-2"
                >
                  {submitting ? 'Recadastrando...' : 'Recadastrar e entrar no Admin'}
                </button>
                {temAdmin && (
                  <p className="mt-3 text-center text-xs text-foreground-400">
                    <button
                      type="button"
                      onClick={() => { setMostrarRecadastro(false); setError(''); }}
                      className="text-primary-600 hover:text-primary-700 font-medium cursor-pointer"
                    >
                      Fechar
                    </button>
                  </p>
                )}
              </form>
            ) : (
              <p className="mt-6 border-t border-background-200/70 pt-4 text-center text-xs text-foreground-400">
                É o administrador e perdeu a senha?{' '}
                <button
                  type="button"
                  onClick={() => { setMostrarRecadastro(true); setError(''); setSuccessMsg(''); }}
                  className="text-primary-600 hover:text-primary-700 font-medium cursor-pointer"
                >
                  Recadastrar o administrador
                </button>
              </p>
            )}
          </div>
        </div>
      </main>
      <Footer />
    </div>
  );
}