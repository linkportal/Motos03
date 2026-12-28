import { useCallback, useEffect, useState } from 'react';
import { apiNeon } from '@/lib/apiNeon';

/**
 * AUTORIZAÇÃO DO BLING — fica dentro do cadastro do canal.
 *
 * O Bling não entrega uma chave fixa: o acesso nasce de uma autorização
 * (OAuth 2.0). Aqui o usuário:
 *   1) clica em "Abrir autorização no Bling" (o link já vai com o Client ID);
 *   2) autoriza e é jogado de volta para a Redirect URL do aplicativo;
 *   3) copia o "code" que aparece no endereço e cola aqui;
 *   4) pronto — o acesso fica guardado no próprio canal e é renovado sozinho.
 */
interface BlingConnectPanelProps {
  /** Canal já salvo. Sem id não há onde guardar o acesso. */
  channelId?: number;
  /** O canal já tem Client ID e Client Secret salvos. */
  ready: boolean;
}

interface StatusResponse {
  ok?: boolean;
  error?: string;
  authorized?: boolean;
  expires_at?: string | null;
  has_client_id?: boolean;
  has_secret?: boolean;
  url?: string;
}

function dateLabel(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

export default function BlingConnectPanel({ channelId, ready }: BlingConnectPanelProps) {
  const [authorized, setAuthorized] = useState(false);
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<'url' | 'connect' | 'off' | null>(null);
  const [authUrl, setAuthUrl] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const call = useCallback(async (body: Record<string, unknown>): Promise<StatusResponse> => {
    const { data, error: fnError } = await apiNeon.functions.invoke('bling-oauth', { body });
    if (fnError) {
      let message = fnError.message;
      try {
        const ctx = (fnError as { context?: Response }).context;
        if (ctx) {
          const text = await ctx.clone().text();
          if (text) {
            try {
              const parsed = JSON.parse(text) as { error?: string; message?: string };
              message = parsed?.error || parsed?.message || text.slice(0, 200);
            } catch {
              message = text.slice(0, 200);
            }
          }
        }
      } catch {
        // mantém a mensagem original
      }
      return { ok: false, error: message };
    }
    const parsed = (data || {}) as StatusResponse;
    if (parsed.error) return { ...parsed, ok: false };
    return parsed;
  }, []);

  const refresh = useCallback(async () => {
    if (!channelId) return;
    setLoading(true);
    const res = await call({ action: 'status', channel_id: channelId });
    setLoading(false);
    if (res.ok === false) {
      setError(res.error || null);
      return;
    }
    setAuthorized(!!res.authorized);
    setExpiresAt(res.expires_at || null);
  }, [channelId, call]);

  useEffect(() => {
    setError(null);
    setNotice(null);
    setAuthUrl('');
    setAuthorized(false);
    setExpiresAt(null);
    if (channelId) refresh();
  }, [channelId, refresh]);

  const handleOpenAuth = async () => {
    setBusy('url');
    setError(null);
    setNotice(null);
    const res = await call({ action: 'auth_url', channel_id: channelId });
    setBusy(null);
    if (!res.ok) {
      setError(res.error || 'Não foi possível gerar o link de autorização.');
      return;
    }
    setAuthUrl(res.url || '');
    if (res.url) window.open(res.url, '_blank', 'noopener,noreferrer');
  };

  const handleConnect = async () => {
    if (!channelId) {
      setError('Salve o canal primeiro para guardar o acesso.');
      return;
    }
    const value = code.trim();
    if (!value) {
      setError('Cole o código que apareceu no endereço depois de autorizar.');
      return;
    }
    setBusy('connect');
    setError(null);
    setNotice(null);
    const res = await call({ action: 'exchange', channel_id: channelId, code: value });
    setBusy(null);
    if (!res.ok) {
      setError(res.error || 'O Bling recusou este código. Gere um novo link e tente de novo.');
      return;
    }
    setCode('');
    setAuthUrl('');
    setAuthorized(true);
    setExpiresAt(res.expires_at || null);
    setNotice('Bling autorizado. Agora os produtos já podem ser enviados para o ERP.');
  };

  const handleDisconnect = async () => {
    setBusy('off');
    setError(null);
    setNotice(null);
    const res = await call({ action: 'disconnect', channel_id: channelId });
    setBusy(null);
    if (!res.ok) {
      setError(res.error || 'Não foi possível desconectar.');
      return;
    }
    setAuthorized(false);
    setExpiresAt(null);
    setNotice('Acesso ao Bling removido deste canal.');
  };

  return (
    <div className="min-w-0 sm:col-span-2 rounded-lg border border-background-200/70 bg-background-100/60 px-3 py-3">
      <div className="flex items-start justify-between gap-2 flex-wrap">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold text-foreground-700 flex items-center gap-1.5">
            <span className="w-3.5 h-3.5 flex items-center justify-center text-primary-600">
              <i className="ri-key-2-line"></i>
            </span>
            Autorização do Bling
          </p>
          <p className="text-[10px] text-foreground-400 mt-0.5">
            O Bling não dá uma chave fixa: é preciso autorizar o aplicativo uma vez.
          </p>
        </div>
        <span
          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold whitespace-nowrap ${
            !channelId
              ? 'bg-background-200/70 text-foreground-500'
              : authorized
                ? 'bg-green-100 text-green-700'
                : 'bg-amber-100 text-amber-800'
          }`}
        >
          <span className="w-3 h-3 flex items-center justify-center">
            <i
              className={
                !channelId
                  ? 'ri-more-line'
                  : authorized
                    ? 'ri-checkbox-circle-fill'
                    : 'ri-error-warning-fill'
              }
            ></i>
          </span>
          {!channelId ? 'Salve o canal' : authorized ? 'Autorizado' : 'Sem autorização'}
        </span>
      </div>

      {(error || notice) && (
        <div
          className={`mt-2 flex items-start gap-1.5 px-2.5 py-2 rounded-md text-[10px] border leading-relaxed ${
            error ? 'bg-red-50 text-red-700 border-red-200' : 'bg-green-50 text-green-700 border-green-200'
          }`}
        >
          <span className="w-3.5 h-3.5 flex items-center justify-center flex-shrink-0 mt-0.5">
            <i className={error ? 'ri-error-warning-line' : 'ri-checkbox-circle-line'}></i>
          </span>
          <span className="flex-1">{error || notice}</span>
        </div>
      )}

      {!channelId ? (
        <p className="text-[10px] text-foreground-500 leading-relaxed mt-2">
          Preencha o nome, o Client ID (ID do canal) e o Client Secret (chave), clique em
          <strong className="font-semibold text-foreground-700"> Salvar canal</strong> — ao reabrir o canal
          aparece aqui o botão de autorização.
        </p>
      ) : (
        <>
          <ol className="mt-2 space-y-1 list-decimal list-inside">
            <li className="text-[10px] text-foreground-500 leading-relaxed">
              Clique em “Abrir autorização no Bling” e entre com a conta do ERP.
            </li>
            <li className="text-[10px] text-foreground-500 leading-relaxed">
              Ao autorizar, você volta para a Redirect URL do aplicativo com{' '}
              <code className="px-1 py-0.5 rounded bg-background-200/60 text-foreground-700">?code=...</code> no
              endereço.
            </li>
            <li className="text-[10px] text-foreground-500 leading-relaxed">
              Copie esse código, cole abaixo e clique em “Conectar”.
            </li>
          </ol>

          <div className="flex flex-wrap items-center gap-2 mt-2.5">
            <button
              type="button"
              onClick={handleOpenAuth}
              disabled={busy !== null || loading || !ready}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[11px] font-semibold bg-primary-500 text-background-50 hover:bg-primary-600 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap"
            >
              <span className={`w-3.5 h-3.5 flex items-center justify-center ${busy === 'url' ? 'animate-spin' : ''}`}>
                <i className={busy === 'url' ? 'ri-loader-4-line' : 'ri-external-link-line'}></i>
              </span>
              Abrir autorização no Bling
            </button>
            {authorized && (
              <button
                type="button"
                onClick={handleDisconnect}
                disabled={busy !== null}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-[11px] font-semibold text-foreground-600 border border-background-200/70 hover:bg-background-100 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap"
              >
                <span className={`w-3.5 h-3.5 flex items-center justify-center ${busy === 'off' ? 'animate-spin' : ''}`}>
                  <i className={busy === 'off' ? 'ri-loader-4-line' : 'ri-link-unlink'}></i>
                </span>
                Desconectar
              </button>
            )}
            {loading && (
              <span className="text-[10px] text-foreground-400">
                <i className="ri-loader-4-line animate-spin mr-1"></i> verificando...
              </span>
            )}
            {authorized && expiresAt && (
              <span className="text-[10px] text-foreground-400">acesso válido até {dateLabel(expiresAt)}</span>
            )}
          </div>

          {!ready && (
            <p className="text-[10px] text-amber-700 bg-amber-50 border border-amber-200 rounded-md px-2.5 py-2 mt-2 leading-relaxed">
              Falta o Client ID e o Client Secret. Preencha os dois campos acima e salve o canal antes de autorizar.
            </p>
          )}

          {authUrl && (
            <div className="mt-2">
              <p className="text-[10px] text-foreground-500">Se a janela não abriu, use este link:</p>
              <a
                href={authUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="block mt-1 text-[10px] text-primary-600 hover:text-primary-700 hover:underline break-all"
              >
                {authUrl}
              </a>
            </div>
          )}

          <div className="mt-2.5 flex flex-col sm:flex-row gap-2">
            <input
              className="w-full min-w-0 px-3 py-2 text-xs bg-background-50 border border-background-200/70 rounded-lg focus:outline-none focus:border-primary-400 text-foreground-900 box-border"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="Cole aqui o código de autorização (code)"
              autoComplete="off"
            />
            <button
              type="button"
              onClick={handleConnect}
              disabled={busy !== null || !code.trim()}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-[11px] font-semibold bg-accent-500 text-background-50 hover:bg-accent-600 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap"
            >
              <span className={`w-3.5 h-3.5 flex items-center justify-center ${busy === 'connect' ? 'animate-spin' : ''}`}>
                <i className={busy === 'connect' ? 'ri-loader-4-line' : 'ri-plug-2-line'}></i>
              </span>
              Conectar
            </button>
          </div>
        </>
      )}
    </div>
  );
}