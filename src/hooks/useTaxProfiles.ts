import { useCallback, useEffect, useMemo, useState } from 'react';
import { apiNeon } from '@/lib/apiNeon';
import { extractErrorMessage } from '@/lib/db/utils';
import { useBrand } from '@/hooks/useBrand';

export interface TaxProfile {
  id: number;
  name: string;
  regime: string;
  ncm: string | null;
  cest: string | null;
  origin: string | null;
  cst_icms: string | null;
  cfop: string | null;
  icms_percentage: number;
  ipi_percentage: number;
  pis_percentage: number;
  cofins_percentage: number;
  iss_percentage: number;
  is_default: boolean;
  notes: string | null;
}

export interface TaxProfileInput {
  id?: number;
  name: string;
  regime: string;
  ncm: string;
  cest: string;
  origin: string;
  cst_icms: string;
  cfop: string;
  icms_percentage: number;
  ipi_percentage: number;
  pis_percentage: number;
  cofins_percentage: number;
  iss_percentage: number;
  is_default: boolean;
  notes: string;
}

function mapRow(r: Record<string, unknown>): TaxProfile {
  return {
    id: Number(r.id),
    name: String(r.name || ''),
    regime: String(r.regime || 'nacional'),
    ncm: (r.ncm as string) ?? null,
    cest: (r.cest as string) ?? null,
    origin: (r.origin as string) ?? null,
    cst_icms: (r.cst_icms as string) ?? null,
    cfop: (r.cfop as string) ?? null,
    icms_percentage: Number(r.icms_percentage || 0),
    ipi_percentage: Number(r.ipi_percentage || 0),
    pis_percentage: Number(r.pis_percentage || 0),
    cofins_percentage: Number(r.cofins_percentage || 0),
    iss_percentage: Number(r.iss_percentage || 0),
    is_default: Boolean(r.is_default),
    notes: (r.notes as string) ?? null,
  };
}

export function useTaxProfiles() {
  const [profiles, setProfiles] = useState<TaxProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const { brand } = useBrand();

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { data, error: err } = await apiNeon
        .from('tax_profiles')
        .select('*')
        .eq('store_code', brand)
        .order('is_default', { ascending: false })
        .order('name');
      if (err) throw err;
      setProfiles((data || []).map(mapRow));
    } catch (e) {
      setError(extractErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [brand]);

  useEffect(() => {
    load();
  }, [load]);

  const saveProfile = useCallback(
    async (input: TaxProfileInput): Promise<{ ok: boolean; error?: string }> => {
      try {
        // Só pode existir um padrão por loja
        if (input.is_default) {
          await apiNeon
            .from('tax_profiles')
            .update({ is_default: false })
            .eq('store_code', brand);
        }
        const payload = {
          name: input.name.trim(),
          regime: input.regime,
          ncm: input.ncm.trim() || null,
          cest: input.cest.trim() || null,
          origin: input.origin.trim() || null,
          cst_icms: input.cst_icms.trim() || null,
          cfop: input.cfop.trim() || null,
          icms_percentage: Number(input.icms_percentage) || 0,
          ipi_percentage: Number(input.ipi_percentage) || 0,
          pis_percentage: Number(input.pis_percentage) || 0,
          cofins_percentage: Number(input.cofins_percentage) || 0,
          iss_percentage: Number(input.iss_percentage) || 0,
          is_default: input.is_default,
          notes: input.notes.trim() || null,
          store_code: brand,
          updated_at: new Date().toISOString(),
        };
        if (input.id) {
          const { error: err } = await apiNeon.from('tax_profiles').update(payload).eq('id', input.id);
          if (err) throw err;
        } else {
          const { error: err } = await apiNeon.from('tax_profiles').insert(payload);
          if (err) throw err;
        }
        await load();
        return { ok: true };
      } catch (e) {
        return { ok: false, error: extractErrorMessage(e) };
      }
    },
    [brand, load]
  );

  const deleteProfile = useCallback(
    async (id: number): Promise<{ ok: boolean; error?: string }> => {
      try {
        const { error: err } = await apiNeon.from('tax_profiles').delete().eq('id', id);
        if (err) throw err;
        await load();
        return { ok: true };
      } catch (e) {
        return { ok: false, error: extractErrorMessage(e) };
      }
    },
    [load]
  );

  return useMemo(
    () => ({ profiles, loading, error, reload: load, saveProfile, deleteProfile }),
    [profiles, loading, error, load, saveProfile, deleteProfile]
  );
}