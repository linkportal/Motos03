import { createContext, useContext, useState, useEffect, useMemo, type ReactNode } from 'react';
import { User, Session } from '@supabase/supabase-js';
import supabase, { AUTH_SESSION_LOST_EVENT, clearAuthStorage } from '@/lib/supabase';
import { ProfileRepository } from '@/lib/db/repository/ProfileRepository';
import { FallbackTransport } from '@/lib/db/transport/FallbackTransport';
import {
  ACESSO_DESENVOLVIMENTO_EVENT,
  consultarModo,
  garantirPasseDesenvolvimento,
  limparPasseDesenvolvimento,
  passeDesenvolvimentoValido,
} from '@/lib/acessoDesenvolvimento';

interface AuthState {
  user: User | null;
  session: Session | null;
  loading: boolean;
  isAdmin: boolean;
}

interface AuthContextType extends AuthState {
  /** Passe de desenvolvimento válido nesta sessão (Admin sem senha). */
  acessoDesenvolvimento: boolean;
  signUp: (email: string, password: string, name: string) => Promise<{ error: string | null }>;
  signIn: (email: string, password: string) => Promise<{ error: string | null }>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

const ADMIN_CACHE_KEY = 'e_moto_admin_uid';

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({
    user: null,
    session: null,
    loading: true,
    isAdmin: false,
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

  // Memoiza repositório para evitar recriação a cada render
  const profileRepo = useMemo(() => new ProfileRepository(new FallbackTransport()), []);

  const syncProfile = async (authUser: User) => {
    const userId = authUser.id;
    try {
      // Caminho confiável: Edge Function get-my-role
      const edgeRole = await profileRepo.getMyRoleViaEdgeFunction();
      if (edgeRole?.role) {
        if (edgeRole.role === 'admin') {
          localStorage.setItem(ADMIN_CACHE_KEY, userId);
        } else {
          localStorage.removeItem(ADMIN_CACHE_KEY);
        }
        return edgeRole.role === 'admin';
      }

      // Fallback: leitura do papel pela API Neon
      const role = await profileRepo.getRole(userId);
      if (role === null) {
        await profileRepo.createProfile(userId, 'user', {
          name: authUser.user_metadata?.name || '',
          email: authUser.email || '',
        });
        localStorage.removeItem(ADMIN_CACHE_KEY);
        return false;
      }

      if (role === 'admin') {
        localStorage.setItem(ADMIN_CACHE_KEY, userId);
      } else {
        localStorage.removeItem(ADMIN_CACHE_KEY);
      }
      return role === 'admin';
    } catch {
      // Se tudo falhar, confia no cache local
      return localStorage.getItem(ADMIN_CACHE_KEY) === userId;
    }
  };

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (session?.user) {
        syncProfile(session.user).then((isAdmin) => {
          setState({
            user: session.user ?? null,
            session,
            loading: false,
            isAdmin,
          });
        });
      } else {
        setState({ user: null, session: null, loading: false, isAdmin: false });
      }
    }).catch(() => {
      // Sessão salva inválida (refresh token não encontrado, por exemplo):
      // limpa o resíduo local e trata como visitante, sem erro na tela.
      clearAuthStorage();
      setState({ user: null, session: null, loading: false, isAdmin: false });
    });

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      if (session?.user) {
        syncProfile(session.user).then((isAdmin) => {
          setState((prev) => ({
            ...prev,
            user: session.user ?? null,
            session,
            loading: false,
            isAdmin,
          }));
        });
      } else {
        // Sessão encerrada (logout, token expirado/inválido): limpa tudo
        localStorage.removeItem(ADMIN_CACHE_KEY);
        setState((prev) => ({
          ...prev,
          user: null,
          session: null,
          loading: false,
          isAdmin: false,
        }));
      }
    });

    // O cliente do backend detecta sessões inválidas na renovação do token e
    // avisa por aqui: encerramos a sessão local na maciota, sem estourar erro.
    const onSessionLost = () => {
      localStorage.removeItem(ADMIN_CACHE_KEY);
      setState({ user: null, session: null, loading: false, isAdmin: false });
    };
    window.addEventListener(AUTH_SESSION_LOST_EVENT, onSessionLost);

    return () => {
      subscription.unsubscribe();
      window.removeEventListener(AUTH_SESSION_LOST_EVENT, onSessionLost);
    };
  }, []);

  const signUp = async (email: string, password: string, name: string) => {
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: { data: { name } },
    });
    if (error) return { error: error.message };
    if (data.user && data.user.identities?.length === 0) {
      return { error: 'Este e-mail já está cadastrado.' };
    }
    if (data.user) {
      try {
        await profileRepo.createProfile(data.user.id, 'user', { name, email });
      } catch {
        // Se o e-mail ainda não foi confirmado, o perfil é criado no próximo login
      }
    }
    return { error: null };
  };

  const signIn = async (email: string, password: string) => {
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) {
      if (error.message.includes('Invalid login credentials')) {
        return { error: 'E-mail ou senha incorretos.' };
      }
      return { error: error.message };
    }
    return { error: null };
  };

  const signOut = async () => {
    localStorage.removeItem(ADMIN_CACHE_KEY);
    // Sair também encerra o acesso direto de desenvolvimento.
    limparPasseDesenvolvimento();
    try {
      await supabase.auth.signOut({ scope: 'local' });
    } catch {
      // Sem rede ou token já inválido: garante que o resíduo local suma
      // mesmo assim, para não reaparecer o erro de refresh token.
      clearAuthStorage();
    }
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