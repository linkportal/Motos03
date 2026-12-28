import { useState } from 'react';
import { apiNeon } from '@/lib/apiNeon';

/**
 * ZONA DE RISCO DO CANAL WIX
 *
 * Apaga de verdade, pela API do Wix, TUDO o que está no site deste canal:
 * produtos e (opcionalmente) categorias. Não tem volta.
 *
 * O catálogo do sistema NÃO é apagado: os produtos continuam aqui, apenas
 * deixam de estar vinculados ao Wix.
 */
interface WixDangerPanelProps {
  channelId?: number;
  channelName: string;
  siteUrl?: string;
  linkedProducts?: number | null;
}

interface WipeResponse {
  ok?: boolean;
  deleted?: number;
  failed?: number;
  total?: number;
  pending?: number;
  categoriesDeleted?: number;
  categoriesFailed?: number;
  categoriesTotal?: number;
  categoriesApi?: string | null;
  categoriesNote?: string | null;
  failures?: { name: string; reason: string }[];
  error?: string;
}

interface PreviewAttempt {
  path: string;
  method?: string;
  ok: boolean;
  status: number | null;
  message: string | null;
  detail?: string | null;
}

interface PreviewResponse {
  ok?: boolean;
  productsTotal?: number;
  productNames?: string[];
  categories?: { id: string; name: string }[];
  categoriesTotal?: number;
  categoriesApi?: string | null;
  categoriesApiMethod?: string | null;
  categoriesApiLabel?: string | null;
  categoriesCanDelete?: boolean | null;
  categoryAttempts?: PreviewAttempt[];
  categoriesError?: string | null;
  error?: string;
}

const boxCls = 'rounded-lg border px-3 py-2.5';

export default function WixDangerPanel({
  channelId,
  channelName,
  siteUrl,
  linkedProducts,
}: WixDangerPanelProps) {
  const [open, setOpen] = useState(false);
  const [alsoCategories, setAlsoCategories] = useState(true);
  const [understood, setUnderstood] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<WipeResponse | null>(null);
  const [preview, setPreview] = useState<PreviewResponse | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  if (!channelId) {
    return (
      <div className="min-w-0 sm:col-span-2 rounded-lg border border-red-200 bg-red-50/60 px-3 py-2.5">
        <p className="text-[11px] font-semibold text-red-800 flex items-center gap-1.5">
          <span className="w-3.5 h-3.5 flex items-center justify-center">
            <i className="ri-alert-line"></i>
          </span>
          Zona de risco
        </p>
        <p className="text-[10px] text-red-700 leading-relaxed mt-1">
          Salve o canal primeiro para poder apagar os produtos no Wix.
        </p>
      </div>
    );
  }

  const readErrorMessage = async (fnError: unknown): Promise<string> => {
    let message = fnError instanceof Error ? fnError.message : 'Não foi possível falar com o Wix.';
    try {
      const ctx = (fnError as { context?: Response }).context;
      if (ctx) {
        const text = await ctx.clone().text();
        if (text) {
          try {
            const parsed = JSON.parse(text) as { error?: string; message?: string };
            message = parsed?.error || parsed?.message || text.slice(0, 300);
          } catch {
            message = text.slice(0, 300);
          }
        }
      }
    } catch {
      // mantém a mensagem original
    }
    return message;
  };

  const handlePreview = async () => {
    setPreviewBusy(true);
    setPreviewError(null);
    try {
      const { data, error: fnError } = await apiNeon.functions.invoke('wix-products', {
        body: { action: 'preview_delete', channel_id: channelId },
      });
      if (fnError) {
        setPreviewError(await readErrorMessage(fnError));
        return;
      }
      const res = (data || {}) as PreviewResponse;
      if (res.error) {
        setPreviewError(res.error);
        return;
      }
      setPreview(res);
    } catch (e) {
      setPreviewError(e instanceof Error ? e.message : 'Não foi possível ler o que existe no Wix.');
    } finally {
      setPreviewBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!understood) {
      setError('Marque a confirmação de que entendeu que a exclusão não tem volta.');
      return;
    }
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const { data, error: fnError } = await apiNeon.functions.invoke('wix-products', {
        body: {
          action: 'delete_all',
          channel_id: channelId,
          confirm: true,
          delete_categories: alsoCategories,
        },
      });

      if (fnError) {
        setError(await readErrorMessage(fnError));
        return;
      }

      const res = (data || {}) as WipeResponse;
      if (res.error) {
        setError(res.error);
        return;
      }
      setResult(res);
      setOpen(false);
      setUnderstood(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Não foi possível apagar no Wix.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-w-0 sm:col-span-2 rounded-lg border border-red-200 bg-red-50/50 px-3 py-3">
      <p className="text-[11px] font-semibold text-red-800 flex items-center gap-1.5">
        <span className="w-3.5 h-3.5 flex items-center justify-center">
          <i className="ri-delete-bin-6-line"></i>
        </span>
        Zona de risco — apagar no Wix
      </p>
      <p className="text-[10px] text-red-700 leading-relaxed mt-1">
        Remove de verdade, pela API do Wix, os produtos que estão em{' '}
        <strong>{siteUrl ? siteUrl.replace(/^https?:\/\//, '') : channelName}</strong> e também as categorias.
        Não tem volta. O catálogo do sistema continua intacto — só o vínculo com este canal é desfeito.
        {typeof linkedProducts === 'number' && linkedProducts > 0
          ? ` Hoje ${linkedProducts} produto(s) do sistema estão vinculados a este canal.`
          : ''}
      </p>

      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={handlePreview}
          disabled={previewBusy}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[11px] font-semibold text-foreground-800 border border-background-300 bg-background-50 hover:bg-background-100 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-40"
        >
          <span className={`w-3.5 h-3.5 flex items-center justify-center ${previewBusy ? 'animate-spin' : ''}`}>
            <i className={previewBusy ? 'ri-loader-4-line' : 'ri-eye-line'}></i>
          </span>
          {previewBusy ? 'Consultando o Wix...' : 'Ver o que vai sair (prévia)'}
        </button>
      </div>

      {previewError && (
        <div className="mt-2 rounded-md bg-red-100 border border-red-300 px-2.5 py-2 text-[10px] text-red-800 leading-relaxed">
          {previewError}
        </div>
      )}

      {preview && (
        <div className="mt-2 rounded-md bg-background-50 border border-background-200/70 px-2.5 py-2 space-y-2">
          <p className="text-[10px] font-semibold text-foreground-800">
            No site do Wix agora: {preview.productsTotal ?? 0} produto(s)
            {preview.productNames && preview.productNames.length > 0
              ? ` · ex.: ${preview.productNames.slice(0, 3).join(', ')}`
              : ''}
          </p>

          <div className="border-t border-background-200/70 pt-1.5">
            <p className="text-[10px] font-semibold text-foreground-800">
              Categorias: {preview.categoriesTotal ?? 0}
              {preview.categoriesApiLabel ? ` · via ${preview.categoriesApiLabel}` : ''}
            </p>
            {(preview.categories ?? []).length > 0 ? (
              <div className="mt-1 flex flex-wrap gap-1">
                {(preview.categories ?? []).map((c) => (
                  <span
                    key={c.id}
                    className="inline-flex items-center gap-1 rounded-full border border-red-200 bg-red-50 px-2 py-0.5 text-[10px] text-red-800"
                  >
                    {c.name || '(sem nome)'}
                  </span>
                ))}
              </div>
            ) : (
              <p className="text-[10px] text-foreground-600 mt-1">
                Nenhuma categoria lida até agora.
              </p>
            )}
            {preview.categoriesError && (
              <p className="text-[10px] text-amber-700 leading-relaxed mt-1">
                {preview.categoriesError}
              </p>
            )}
            {preview.categoriesCanDelete === false && (
              <p className="text-[10px] text-amber-700 leading-relaxed mt-1">
                Atenção: essas categorias foram encontradas por um endereço apenas de leitura, então
                não podem ser apagadas por ele.
              </p>
            )}
            {(preview.categoryAttempts ?? []).length > 0 && (
              <ul className="mt-1 space-y-1 text-[10px] text-foreground-500">
                {(preview.categoryAttempts ?? []).map((a) => (
                  <li key={`${a.method || ''}${a.path}`}>
                    <span className={a.ok ? 'text-emerald-700' : 'text-red-700'}>
                      {a.ok ? 'ok' : 'falhou'}
                    </span>{' '}
                    <span className="font-medium">{a.method || 'GET'}</span> {a.path}{' '}
                    {a.status != null ? `(${a.status})` : '(sem resposta)'}
                    {!a.ok && a.detail && (
                      <p className="mt-0.5 text-foreground-400 break-words">{a.detail}</p>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {error && (
        <div className="mt-2 rounded-md bg-red-100 border border-red-300 px-2.5 py-2 text-[10px] text-red-800 leading-relaxed">
          {error}
        </div>
      )}

      {result && (
        <div className="mt-2 rounded-md bg-background-50 border border-background-200/70 px-2.5 py-2 space-y-1">
          <p className="text-[10px] font-semibold text-foreground-800">
            {(result.deleted ?? 0)} produto(s) apagado(s) no Wix
            {(result.failed ?? 0) > 0 ? ` · ${result.failed} falha(s)` : ''}
            {(result.pending ?? 0) > 0 ? ` · ${result.pending} restante(s)` : ''}
          </p>
          {alsoCategories && (
            <p className="text-[10px] text-foreground-600">
              Categorias: {result.categoriesDeleted ?? 0} apagada(s)
              {(result.categoriesFailed ?? 0) > 0 ? ` · ${result.categoriesFailed} com falha` : ''}
              {result.categoriesApi ? ` · via ${result.categoriesApi}` : ''}
            </p>
          )}
          {result.categoriesNote && (
            <p className="text-[10px] text-amber-700 leading-relaxed">{result.categoriesNote}</p>
          )}
          {(result.pending ?? 0) > 0 && (
            <p className="text-[10px] text-amber-700 leading-relaxed">
              Ainda sobraram itens no Wix — clique em apagar novamente para continuar de onde parou.
            </p>
          )}
          {result.failures && result.failures.length > 0 && (
            <ul className="text-[10px] text-red-700 space-y-0.5">
              {result.failures.slice(0, 3).map((f) => (
                <li key={f.name}>• {f.name}: {f.reason}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {!open ? (
        <button
          type="button"
          onClick={() => {
            setOpen(true);
            setError(null);
          }}
          className="mt-2 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[11px] font-semibold text-red-700 border border-red-300 bg-background-50 hover:bg-red-100 transition-colors cursor-pointer whitespace-nowrap"
        >
          <span className="w-3.5 h-3.5 flex items-center justify-center">
            <i className="ri-delete-bin-6-line"></i>
          </span>
          Apagar produtos no Wix
        </button>
      ) : (
        <div className={`mt-2 bg-background-50 border-red-200 ${boxCls} space-y-2`}>
          <p className="text-[11px] font-semibold text-foreground-900">
            Apagar tudo o que está em {channelName}?
          </p>
          <label className="flex items-start gap-2 text-[10px] text-foreground-700 cursor-pointer">
            <input
              type="checkbox"
              checked={alsoCategories}
              onChange={(e) => setAlsoCategories(e.target.checked)}
              className="mt-0.5 w-3.5 h-3.5 accent-red-600 cursor-pointer"
            />
            Apagar também as categorias do Wix
          </label>
          <label className="flex items-start gap-2 text-[10px] text-foreground-700 cursor-pointer">
            <input
              type="checkbox"
              checked={understood}
              onChange={(e) => setUnderstood(e.target.checked)}
              className="mt-0.5 w-3.5 h-3.5 accent-red-600 cursor-pointer"
            />
            Entendi que os produtos saem do site Wix e essa exclusão não tem volta
          </label>
          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                setUnderstood(false);
                setError(null);
              }}
              disabled={busy}
              className="px-3 py-1.5 rounded-md text-[11px] font-medium text-foreground-600 border border-background-200/70 hover:bg-background-100 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-40"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={handleDelete}
              disabled={busy || !understood}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[11px] font-semibold text-white bg-red-600 hover:bg-red-700 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <span className={`w-3.5 h-3.5 flex items-center justify-center ${busy ? 'animate-spin' : ''}`}>
                <i className={busy ? 'ri-loader-4-line' : 'ri-delete-bin-6-line'}></i>
              </span>
              {busy ? 'Apagando no Wix...' : 'Apagar definitivamente'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}