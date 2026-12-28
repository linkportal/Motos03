import { useState, useEffect, useCallback } from 'react';
import { apiNeon } from '@/lib/apiNeon';
import { extractErrorMessage } from '@/lib/db/utils';

export type PostStatus = 'draft' | 'scheduled' | 'published' | 'failed';

export interface MarketingPost {
  id: number;
  title: string;
  content: string;
  image_url: string | null;
  channel: string;
  platform: string | null;
  status: PostStatus;
  scheduled_at: string | null;
  published_at: string | null;
  hashtags: string[];
  link: string | null;
  author: string | null;
  created_at: string;
  updated_at: string;
}

export interface PostSettings {
  posts_default_channel: string;
  posts_fb_page: string;
  posts_ig_account: string;
  posts_tt_account: string;
  posts_linkedin_page: string;
  posts_default_hashtags: string;
}

export const CHANNELS = [
  { value: 'facebook', label: 'Facebook', icon: 'ri-facebook-circle-line', color: 'bg-[#1877F2]/10 text-[#1877F2]' },
  { value: 'instagram', label: 'Instagram', icon: 'ri-instagram-line', color: 'bg-[#E4405F]/10 text-[#E4405F]' },
  { value: 'tiktok', label: 'TikTok', icon: 'ri-music-2-line', color: 'bg-[#000000]/10 text-foreground-900' },
  { value: 'linkedin', label: 'LinkedIn', icon: 'ri-linkedin-box-line', color: 'bg-[#0A66C2]/10 text-[#0A66C2]' },
  { value: 'x', label: 'X (Twitter)', icon: 'ri-twitter-x-line', color: 'bg-foreground-950/10 text-foreground-950' },
  { value: 'whatsapp', label: 'WhatsApp', icon: 'ri-whatsapp-line', color: 'bg-[#25D366]/10 text-[#128C7E]' },
] as const;

export const STATUS_LABELS: Record<string, string> = {
  draft: 'Rascunho',
  scheduled: 'Agendada',
  published: 'Publicada',
  failed: 'Falhou',
};

export const STATUS_COLORS: Record<string, string> = {
  draft: 'bg-secondary-100 text-secondary-900',
  scheduled: 'bg-yellow-100 text-yellow-700',
  published: 'bg-green-100 text-green-700',
  failed: 'bg-red-100 text-red-700',
};

const defaultSettings: PostSettings = {
  posts_default_channel: 'facebook',
  posts_fb_page: '',
  posts_ig_account: '',
  posts_tt_account: '',
  posts_linkedin_page: '',
  posts_default_hashtags: '#emoto,#motoeletrica,#eletricos',
};

const POST_SETTINGS_KEYS = [
  'posts_default_channel',
  'posts_fb_page',
  'posts_ig_account',
  'posts_tt_account',
  'posts_linkedin_page',
  'posts_default_hashtags',
];

function parseHashtags(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.map((t) => String(t));
  if (!raw) return [];
  try {
    const parsed = JSON.parse(String(raw));
    return Array.isArray(parsed) ? parsed.map((t) => String(t)) : [];
  } catch {
    return String(raw)
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
  }
}

export function channelMeta(channel: string) {
  return CHANNELS.find((c) => c.value === channel) || CHANNELS[0];
}

export function useMarketingPosts() {
  const [posts, setPosts] = useState<MarketingPost[]>([]);
  const [settings, setSettings] = useState<PostSettings>(defaultSettings);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const fetchData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [postsRes, settingsRes] = await Promise.all([
        apiNeon.from('marketing_posts').select('*').order('id', { ascending: false }),
        apiNeon.from('settings').select('key,value').in('key', POST_SETTINGS_KEYS),
      ]);
      if (postsRes.error) throw postsRes.error;
      if (settingsRes.error) throw settingsRes.error;
      const map: PostSettings = { ...defaultSettings };
      (settingsRes.data || []).forEach((s) => {
        map[s.key as keyof PostSettings] = String(s.value ?? '');
      });
      setSettings(map);
      setPosts((postsRes.data || []).map((p) => ({ ...p, hashtags: parseHashtags(p.hashtags) })) as MarketingPost[]);
    } catch (err: unknown) {
      setError(extractErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const saveSettings = async (updates: Partial<PostSettings>): Promise<boolean> => {
    setSaving(true);
    setError(null);
    try {
      const { data, error: fnErr } = await apiNeon.functions.invoke('admin-posts', {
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

  const savePost = async (post: Partial<MarketingPost>): Promise<void> => {
    setError(null);
    try {
      const { data, error: fnErr } = await apiNeon.functions.invoke('admin-posts', {
        body: { action: 'save', ...post },
      });
      if (fnErr) throw fnErr;
      if ((data as { error?: string })?.error) throw new Error((data as { error: string }).error);
      await fetchData();
    } catch (err: unknown) {
      throw new Error(extractErrorMessage(err));
    }
  };

  const setStatus = async (id: number, status: PostStatus): Promise<void> => {
    setError(null);
    try {
      const { data, error: fnErr } = await apiNeon.functions.invoke('admin-posts', {
        body: { action: 'setStatus', id, status },
      });
      if (fnErr) throw fnErr;
      if ((data as { error?: string })?.error) throw new Error((data as { error: string }).error);
      await fetchData();
    } catch (err: unknown) {
      throw new Error(extractErrorMessage(err));
    }
  };

  const deletePost = async (id: number): Promise<void> => {
    setError(null);
    try {
      const { data, error: fnErr } = await apiNeon.functions.invoke('admin-posts', {
        body: { action: 'delete', id },
      });
      if (fnErr) throw fnErr;
      if ((data as { error?: string })?.error) throw new Error((data as { error: string }).error);
      await fetchData();
    } catch (err: unknown) {
      throw new Error(extractErrorMessage(err));
    }
  };

  return { posts, settings, loading, error, saving, refetch: fetchData, saveSettings, savePost, setStatus, deletePost };
}