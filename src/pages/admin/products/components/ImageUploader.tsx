import { useRef, useState, useCallback, type ChangeEvent, type DragEvent } from 'react';
import { API_BASE_MOTOS, headersAcessoAdmin } from '@/lib/acessoDesenvolvimento';
import { headersSessaoUsuario } from '@/lib/sessaoUsuario';

interface ImageUploaderProps {
  value: string[];
  onChange: (urls: string[]) => void;
  productName?: string;
}

const ACCEPTED = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/svg+xml', 'video/mp4'];
const ACCEPTED_EXT = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'svg', 'mp4'];
const MAX_FILES = 10;
const MAX_SIZE_MB = 5;

interface PendingItem {
  id: string;
  file: File;
  preview: string;
  uploading: boolean;
  error?: string;
}

function sanitizeName(name: string): string {
  return (name || '')
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

function isValidFile(file: File): boolean {
  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  return ACCEPTED.includes(file.type) || ACCEPTED_EXT.includes(ext);
}

export default function ImageUploader({ value, onChange, productName }: ImageUploaderProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState<PendingItem[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [error, setError] = useState('');

  const totalCount = value.length + pending.length;

  const pushPending = useCallback(
    (files: FileList | File[]) => {
      setError('');
      const incoming = Array.from(files).filter(isValidFile);

      if (incoming.length === 0) {
        setError('Formato não permitido. Use JPG, PNG, WEBP, GIF, SVG ou MP4.');
        return;
      }

      const overSize = incoming.filter((f) => f.size > MAX_SIZE_MB * 1024 * 1024);
      if (overSize.length > 0) {
        setError(`Arquivo excede 5MB: ${overSize.map((f) => f.name).join(', ')}`);
        return;
      }

      const available = MAX_FILES - totalCount;
      if (incoming.length > available) {
        setError(`Você pode enviar até ${MAX_FILES} arquivos. Remova alguns para continuar.`);
        return;
      }

      const items: PendingItem[] = incoming.map((file) => ({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        file,
        preview: URL.createObjectURL(file),
        uploading: false,
      }));
      setPending((prev) => [...prev, ...items]);
    },
    [totalCount]
  );

  const handleFilesChange = (e: ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      pushPending(e.target.files);
      e.target.value = '';
    }
  };

  const handleDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      pushPending(e.dataTransfer.files);
    }
  };

  // Upload para a API Neon (POST /api/midia): o arquivo fica no banco
  // motos e a URL pública /api/midia/:id vai na mídia do produto.
  // Antes era o Storage do Supabase.
  const uploadOne = async (item: PendingItem): Promise<string> => {
    const ext = (item.file.name.split('.').pop() || 'jpg').toLowerCase();
    const safeBase = sanitizeName((productName || 'produto').replace(/\s+/g, '-'));
    const fileName = `${safeBase}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
    const base64 = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const resultado = String(reader.result || '');
        resolve(resultado.includes(',') ? resultado.split(',')[1] : resultado);
      };
      reader.onerror = () => reject(new Error('Não consegui ler o arquivo.'));
      reader.readAsDataURL(item.file);
    });
    const sessao = await headersSessaoUsuario();
    const res = await fetch(API_BASE_MOTOS + '/api/midia', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...headersAcessoAdmin(),
        ...sessao,
      },
      body: JSON.stringify({ nome: fileName, tipo: item.file.type, base64 }),
    });
    const dados = await res.json().catch(() => null) as
      { ok?: boolean; url?: string; erro?: string; error?: string } | null;
    if (!res.ok || !dados?.url) {
      throw new Error(dados?.erro || dados?.error || `Falha no upload (HTTP ${res.status})`);
    }
    return dados.url;
  };

  const handleUploadAll = async () => {
    if (pending.length === 0) return;
    setError('');
    setPending((prev) => prev.map((p) => ({ ...p, uploading: true, error: undefined })));

    const uploaded: string[] = [];
    const remaining: PendingItem[] = [];

    for (const item of pending) {
      try {
        const url = await uploadOne(item);
        uploaded.push(url);
      } catch (e) {
        remaining.push({ ...item, uploading: false, error: e instanceof Error ? e.message : 'Falha no upload' });
      }
    }

    setPending(remaining);
    if (uploaded.length > 0) {
      onChange([...value, ...uploaded]);
    }
  };

  const removeAt = (idx: number) => {
    const next = value.filter((_, i) => i !== idx);
    onChange(next);
  };

  const move = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= value.length) return;
    const next = [...value];
    const [item] = next.splice(idx, 1);
    next.splice(target, 0, item);
    onChange(next);
  };

  const removePending = (id: string) => {
    setPending((prev) => {
      const item = prev.find((p) => p.id === id);
      if (item) URL.revokeObjectURL(item.preview);
      return prev.filter((p) => p.id !== id);
    });
  };

  return (
    <div className="space-y-3">
      {/* Instruções no estilo Shop */}
      <div className="text-xs text-foreground-500 leading-relaxed">
        <p className="font-medium text-foreground-700">
          A primeira imagem será usada como capa.
        </p>
        <p>
          Envie até {MAX_FILES} arquivos (JPG, PNG, WEBP, GIF, SVG, MP4), máx. {MAX_SIZE_MB}MB cada.
        </p>
      </div>

      {/* Dropzone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={handleDrop}
        onClick={() => inputRef.current?.click()}
        className={`border-2 border-dashed rounded-lg p-8 flex flex-col items-center justify-center text-center transition-colors cursor-pointer ${
          dragOver
            ? 'border-primary-400 bg-primary-50'
            : 'border-background-200/70 hover:border-primary-300 hover:bg-background-100'
        }`}
      >
        <span className="w-10 h-10 flex items-center justify-center mb-2 rounded-full bg-background-100">
          <i className="ri-upload-2-line text-primary-600 text-lg"></i>
        </span>
        <p className="text-sm font-medium text-foreground-700 mb-0.5">
          Arraste e solte ou <span className="text-primary-600">clique para escolher</span>
        </p>
        <p className="text-xs text-foreground-400">
          {totalCount}/{MAX_FILES} arquivos
        </p>
        <input
          ref={inputRef}
          type="file"
          multiple
          accept="image/jpeg,image/png,image/webp,image/gif,image/svg+xml,video/mp4,.jpg,.jpeg,.png,.webp,.gif,.svg,.mp4"
          onChange={handleFilesChange}
          className="hidden"
          tabIndex={-1}
          autoComplete="off"
          aria-hidden="true"
          readOnly
        />
      </div>

      {error && <p className="text-xs text-accent-600">{error}</p>}

      {/* Grid de imagens já salvas */}
      {value.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
          {value.map((url, idx) => (
            <div key={`${url}-${idx}`} className="relative group bg-background-100 rounded-lg overflow-hidden aspect-square">
              {url.endsWith('.mp4') || url.includes('video') ? (
                <video src={url} muted playsInline className="w-full h-full object-cover" />
              ) : (
                <img src={url} alt={`Imagem ${idx + 1}`} className="w-full h-full object-cover object-top" />
              )}
              {idx === 0 && (
                <span className="absolute top-2 left-2 px-2 py-0.5 bg-primary-500 text-background-50 text-[10px] font-bold rounded-full whitespace-nowrap">
                  Capa
                </span>
              )}
              <span className="absolute top-2 right-2 px-1.5 py-0.5 bg-foreground-950/60 text-background-50 text-[10px] rounded-md whitespace-nowrap">
                {idx + 1}
              </span>

              {/* Ações no hover */}
              <div className="absolute inset-x-0 bottom-0 flex items-center justify-center gap-1 p-2 bg-gradient-to-t from-black/60 to-transparent opacity-0 group-hover:opacity-100 transition-opacity">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    move(idx, -1);
                  }}
                  disabled={idx === 0}
                  className="w-7 h-7 flex items-center justify-center rounded-md bg-background-50 text-foreground-600 hover:text-primary-600 disabled:opacity-40 cursor-pointer"
                  title="Mover para a esquerda"
                >
                  <i className="ri-arrow-left-line text-xs"></i>
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    move(idx, 1);
                  }}
                  disabled={idx === value.length - 1}
                  className="w-7 h-7 flex items-center justify-center rounded-md bg-background-50 text-foreground-600 hover:text-primary-600 disabled:opacity-40 cursor-pointer"
                  title="Mover para a direita"
                >
                  <i className="ri-arrow-right-line text-xs"></i>
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    removeAt(idx);
                  }}
                  className="w-7 h-7 flex items-center justify-center rounded-md bg-background-50 text-foreground-600 hover:text-accent-600 cursor-pointer"
                  title="Remover"
                >
                  <i className="ri-delete-bin-line text-xs"></i>
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Arquivos pendentes de upload */}
      {pending.length > 0 && (
        <div className="space-y-2">
          {pending.map((item) => (
            <div key={item.id} className="flex items-center gap-3 bg-background-100 rounded-lg p-2">
              <div className="w-12 h-12 rounded-md overflow-hidden flex-shrink-0 bg-background-50">
                <img src={item.preview} alt="Preview" className="w-full h-full object-cover object-top" />
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-xs font-medium text-foreground-700 truncate">{item.file.name}</p>
                <p className="text-[10px] text-foreground-400">
                  {(item.file.size / 1024 / 1024).toFixed(2)}MB
                </p>
                {item.error && <p className="text-[10px] text-accent-600 mt-0.5">{item.error}</p>}
              </div>
              <button
                type="button"
                onClick={() => removePending(item.id)}
                className="w-8 h-8 flex items-center justify-center rounded-md text-foreground-400 hover:text-accent-500 cursor-pointer"
                title="Remover"
              >
                <i className="ri-close-line"></i>
              </button>
            </div>
          ))}

          <button
            type="button"
            onClick={handleUploadAll}
            className="inline-flex items-center gap-2 px-4 py-2 bg-primary-500 text-background-50 text-sm font-semibold rounded-lg hover:bg-primary-600 transition-colors cursor-pointer whitespace-nowrap"
          >
            <span className="w-4 h-4 flex items-center justify-center">
              <i className="ri-upload-2-line"></i>
            </span>
            Enviar ({pending.length})
          </button>
        </div>
      )}
    </div>
  );
}