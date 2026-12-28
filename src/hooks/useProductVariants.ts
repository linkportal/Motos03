import { useEffect, useState } from 'react';
import { apiNeon } from '@/lib/apiNeon';

export interface ProductVariant {
  id: number;
  name: string;
  options: string[];
  sort_order: number | null;
}

export interface ProductSku {
  id: number;
  label: string | null;
  options: string[];
  price: number | null;
  stock: number | null;
}

/**
 * Lê as variantes (grupos de opções) e os SKUs (combinações com preço/estoque)
 * de um produto — usados no seletor da página de detalhe.
 */
export function useProductVariants(productId?: number) {
  const [variants, setVariants] = useState<ProductVariant[]>([]);
  const [skus, setSkus] = useState<ProductSku[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let alive = true;
    if (!productId) {
      setVariants([]);
      setSkus([]);
      return;
    }

    (async () => {
      setLoading(true);
      try {
        const [variantRes, skuRes] = await Promise.all([
          apiNeon
            .from('product_variants')
            .select('id, name, options, sort_order')
            .eq('product_id', productId)
            .order('sort_order', { ascending: true }),
          apiNeon
            .from('product_skus')
            .select('id, label, options, price, stock')
            .eq('product_id', productId),
        ]);

        if (!alive) return;

        const variantRows = Array.isArray(variantRes.data) ? variantRes.data : [];
        setVariants(
          variantRows.map((v) => ({
            id: Number(v.id),
            name: String(v.name || ''),
            options: Array.isArray(v.options) ? v.options.map((o: unknown) => String(o)) : [],
            sort_order: v.sort_order != null ? Number(v.sort_order) : null,
          }))
        );

        const skuRows = Array.isArray(skuRes.data) ? skuRes.data : [];
        setSkus(
          skuRows.map((s) => ({
            id: Number(s.id),
            label: s.label != null ? String(s.label) : null,
            options: Array.isArray(s.options) ? s.options.map((o: unknown) => String(o)) : [],
            price: s.price != null ? Number(s.price) : null,
            stock: s.stock != null ? Number(s.stock) : null,
          }))
        );
      } catch {
        if (alive) {
          setVariants([]);
          setSkus([]);
        }
      } finally {
        if (alive) setLoading(false);
      }
    })();

    return () => {
      alive = false;
    };
  }, [productId]);

  return { variants, skus, loading };
}