import { useCallback, useEffect, useRef, useState } from 'react';
import AdminLayout from '@/components/feature/AdminLayout';
import {
  guardarPasseDesenvolvimento,
  lerPasseDesenvolvimento,
  limparPasseDesenvolvimento,
} from '@/lib/acessoDesenvolvimento';

/**
 * Admin — Chaves e Configurações (padrão Renato, framework-renato).
 *
 * - UMA chave por vez: cada chave tem sua caixa e seu botão Salvar.
 *   Nada de "salvar tudo" — ele copia e salva cada uma, uma de cada vez.
 * - Rótulo em português simples com letra de referência: A), B), C)…
 * - Cada chave tem o lembrete "Onde pegar" com caminho/link.
 * - A tela mostra só "configurada / não configurada", NUNCA o valor.
 * - Erro fica fixo, selecionável e com botão Copiar (para colar de
 *   volta no chat); sucesso some sozinho em 6 segundos.
 * - "Aplicar nas plataformas" grava os segredos no Cloudflare usando o
 *   token da letra D) guardado na tabela Configurar do banco Motos.
 * - Desenvolvimento (produção desligada): a tela abre sozinha com
 *   acesso direto, sem pedir token — igual Dinka02. O token Admin
 *   (letra A) só é pedido para SALVAR chave, aplicar ou mexer no
 *   interruptor "desenvolvimento acabou / produção".
 */

interface Chave {
  letra: string;
  nome: string;
  rotulo: string;
  ondePegar: string;
  link: string | null;
  segredo: boolean;
  configurada: boolean;
}

const API_BASE = (
  (import.meta.env.VITE_MOTOS_API_URL as string) ||
  'https://motos03.linkportal.workers.dev'
).replace(/\/+$/, '');

export default function AdminConfiguracoes() {
  const [token, setToken] = useState(() => {
    try { return sessionStorage.getItem('motos-admin-token') || ''; } catch { return ''; }
  });
  const [chaves, setChaves] = useState<Chave[]>([]);
  const [valores, setValores] = useState<Record<string, string>>({});
  const [carregando, setCarregando] = useState(false);
  const [salvando, setSalvando] = useState<string | null>(null);
  const [aplicando, setAplicando] = useState(false);
  const [mensagem, setMensagem] = useState<{ texto: string; sucesso: boolean } | null>(null);
  const [copiado, setCopiado] = useState(false);
  const [producao, setProducao] = useState<boolean | null>(null);
  const [mostrarToken, setMostrarToken] = useState(false);
  const [mostrarValores, setMostrarValores] = useState<Record<string, boolean>>({});
  // Mesmo passe do botão "Acesso direto" da tela de login.
  const passeRef = useRef(lerPasseDesenvolvimento());
  const timerSucesso = useRef<ReturnType<typeof setTimeout> | null>(null);

  const mostrar = useCallback((texto: string, sucesso: boolean) => {
    if (timerSucesso.current) clearTimeout(timerSucesso.current);
    setCopiado(false);
    setMensagem({ texto, sucesso });
    // Sucesso some em 6s; erro fica fixo até fechar/copiar.
    if (sucesso) timerSucesso.current = setTimeout(() => setMensagem(null), 6000);
  }, []);

  const chamar = useCallback(async (caminho: string, corpo?: Record<string, unknown>) => {
    const r = await fetch(API_BASE + caminho, {
      method: corpo ? 'POST' : 'GET',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { 'X-Admin-Token': token } : {}),
        ...(passeRef.current ? { 'X-Acesso-Desenvolvimento': passeRef.current } : {}),
      },
      body: corpo ? JSON.stringify(corpo) : undefined,
    });
    const dados = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error((dados as { erro?: string }).erro || ('API Motos03 HTTP ' + r.status));
    return dados as Record<string, unknown>;
  }, [token]);

  const carregar = useCallback(async () => {
    setCarregando(true);
    try {
      try { sessionStorage.setItem('motos-admin-token', token); } catch { /* sem sessionStorage */ }
      // Acesso direto de desenvolvimento: pede o passe sozinha ao
      // abrir (produção desligada) — sem token, sem clique.
      try {
        const modo = await chamar('/api/modo');
        setProducao(Boolean(modo.producao));
        if (modo.acessoDireto && !passeRef.current) {
          const passe = await chamar('/api/acesso-direto', {});
          passeRef.current = String(passe.acesso || '');
          if (passeRef.current) guardarPasseDesenvolvimento(passeRef.current);
        }
        if (modo.producao && passeRef.current) {
          passeRef.current = '';
          limparPasseDesenvolvimento();
        }
      } catch { /* API antiga sem /api/modo: segue para a lista */ }
      const dados = await chamar('/api/configurar');
      if (typeof dados.producao === 'boolean') setProducao(dados.producao);
      setChaves((dados.chaves as Chave[]) || []);
    } catch (e) {
      mostrar('Erro: ' + (e instanceof Error ? e.message : String(e)), false);
    } finally {
      setCarregando(false);
    }
  }, [chamar, token, mostrar]);

  useEffect(() => { void carregar(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const salvar = async (chave: Chave) => {
    setSalvando(chave.nome);
    try {
      const dados = await chamar('/api/configurar', { nome: chave.nome, valor: valores[chave.nome] || '' });
      setValores((v) => ({ ...v, [chave.nome]: '' }));
      mostrar(String(dados.mensagem || 'Salva.'), true);
      await carregar();
    } catch (e) {
      mostrar('Erro: ' + (e instanceof Error ? e.message : String(e)), false);
    } finally {
      setSalvando(null);
    }
  };

  const aplicar = async () => {
    setAplicando(true);
    try {
      const dados = await chamar('/api/configurar/aplicar', {});
      mostrar(String(dados.mensagem || 'Aplicado.'), true);
    } catch (e) {
      mostrar('Erro: ' + (e instanceof Error ? e.message : String(e)), false);
    } finally {
      setAplicando(false);
    }
  };

  const alternarProducao = async () => {
    try {
      const dados = await chamar('/api/modo', { producao: !producao });
      setProducao(Boolean(dados.producao));
      if (dados.producao) {
        passeRef.current = '';
        limparPasseDesenvolvimento();
      }
      mostrar(String(dados.mensagem || 'Modo alterado.'), true);
      await carregar();
    } catch (e) {
      mostrar('Erro: ' + (e instanceof Error ? e.message : String(e)), false);
    }
  };

  const copiarMensagem = async () => {
    if (!mensagem) return;
    try {
      await navigator.clipboard.writeText(mensagem.texto);
      setCopiado(true);
    } catch { /* texto continua selecionável na tela */ }
  };

  const inputClass =
    'w-full px-3 py-2 text-sm rounded-lg border border-background-200/70 bg-background-50 text-foreground-900 placeholder:text-foreground-400 focus:outline-none focus:ring-2 focus:ring-primary-400 focus:border-transparent transition-colors';
  const botaoClass =
    'px-4 py-2 text-sm font-medium rounded-lg bg-primary-600 text-white hover:bg-primary-700 disabled:opacity-50 whitespace-nowrap cursor-pointer';

  return (
    <AdminLayout>
      <div className="p-4 md:p-6 max-w-3xl mx-auto">
        <div className="mb-6">
          <h1 className="text-xl font-heading font-bold text-foreground-900">Chaves e Configurações</h1>
          <p className="text-sm text-foreground-500 mt-1">
            Cole cada chave na sua caixa e clique no Salvar dela, uma por vez. O valor fica
            guardado na tabela <strong>Configurar</strong> do banco Motos (segredos criptografados)
            e <strong>nunca aparece de volta na tela</strong> — aqui só mostra
            “configurada” ou “não configurada”. Nunca cole chave no chat.
          </p>
        </div>

        <section className="bg-background-50 border border-background-200/70 rounded-lg p-5 mb-6">
          <label className="block text-sm font-medium text-foreground-700 mb-1.5" htmlFor="token-admin">
            Token do Admin (letra A) — só para salvar chave, aplicar ou ligar a produção
          </label>
          <div className="flex gap-2">
            <input
              id="token-admin"
              type={mostrarToken ? 'text' : 'password'}
              autoComplete="off"
              className={inputClass}
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder="Cole aqui o token da letra A (o mesmo salvo na Configurar)"
            />
            <button type="button" className={botaoClass} aria-label="Mostrar ou ocultar o token"
              onClick={() => setMostrarToken((v) => !v)}>
              {mostrarToken ? 'Ocultar' : 'Olhinho'}
            </button>
            <button type="button" className={botaoClass} onClick={() => void carregar()} disabled={carregando}>
              {carregando ? 'Abrindo…' : 'Abrir'}
            </button>
          </div>
          <p className="text-xs text-foreground-500 mt-2">
            {producao
              ? 'Produção ligada: o token é exigido para abrir e salvar.'
              : 'Desenvolvimento: esta tela abre sozinha com acesso direto, sem token. ' +
                'O token só entra na hora de salvar uma chave ou aplicar.'}
            {' '}API: {API_BASE} — o token fica só nesta sessão do navegador.
          </p>
          <div className="flex items-center gap-3 mt-4 flex-wrap">
            <span className="text-sm font-medium text-foreground-700">
              Desenvolvimento acabou / produção: {producao ? 'LIGADO' : 'desligado'}
            </span>
            <button type="button" className={botaoClass} onClick={() => void alternarProducao()}>
              {producao ? 'Voltar para desenvolvimento' : 'Ligar produção'}
            </button>
            <span className="text-xs text-foreground-500">
              Ligar exige o token Admin no campo acima; ligado, o acesso direto some.
            </span>
          </div>
        </section>

        {mensagem && (
          <div
            className={`border rounded-lg p-4 mb-6 text-sm whitespace-pre-wrap select-text ${
              mensagem.sucesso
                ? 'border-green-300 bg-green-50 text-green-900'
                : 'border-red-300 bg-red-50 text-red-900'
            }`}
            role={mensagem.sucesso ? 'status' : 'alert'}
          >
            <p>{mensagem.texto}</p>
            {!mensagem.sucesso && (
              <div className="flex gap-2 mt-3">
                <button
                  type="button"
                  onClick={() => void copiarMensagem()}
                  className="px-3 py-1.5 text-xs font-medium rounded-lg border border-red-300 bg-white text-red-800 hover:bg-red-100 cursor-pointer"
                >
                  {copiado ? 'Copiado ✓' : 'Copiar erro'}
                </button>
                <button
                  type="button"
                  onClick={() => setMensagem(null)}
                  className="px-3 py-1.5 text-xs font-medium rounded-lg border border-red-300 bg-white text-red-800 hover:bg-red-100 cursor-pointer"
                >
                  Fechar
                </button>
              </div>
            )}
          </div>
        )}

        {chaves.map((chave) => (
          <section key={chave.nome} className="bg-background-50 border border-background-200/70 rounded-lg p-5 mb-4">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <h2 className="text-base font-heading font-semibold text-foreground-900">
                {chave.letra}) {chave.nome}
              </h2>
              <span className={`text-xs font-semibold ${chave.configurada ? 'text-green-700' : 'text-red-700'}`}>
                {chave.configurada ? 'Configurada ✓' : 'Não configurada'}
              </span>
            </div>
            <p className="text-sm text-foreground-600 mt-1">{chave.rotulo}</p>
            <p className="text-xs text-foreground-500 mt-2">
              <strong>Onde pegar:</strong> {chave.ondePegar}
              {chave.link && (
                <>
                  {' '}
                  <a href={chave.link} target="_blank" rel="noopener noreferrer" className="text-primary-600 hover:underline">
                    abrir
                  </a>
                </>
              )}
            </p>
            <div className="flex gap-2 mt-3">
              <input
                type={chave.segredo && !mostrarValores[chave.nome] ? 'password' : 'text'}
                autoComplete="off"
                className={inputClass}
                value={valores[chave.nome] || ''}
                onChange={(e) => setValores((v) => ({ ...v, [chave.nome]: e.target.value }))}
                placeholder={`Cole aqui o valor de ${chave.nome}`}
                aria-label={`Valor de ${chave.nome}`}
              />
              {chave.segredo && (
                <button type="button" className={botaoClass}
                  aria-label={`Mostrar ou ocultar o valor de ${chave.nome}`}
                  onClick={() => setMostrarValores((v) => ({ ...v, [chave.nome]: !v[chave.nome] }))}>
                  {mostrarValores[chave.nome] ? 'Ocultar' : 'Olhinho'}
                </button>
              )}
              <button
                type="button"
                className={botaoClass}
                onClick={() => void salvar(chave)}
                disabled={salvando === chave.nome}
              >
                {salvando === chave.nome ? 'Salvando…' : `Salvar ${chave.letra})`}
              </button>
            </div>
          </section>
        ))}

        <section className="bg-primary-50 border border-primary-200/70 rounded-lg p-5 mb-6">
          <h2 className="text-base font-heading font-semibold text-foreground-900">Aplicar nas plataformas</h2>
          <p className="text-sm text-foreground-600 mt-1">
            Com as chaves A), B), D) e E) salvas, este botão grava os segredos no Cloudflare
            automaticamente — você não precisa cadastrar nada lá na mão.
          </p>
          <button type="button" className={`${botaoClass} mt-3`} onClick={() => void aplicar()} disabled={aplicando}>
            {aplicando ? 'Aplicando…' : 'Aplicar nas plataformas'}
          </button>
        </section>
      </div>
    </AdminLayout>
  );
}
