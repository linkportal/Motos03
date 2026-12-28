import { useState, useEffect, useCallback } from 'react';
import { apiNeon } from '@/lib/apiNeon';
import { extractErrorMessage } from '@/lib/db/utils';

export type ReferralStatus = 'pending' | 'converted' | 'rewarded';
export type RewardType = 'percent' | 'fixed';

export interface Referral {
  id: number;
  referrer_name: string | null;
  referrer_email: string | null;
  referral_code: string | null;
  referred_name: string | null;
  referred_email: string | null;
  status: ReferralStatus;
  reward_type: RewardType;
  reward_value: number;
  reward_amount: number;
  order_id: number | null;
  order_total: number;
  notes: string | null;
  created_at: string;
  converted_at: string | null;
}

export interface ReferralSettings {
  referral_enabled: string;
  referral_reward_type: string;
  referral_reward_value: string;
  referral_min_order: string;
  referral_instructions: string;
}

export const STATUS_LABELS: Record<string, string> = {
  pending: 'Pendente',
  converted: 'Convertida',
  rewarded: 'Recompensada',
};

export const STATUS_COLORS: Record<string, string> = {
  pending: 'bg-yellow-100 text-yellow-700',
  converted: 'bg-blue-100 text-blue-700',
  rewarded: 'bg-green-100 text-green-700',
};

export const REWARD_TYPE_LABELS: Record<string, string> = {
  percent: '% da venda',
  fixed: 'Valor fixo',
};

const defaultSettings: ReferralSettings = {
  referral_enabled: 'true',
  referral_reward_type: 'percent',
  referral_reward_value: '10',
  referral_min_order: '0',
  referral_instructions: '',
};

const REFERRAL_SETTINGS_KEYS = [
  'referral_enabled',
  'referral_reward_type',
  'referral_reward_value',
  'referral_min_order',
  'referral_instructions',
];

export function useReferrals() {
  const [referrals, setReferrals] = useState<Referral[]>([]);
  const [settings, setSettings] = useState<ReferralSettings>(defaultSettings);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const fetchData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [refsRes, settingsRes] = await Promise.all([
        apiNeon.from('referrals').select('*').order('id', { ascending: false }),
        apiNeon.from('settings').select('key,value').in('key', REFERRAL_SETTINGS_KEYS),
      ]);
      if (refsRes.error) throw refsRes.error;
      if (settingsRes.error) throw settingsRes.error;
      const map: ReferralSettings = { ...defaultSettings };
      (settingsRes.data || []).forEach((s) => {
        map[s.key as keyof ReferralSettings] = String(s.value ?? '');
      });
      setSettings(map);
      setReferrals((refsRes.data || []) as Referral[]);
    } catch (err: unknown) {
      setError(extractErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const saveSettings = async (updates: Partial<ReferralSettings>): Promise<boolean> => {
    setSaving(true);
    setError(null);
    try {
      const { data, error: fnErr } = await apiNeon.functions.invoke('admin-referrals', {
        body: { action: 'saveSettings', ...updates },
      });
      if (fnErr) throw fnErr;
      if ((data as { error?: string })?.error) throw new Error((data as { error: string }).error);
      await fetchData();
      return true;
    } catch (err: unknown) {
      setError(extractErrorMessage(err));
      return false;
    } finally {
      setSaving(false);
    }
  };

  const saveReferral = async (referral: Partial<Referral>): Promise<void> => {
    setError(null);
    try {
      const { data, error: fnErr } = await apiNeon.functions.invoke('admin-referrals', {
        body: { action: 'save', ...referral },
      });
      if (fnErr) throw fnErr;
      if ((data as { error?: string })?.error) throw new Error((data as { error: string }).error);
      await fetchData();
    } catch (err: unknown) {
      throw new Error(extractErrorMessage(err));
    }
  };

  const setStatus = async (id: number, status: ReferralStatus): Promise<void> => {
    setError(null);
    try {
      const { data, error: fnErr } = await apiNeon.functions.invoke('admin-referrals', {
        body: { action: 'setStatus', id, status },
      });
      if (fnErr) throw fnErr;
      if ((data as { error?: string })?.error) throw new Error((data as { error: string }).error);
      await fetchData();
    } catch (err: unknown) {
      throw new Error(extractErrorMessage(err));
    }
  };

  const deleteReferral = async (id: number): Promise<void> => {
    setError(null);
    try {
      const { data, error: fnErr } = await apiNeon.functions.invoke('admin-referrals', {
        body: { action: 'delete', id },
      });
      if (fnErr) throw fnErr;
      if ((data as { error?: string })?.error) throw new Error((data as { error: string }).error);
      await fetchData();
    } catch (err: unknown) {
      throw new Error(extractErrorMessage(err));
    }
  };

  return { referrals, settings, loading, error, saving, refetch: fetchData, saveSettings, saveReferral, setStatus, deleteReferral };
}