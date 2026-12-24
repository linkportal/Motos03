import { useCallback, useEffect, useState } from 'react';
import { FallbackTransport } from '@/lib/db/transport/FallbackTransport';

const transport = new FallbackTransport();
import { extractErrorMessage } from '@/lib/db/utils';
import {
  STORE_PROFILES_KEY,
  defaultStoreProfiles,
  parseStoreProfiles,
  type StoreProfile,
  type StoreProfiles,
} from '@/config/storeProfiles';

export function useStoreProfiles() {
  const [profiles, setProfiles] = useState<StoreProfiles>(defaultStoreProfiles);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchProfiles = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = (await transport.selectSingle('settings', 'key', STORE_PROFILES_KEY, 'value')) as { value?: string } | null;
      setProfiles(parseStoreProfiles(data?.value));
    } catch (e) {
      setError(extractErrorMessage(e));
      setProfiles(defaultStoreProfiles());
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchProfiles();
  }, [fetchProfiles]);

  const updateProfile = useCallback(
    async (key: string, updates: Partial<StoreProfile>) => {
      const next: StoreProfiles = {
        ...profiles,
        [key]: { ...(profiles[key] || defaultStoreProfiles()[key]), ...updates },
      };
      const existente = await transport.selectSingle('settings', 'key', STORE_PROFILES_KEY, 'key');
      if (existente) {
        await transport.update('settings', { value: JSON.stringify(next) }, { key: STORE_PROFILES_KEY });
      } else {
        await transport.insert('settings', { key: STORE_PROFILES_KEY, value: JSON.stringify(next) });
      }
      setProfiles(next);
    },
    [profiles]
  );

  return { profiles, loading, error, refetch: fetchProfiles, updateProfile };
}