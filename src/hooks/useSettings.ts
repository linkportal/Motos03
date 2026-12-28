import { useState, useEffect, useCallback, useMemo } from 'react';
import { FallbackTransport } from '@/lib/db/transport/FallbackTransport';
import { extractErrorMessage } from '@/lib/db/utils';

interface SettingsMap {
  [key: string]: string;
}

const defaultSettings: SettingsMap = {
  store_name: 'E-MotoStore',
  store_tagline: '',
  contact_email: '',
  contact_phone: '',
  contact_address: '',
  shipping_origin_cep: '',
  shipping_flat_rate: '',
  social_instagram: '#',
  social_facebook: '#',
  social_youtube: '#',
  social_whatsapp: '#',
  meta_pixel_id: '',
  tiktok_pixel_id: '',
  pix_key: '',
  pix_key_type: 'CPF',
  bank_name: '',
  bank_branch: '',
  bank_account: '',
  bank_holder: '',
  bank_document: '',
  payment_instructions: '',
  // SEO & GEO
  seo_title_template: '',
  seo_description: '',
  seo_keywords: '',
  seo_canonical: '',
  seo_robots: 'index,follow',
  geo_business_name: '',
  geo_address: '',
  geo_city: '',
  geo_state: '',
  geo_country: '',
  geo_lat: '',
  geo_lng: '',
  geo_region: '',
  geo_placename: '',
  geo_hours_weekday: '',
  geo_hours_saturday: '',
  geo_hours_sunday: '',
  og_title: '',
  og_description: '',
  og_image: '',
  og_twitter: '',
  // Fiscal & Custo (ERP)
  cost_method: 'moving_average',
  default_import_regime: 'importado',
  default_import_ii: '18',
  default_import_ipi: '35',
  default_import_icms: '18',
  default_import_afrmm: '8',
};

export function useSettings() {
  const [settings, setSettings] = useState<SettingsMap>(defaultSettings);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Memoiza transporte para evitar loop infinito
  const transport = useMemo(() => new FallbackTransport(), []);

  const fetchSettings = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const rows = (await transport.selectAll('settings', { columns: 'key,value' })) as Array<{ key: string; value: string }>;
      const map: SettingsMap = { ...defaultSettings };
      rows.forEach((row) => { map[row.key] = row.value; });
      setSettings(map);
    } catch (err: unknown) {
      setError(extractErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchSettings();
  }, [fetchSettings]);

  const saveSettings = async (updates: SettingsMap): Promise<boolean> => {
    try {
      const entries = Object.entries(updates).map(([key, value]) => ({
        key,
        value,
        updated_at: new Date().toISOString(),
      }));
      const { error: upsertError } = await (await import('@/lib/apiNeon')).default
        .from('settings')
        .upsert(entries, { onConflict: 'key' });
      if (upsertError) throw upsertError;
      await fetchSettings();
      return true;
    } catch (err: unknown) {
      setError(extractErrorMessage(err));
      return false;
    }
  };

  return { settings, loading, error, saveSettings, refetch: fetchSettings };
}