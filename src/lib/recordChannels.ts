import { apiNeon } from '@/lib/apiNeon';

/**
 * CANAL, PAÍS E MOEDA DOS CADASTROS (fornecedores e clientes).
 *
 * Cada fornecedor e cada cliente pertence a um canal — ou a nenhum (quando veio
 * do site ou do CRM). Um canal pode ter vários fornecedores e vários clientes.
 *
 * Como as tabelas `suppliers`, `b2b_customers` e `crm_contacts` não têm colunas
 * próprias para isso, guardamos esse vínculo na configuração do sistema
 * (tabela `settings`, chave `channel_records`), no formato:
 *   { "suppliers:12": { channel_key: "1688", country: "China", currency: "CNY" } }
 *
 * Isso mantém o dado num único lugar, sem alterar o schema.
 */

export type RecordEntity = 'suppliers' | 'b2b_customers' | 'crm_contacts';

export interface RecordChannelInfo {
  channel_key: string;
  country: string;
  currency: string;
}

export const RECORD_CHANNELS_KEY = 'channel_records';

export type RecordChannelMap = Record<string, RecordChannelInfo>;

export const RECORD_DEFAULTS: RecordChannelInfo = {
  channel_key: '',
  country: 'Brasil',
  currency: 'BRL',
};

export function recordKey(entity: RecordEntity, id: number | string): string {
  return `${entity}:${id}`;
}

function normalize(value: Partial<RecordChannelInfo> | null | undefined): RecordChannelInfo {
  return {
    channel_key: value?.channel_key || '',
    country: value?.country || 'Brasil',
    currency: value?.currency || 'BRL',
  };
}

/** Lê o mapa completo. Nunca lança: em caso de erro devolve vazio. */
export async function loadRecordChannelMap(): Promise<RecordChannelMap> {
  try {
    const { data, error } = await apiNeon
      .from('settings')
      .select('value')
      .eq('key', RECORD_CHANNELS_KEY)
      .maybeSingle();
    if (error || !data?.value) return {};
    const parsed = JSON.parse(String(data.value));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: RecordChannelMap = {};
    for (const [key, value] of Object.entries(parsed as Record<string, Partial<RecordChannelInfo>>)) {
      out[key] = normalize(value);
    }
    return out;
  } catch {
    return {};
  }
}

export function readRecordChannel(
  map: RecordChannelMap,
  entity: RecordEntity,
  id: number | string | null | undefined
): RecordChannelInfo | null {
  if (id === null || id === undefined) return null;
  const found = map[recordKey(entity, id)];
  return found ? normalize(found) : null;
}

/** Grava (ou remove, quando o canal fica vazio) o vínculo de um cadastro. */
export async function saveRecordChannel(
  entity: RecordEntity,
  id: number | string,
  info: Partial<RecordChannelInfo>
): Promise<{ ok: boolean; error?: string }> {
  try {
    const current = await loadRecordChannelMap();
    const key = recordKey(entity, id);
    const next = normalize(info);
    if (!next.channel_key) {
      delete current[key];
    } else {
      current[key] = next;
    }
    const { error } = await apiNeon
      .from('settings')
      .upsert(
        { key: RECORD_CHANNELS_KEY, value: JSON.stringify(current), updated_at: new Date().toISOString() },
        { onConflict: 'key' }
      );
    if (error) throw error;
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Não foi possível salvar o canal do cadastro.' };
  }
}