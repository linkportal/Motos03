import { createContext, useContext, useState, useEffect, type ReactNode } from 'react';
import {
  ACESSO_DESENVOLVIMENTO_EVENT,
  consultarModo,
  garantirPasseDesenvolvimento,
  limparPasseDesenvolvimento,
  passeDesenvolvimentoValido,
} from '@/lib/acessoDesenvolvimento';
import {
  SESSAO_USUARIO_EVENT,
  cadastrarLogin,
  conferirSessao,
  entrarLogin,
  lerUsuarioSessao,
  sairLogin,
  type UsuarioLogin,
} from '@/lib/sessaoUsuario';

/**
 * Login do Motos03 no Neon (0.7.0, sem Supabase): usuário/sessão em
 * usuarios_login/sessoes_login no banco `motos`. O perfil (admin ou
 * cliente) vem da própria sessão conferida na API — em produção, só
 * login de admin (ou token Admin) abre o Admin; em desenvolvimento,
 * o passe do botão "Acesso direto" continua valendo.
 */
export type User = UsuarioLogin;

interface AuthState {
  user: UsuarioLogin | null;
  loading: boolean;
  isAdmin: boolean;
}

interface AuthContextType extends AuthState {
  /** Passe de desenvolvimento válido nesta sessão (Admin sem senha). */
  acessoDesenvolvimento: boolean;
  signUp: (email: string, password: string, name: string) => Promise<{ error: string | null }>;
  signIn: (email: string, password: string) => Promise<{ error: string | null; isAdmin: boolean }>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>(() => {
    const guardado = lerUsuarioSessao();
    return {
      user: guardado,
      loading: Boolean(guardado),
      isAdmin: guardado?.perfil === 'admin',
    };
  });
  // Acesso direto de desenvolvimento: começa pelo passe guardado na
  // sessão (abre o Admin ao recarregar, sem esperar rede) e é
  // revogado se a API disser que o projeto entrou em produção.
  const [acessoDesenvolvimento, setAcessoDesenvolvimento] = useState<boolean>(
    () => passeDesenvolvimentoValido(),
  );

  useEffect(() => {
    const aoMudarPasse = () => setAcessoDesenvolvimento(passeDesenvolvimentoValido());
    window.addEventListener(ACESSO_DESENVOLVIMENTO_EVENT, aoMudarPasse);
    garantirPasseDesenvolvimento();
    if (passeDesenvolvimentoValido()) {
      consultarModo().then((modo) => {
        if (modo?.producao) limparPasseDesenvolvimento();
      });
    }
    return () => window.removeEventListener(ACESSO_DESENVOLVIMENTO_EVENT, aoMudarPasse);
  }, []);

  useEffect(() => {
    let vivo = true;
    const aplicar = (usuario: UsuarioLogin | null) => {
      if (!vivo) return;
      setState({
        user: usuario,
        loading: false,
        isAdmin: usuario?.perfil === 'admin',
      });
    };
    conferirSessao().then(aplicar);
    const aoMudarSessao = () => {
      const guardado = lerUsuarioSessao();
      aplicar(guardado);
    };
    window.addEventListener(SESSAO_USUARIO_EVENT, aoMudarSessao);
    return () => {
      vivo = false;
      window.removeEventListener(SESSAO_USUARIO_EVENT, aoMudarSessao);
    };
  }, []);

  const signUp = async (email: string, password: string, name: string) => {
    const { usuario, erro } = await cadastrarLogin(name, email, password);
    if (erro || !usuario) return { error: erro || 'Não consegui criar a conta.' };
    setState({ user: usuario, loading: false, isAdmin: usuario.perfil === 'admin' });
    return { error: null };
  };

  const signIn = async (email: string, password: string) => {
    const { usuario, erro } = await entrarLogin(email, password);
    if (erro || !usuario)
      return { error: erro || 'E-mail ou senha incorretos.', isAdmin: false };
    const admin = usuario.perfil === 'admin';
    setState({ user: usuario, loading: false, isAdmin: admin });
    return { error: null, isAdmin: admin };
  };

  const signOut = async () => {
    // Sair também encerra o acesso direto de desenvolvimento.
    limparPasseDesenvolvimento();
    await sairLogin();
    setState({ user: null, loading: false, isAdmin: false });
  };

  return (
    <AuthContext.Provider
      value={{
        ...state,
        // Com o passe de desenvolvimento, o Admin vale sem login;
        // a API continua conferindo o passe a cada chamada.
        isAdmin: state.isAdmin || acessoDesenvolvimento,
        acessoDesenvolvimento,
        signUp,
        signIn,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within AuthProvider');
  }
  return ctx;
}
