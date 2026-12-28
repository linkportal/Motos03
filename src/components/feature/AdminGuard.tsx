import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';

interface AdminGuardProps {
  children: ReactNode;
}

export default function AdminGuard({ children }: AdminGuardProps) {
  const { user, isAdmin, loading, acessoDesenvolvimento } = useAuth();
  const location = useLocation();

  // Desenvolvimento: o passe do botão "Acesso direto" na tela de
  // login abre o Admin sem usuário/senha. Em produção o passe não
  // é emitido, é revogado ao conferir o modo e a API o recusa.
  if (acessoDesenvolvimento) {
    return <>{children}</>;
  }

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background-50">
        <div className="flex flex-col items-center gap-3">
          <span className="w-8 h-8 flex items-center justify-center animate-spin">
            <i className="ri-loader-4-line text-2xl text-primary-500"></i>
          </span>
          <p className="text-sm text-foreground-500">Verificando permissões...</p>
        </div>
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/auth" state={{ from: location.pathname }} replace />;
  }

  if (!isAdmin) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background-50">
        <div className="text-center px-4 max-w-md">
          <span className="w-16 h-16 flex items-center justify-center mx-auto mb-4 rounded-full bg-accent-100">
            <i className="ri-shield-user-line text-3xl text-accent-600"></i>
          </span>
          <h1 className="font-heading font-bold text-xl text-foreground-900 mb-2">Acesso Restrito</h1>
          <p className="text-sm text-foreground-500 mb-6">
            Esta área é exclusiva para administradores. Se você acredita que deveria ter acesso, entre em contato com o administrador do sistema.
          </p>
          <button
            onClick={() => window.history.back()}
            className="px-5 py-2.5 border border-background-200/70 text-foreground-600 text-sm font-medium rounded-lg hover:bg-background-100 transition-colors whitespace-nowrap cursor-pointer"
          >
            Voltar
          </button>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}